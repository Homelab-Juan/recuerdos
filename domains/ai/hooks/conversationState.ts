/**
 * Conversation state — the shape of a chat, and the only place it changes.
 *
 * Split from the turn pipeline on purpose: this module has no runtime imports at
 * all, so the conversation can be replayed, asserted and persisted without a
 * database, a provider or a renderer. `useAssistant` re-exports every name from
 * here, so the public path (`@/domains/ai/hooks/useAssistant`) is unchanged for
 * the screens and tests that already import from it.
 */
import type { ViewSpec } from '@/lib/ai/v2/viewSpec';

import type { Suggestion } from '@/domains/ai/assistant/suggestions';
import type { EngineKind } from '@/domains/ai/settings/modelRegistry';

export type TurnStatus = 'idle' | 'planning' | 'querying' | 'rendering' | 'refining' | 'error';

/**
 * What a turn turned out to be: `coaching` is prose, `data` is a view, `mixed` is
 * both. A turn starts optimistic as `coaching` and is corrected once routing has
 * decided, so nothing has to guess a kind before the facts are in.
 */
export type TurnKind = 'coaching' | 'data' | 'mixed';

/** Snapshot of the engine that actually produced this turn. */
export type TurnEngine = {
  kind: EngineKind;
  id: string;
  label: string;
  /** Set when the selected engine could not run and this one answered instead. */
  substitutedFor?: string;
  /** Why this engine is unavailable, when it is. */
  reason?: string;
};

export type ChatTurn = {
  id: string;
  question: string;
  /**
   * Assistant prose for the *data* half of the turn, composed from the spec
   * without inference. On a coaching-only turn it carries the coach's reply, so a
   * compact surface that renders `answer` still shows the coaching.
   */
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

  // ── Added by the coaching layer. All optional, so older turns still render. ──

  /** Coach prose. Rendered prominently; `answer` mirrors it on a coaching turn. */
  reply?: string;
  /** Profile facts the reply actually cited, for the supporting-detail line. */
  replyFacts?: string[];
  /** The planner intent that produced the view, or the conversational intent. */
  intent?: string;
  /** How the turn resolved: a coach reply, a view, or both. */
  kind?: TurnKind;
  /** Which engine answered. Absent only on a turn that never resolved. */
  engine?: TurnEngine;
  /** Present when the turn was read against the conversation before planning. */
  followUp?: { transforms: string[]; sqlTransforms: string[]; reusedSql: boolean } | null;
  /** Follow-up chips derived from what this turn could actually be asked next. */
  suggestions?: Suggestion[];
  /** A repository-backed action waiting for an explicit user confirmation. */
  toolProposal?: {
    name: string;
    kind: 'transaction' | 'workout';
    values: Record<string, unknown>;
  };
  toolResult?: { ok: boolean; message: string };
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

export function nextTurnId(): string {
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
