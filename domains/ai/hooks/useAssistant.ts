/**
 * Assistant conversation state.
 *
 * A turn goes through two layers in a fixed order, decided by `routeTurn`:
 *
 *   follow-up resolution → conversational intent → data planning
 *                       → guarded query → ViewSpec
 *
 * The coaching layer can claim the turn (a plan, a mood, a review), hand it
 * entirely to the data planner, or do both — a follow-up is the case where the
 * user said something conversational and wanted a number at the same time, and
 * it gets an acknowledgement *and* a view. Nothing here needs a model: the rules
 * answer the common questions, the coaching layer answers the common feelings,
 * and a model is only ever consulted for a question neither understood.
 *
 * Kept as a reducer so the conversation is a plain value that can be persisted,
 * replayed in a test, or replayed against a different engine.
 */
import { useAuthState } from '@/lib/auth';
import { t } from '@/i18n';
import type { UserId } from '@/lib/types/branded';
import type { ViewSpec } from '@/lib/ai/v2/viewSpec';
import { useCallback, useEffect, useReducer, useRef, useState } from 'react';

import { runAssistantQuery, type QueryResultRow } from '@/lib/ai/v2/sql/execute';
import {
  genericSpecBuilder,
  planDeterministically,
  type PlanContext,
} from '@/lib/ai/v2/planner/deterministic';
import {
  buildUserProfile,
  composeReply,
  noteFromIntent,
  recallNotes,
  rememberNote,
  type ConversationTurn,
  type Note,
  type ProfileFactKey,
  type UserProfile,
} from '@/lib/ai/v2/conversation';
import type { ConversationalIntent } from '@/lib/ai/v2/conversation/intents';
import {
  conversationReducer,
  initialConversation,
  nextTurnId,
  type ChatTurn,
  type ConversationAction,
  type TurnEngine,
} from './conversationState';
import type { InferenceProvider } from '@/lib/ai/v2/providers';
import { commitToolProposal, executeToolCall, formatToolResult, formatToolsPrompt, listTools, parseToolCalls } from '@/lib/ai/v2/tools/index';
import { canReuseSqlDirectly, routeTurn, type TurnRoute } from '@/domains/ai/assistant/routing';
import { suggestionsForTurn } from '@/domains/ai/assistant/suggestions';
import {
  describeProvider,
  getActiveEngine,
  resolveQueryProvider,
  rulesEngineDescriptor,
  unavailableEngine,
  type EngineDescriptor,
  type EngineKind,
} from '@/domains/ai/settings/modelRegistry';

export { conversationReducer, initialConversation, nextTurnId } from './conversationState';
export type {
  ChatTurn,
  Conversation,
  ConversationAction,
  TurnEngine,
  TurnKind,
  TurnStatus,
} from './conversationState';

// ── Answer prose ──────────────────────────────────────────────────────────────

/**
 * Compose the assistant's prose from the spec. This is what the user reads
 * first, and it is generated without inference so it is consistent and fast.
 */
function proseFromSpec(spec: ViewSpec): string {
  if (spec.summary) return spec.summary;
  return spec.title;
}

// ── Turn pipeline ─────────────────────────────────────────────────────────────

export type AskOptions = {
  userId: UserId;
  now?: Date;
  locale?: string;
  /** Optional provider override; defaults to the active engine's provider. */
  provider?: InferenceProvider;
  signal?: AbortSignal;
  /**
   * Previous turns, oldest first. Only data turns are used: a coach reply has no
   * SQL for a follow-up to inherit.
   */
  history?: ChatTurn[];
};

export type AskCallbacks = {
  dispatch: (action: ConversationAction) => void;
};

/** The turns a follow-up is allowed to inherit from. */
function dataHistory(turns: ChatTurn[]): ConversationTurn[] {
  return turns
    .filter((turn) => Boolean(turn.spec || turn.sql))
    .map((turn) => ({
      question: turn.question,
      ...(turn.answer ? { answer: turn.answer } : {}),
      ...(turn.sql ? { sql: turn.sql } : {}),
      ...(turn.intent ? { intentKind: turn.intent } : {}),
    }));
}

