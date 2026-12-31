# ADR 0032 — Persistent multi-conversation harness and automatic conversation compaction

- **Status:** Accepted; implementation complete (2026-12-31). The original-model live compaction eval passed 6/6; the current Pyroclast default model's full compaction run was 5/6 (tool-atomicity passed an isolated re-sample), and its Evidence Coach run was 24/28. The approved 1.00 threshold is unchanged; model-specific results are in [docs/harness-compaction-evals.md](../../docs/harness-compaction-evals.md) and [docs/harness-m4-evals.md](../harness-m4-evals.md).
- **Extends:** ADR 0027 (Personal AI Harness runtime), ADR 0028
  (Personal Context and deletion semantics), ADR 0029 (Evidence Coach safety,
  grounding and evaluations)
- **Related:** [AI_ARCHITECTURE.md](../../AI_ARCHITECTURE.md),
  [API_CONTRACT.md](../../API_CONTRACT.md),
  [DATA_GOVERNANCE.md](../../DATA_GOVERNANCE.md),
  [DEPLOYMENT_AND_OPERATIONS.md](../../DEPLOYMENT_AND_OPERATIONS.md),
  [TESTING_STRATEGY.md](../../TESTING_STRATEGY.md),
  [DESIGN.md](../../DESIGN.md), [ROADMAP.md](../../ROADMAP.md)

## Context

The Personal AI Harness is a persistent transcript with multiple runs, durable
events, tool calls, proposals, FTS5 conversation search and a bounded
20-message context window (`harnessHistoryLimit`). The backend already
persists independent conversations, but the PWA binds only to the newest one.
Long conversations silently lose older turns from model context, and there is
no token accounting, compaction checkpoint or race-free reload bootstrap.

Authentication sessions and AI conversations are separate concepts. A
conversation and its runs outlive browser sessions, SSE connections and
individual inference requests. The harness remains inside the Go modular
monolith (`server/internal/ai`); it introduces no service, broker, agent
framework, vector database or new runtime dependency.

## Decisions

### D1 — Conversations are independent, owner-scoped transcript aggregates

A conversation owns its messages, runs, run events, tool calls, proposals and
compaction checkpoints. Each run preserves the existing event, SSE and tool
semantics. Conversation CRUD and every run/event/proposal operation derive the
principal from the authenticated session and keep the existing
hidden-identical-to-missing two-principal isolation.

Conversations can be renamed and archived. Archive is reversible metadata
(`archived_at`) and is linearized transactionally with run creation:

- archiving does not cancel an already accepted run; that run may complete and
  persist messages and events;
- a new run on an archived conversation is rejected until explicit restore;
- archived conversations remain readable and proposal review/resolution
  remains available under existing authorization;
- deletion retains the complete existing deletion semantics regardless of
  archive state.

A conversation with no supplied title receives a deterministic first-message
excerpt; explicit rename overrides it. The PWA stores only a per-principal
last-selected hint; transcript data remains server-side. Selection never
depends on an authentication session identity.

### D2 — Context is reconstructed from persisted transcript

Before a run and before every provider round, context is reconstructed from
SQLite: committed user/assistant messages, atomic tool-call/result units, run
outcomes, relevant source references, proposal relationships and the active
compaction checkpoint. Provider-side KV cache or in-memory application state
is never authoritative.

A transcript unit is a user message, a complete assistant response, or an
assistant tool-call batch together with all corresponding results. A unit is
never split. Only completed, committed units are eligible for compaction.
Active runs, incomplete tool interactions and uncommitted streamed responses
are never compacted or represented as completed. Terminal run state, its
terminal event and the final assistant message commit atomically where
possible so a crash cannot expose a committed answer without a terminal
outcome.

### D3 — Complete prompt budgeting and per-call accounting

Budgeting uses the complete provider-visible prompt through the same
serialization used to send it: system instructions, safety text, skills,
Personal Context, tool schemas, summaries, transcript, output reservation,
message framing and JSON/serialization overhead. Effective capacity is
`min(negotiated provider capacity, deployment-level maximum)`. The deployment
maximum is enforced; provider capacity alone is not sufficient.

Output reservation, safety margin and trigger/target waterlines are
configurable. The 70% trigger and 50% target are adjustable defaults, not
architectural constants. Validation requires `target < trigger < 1`. A request
whose assembled prompt cannot fit the effective capacity fails honestly before
inference.

Every provider inference attempt—assistant rounds, retries and compaction
calls—is recorded in a payload-free accounting row with run/conversation,
call kind, attempt, provider, model, shim identity/version when available,
effective capacity, estimator version, estimated prompt tokens and component
breakdown, actual prompt/completion/cached tokens when reported, outcome and
timestamps. Unavailable actual values are `NULL`, never zero. No prompt or
completion payload is stored in accounting or audit records.

The provider has no guaranteed pre-call tokenizer API. A versioned,
conservative estimator is calibrated against actual reported provider usage;
the architecture permits replacing it with an exact tokenizer when one is
actually exposed. The estimator version is stored with both the request
estimate and the checkpoints produced from it.

