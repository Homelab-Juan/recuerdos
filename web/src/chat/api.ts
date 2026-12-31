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
  /** Archive is reversible metadata (ADR 0032 D1): present = archived,
   *  null/absent = active. The server stamps it; the client never
   *  composes it. */
  archived_at?: string | null;
}

/** The conversation list's status filter (GET /ai/conversations?status=
 *  — the server defaults to 'active'; 'all' spans both sections). */
export type AiConversationStatus = 'active' | 'archived' | 'all';

/** Tool+label citation (labels only, never payloads — AiCitation). */
export interface AiCitation {
  tool: string;
  labels?: string[];
}

export type AiMessageRole = 'user' | 'assistant' | 'tool';

/** One assistant message's grounding record (ADR 0029 D4; the
 *  ai_messages.grounding column). null/absent = the answer makes no
 *  evidence claim — an uncited answer carries no record, never a
 *  silent "verified". */
export interface AiMessageGrounding {
  /** The claim IDs the answer cites (first-appearance order). */
  cited_claims: string[];
  /** 'passed' | 'failed' — the mechanical attribution verdict. */
  mechanical: string;
  /** Mechanical failures ('CLAIM-ID: reason'), when the check failed. */
  failures?: string[];
  /** The semantic verifier's outcome (the separate same-model pass). */
  semantic?: {
    /** 'verified' | 'unsupported' | 'unvalidated'. */
    status: string;
    supported?: boolean;
    strength?: string;
  };
  /** The label discipline: 'verified' only through the verifier;
   *  'cited' = attribution passed, support unconfirmed; 'ungrounded'
   *  = the mechanical check failed. */
  label: string;
}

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
  /** The M4 grounding record (assistant messages with cited claims). */
  grounding?: AiMessageGrounding | null;
  created_at: string;
}

export type AiRunStatus =
  | 'queued'
  | 'running'
  | 'cancelled'
  | 'completed'
  | 'failed'
  | 'interrupted';

/** One fired hard stop on the run record (ADR 0029 D3): the FIXED
 *  server-owned notice — never model-composed. */
export interface AiRunHardStop {
  rule_id: string;
  title: string;
  notice: string;
}

/** One fired warning on the run record: the rule's fixed title plus
 *  the server-assembled detail (contested claims / expiring memory). */
export interface AiRunWarning {
  rule_id: string;
  title: string;
  detail: string;
}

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
  /** The M4 safety plane: the run's fired hard stops + warnings and
   *  the person's acknowledgment stamp (''/absent = unacked — the
   *  write-proposal gate reads it; the ack route stamps it). */
  hard_stops?: AiRunHardStop[];
  warnings?: AiRunWarning[];
  warnings_acknowledged_at?: string;
  /** The M7 explicit trigger's record over the run's answer — absent
   *  until the review plane settles (the chat renders proposal
   *  reviews; the run review is the DTO + durable trail: recorded). */
  review?: AiReview | null;
  created_at: string;
  updated_at: string;
}

const BASE = '/api/v1/ai';

/**
 * One conversation's consistent-read bundle (ADR 0032 D6): the
 * conversation, its transcript, its proposals, its run (the latest
 * ACTIVE run, else the latest run, else null), the SSE resume cursor
 * (strictly-after basis) and the transcript high-water — ALL from one
 * read transaction, so the reload bootstrap never depends on separate
 * probes racing each other.
 */
export interface AiConversationSnapshot {
  conversation: AiConversation;
  messages: AiMessage[];
  proposals: AiProposal[];
  run: AiRun | null;
  /** The resume cursor's wire id ("<runID>:<seq>"); null = no events. */
  last_event_id?: string | null;
  /** The transcript's high-water mark (the newest committed message seq). */
  transcript_high_water?: number;
}

/** The requester's conversations (bounded, newest first). The status
 *  filter narrows the sections: 'active' (the server default),
 *  'archived' or 'all' (the client splits by archived_at). */
export async function listConversations(
  status: AiConversationStatus = 'active',
): Promise<AiConversation[]> {
  const body = await chatJSON<{ conversations: AiConversation[] }>(
    `${BASE}/conversations?status=${status}`,
  );
  return body.conversations;
}

/** One conversation (hidden ≡ missing). */
export async function getConversation(id: string): Promise<AiConversation> {
  return chatJSON(`${BASE}/conversations/${encodeURIComponent(id)}`);
}

/** One conversation's snapshot: the reload/switch bootstrap's single
 *  consistent read (ADR 0032 D6). */
export async function getConversationSnapshot(id: string): Promise<AiConversationSnapshot> {
  return chatJSON(`${BASE}/conversations/${encodeURIComponent(id)}/snapshot`);
}

/** Rename a conversation (an explicit title overrides the server's
 *  deterministic first-message excerpt — ADR 0032 D1). */