function engineSnapshot(engine: EngineDescriptor): TurnEngine {
  return {
    kind: engine.kind,
    id: engine.id,
    label: engine.label,
    ...(engine.substitutedFor ? { substitutedFor: engine.substitutedFor } : {}),
    ...(engine.reason ? { reason: engine.reason } : {}),
  };
}

/**
 * How a reply is worded. The reply is deterministic: `composeReply` accepts a
 * phrasing provider, but neither the local driver nor a cloud endpoint exposes
 * one — `InferenceProvider` only synthesises SQL — so none is passed and the
 * rule-written draft is used unchanged. The seam is the argument, so wiring a
 * phraser later is a single line here.
 */
const NO_REPHRASER: undefined = undefined;

// ── Coaching half ─────────────────────────────────────────────────────────────

type Coaching = {
  text: string;
  facts: ProfileFactKey[];
};

/**
 * Who the user is, what they said before, and a short reply that may only cite
 * what is in the profile. One guarded query per fact, all isolated: a fact that
 * cannot be derived is missing, never guessed.
 */
async function composeCoaching(
  userId: UserId,
  intent: ConversationalIntent,
  now: Date,
  signal?: AbortSignal,
): Promise<Coaching> {
  const [profile, notes] = await Promise.all([
    buildUserProfile(userId, now),
    recallNotes(userId).catch(() => [] as Note[]),
  ]);

  if (signal?.aborted) return { text: '', facts: [] };

  const reply = await composeReply(intent, profile, notes, NO_REPHRASER);
  return { text: reply.text, facts: reply.facts };
}

/**
 * Keep what the user volunteered about their body or their state. Best-effort: a
 * turn must never fail because a note could not be written.
 */
async function persistNote(
  userId: UserId,
  question: string,
  intent: ConversationalIntent | null,
  now: Date,
): Promise<void> {
  if (!intent) return;
  const seed = noteFromIntent(question, intent);
  if (!seed) return;
  await rememberNote(userId, { text: seed.text, kind: seed.kind, tags: seed.tags }, now).catch(() => null);
}

// ── Data half ─────────────────────────────────────────────────────────────────

type DataResult =
  | { ok: true; spec: ViewSpec; sql: string; engine: EngineDescriptor; intent: string }
  | {
      ok: true;
      answer: string;
      engine: EngineDescriptor;
      intent: string;
      toolProposal?: NonNullable<ChatTurn['toolProposal']>;
    }
  | { ok: false; error: string; engine: EngineDescriptor; intent?: string };

type SpecBuilder = (rows: QueryResultRow[], ctx: PlanContext) => ViewSpec;

/**
 * Re-planning the resolved question is the primary path even when a previous
 * query could be reused: the resolved question routes to the *matching* intent,
 * and that intent's builder is the one that knows how to read the rows. Reuse only
 * takes over when the change preserved the previous query's grain, so the
 * builder still applies to the result.
 */
function planData(
  route: TurnRoute,
  ctx: PlanContext,
): { sql: string; builder: SpecBuilder; intent: string; engine: EngineDescriptor } | null {
  const planned = planDeterministically(route.dataQuestion, {
    ...ctx,
    question: route.dataQuestion,
  });
  const matched = planned.kind === 'matched' ? planned.plan : null;

  if (route.reuseSql && canReuseSqlDirectly(route.followUp)) {
    return {
      sql: route.reuseSql,
      // No matching intent means the previous query was model-written and the
      // rules cannot reproduce it, so the rows are read generically.
      builder: matched ? matched.query.buildSpec : (rows) => genericSpecBuilder(rows, ctx, route.dataQuestion),
      intent: matched?.kind ?? 'reused',
      engine: rulesEngineDescriptor(),
    };
  }

  if (matched) {
    return {
      sql: matched.query.sql,
      builder: matched.query.buildSpec,
      intent: matched.kind,
      engine: rulesEngineDescriptor(),
    };
  }

  return null;
}

