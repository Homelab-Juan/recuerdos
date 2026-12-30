/**
 * Chat API client (M1b, ADR 0027 M1a's HTTP surface). Mirrors the
 * openapi.yaml Ai* schemas — note these resources emit SNAKE_CASE JSON
 * tags (verified against the Go structs in server/internal/ai/harness.go:
 * created_at, conversation_id, source_refs, user_message_id,
 * failure_class, last_seq …), unlike the camelCase finance/auth schemas.
 *
 * Server-authoritative by design (DESIGN §5.1 "no offline chat
 * claims"): no TanStack DB, no outbox — authedFetch carries the session
 * cookie + in-memory CSRF, and every list/detail response is the
 * transcript truth. Mutations carry Idempotency-Key where the contract
 * requires it (run starts; API_CONTRACT §1.5).
 */
import { ApiError, authedFetch } from '../auth/client';
import { chatErrorKind, type ChatErrorKind } from './runtime';

export class ChatApiError extends ApiError {
  readonly kind: ChatErrorKind;
  constructor(status: number, code: string, message: string) {
    super(status, code, message);
    this.name = 'ChatApiError';
    this.kind = chatErrorKind(status, code);
  }
}

async function readChatError(res: Response): Promise<ChatApiError> {
  let code = 'internal_error';
  let message = `request failed (HTTP ${res.status})`;
  try {
    const body = (await res.json()) as { code?: unknown; message?: unknown };
    if (typeof body.code === 'string') code = body.code;
    if (typeof body.message === 'string') message = body.message;
  } catch {
    /* keep defaults */
  }
  return new ChatApiError(res.status, code, message);
}

async function chatJSON<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await authedFetch(path, init);
  if (res.status === 401) {
    throw new ChatApiError(401, 'unauthenticated', 'authentication required');
  }
  if (!res.ok) throw await readChatError(res);
  return (await res.json()) as T;
}

function jsonBody(v: unknown, extraHeaders?: Record<string, string>): RequestInit {
  return {
    headers: { 'Content-Type': 'application/json', ...extraHeaders },
    body: JSON.stringify(v),
  };
}

// --- wire types (openapi.yaml components.schemas.Ai*) ---

export interface AiConversation {
  id: string;
  title?: string;
  created_at: string;
  updated_at: string;
}

/** Tool+label citation (labels only, never payloads — AiCitation). */
export interface AiCitation {
  tool: string;
  labels?: string[];
}

export type AiMessageRole = 'user' | 'assistant' | 'tool';

export interface AiMessage {
  id: string;
  conversation_id: string;
  /** Monotonic within the conversation. */
  seq: number;
  role: AiMessageRole;
  content: string;
  source_refs?: AiCitation[];
  redacted: boolean;
  /** Set when a cited source moved (DOMAIN_MODEL §5.3). */
  invalidated_at?: string | null;
  created_at: string;
}

export type AiRunStatus =
  | 'queued'
  | 'running'
  | 'cancelled'
  | 'completed'
  | 'failed'
  | 'interrupted';

export interface AiRun {
  id: string;
  conversation_id: string;
  user_message_id: string;
  status: AiRunStatus;
  /** Server-stamped at admission (never caller-supplied). */
  provider_class?: string;
  model_id?: string;
  started_at?: string;
  finished_at?: string;
  /** provider_timeout | provider_unreachable | provider_bad_response | queue_timeout | round_cap | retracted | storage */
  failure_class?: string;
  failure_detail?: string;
  /** The run's last durable event seq — the SSE watermark basis. */
  last_seq: number;
  created_at: string;
  updated_at: string;
}

const BASE = '/api/v1/ai';

/** The requester's conversations (bounded, newest first). */
export async function listConversations(): Promise<AiConversation[]> {
  const body = await chatJSON<{ conversations: AiConversation[] }>(`${BASE}/conversations`);
  return body.conversations;
}

/** One conversation (hidden ≡ missing). */
export async function getConversation(id: string): Promise<AiConversation> {
  return chatJSON(`${BASE}/conversations/${encodeURIComponent(id)}`);
}

/** A conversation's live transcript in seq order. */
export async function listMessages(conversationId: string): Promise<AiMessage[]> {
  const body = await chatJSON<{ messages: AiMessage[] }>(
    `${BASE}/conversations/${encodeURIComponent(conversationId)}/messages`,
  );
  return body.messages;
}