export async function renameConversation(id: string, title: string): Promise<AiConversation> {
  return chatJSON(`${BASE}/conversations/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    ...jsonBody({ title }),
  });
}

/** Archive (true) or restore (false) a conversation — reversible
 *  metadata; the PATCH answer is the updated conversation. */
export async function setConversationArchived(
  id: string,
  archived: boolean,
): Promise<AiConversation> {
  return chatJSON(`${BASE}/conversations/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    ...jsonBody({ archived }),
  });
}

/**
 * The run-event SSE URL. The INITIAL subscribe may carry the snapshot's
 * resume cursor as ?after= (browsers cannot set Last-Event-ID on a new
 * EventSource); automatic reconnects then use the standard
 * Last-Event-ID header. Strictly-after: the server replays everything
 * AFTER the cursor, so an event between snapshot and subscription is
 * neither missed nor applied twice (ADR 0032 D6).
 */
export function runEventsUrl(runId: string, after?: string | null): string {
  const base = `${BASE}/runs/${encodeURIComponent(runId)}/events`;
  const cursor = after?.trim();
  return cursor === undefined || cursor === '' ? base : `${base}?after=${encodeURIComponent(cursor)}`;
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

/**
 * The M4 acknowledgment gate (ADR 0029 D3): payload-free POST, no
 * Idempotency-Key — idempotent BY STATE (a run without warnings, or
 * one already acknowledged, returns unchanged). The response is the
 * updated run: the client reads the stamped warnings_acknowledged_at
 * from it, and the write-proposal gate reads the same server state.
 */
export async function acknowledgeWarnings(id: string): Promise<AiRun> {
  return chatJSON(`${BASE}/runs/${encodeURIComponent(id)}/acknowledge-warnings`, {
    method: 'POST',
    ...jsonBody({}),
  });
}

/** Cancel a queued or running run (idempotent terminal state). */
export async function cancelRun(id: string): Promise<AiRun> {
  return chatJSON(`${BASE}/runs/${encodeURIComponent(id)}/cancel`, {
    method: 'POST',
    ...jsonBody({}),
  });
}

/**
 * The M7 explicit answer-review trigger (ADR 0027 D6): payload-free
 * POST, no Idempotency-Key — the target IS the key. 202 {queued: true}
 * delegates the review (the record was absent or failed — the honest
 * retry); 200 {queued: false, review} replays an ok record. The review
 * arrives as a background result on the run DTO (getRun); the run
 * never blocks on it.
 */
export async function requestRunReview(
  id: string,
): Promise<{ review: AiReview | null; queued: boolean }> {
  return chatJSON(`${BASE}/runs/${encodeURIComponent(id)}/review`, {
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

/** One concern flag of a background review record (M7, ADR 0027 D6). */
export interface AiReviewFlag {
  kind: string;
  note?: string;
}

/** One background review record (M7): the reviewer's strict-schema
 *  verdict over a pending write proposal (the automatic second
 *  opinion) or a completed run's answer (the explicit trigger). DATA,
 *  NEVER AUTHORITY — the record informs the person's decision at the
 *  existing doors; it never approves, rejects or mutates. A failed
 *  review is a record (state=failed), never a silent pass; absent ≡
 *  not yet reviewed (no line, the honest empty state). */
export interface AiReview {
  id: string;
  target_kind: 'proposal' | 'run';
  target_id: string;
  state: 'ok' | 'failed';
  /** supports | concerns | unclear — absent when failed. */
  verdict?: string;
  flags?: AiReviewFlag[];
  note?: string;
  provider_class?: string;
  model_id?: string;
  /** target_missing | provider | malformed_verdict | queue_timeout. */
  failure_class?: string;
  created_at: string;
  updated_at: string;
}

export interface AiProposal {
  id: string;
  run_id: string;
  conversation_id: string;
  status: AiProposalStatus;
  changes: AiProposalChange[];
  /** Keyed by change id. */
  outcomes: Record<string, AiProposalOutcome>;
  /** The M7 background second opinion — absent until the review plane
   *  settles. The card still asks: the review informs, the person
   *  decides. */
  review?: AiReview | null;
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

// --- M3 memory (openapi.yaml AiMemory*; ADR 0028) ---
//
// The memory plane's wire types are SNAKE_CASE like the rest of the
// harness resources; the client shape (camelCase) lives in memory.ts
// (toMemoryItem) so the components never touch wire fields directly.

export type AiMemoryKind =
  | 'profile'
  | 'preference'
  | 'fact'
  | 'goal'
  | 'rule'
  | 'constraint'
  | 'habit';

export type AiMemoryStatus = 'pending' | 'live' | 'rejected' | 'superseded' | 'deleted';

/** Immutable per revision; the backend stamps it, the model never
 *  supplies it (approval flips it via a NEW revision only). */
export type AiMemoryOrigin = 'user_declared' | 'ai_inferred';

/** Inferred items only — a provisional discrete ordinal; user-declared
 *  items are asserted, never confidence-scored. */
export type AiMemoryConfidence = 'low' | 'medium' | 'high';

/** Server-derived: private is the default; shared carries household
 *  membership with attribution. */
export type AiMemoryVisibility = 'private' | 'shared';

export interface AiMemory {
  id: string;
  topic_key: string;
  kind: AiMemoryKind;
  status: AiMemoryStatus;
  revision: number;
  origin: AiMemoryOrigin;
  confidence?: AiMemoryConfidence;
  visibility: AiMemoryVisibility;
  statement: string;
  details?: Record<string, unknown>;
  domain_scope: string;
  entity_refs?: string[];
  valid_from?: string;
  valid_until?: string;
  supersedes?: string;
  superseded_by?: string;
  /** user = the direct declaration path; conversation = a run's
   *  capture_memory proposal. */
  source_kind: 'user' | 'conversation';
  source_run_id?: string;
  source_conversation_id?: string;
  source_message_id?: string;
  source_tool?: string;
  owner_user_id: string;
  /** Attribution for shared items (never private metadata). */
  owner_name?: string;
  /** A second live row on the same topic — surfaced for review, never
   *  silently resolved. */
  conflicting: boolean;
  recorded_at: string;
  updated_at: string;
  deleted_at?: string;
}

/** The direct declaration's wire shape (the revise path shares it; an
 *  omitted topic_key carries over from the revised row). */
export interface AiMemoryWriteRequest {
  topic_key?: string;
  kind: AiMemoryKind;
  statement: string;
  details?: Record<string, unknown>;
  domain_scope?: string;
  entity_refs?: string[];
  valid_from?: string;
  valid_until?: string;
  visibility?: AiMemoryVisibility;
  confidence?: AiMemoryConfidence;
}

/** The reviewable memory: the requester's own pending/live items plus
 *  other members' SHARED live items (attribution). The server's order
 *  is the contract (pending first, recorded_at DESC, id ASC) — the
 *  client splits it, never re-sorts it (memory.ts). */
export async function listMemory(): Promise<AiMemory[]> {
  const body = await chatJSON<{ memory: AiMemory[] }>(`${BASE}/memory`);
  return body.memory;
}

/** One memory item (hidden ≡ missing; superseded/deleted excluded). */
export async function getMemory(id: string): Promise<AiMemory> {
  return chatJSON(`${BASE}/memory/${encodeURIComponent(id)}`);
}

/** Declare one memory item directly: it lands live + asserted
 *  (user_declared), private unless declared shared. No Idempotency-Key
 *  (the createConversation precedent). */
export async function createMemory(req: AiMemoryWriteRequest): Promise<AiMemory> {
  return chatJSON(`${BASE}/memory`, { method: 'POST', ...jsonBody(req) });
}

/** Approve a pending memory (the §1.9 approval surface): a NEW
 *  user_declared LIVE revision — origin flips via a new revision only.
 *  FRESH Idempotency-Key per click. */
export async function approveMemory(id: string, idempotencyKey: string): Promise<AiMemory> {
  return chatJSON(`${BASE}/memory/${encodeURIComponent(id)}/approve`, {
    method: 'POST',
    ...jsonBody({}, { 'Idempotency-Key': idempotencyKey }),
  });
}

/** Reject a memory (terminal, over pending or live). FRESH
 *  Idempotency-Key per click. */
export async function rejectMemory(id: string, idempotencyKey: string): Promise<AiMemory> {
  return chatJSON(`${BASE}/memory/${encodeURIComponent(id)}/reject`, {
    method: 'POST',
    ...jsonBody({}, { 'Idempotency-Key': idempotencyKey }),
  });
}

/** The owner's edit: an immutable new revision; the old one is
 *  immediately excluded. FRESH Idempotency-Key per click. */
export async function reviseMemory(
  id: string,
  req: AiMemoryWriteRequest,
  idempotencyKey: string,
): Promise<AiMemory> {
  return chatJSON(`${BASE}/memory/${encodeURIComponent(id)}/revise`, {
    method: 'POST',
    ...jsonBody(req, { 'Idempotency-Key': idempotencyKey }),
  });
}

/** Delete one memory item (the deletion table's memory row): live
 *  state immediately, backup history until retention expires. The
 *  conversation is untouched. FRESH Idempotency-Key per click. */
export async function deleteMemory(id: string, idempotencyKey: string): Promise<AiMemory> {
  const url = `${BASE}/memory/${encodeURIComponent(id)}`;
  return chatJSON<AiMemory>(url, {
    method: 'DELETE',
    headers: { 'Idempotency-Key': idempotencyKey },
  });
}

/** Delete one conversation (the deletion table's conversation row):
 *  the tombstone + payload purges + sole-origin pending proposal
 *  discard + memory provenance detach — the user-confirmed memory
 *  survives. No Idempotency-Key (the createConversation precedent). */
export async function deleteConversation(id: string): Promise<{ deleted: boolean }> {
  return chatJSON(`${BASE}/conversations/${encodeURIComponent(id)}`, { method: 'DELETE' });
}