/**
 * Which of the four engines a provider is, read off the provider itself rather
 * than off the selection. The provider is what actually wrote the statement, so
 * it is the only thing that can honestly be credited with the answer — including
 * when a test injected it directly.
 */
function kindOfProvider(provider: InferenceProvider): EngineKind {
  if (provider.id.startsWith('cloud:')) return 'cloud';
  if (provider.id === 'rules') return 'rules';
  return 'localModel';
}

/**
 * The active engine gets one chance to write the query for a turn the planner
 * did not recognise. The generated statement still passes the guard, so a bad
 * generation is a validation failure and never a leak.
 */
async function synthesize(
  question: string,
  ctx: PlanContext,
  options: AskOptions,
  dispatch: (action: ConversationAction) => void,
  turnId: string,
): Promise<DataResult> {
  dispatch({ type: 'update', id: turnId, patch: { status: 'refining', source: 'model' } });

  const resolved = options.provider
    ? { engine: rulesEngineDescriptor(), provider: options.provider }
    : await resolveQueryProvider().catch(() => ({ engine: unavailableEngine(), provider: null }));

  const { engine, provider } = resolved;
  // A null provider is the rules engine declining, which is reported as "nothing
  // could answer" rather than as a broken assistant.
  if (!provider) {
    return {
      ok: false,
      error: t('ai.no_match'),
      engine: {
        ...unavailableEngine('ai.engine_no_model_answer'),
        ...(engine.substitutedFor ? { substitutedFor: engine.substitutedFor } : {}),
      },
    };
  }

  const kind = kindOfProvider(provider);
  if (provider.generateText && provider.available) {
    const toolIntent = /\b(add|create|record|log|register|anota|añade|agrega|registra|apunta|balance|transactions|workouts|saldo|movimientos|entrenamientos)\b/i.test(question);
    if (toolIntent) {
      const toolResult = await runToolConversation(question, provider, options);
      if (toolResult) return toolResult;
    }
  }

  const generated = await provider.generateQuery(question, ctx).catch(() => null);

  // `rulesOnlyProvider` answers with an empty statement rather than refusing, so
  // an empty result has to be read as "no query", not executed.
  if (!generated?.sql?.trim()) {
    return {
      ok: false,
      error: t('ai.no_match'),
      engine: {
        ...describeProvider(provider, kind === 'rules' ? 'localModel' : kind),
        available: false,
        reasonKey: 'ai.engine_no_model_answer',
        reason: t('ai.engine_no_model_answer'),
      },
    };
  }

  dispatch({ type: 'update', id: turnId, patch: { status: 'querying' } });
  const outcome = await runAssistantQuery(generated.sql, options.userId, { signal: options.signal });

  if (!outcome.ok) {
    return { ok: false, error: outcome.message, engine: describeProvider(provider, kind) };
  }

  dispatch({ type: 'update', id: turnId, patch: { status: 'rendering' } });
  return {
    ok: true,
    sql: outcome.sql,
    spec: genericSpecBuilder(outcome.rows, ctx, question),
    engine: describeProvider(provider, kind),
    intent: 'model',
  };
}

type ToolConversationResult = DataResult | null;

