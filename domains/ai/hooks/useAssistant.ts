/**
 * Assistant conversation state.
 *
 * The turn is: plan → (optionally) model → run guarded SQL → build spec →
 * render. The model is a *refinement* layer, never the only path, so this hook
 * produces a useful answer with no model installed at all.
 *
 * Kept as a reducer so the conversation is a plain value that can be persisted,
 * replayed in a test, or replayed against a different provider.
 */
import { useAuthState } from '@/lib/auth';
import type { UserId } from '@/lib/types/branded';
import type { ViewSpec } from '@/lib/ai/v2/viewSpec';
import { useCallback, useEffect, useReducer, useRef } from 'react';

import { runAssistantQuery, type QueryOutcome } from '@/lib/ai/v2/sql/execute';
import {
  genericSpecBuilder,
  planDeterministically,
  type PlanContext,
} from '@/lib/ai/v2/planner/deterministic';
import { getInferenceProvider, type InferenceProvider } from '@/lib/ai/v2/providers';

export type TurnStatus = 'idle' | 'planning' | 'querying' | 'rendering' | 'refining' | 'error';

export type ChatTurn = {
  id: string;
  question: string;
  /** Assistant prose answer. Always present, even without a model. */
  answer: string;
  spec?: ViewSpec;
  status: TurnStatus;
  error?: string;
  /** The SQL that produced the view, for the provenance disclosure. */
  sql?: string;
  durationMs?: number;
  /** How the view was produced, shown as a small badge. */
  source: 'rules' | 'model' | 'refined';
  /** Refinement instructions queued against this turn. */
  refinements: string[];
};

export type Conversation = {
  turns: ChatTurn[];
  busy: boolean;
  providerLabel: string;
};

export type ConversationAction =
  | { type: 'reset' }
  | { type: 'provider'; label: string }
  | { type: 'ask'; turn: ChatTurn }
  | { type: 'update'; id: string; patch: Partial<ChatTurn> }
  | { type: 'busy'; busy: boolean };

export const initialConversation: Conversation = {
  turns: [],
  busy: false,
  providerLabel: 'rules',
};

let turnCounter = 0;
function nextTurnId(): string {
  turnCounter += 1;
  return `turn-${Date.now().toString(36)}-${turnCounter}`;
}

export function conversationReducer(
  state: Conversation,
  action: ConversationAction,
): Conversation {
  switch (action.type) {
    case 'reset':
      return { ...initialConversation, providerLabel: state.providerLabel };

    case 'provider':
      return { ...state, providerLabel: action.label };

    case 'busy':
      return { ...state, busy: action.busy };

    case 'ask':
      return { ...state, turns: [...state.turns, action.turn], busy: true };

    case 'update':
      return {
        ...state,
        turns: state.turns.map((turn) =>
          turn.id === action.id ? { ...turn, ...action.patch } : turn,
        ),
      };

    default:
      return state;
  }
}

// ── Answer prose ──────────────────────────────────────────────────────────────

/**
 * Compose the assistant's prose from the spec. This is what the user reads
 * first, and it is generated without inference so it is consistent and fast.
 */
function proseFromSpec(spec: ViewSpec): string {
  if (spec.summary) return spec.summary;
  return spec.title;
}

// ── Turn execution ────────────────────────────────────────────────────────────

export type AskOptions = {
  userId: UserId;
  now?: Date;
  locale?: string;
  /** Optional provider override; defaults to the active platform provider. */
  provider?: InferenceProvider;
  signal?: AbortSignal;
};