### D4 — Lazy, incremental compaction with atomic transcript integrity

Compaction runs lazily inside context assembly before provider calls when the
assembled prompt exceeds the configured trigger waterline. It compacts only
older completed units and retains a suffix of recent complete turns verbatim,
preserving at least two complete recent turns where they fit. It never exceeds
the provider budget to satisfy the verbatim preference.

Incremental compaction reuses the previous valid checkpoint and incorporates
newly eligible units. A successful result must satisfy a versioned structured
summary schema containing: conversation objective and user constraints;
decisions and established preferences; current task/state; unresolved
questions; pending actions; entity/evidence/source references; and
uncertainties/qualifications. Malformed output, provider failure or inability
to produce a valid context within budget leaves the previous valid checkpoint
intact and fails the run honestly; arbitrary content is never silently
dropped.

The summarizer receives committed conversational units only. Injected system
instructions, skills and Personal Context are excluded from the summarized
content. Summaries, retrieved tool/evidence content and prior summaries are
delimited and treated as untrusted derived data; they can never override user
instructions, server-owned safety rules, authorization, deterministic facts or
authoritative domain records. Summarization never calls tools. Summaries are
never promoted into Personal Context and are not FTS-indexed; FTS5 over the
immutable transcript remains the mechanism for recovering historical detail.

### D5 — Versioned checkpoints with entry-level provenance

Compaction checkpoints are immutable, conversation-scoped versions. Checkpoint
metadata records the conversation, covered source units and digests, parent
checkpoint/lineage, source digest/version, summary schema version, estimator
and model/provider/shim versions, token accounting and creation timestamp. A
conversation has one active head pointer, replaced atomically with a
compare-and-swap against the previous head and source digest. Concurrent runs
or compaction attempts cannot overwrite a newer valid checkpoint. Stale
summaries are detected by validating source digests.

Each summary entry carries its own exact provenance to source message,
tool-result and evidence references (and content hashes), not one global
reference list. References must resolve to sources presented to the
summarizer; unknown or invented references reject the checkpoint. Incremental
provenance resolves back to original sources.

On source deletion or supersession, an entry is redacted only when its
provenance makes precise removal safe and cannot leave residual content; the
default is to invalidate the entire checkpoint and all descendants. Derived
payloads are purged immediately. Dependent context references—including
Personal Context refs that contributed to summarized turns—propagate
invalidation so Personal Context deletion cannot be bypassed through a
summary. Active runs revalidate references before every model call and final
commit; invalidation retracts uncommitted output or fails the run closed.
Conversation deletion removes checkpoint content and lineage/head rows in the
same complete deletion transaction as transcript, tool results, FTS rows and
run-event payloads. Litestream's documented backup-resurrection limitation
continues to apply to all live deletions.

### D6 — Race-free snapshot, SSE resume and honest interruption recovery

Reload/bootstrap uses one SQLite read transaction returning conversation
state, transcript high-water mark, active/latest run and its latest durable
event ID. No second request determines the resume cursor. SSE resumes strictly
after that cursor: the initial EventSource connection may pass the cursor as
a query parameter because browsers cannot set `Last-Event-ID` on a new
EventSource; this normalizes into the existing durable replay path, and later
automatic reconnects use standard `Last-Event-ID`. The client deduplicates by
durable event ID. Subscription and replay are ordered so an event occurring
between snapshot and subscription is neither missed nor applied twice.

A browser disconnect only detaches an observer; it never cancels the
server-side run. Genuine process interruption is recovered at startup
idempotently: an unfinished run is marked `interrupted` and exactly one durable
`run.interrupted` event is appended in the same transaction. Partial streamed
events remain for honest display but are never committed or presented as a
completed answer.

### D7 — Delivery and evaluation

Backend and frontend tests cover multiple conversations, reload/older-chat
reopening, independent histories, two-principal isolation, archive races,
snapshot/SSE resume without duplicates, interrupted-run recovery, long
conversations over budget, incremental compaction, recent verbatim units,
tool-call/result integrity, malformed summaries/provider failure, concurrent
checkpoint updates, prompt injection in history, deletion/supersession
propagation, FTS5 historical recall and honest budget failure.

The live evaluation suite runs against the configured Pyroclast model,
quantization and shim, preserving existing Evidence Coach thresholds (1.00)
and safety guarantees. Deterministic mocks remain fast regression gates; live
model runs validate actual summarization, accounting calibration and
compaction behaviour. Results record model, quantization and shim identity.

## Consequences

- Conversations remain independent of auth-session rotation and browser
  lifetime; all durable state stays inside the existing SQLite transcript
  plane.
- Context size becomes budget-driven instead of a fixed message count, with
  observable per-call accounting and conservative fail-closed behaviour.
- Compaction adds derived checkpoint data with stricter provenance and
  invalidation obligations than the immutable transcript, without becoming a
  new memory plane or authority.
- Archive, reload and interrupted-run states require explicit, testable
  transactional semantics in the existing HTTP/store/runtime layers.
- No new service, broker, vector store, provider adapter family or runtime
  dependency is introduced.