async function runToolConversation(
  question: string,
  provider: InferenceProvider,
  options: AskOptions,
): Promise<ToolConversationResult> {
  if (!provider.generateText) return null;
  const toolDefinitions = listTools();
  const protocol = formatToolsPrompt(toolDefinitions);
  const userId = options.userId;
  let prompt = [
    'You are Recuerdos, a personal tracker assistant. Use the user\'s language.',
    'Never claim an action succeeded unless a tool result confirms it.',
    'A write tool only proposes an action. The user must confirm the preview before any write occurs.',
    protocol,
    '',
    `User request: ${question}`,
  ].join('\n');

  let toolExecuted = false;
  for (let round = 0; round < 3; round += 1) {
    if (options.signal?.aborted) return { ok: false, error: t('ai.tool_cancelled'), engine: describeProvider(provider, kindOfProvider(provider)), intent: 'tool' };
    const raw = await provider.generateText(prompt, { signal: options.signal }).catch(() => null);
    if (!raw) return null;
    const parsed = parseToolCalls(raw);
    const call = parsed.toolCalls[0];
    if (!call) {
      const answer = parsed.text.trim();
      return toolExecuted && answer
        ? { ok: true, answer, engine: describeProvider(provider, kindOfProvider(provider)), intent: 'tool' }
        : null;
    }

    const result = await executeToolCall(call, { userId });
    toolExecuted = true;
    if (!result.ok) {
      prompt = [
        prompt,
        '',
        formatToolResult(call, result),
        '',
        'The tool did not run. Explain the issue or ask the user a clarifying question in their language. Do not claim success.',
      ].join('\n');
      if (round === 2) {
        return { ok: true, answer: t('ai.tool_failed'), engine: describeProvider(provider, kindOfProvider(provider)), intent: 'tool' };
      }
      continue;
    }

    const data = result.data as { proposal?: { kind: 'transaction' | 'workout'; values: Record<string, unknown> } };
    if (data?.proposal) {
      const proposal = { name: call.name, kind: data.proposal.kind, values: data.proposal.values };
      return {
        ok: true,
        answer: t('ai.tool_proposal_ready'),
        engine: describeProvider(provider, kindOfProvider(provider)),
        intent: 'tool',
        toolProposal: proposal,
      };
    }

    prompt = [
      prompt,
      '',
      formatToolResult(call, result),
      '',
      'Now answer the user briefly using only the tool result. Do not call another tool.',
    ].join('\n');
    if (round === 2) {
      return { ok: true, answer: formatToolResult(call, result), engine: describeProvider(provider, kindOfProvider(provider)), intent: 'tool' };
    }
  }
  return null;
}

async function runData(
  question: string,
  route: TurnRoute,
  ctx: PlanContext,
  options: AskOptions,
  dispatch: (action: ConversationAction) => void,
  turnId: string,
): Promise<DataResult> {
  const planned = planData(route, ctx);
  if (!planned) return synthesize(question, ctx, options, dispatch, turnId);

  dispatch({ type: 'update', id: turnId, patch: { status: 'querying' } });
  const outcome = await runAssistantQuery(planned.sql, options.userId, { signal: options.signal });

  if (!outcome.ok) {
    return { ok: false, error: outcome.message, engine: planned.engine, intent: planned.intent };
  }

  dispatch({ type: 'update', id: turnId, patch: { status: 'rendering' } });
  return {
    ok: true,
    spec: planned.builder(outcome.rows, { ...ctx, question: route.dataQuestion }),
    sql: outcome.sql,
    engine: planned.engine,
    intent: planned.intent,
  };
}

// ── The turn ──────────────────────────────────────────────────────────────────

/**
 * Run one question end to end. Never throws: every failure lands in the turn's
 * `error` field so the UI can show it in place.
 */