export type AskCallbacks = {
  dispatch: (action: ConversationAction) => void;
};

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
  };
  dispatch({ type: 'ask', turn });

  const now = options.now ?? new Date();
  const ctx: PlanContext = {
    userId: String(options.userId),
    now,
    locale: options.locale ?? 'es-ES',
    question,
  };

  const startedAt = Date.now();
  const planned = planDeterministically(question, ctx);

  if (planned.kind === 'no_match') {
    // Nothing recognised. The model gets a chance to synthesise a query; if it
    // is unavailable we say so plainly instead of inventing an answer.
    dispatch({
      type: 'update',
      id: turn.id,
      patch: {
        status: 'refining',
        source: 'model',
      },
    });

    const provider = options.provider ?? (await getInferenceProvider());
    const generated = await provider.generateQuery(question, ctx).catch(() => null);

    if (!generated) {
      dispatch({
        type: 'update',
        id: turn.id,
        patch: {
          status: 'error',
          error:
            "I couldn't match that to anything I know how to read yet. Try “how much did I spend this week” or “show my workouts”.",
          durationMs: Date.now() - startedAt,
        },
      });
      return turn;
    }

    dispatch({ type: 'update', id: turn.id, patch: { status: 'querying' } });
    const outcome = await runAssistantQuery(generated.sql, options.userId, {
      signal: options.signal,
    });
    dispatch({ type: 'update', id: turn.id, patch: { status: 'rendering' } });
    return finishTurn(
      turn,
      outcome,
      (rows, buildCtx) => genericSpecBuilder(rows, buildCtx, question),
      provider.label,
      { dispatch },
      startedAt,
      ctx,
    );
  }

  const { plan } = planned;
  dispatch({ type: 'update', id: turn.id, patch: { status: 'querying' } });

  const outcome = await runAssistantQuery(plan.query.sql, options.userId, {
    signal: options.signal,
  });

  if (!outcome.ok) {
    dispatch({
      type: 'update',
      id: turn.id,
      patch: {
        status: 'error',
        error: outcome.message,
        durationMs: Date.now() - startedAt,
      },
    });
    return turn;
  }

  dispatch({ type: 'update', id: turn.id, patch: { status: 'rendering' } });
  return finishTurn(turn, outcome, plan.query.buildSpec, 'rules', { dispatch }, startedAt, ctx);
}

function finishTurn(
  turn: ChatTurn,
  outcome: QueryOutcome,
  buildSpec: ((rows: import('@/lib/ai/v2/sql/execute').QueryResultRow[], ctx: PlanContext) => ViewSpec) | null,
  providerLabel: string,
  { dispatch }: AskCallbacks,
  startedAt: number,
  ctx: PlanContext,
): ChatTurn {
  if (!outcome.ok || !buildSpec) {
    dispatch({
      type: 'update',
      id: turn.id,
      patch: {
        status: 'error',
        error: outcome.ok ? 'No view builder.' : outcome.message,
        durationMs: Date.now() - startedAt,
      },
    });
    return turn;
  }

  const spec = buildSpec(outcome.rows, ctx);
  const patch: Partial<ChatTurn> = {
    status: 'idle',
    answer: proseFromSpec(spec),
    spec,
    sql: outcome.sql,
    durationMs: Date.now() - startedAt,
    source: turn.source,
  };
  dispatch({ type: 'update', id: turn.id, patch });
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

  if (/\b(donut|donut|pie|circle|ring|d[oó]nut)\b/.test(text)) {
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
 * exposes the three actions the UI needs. All generation logic lives in the
 * pure functions above, so this stays a thin adapter.
 */
export function useAssistant() {
  const { userId } = useAuthState();
  const [state, dispatch] = useReducer(conversationReducer, initialConversation);
  const inFlight = useRef<AbortController | null>(null);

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
            error: 'Sign in to ask about your data.',
            source: 'rules',
            refinements: [],
          },
        });
        return;
      }
      abortInFlight();
      const controller = new AbortController();
      inFlight.current = controller;

      await askQuestion(question, { userId, signal: controller.signal }, { dispatch });
      if (inFlight.current === controller) inFlight.current = null;
      dispatch({ type: 'busy', busy: false });
    },
    [abortInFlight, userId],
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

  const reset = useCallback(() => {
    abortInFlight();
    dispatch({ type: 'reset' });
    dispatch({ type: 'busy', busy: false });
  }, [abortInFlight]);

  useEffect(() => () => abortInFlight(), [abortInFlight]);

  return { conversation: state, ask, refine, reset, busy: state.busy };
}