/** Create one private conversation (the title is optional and bounded). */
export async function createConversation(title?: string): Promise<AiConversation> {
  return chatJSON(`${BASE}/conversations`, {
    method: 'POST',
    ...jsonBody(title ? { title } : {}),
  });
}

/**
 * Start one run (idempotent): appends the user message and admits the
 * run to the bounded-FIFO runtime. The same key with the same content
 * replays the original run; a busy conversation answers 409
 * conversation_busy.
 */
export async function startRun(
  conversationId: string,
  content: string,
  idempotencyKey: string,
): Promise<AiRun> {
  return chatJSON(`${BASE}/conversations/${encodeURIComponent(conversationId)}/runs`, {
    method: 'POST',
    ...jsonBody({ content }, { 'Idempotency-Key': idempotencyKey }),
  });
}

/** One run's durable state (hidden ≡ missing). */
export async function getRun(id: string): Promise<AiRun> {
  return chatJSON(`${BASE}/runs/${encodeURIComponent(id)}`);
}

/** Cancel a queued or running run (idempotent terminal state). */
export async function cancelRun(id: string): Promise<AiRun> {
  return chatJSON(`${BASE}/runs/${encodeURIComponent(id)}/cancel`, {
    method: 'POST',
    ...jsonBody({}),
  });
}

/**
 * Map any send/load failure onto its honest UI shape: a ChatApiError/
 * ApiError keeps its mapped kind + the server's message; anything else
 * (a fetch network failure) is *unavailable* — never queued durability.
 */
export function chatErrorFrom(unknown: unknown): { kind: ChatErrorKind; message: string } {
  if (unknown instanceof ApiError) {
    return { kind: chatErrorKind(unknown.status, unknown.code), message: unknown.message };
  }
  return { kind: 'unavailable', message: 'the server could not be reached' };
}

// --- M1c proposals (openapi.yaml AiProposal*; ADR 0027 D6) ---

/**
 * One proposed write call. NOTE the camelCase fields: the change rides
 * the shared ProposedTool shape (the coach's card line — openapi.yaml
 * AiProposalChange), while the proposal's own fields are snake_case.
 */
export interface AiProposalChange {
  id: string;
  tool: string;
  args?: Record<string, unknown>;
  idempotencyKey?: string;
  description?: string;
}

export type AiProposalOutcomeKind = 'pending' | 'applied' | 'conflict' | 'rejected';

export interface AiProposalOutcome {
  outcome: AiProposalOutcomeKind;
  /** The write's own honest text when it stopped the resolve — never a
   *  generic label. */
  message?: string;
}

export type AiProposalStatus = 'pending' | 'stale' | 'resolved';

export interface AiProposal {
  id: string;
  run_id: string;
  conversation_id: string;
  status: AiProposalStatus;
  changes: AiProposalChange[];
  /** Keyed by change id. */
  outcomes: Record<string, AiProposalOutcome>;
  created_at: string;
  decided_at?: string | null;
}

/** The early stop on the resolve path: the write that stopped the
 *  settle and the honest message it carried. */
export interface AiProposalStop {
  tool: string;
  message: string;
}

export interface AiResolveProposalResponse {
  proposal: AiProposal;
  stop?: AiProposalStop;
}

/** The conversation's write proposals, newest first (session-only read —
 *  the chat loads them on panel open and after each terminal run). */
export async function listProposals(conversationId: string): Promise<AiProposal[]> {
  const body = await chatJSON<{ proposals: AiProposal[] }>(
    `${BASE}/conversations/${encodeURIComponent(conversationId)}/proposals`,
  );
  return body.proposals;
}

/**
 * Settle one proposal's decision: accepted changes execute in order
 * with their idempotency keys injected, rejected ones settle
 * terminally. The caller supplies a FRESH Idempotency-Key per decision
 * (the server replays same-key + same-payload once).
 */
export async function resolveProposal(
  proposalId: string,
  accepted: string[],
  rejected: string[],
  idempotencyKey: string,
): Promise<AiResolveProposalResponse> {
  return chatJSON(`${BASE}/proposals/${encodeURIComponent(proposalId)}/resolve`, {
    method: 'POST',
    ...jsonBody({ accepted, rejected }, { 'Idempotency-Key': idempotencyKey }),
  });
}