export async function askQuestion(
  question: string,
  options: AskOptions,
  { dispatch }: AskCallbacks,
): Promise<ChatTurn> {
  const turn: ChatTurn = {
    id: nextTurnId(),
    question,
    answer: '',
    status: 'planning',
    source: 'rules',
    refinements: [],
    kind: 'coaching',
  };
  dispatch({ type: 'ask', turn });

  const now = options.now ?? new Date();
  const history = dataHistory(options.history ?? []);
  const asked = (options.history ?? []).map((entry) => entry.question);
  // The question just asked counts as asked: offering it back as a chip is a dead
  // end the user can only dismiss.
  const askedWithCurrent = [...asked, question];
  const locale = options.locale ?? 'es-ES';

  // 1. Follow-up resolution, 2. conversational intent — both decided in one pure
  //    call so the precedence between the layers is assertable on its own.
  const routed = routeTurn({ question, history, now, locale });
  const isActionRequest = /\b(add|create|record|log|register|anota|añade|agrega|registra|apunta|guarda|balance|transactions|workouts|saldo|movimientos|entrenamientos)\b/i.test(question);
  const route: TurnRoute = isActionRequest
    ? { kind: 'data', dataQuestion: question, intent: null, wantsReply: false, followUp: null }
    : routed;
  const ctx: PlanContext = { userId: String(options.userId), now, locale, question };
  const startedAt = Date.now();

  // ── Coaching half ──────────────────────────────────────────────────────────
  let reply: string | undefined;
  if (route.wantsReply && route.intent) {
    const coaching = await composeCoaching(options.userId, route.intent, now, options.signal);
    reply = coaching.text;

    if (route.kind === 'coaching') {
      dispatch({
        type: 'update',
        id: turn.id,
        patch: {
          kind: 'coaching',
          reply,
          replyFacts: coaching.facts,
          // A turn with nothing but a reply is the coach's answer, so `answer`
          // mirrors it for surfaces that only render that field.
          answer: reply,
          intent: route.intent.kind,
          engine: engineSnapshot(rulesEngineDescriptor()),
          status: 'idle',
          durationMs: Date.now() - startedAt,
          suggestions: suggestionsForTurn({
            question,
            hasView: false,
            hasReply: true,
            history: askedWithCurrent,
            now,
          }),
        },
      });
      void persistNote(options.userId, question, route.intent, now);
      return turn;
    }

    dispatch({ type: 'update', id: turn.id, patch: { reply, replyFacts: coaching.facts } });
    void persistNote(options.userId, question, route.intent, now);
  }

  // ── Data half ──────────────────────────────────────────────────────────────
  const data = await runData(question, route, ctx, options, dispatch, turn.id);

  const patch: Partial<ChatTurn> = {
    kind: route.kind,
    engine: engineSnapshot(data.engine),
    durationMs: Date.now() - startedAt,
    ...(route.followUp
      ? {
          followUp: {
            transforms: route.followUp.transforms,
            sqlTransforms: route.followUp.sqlTransforms,
            reusedSql: route.followUp.reusedSql,
          },
        }
      : {}),
  };

  if (!data.ok) {
    dispatch({ type: 'update', id: turn.id, patch: { ...patch, status: 'error', error: data.error } });
    return { ...turn, ...patch };
  }

  if ('answer' in data) {
    dispatch({
      type: 'update',
      id: turn.id,
      patch: {
        ...patch,
        status: 'idle',
        kind: 'data',
        answer: data.answer,
        intent: data.intent,
        source: 'model',
        ...(data.toolProposal ? { toolProposal: data.toolProposal } : {}),
      },
    });
    return { ...turn, ...patch, answer: data.answer, ...(data.toolProposal ? { toolProposal: data.toolProposal } : {}) };
  }

  dispatch({
    type: 'update',
    id: turn.id,
    patch: {
      ...patch,
      status: 'idle',
      answer: proseFromSpec(data.spec),
      spec: data.spec,
      sql: data.sql,
      intent: data.intent,
      source: data.engine.kind === 'rules' ? 'rules' : 'model',
      suggestions: suggestionsForTurn({
        question,
        sql: data.sql,
        hasView: true,
        hasReply: Boolean(reply),
        history: askedWithCurrent,
        now,
      }),
    },
  });

  return { ...turn, ...patch };
}

// ── Refinement ────────────────────────────────────────────────────────────────
/**
 * Apply a refinement instruction to an existing spec without re-querying.
 *
 * This is the "tune it further" affordance. It is a pure spec→spec operation,
 * so it is instant, needs no model, and cannot change the data the view shows.
 */
export function refineSpecLocally(
  spec: ViewSpec,
  instruction: string,
): { ok: true; spec: ViewSpec; note: string } | { ok: false; message: string } {
  const text = instruction.toLowerCase();
  const blocks = spec.blocks;

  if (/\b(bar|barras|column|columns)\b/.test(text)) {
    const index = blocks.findIndex((block) => block.type === 'bar' || block.type === 'line' || block.type === 'donut');
    if (index >= 0) {
      const block = blocks[index];
      if (block.type === 'bar' || block.type === 'line' || block.type === 'donut') {
        const next = { ...block, type: 'bar' as const };
        return {
          ok: true,
          spec: { ...spec, blocks: blocks.map((b, i) => (i === index ? next : b)) },
          note: 'Switched to bars.',
        };
      }
    }
  }

  if (/\b(line|l[ií]nea|lines|curva|curve|trend)\b/.test(text)) {
    const index = blocks.findIndex((block) => block.type === 'bar' || block.type === 'line' || block.type === 'donut');
    if (index >= 0) {
      const block = blocks[index];
      if (block.type === 'bar' || block.type === 'line' || block.type === 'donut') {
        const next = { ...block, type: 'line' as const };
        return {
          ok: true,
          spec: { ...spec, blocks: blocks.map((b, i) => (i === index ? next : b)) },
          note: 'Switched to a line.',
        };
      }
    }
  }

  if (/\b(donut|pie|circle|ring|d[oó]nut)\b/.test(text)) {
    const index = blocks.findIndex((block) => block.type === 'bar' || block.type === 'line' || block.type === 'donut');
    if (index >= 0) {
      const block = blocks[index];
      if (block.type === 'bar' || block.type === 'line' || block.type === 'donut') {
        const next = { ...block, type: 'donut' as const };
        return {
          ok: true,
          spec: { ...spec, blocks: blocks.map((b, i) => (i === index ? next : b)) },
          note: 'Switched to a donut.',
        };
      }
    }
  }

  if (/\b(remove|drop|hide|delete|quita|elimina|oculta)\b/.test(text)) {
    if (blocks.length <= 1) {
      return { ok: false, message: 'A view needs at least one block.' };
    }
    // Drop the last non-essential block: charts and tables before a KPI.
    const index = [...blocks].reverse().findIndex((block) => block.type !== 'kpi');
    const realIndex = index === -1 ? -1 : blocks.length - 1 - index;
    if (realIndex <= 0) {
      return { ok: false, message: 'Nothing left to remove.' };
    }
    return {
      ok: true,
      spec: { ...spec, blocks: blocks.filter((_, i) => i !== realIndex) },
      note: 'Removed a block.',
    };
  }

  if (/\b(bigger|taller|more space|height)\b/.test(text)) {
    const index = blocks.findIndex((block) => block.type === 'bar' || block.type === 'line' || block.type === 'donut');
    if (index >= 0) {
      const block = blocks[index];
      if (block.type === 'bar' || block.type === 'line' || block.type === 'donut') {
        const next = { ...block, height: Math.min(420, (block.height ?? 180) + 60) };
        return {
          ok: true,
          spec: { ...spec, blocks: blocks.map((b, i) => (i === index ? next : b)) },
          note: 'Made the chart taller.',
        };
      }
    }
  }

  if (/\b(smaller|shorter|less space)\b/.test(text)) {
    const index = blocks.findIndex((block) => block.type === 'bar' || block.type === 'line' || block.type === 'donut');
    if (index >= 0) {
      const block = blocks[index];
      if (block.type === 'bar' || block.type === 'line' || block.type === 'donut') {
        const next = { ...block, height: Math.max(80, (block.height ?? 180) - 60) };
        return {
          ok: true,
          spec: { ...spec, blocks: blocks.map((b, i) => (i === index ? next : b)) },
          note: 'Made the chart shorter.',
        };
      }
    }
  }

  return {
    ok: false,
    message:
      'I can change the chart type, its height, or drop a block. Try “make it a bar chart” or “remove the table”.',
  };
}

// ── React binding ─────────────────────────────────────────────────────────────

/**
 * Screen-facing binding. Owns the reducer, resolves the current user, and
 * exposes the actions the UI needs. All generation logic lives in the pure
 * functions above, so this stays a thin adapter.
 *
 * The returned shape is a contract: `AskBar` on the home screen and the chat
 * screen both destructure `{ conversation, ask, refine, reset, busy }`, and
 * `AskBar.test.tsx` builds `ChatTurn`s by hand. `engine` is additive and the
 * existing fields keep their types.
 */
export function useAssistant() {
  const { userId } = useAuthState();
  const [state, dispatch] = useReducer(conversationReducer, initialConversation);
  const inFlight = useRef<AbortController | null>(null);
  const committingToolIds = useRef(new Set<string>());
  const [engine, setEngine] = useState<EngineDescriptor | null>(null);

  // A new turn supersedes any in-flight one; the previous query is aborted so a
  // rapid second question cannot render stale results over the newer answer.
  const abortInFlight = useCallback(() => {
    inFlight.current?.abort();
    inFlight.current = null;
  }, []);

  const ask = useCallback(
    async (question: string) => {
      if (!userId) {
        dispatch({
          type: 'ask',
          turn: {
            id: nextTurnId(),
            question,
            answer: '',
            status: 'error',
            error: t('ai.sign_in_required'),
            source: 'rules',
            refinements: [],
            kind: 'coaching',
          },
        });
        // `ask` sets busy; the composer stays disabled without this. The shell
        // renders local-first, so an early turn can land before auth resolves.
        dispatch({ type: 'busy', busy: false });
        return;
      }
      abortInFlight();
      const controller = new AbortController();
      inFlight.current = controller;

      await askQuestion(
        question,
        // History is read per call, not from a closure, so a second question
        // asked straight after the first still sees the first.
        { userId, signal: controller.signal, history: state.turns },
        { dispatch },
      );
      if (inFlight.current === controller) inFlight.current = null;
      dispatch({ type: 'busy', busy: false });
    },
    [abortInFlight, userId, state.turns],
  );

  const refine = useCallback(
    (turnId: string, instruction: string) => {
      const turn = state.turns.find((candidate) => candidate.id === turnId);
      if (!turn?.spec) return;

      const result = refineSpecLocally(turn.spec, instruction);
      if (result.ok) {
        dispatch({
          type: 'update',
          id: turnId,
          patch: {
            spec: result.spec,
            answer: proseFromSpec(result.spec),
            source: 'refined',
            refinements: [...turn.refinements, result.note],
            error: undefined,
          },
        });
        return;
      }

      dispatch({
        type: 'update',
        id: turnId,
        patch: { refinements: [...turn.refinements, result.message] },
      });
    },
    [state.turns],
  );

  const confirmToolProposal = useCallback(async (turnId: string) => {
    if (!userId || committingToolIds.current.has(turnId)) return;
    const turn = state.turns.find((candidate) => candidate.id === turnId);
    if (!turn?.toolProposal) return;
    committingToolIds.current.add(turnId);
    dispatch({ type: 'busy', busy: true });
    dispatch({ type: 'update', id: turnId, patch: { status: 'querying', toolResult: undefined } });
    try {
    const result = await commitToolProposal(
      turn.toolProposal.name,
      turn.toolProposal.values,
      { userId },
    );
      dispatch({
        type: 'update',
        id: turnId,
        patch: {
          status: 'idle',
          ...(result.ok ? { toolProposal: undefined } : {}),
          toolResult: {
            ok: result.ok,
            message: result.ok ? t('ai.tool_saved') : t('ai.tool_failed'),
          },
        },
      });
    } finally {
      committingToolIds.current.delete(turnId);
      dispatch({ type: 'busy', busy: false });
    }
  }, [state.turns, userId]);

  const cancelToolProposal = useCallback((turnId: string) => {
    dispatch({
      type: 'update',
      id: turnId,
      patch: {
        toolProposal: undefined,
        toolResult: { ok: false, message: t('ai.tool_cancelled') },
      },
    });
  }, []);

  const reset = useCallback(() => {
    abortInFlight();
    dispatch({ type: 'reset' });
    dispatch({ type: 'busy', busy: false });
  }, [abortInFlight]);

  useEffect(() => {
    let live = true;
    // Resolved once, for the screen-level indicator; a failure leaves it null so
    // no badge is shown rather than a wrong one.
    void getActiveEngine()
      .then((resolved) => {
        if (live) setEngine(resolved);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);

  useEffect(() => () => abortInFlight(), [abortInFlight]);

  return { conversation: state, ask, refine, reset, confirmToolProposal, cancelToolProposal, busy: state.busy, engine };
}
