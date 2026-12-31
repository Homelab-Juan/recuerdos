# AI architecture

- **Status:** *Accepted boundaries (ADR 0019, owner decision 2026-12-28);
  **Slices 2a + 2b implemented (2026-12-28/29)** — `server/internal/ai`
  serves `POST /api/v1/ai/ask` (+ save-as-insight), `GET /api/v1/ai/status`,
  `GET/DELETE /api/v1/ai/insights` behind the session seam, with the
  deterministic baseline + homelab LLM provider classes, the full intent
  router, the consent gate, `AiInsight` persistence (migration `00013`)
  with invalidation labelling, and the response validator with one
  bounded repair retry. No new dependency (`server/go.mod` unchanged).
  Slice 2a was live-verified against the owner's pyroclast endpoint
  (capabilities negotiated via `/health`, model auto-resolved via
  `/v1/models`, cited narration, payload-free audit). Slice 3
  implemented (health tool registry + the ADR 0020 side-by-side bundle;
  U-54 resolved). Slice 4 implemented (versioned AI plans record —
  migration `00014`, deterministic draft composition, idempotent
  confirmation, revision-guarded immutable versions, plan-linked
  feedback; the confirmation UI lives with openGym's Coach per ADR 0022
  D4). Slice 5 recorded ([ADR 0023](docs/decisions/0023-external-ai-provider-egress-programme.md)
  external-egress closure programme + [ADR 0024](docs/decisions/0024-offline-training-working-set.md)
  offline working set, both Proposed; fail-closed egress + health-scope
  gate tests landed). **All five slices implemented or recorded**; the
  remaining Open items are owner/device-gated (external provider
  selection, GM2 publishing checks, U-36 scope, Speediance reconnect).
  This document fixes the boundaries so the AI milestone cannot accidentally
  widen data access.
  **Personal AI Harness plan (2026-12-30, ADRs 0027–0029 Accepted —
  M0 complete, M1a–M7 complete):**
  [ADR 0027](docs/decisions/0027-personal-ai-harness-runtime.md) (embedded
  runtime, MCP, skills, milestones),
  [ADR 0028](docs/decisions/0028-personal-context-and-deletion-semantics.md)
  (Personal Context, deletion and Litestream limits) and
  [ADR 0029](docs/decisions/0029-evidence-coach-safety-and-evals.md)
  (Evidence Coach safety, grounding and local-model evaluations) are
  **Accepted (owner 2026-12-30)**. Implementation is tracked in ROADMAP
  Milestone 15. M0 is complete: measurements are recorded in
  [docs/harness-m0-measurement.md](docs/harness-m0-measurement.md) with
  FTS5/no-vector regression tests; owner decisions #2 (capacity) and #4
  (tool catalog) recorded 2026-12-30; M1a's backend vertical slice is
  implemented — transcript plane (migration `00018`), bounded-FIFO
  tool-loop runtime, the 15-tool read-only catalog, the
  conversations/runs + run-event SSE routes and the homelab ToolLoop
  adapter (`TestHarness*` suites green) — and the live-Pyroclast smoke
  passed (2026-12-30). M1b is complete (2026-12-30): the mobile-first
  chat UI (left chat FAB, truthful run states, no offline chat claims)
  exists and is e2e-tested. M1c is complete (2026-12-30): the five
  proposal-gated training writes are captured into proposals through
  the ADR 0026 S5b seam (models never mutate in-run), with the
  resolve/decision surface, chat proposal cards and hermetic e2e.
  M2 is complete (2026-12-30): read-only exercise library/similarity —
  the embedded catalogue's deterministic attribute-driven ranking
  (`find_similar_exercises`, the 21-tool catalog), owner-scoped
  logged-history marks and the read-feeds-write composition regression;
  ADR 0021 unchanged. M3 is complete (2026-12-30): Personal Context per
  ADR 0028 — the memory plane (migration `00020`), the run-loop
  integration and the deletion table with the M3b review UI. M4 is
  complete (2026-12-30): Skills + Evidence Coach per ADR 0029 — the
  advisory skills surface, the typed evidence KB (migration `00021`,
  `evidence.search`/`evidence.get`), the server-owned safety plane
  (migration `00022`, pre-screen before generation + payload-free ack),
  grounding (migration `00024`, mechanical + semantic verification) and
  the M4b chat UI; the eval harness ran live — 28/28, every category
  1.00 (thresholds approved — 1.00 floor in every category, owner
  2026-12-30; the coach is enabled). M5 is complete (2026-12-30): FTS5
  conversation/document search per ADR 0028 §2 — migration `00025`
  (`ai_message_fts` + `ai_evidence_fts`, backfilled, write-path sync),
  the owner-scoped in-run `conversation.search` tool (26-tool catalog;
  tool-only, recorded deviation) and the `evidence.search` FTS5
  upgrade; the eval harness re-ran on the changed catalog. The
  implemented slices above are unchanged.
  **ADR 0032 (2026-12-31, Accepted; implementation complete):**
  [ADR 0032](docs/decisions/0032-persistent-multi-conversation-and-compaction.md)
  (persistent multi-conversation harness + automatic conversation
  compaction) extends ADRs 0027–0029 WITHOUT changing the earlier
  planes: its lifecycle/accounting/budget/compaction slices are
  implemented and tracked as ROADMAP Milestone 16 (§5.1 below). The
  original-model compaction eval was 6/6; the current Pyroclast default
  model now passes compaction 6/6 and Evidence Coach 28/28 after
  evidence-payload and prompt fixes. The 1.00 threshold remains
  unchanged; the initial failing runs and final model-specific results
  are recorded in
  [docs/harness-compaction-evals.md](docs/harness-compaction-evals.md).
- **Companion ADRs:** [ADR 0019](docs/decisions/0019-ai-foundation-and-provider-classes.md)
  (**Accepted 2026-12-28**) splits U-20 so the local AI foundation
  (`DeterministicPlanner` + operator-configured homelab LLM — validated
  instance: the owner's `pyroclast` server) proceeds without an external
  provider choice; [ADR 0020](docs/decisions/0020-cross-domain-training-health-side-by-side-analysis.md)
  (**Accepted 2026-12-29** — U-54 resolved; Slice 3 implements the
  side-by-side bundle);
  [ADR 0027](docs/decisions/0027-personal-ai-harness-runtime.md)
  (Personal AI Harness embedded runtime, MCP, skills and milestones),
  [ADR 0028](docs/decisions/0028-personal-context-and-deletion-semantics.md)
  (Personal Context, memory persistence and deletion semantics) and
  [ADR 0029](docs/decisions/0029-evidence-coach-safety-and-evals.md)
  (Evidence Coach grounding, safety and local-model evaluations) —
  **Accepted (owner 2026-12-30; Milestone 15 — M0 complete, M1a–M7
  complete)**;
  [ADR 0032](docs/decisions/0032-persistent-multi-conversation-and-compaction.md)
  (persistent multi-conversation transcript, complete prompt budgeting,
  per-call token accounting, incremental compaction checkpoints, archive
  semantics, race-free snapshot/SSE resume) — **Accepted; implementation
  complete 2026-12-31 (Milestone 16)**; model-specific live compaction
  and Evidence Coach outcomes, including the initial failures and final
  6/6 + 28/28 current-model passes, are recorded in
  [docs/harness-compaction-evals.md](docs/harness-compaction-evals.md).
  Target design: [docs/AI_PERSONAL_TRAINER_ARCHITECTURE.md](docs/AI_PERSONAL_TRAINER_ARCHITECTURE.md).
  External-provider selection (U-20, narrowed) and U-53 remain Open;
  U-54 is resolved by ADR 0020's acceptance.
- Normative companions: [SECURITY_AND_PRIVACY.md](SECURITY_AND_PRIVACY.md)
  §§7, 10 (AI inherits visibility; never bypasses it),
  [DOMAIN_MODEL.md](DOMAIN_MODEL.md) §5.3 (AiInsight provenance),
  [DATA_GOVERNANCE.md](DATA_GOVERNANCE.md) (training consent default-off).

## 1. Principles

1. **AI is optional and subordinate.** Every number the UI shows as fact
   comes from deterministic server computation. The model narrates,
   explains, and drafts — it never becomes the ledger.
2. **No arbitrary SQL, ever.** Models never compose or execute SQL (or any
   query language) and never receive database credentials, file paths, or
   raw table access (AGENTS.md §2.7).
3. **Authorization precedes context.** Context assembly runs server-side
   through the same visibility/scope machinery as API queries
   (SECURITY §3). If a principal cannot read a record via the API, the
   model cannot receive it via a tool.
4. **Consent precedes egress.** Data leaving the homelab to an external
   provider requires operator configuration *and* the requesting user's
   explicit consent for that data scope (§4).
5. **Provenance or it didn't happen.** Answers that cite financial/health
   facts carry structured references to the records/tools that produced
   them (DOMAIN_MODEL §5.3); uncited quantitative claims are a defect.
6. **Untrusted content carries no authority.** Skill instructions, MCP
   tool definitions/annotations/results, retrieved documents, Personal
   Context memory and model output are data. None may register tools,
   change consent or visibility, bypass validation, or override a
   deterministic safety rule (ADRs 0027–0029).

## 2. Provider classes and deterministic baseline (one adapter contract, three inference deployments)

| Class | Where inference runs | Data egress | Status |
|---|---|---|---|
| Local deterministic baseline (`DeterministicPlanner`) | Go server; server-computed summaries + rule-based plan drafts, no model | None | **Accepted** baseline (ADR 0019 D1, 2026-12-28); unblocks foundation without U-20 |
| Local browser inference | On-device (WebGPU/WASM runtimes — candidates only, none selected) | None (data never leaves device) | Future; capability-gated by device/browser (esp. iOS) |
| Local homelab inference | A model server on the household LAN (operator-configured endpoint) | LAN only (operator configuration obligation, verified at deployment) | **Accepted** first LLM class (ADR 0019 D1); validated instance: the owner's `pyroclast` server (2026-12-28 probe recorded in the ADR); endpoint via operator env, cluster reachability deferred |
| External providers | Third-party API | **Consent-gated egress of authorized scope** | Future; provider identity/costs/training terms remain *Unresolved* (narrowed U-20, ADR 0019 D2) |

The deterministic baseline is not an inference provider. The three inference
deployments sit behind one server-side **provider adapter interface**
(capability negotiation §3). The browser never calls a provider directly
with credentials: API keys live server-side, calls are attributed to a
principal + consent record, and egress is auditable. (Browser inference
is the exception by definition — there the *model*, not data egress, is
local; credentials still never ship to the client.)

The 2026-12-28 live-probe note's "3 concurrent slots" is a **historical
observation, not a guaranteed provider limit** (ADR 0027 D3). M0 must inspect
the installed Pyroclast configuration and measure actual concurrency,
queueing, failure behaviour, streaming occupancy, cancellation and
multi-round tool calls before any capacity policy is chosen.

## 3. Provider adapters and capability negotiation

Adapter capabilities (negotiated per provider/config, cached server-side):

- `chat` (plain completion), `toolCalling` (typed tool invocation),
  `structuredOutput` (schema-constrained JSON), `maxContextTokens`,
  `vision` (future; attachments analysis — not v1), `streaming`.

The orchestration layer picks the cheapest sufficient provider *the user
has consented to for the requested scope* and degrades honestly:
no tool calling ⇒ deterministic tool results are pre-fetched by the
server and injected as context instead of model-invoked tools; no
structured output ⇒ server-side schema validation + repair/retry policy,
and free-text fallbacks are labelled unvalidated. Capability absence is
surfaced in UI, never papered over by sending raw data instead.

Pyroclast's documented API has **no `/v1/embeddings` endpoint**; retrieval
starts with SQLite **FTS5** (ADR 0027 D3/ADR 0028 §2). Embeddings, vector
search and `modernc.org/sqlite/vec` remain unapproved and unimported until
a separate measured need and governance decision.

## 4. Consent and data disclosure

- Consent is **per provider × per data scope** (e.g. "shared finance
  summaries", "my private finance", "my health"), granted by the user
  whose data it is (both members must consent for shared-scope egress;
  either member's private scope needs only theirs). Default: **no egress**.
  Training scopes are distinct and granular (ADR 0012 D8): training
  summaries / session detail / feedback effort / feedback notes —
  free-text notes are **excluded from external-provider egress by
  default** even when a broader training scope is consented. GMVoice's
  own Coach consent never transfers to Recuerdos.
- Before first egress (and whenever scope/provider changes) the UI shows
  exactly what categories/aggregates will be sent. Raw transaction dumps
  to external providers are discouraged by design: prefer server-computed
  aggregates/citations as context.
- Consent revocation stops new egress immediately; already-sent prompts
  are outside retrieval (disclosed in UI text at consent time).
- Local-browser and local-homelab providers need no egress consent but
  still require the scope rules of §5 (a local model can still leak
  across principals if context assembly is sloppy — it must not be).
- Personal Context memory is a distinct consented data scope (ADR 0028):
  external egress carries only explicitly labelled, consented items;
  MCP/third-party tools and RAG never receive memory unless explicitly
  selected/permitted. The backend derives visibility and scope; neither a
  model nor skill may change them.

## 5. Context assembly and deterministic tools

The model receives three kinds of input, all built server-side:

1. **Deterministic tool results** — typed, authorized functions, e.g.
   (proposed names): `getAccountBalances(scope)`,
   `listTransactions(filter, scope)`, `spendingByCategory(period, scope)`,
   `cashflowSeries(period, scope)`, `listWorkouts(range)`,
   `healthTrend(kind, range)`. **The principal is never a tool
   argument** (ADR 0012 D8 supersedes any `user`-parameter example for
   training, and the same rule should be read into the finance/health
   examples): scope derives server-side from the authenticated session
   (ADR 0006 seam) and is re-derived per request — a model-supplied user
   id must have no effect. Each tool enforces §3/SECURITY scoping
   internally, returns bounded structured data, and records the source
   references it touched. **All arithmetic lives in tools/server code**
   — the model may format totals it was given; it must not invent or
   recompute them in prose arithmetic.

   **Training tool set (target remains Proposed under ADR 0012 D8; a
   read-only seam is implemented in M13, but no AI runtime is connected):**
   `list_workouts` (bounded summaries), `get_workout` (normalized
   exercises/sets and allowlisted reported fields; archived raw payloads
   excluded), `exercise_progression`, `weekly_summary`, `compare_periods`,
   `list_plans`, `list_plan_versions`, `list_preferences`, `list_exercises`,
   and `preview_plan_publish` (dry run only). The registry derives scope
   from the server-resolved principal and applies the same owner SQL checks
   as the API. It intentionally does not expose plan create/update,
   annotations, preference writes, or remote publication to a model; those
   remain explicit user/API flows. **Addendum (2026-12-30, harness era):**
   the M1c proposal gate (ADR 0027; the ADR 0026 S5b seam) superseded that
   exclusivity for the harness catalog — the five training writes
   (`create_plan`, `update_plan`, `replace_exercise`, `set_preference`,
   `annotate_session`) joined it proposal-gated, and `publish_plan`
   (ADR 0021 D3's addendum) is the sixth: a proposal-gated write that
   publishes a future plan as a Speediance custom training template
   (create-only; remote template edit/delete stays deferred pending
   provider checks; the revision guard refuses a plan that moved since the
   preview). A write call inside a run is captured into the run's proposal;
   only the person's card confirmation executes it. The harness catalog
   stands at 27 tools (20 reads + 7 writes), drift-pinned against both
   allowlists. The planned catalogue-gated
   `muscle_distribution`, feedback consent scopes, model citations, and
   complete AI orchestration are not implemented. **Completeness metadata is
   returned on current tool results:** last-sync snapshot, covered windows,
   owner session count, unreadable count, derivation/contract versions, and
   UTC timestamp basis; bounded list/progression summaries also label
   truncation. These summaries do not claim account-local timezone or verified
   load units. The fuller metadata contract
   remains mandatory before quantitative tools are connected to a model.
   Un-citable training questions (injury prediction, medical diagnosis,
   precise recovery scores, exact 1RM as measurement, causation) are refused
   or labelled estimates-only, never narrated as facts (discovery §11).

   **Health tool set (Proposed, ADR 0013 D8; gated on Roadmap 9 provider
   class + principal-derived scope authorization per Accepted ADR 0019 D1/D3
   and on health data existing; external health egress additionally requires
   U-53/U-20 + explicit consent — none is implemented):**
   `list_health_measurements` (kind/range → bounded summaries with
   class badges and bucket labels), `get_health_measurement` (one
   event as in the detail projection; profile-snapshot fields only
   under the H3 scope below), `health_trend` (point series +
   deterministic calculations, each value-or-`insufficient_data`
   with distinct-day counts), `health_period_summary` (counts,
   coverage, gaps — no interpretation), `compare_health_periods`
   (two-range deltas, single-bucket only; bucket change inside a
   range refuses with a labelled reason). **Completeness metadata
   is mandatory on every health tool output:** ingestion snapshot
   time, covered/requested range, point + distinct-day counts,
   gap summary, the single comparability bucket used (incl. client
   `calculator_id` or `unknown_legacy` — composition values are
   frozen client-calculated outputs, audited M10.1.1, never
   provider-reported or server-recalculated),
   `timezone_basis`, `derivation_version` (H-8/H-12) — quantitative
   claims without it are defects per §1.5. All arithmetic is
   server-side; sparse data is reported as `insufficient_data`,
   never filled narratively. Consent scopes are granular and
   distinct (ADR 0013 D8): **H1** trend summaries, **H2**
   measurement detail, **H3** profile-snapshot fields + raw
   impedance inputs — H3 is excluded from external-provider egress
   by default even under H1/H2 and needs its own explicit opt-in
   (confirmation U-53); device/external refs are never egressed
   under any scope. Diagnosis, healthy-range verdicts,
   metabolic-age interpretation, BMR-based prescriptions, weight
   targets, injury/illness prediction, and causation claims are
   refused or labelled estimate-only (restating the labelled tool
   value, adding no grading). AI interpretations are never adopted
   as measurements (DATA_GOVERNANCE §8) and never enter trends.

   **Kitchen AI — deferred, withdrawn from active AI scope (M10.2.1):**
   the M10.2 discovery §8 kitchen tool set and its proposed K1/K2/K3
   consent scopes are **not** part of the active AI roadmap and
   authorize nothing: no kitchen tool, scope, composite or write
   proposal exists or is sequenced. Kitchen/Grocy/Mealie/Cookidoo are
   deferred future exploration together with their AI layer (not a
   permanent exclusion); the §8 research is retained in the discovery
   as historical/future-reference material only. Any future kitchen AI
   would require Kitchen itself to be reopened first (fresh owner
   decision + Kitchen ADR + instance inspection, ROADMAP "Deferred"),
   then its own consent scopes and tools defined under §§1–5 above.
    Cross-domain composites generally remain side-by-side panels only
    (U-54, §7). **Amendment ([ADR 0020](docs/decisions/0020-cross-domain-training-health-side-by-side-analysis.md),
    Accepted 2026-12-29; Slice 3 implements it):** a deterministic Training + Health side-by-side bundle
    (`compare_training_health_periods`) with independent metrics, provenance and
    completeness metadata per block plus date-alignment only. Each block remains
    explicitly labelled by domain and scope; unconsented/underivable components are
    omitted-and-labelled. Causal narration is refused; no merged cross-domain metric,
    flattened/unlabelled/pooled context or household Training/Health aggregate is
    allowed. U-54 itself remains Open pending owner decision.
2. **Bounded conversational context** — the user's question, prior
   turns within the same consented scope, and tool results. Context is
   assembled fresh per request from the principal's current rights
   (membership revoked mid-conversation ⇒ next request re-scopes).
3. **Personal Context** — user-scoped, non-canonical memory (profile,
   preference, fact, goal, rule, explicit constraint/habit; ADR 0028). It
   is delivered through a bounded deterministic block of active, valid
   items plus the typed `memory.search` tool, which applies authorization
   and a SQL prefilter before ranking or limiting. The block and tool
   exclude pending, rejected, superseded, expired, conflicting and deleted
   items. Origin (`user_declared | ai_inferred`), provenance, confidence
   (inferred only), visibility and validity are server-stamped; no
   principal, owner, household or visibility is accepted from the model.
   Personal Context never duplicates or overrides finance/health/training
   ledgers, and AI-proposed items stay pending user review.
   *Implemented (M3):* the block is bounded by the curated constant
   `MemoryBlockLimit` (10) in deterministic order (user_declared first,
   `recorded_at` DESC, `id` ASC) and rides as a system-role message
   BEFORE the transcript, behind the egress rule (local provider classes
   get it; external/unknown classes get nothing — fail closed until
   U-20); `memory.search` runs in-run for every class (the model's
   explicit selection); captures ride the `capture_memory` proposal seam
   (pending `ai_inferred`; approval creates the asserted `user_declared`
   revision); snapshots carry ordered refs + hashes, never text
   (§4/ADR 0028).

Tools are read-only in v1. Any future write-capable tool (e.g. "draft a
transaction") must produce a **proposal** the user confirms through the
normal offline-mutation path — models never mutate directly.

### 5.1 Personal AI Harness runtime, MCP and skills (Accepted — ADRs 0027–0029; M0–M7 implemented)

- **Embedded runtime.** The harness lives in `server/internal/ai` behind
  the existing session/CSRF/Origin seam. No new service, broker, agent
  framework or vector database. It keeps three separate persistence
  planes: authoritative domain records; conversation/run/tool transcript
  records; Personal Context memory. Context snapshots are reference-only
  (ADR 0028 §4) and audit rows stay payload-free.
- **Persistent multi-conversation (ADR 0032 D1/D6 — slices implemented
  2026-12-31).** Conversations are independent, owner-scoped transcript
  aggregates: each owns its messages, runs, run events, tool calls,
  proposals and compaction checkpoints, and a conversation and its runs
  OUTLIVE browser sessions, SSE connections and individual inference
  requests — selection never depends on an authentication session
  identity. Conversation CRUD and every run/event/proposal operation
  derive the principal from the authenticated session and keep the
  hidden≡missing two-principal isolation. Rename/archive are reversible
  metadata linearized transactionally with run creation: archiving never
  cancels an already accepted run (it may complete and persist
  messages/events); a new run on an archived conversation is refused
  until explicit restore; archived conversations remain readable and
  proposal review/resolution stays available; deletion retains the full
  M3 semantics. An untitled conversation receives a deterministic
  first-message excerpt title (server-side, never a model call); an
  explicit rename overrides it. The PWA stores only a per-principal
  last-selected hint (an opaque conversation id) — transcript data
  remains server-side. Reload/bootstrap is ONE SQLite read transaction
  (conversation state + transcript high-water + active/latest run + its
  latest durable event id — the SSE resume cursor); SSE resumes strictly
  after that cursor (the initial connection's `?after=` query parameter
  normalizes into the existing durable replay path because browsers
  cannot set `Last-Event-ID` on a fresh EventSource; later automatic
  reconnects use the standard header; the client deduplicates by durable
  event id; subscription and replay are ordered so an event between
  snapshot and subscription is neither missed nor applied twice). A
  browser disconnect only detaches an observer — the server-side run
  survives. Genuine process interruption recovers at startup
  idempotently: the unfinished run is marked `interrupted` and exactly
  one durable `run.interrupted` event is appended in the same
  transaction; partial streamed events remain for honest display but are
  never committed or presented as a completed answer.
- **Provider accounting and complete prompt budget (ADR 0032 D3 —
  implemented).** Every provider inference attempt — assistant rounds,
  retries and compaction calls — records ONE payload-free accounting row
  (migration `00031`): run/conversation linkage, call kind + round/
  attempt position, provider/model/shim identity/version when available,
  the effective capacity the estimate was judged against, the estimator
  version + estimated prompt tokens + component breakdown, the
  provider-reported prompt/completion/cached tokens WHEN reported (NULL =
  not reported, never zero), the outcome + failure class and timestamps.
  No prompt or completion payload rides. Budgeting uses the COMPLETE
  provider-visible prompt through the same serialization used to send
  it — system instructions, safety text, skills, Personal Context, tool
  schemas, summaries, transcript, output reservation, message framing
  and JSON/serialization overhead. Effective capacity is
  `min(negotiated provider capacity, deployment-level maximum)` and the
  deployment maximum is ENFORCED; output reservation, safety margin and
  trigger/target waterlines are configurable (validated
  `target < trigger < 1`; the 0.70/0.50 defaults are adjustable, not
  architectural constants). A request whose assembled prompt cannot fit
  fails honestly BEFORE inference (`context_budget_exceeded` — never a
  silent truncation). The provider has no guaranteed pre-call tokenizer
  API: a versioned, conservative estimator (`bytes-runes-v1`) is
  calibrated against actual reported provider usage, and its version
  rides every accounting row and checkpoint. Context size is
  budget-driven instead of a fixed message count.
- **Compaction checkpoint plane (ADR 0032 D4/D5 — implemented).** Lazy
  incremental compaction runs inside context assembly before provider
  calls when the assembled prompt exceeds the configured trigger
  waterline. It compacts only OLDER committed transcript units — a unit
  is a user message, a complete assistant response, or an assistant
  tool-call batch together with all corresponding results, never split —
  and retains a suffix of recent complete turns VERBATIM (preserving at
  least two complete recent turns where they fit, never exceeding the
  provider budget to satisfy the verbatim preference). Incremental
  compaction reuses the previous valid checkpoint and incorporates newly
  eligible units; a successful result must satisfy a versioned
  structured summary schema (objective + constraints; decisions +
  preferences; current state; unresolved questions; pending actions;
  entity/evidence references; uncertainties). Checkpoints (migration
  `00032`) are immutable, conversation-scoped versions carrying lineage,
  covered source units + digests, schema/estimator/model/shim versions
  and token accounting, with per-ENTRY provenance (refs to
  message/tool-result/evidence/memory/record sources + content hashes —
  invented references reject the checkpoint) and ONE active head per
  conversation replaced atomically by compare-and-swap against the
  previous head and source digest (concurrent runs or compaction
  attempts cannot overwrite a newer valid checkpoint; staleness is
  detected by validating source digests). Malformed output, provider
  failure or budget-inability leaves the previous valid checkpoint
  intact and fails the run honestly. On source deletion or supersession
  an entry is redacted only when its provenance makes precise removal
  safe; the default invalidates the entire checkpoint and all
  descendants, purging derived payloads immediately — and Personal
  Context refs that contributed to summarized turns propagate
  invalidation, so a memory deletion cannot be bypassed through a
  summary. Conversation deletion removes checkpoint content + lineage/
  head rows in the same complete deletion transaction. This adds a
  FOURTH, derived persistence plane alongside the three above — derived
  data with stricter provenance/invalidation obligations, never a new
  memory plane or authority.
- **Untrusted summary (ADR 0032 D4).** Summaries, retrieved tool/evidence
  content and prior summaries are delimited and treated as untrusted
  derived data (§1.6): they can never override user instructions,
  server-owned safety rules, authorization, deterministic facts or
  authoritative domain records. The summarizer receives committed
  conversational units only — injected system instructions, skills and
  Personal Context are excluded from the summarized content — and
  summarization never calls tools. Summaries are never promoted into
  Personal Context and never FTS-indexed; FTS5 over the immutable
  transcript remains the mechanism for recovering historical detail.
- **MCP client (M6 implemented 2026-12-30).** Pin exactly
  `github.com/modelcontextprotocol/go-sdk v1.9.1` (minimum Go 1.26.0;
  `server/go.mod` stays at its higher declared version) — the FIRST new
  Go dependency of the M0–M7 sequence (dependency-policy record: the
  SDK is pinned by D4; the alternatives — a hand-rolled JSON-RPC client,
  stdio, an OAuth client flow, Recuerdos-as-server — were excluded by D4
  itself). Protocol target `2026-07-28`: stateless requests,
  `server/discover`, tools-only capability advertisement, unsupported
  versions rejected (never guessed). Streamable HTTP only; the operator
  allowlist (migration `00026`, runtime config — owner-only admin
  routes, write-only credential, payload-free audit); static
  server-side credentials; no stdio, no OAuth client flow, and Recuerdos
  is not exposed as an MCP server in this scope. Tool namespace
  `mcp__<server>__<tool>`; annotations and results are untrusted data
  (rendered as data — text blocks carry text, every other block type
  rides as its own JSON; annotations never ride the provider wire).
  Pagination and result TTLs are honored. The allowlisted servers join
  a run's tool set PER-RUN (the CORE catalog stays independent of it —
  27 core + allowlisted MCP tools; `publish_plan` joined the core as a
  proposal-gated write per ADR 0021 D3's addendum); a failed server
  degrades honestly (no tools from it; the run continues). The operator
  allowlist IS the trust/consent decision for M6 (recorded with the
  owner's decision).
- **SSE resumption is distinct from MCP.** App chat/run SSE is a separate
  contract with durable, ordered events and reconnect via
  `Last-Event-ID` replay/dedup. MCP `2026-07-28` does **not** support
  `Last-Event-ID` stream resumption; after disconnect the MCP client
  re-subscribes/re-lists. Never reuse app SSE resume assumptions for MCP.
  *Implemented (M6):* a mid-run MCP disconnect re-dials ONCE and retries
  ONCE with the cached listing dropped (re-listed fresh, never
  replayed); the run's tool set is rebuilt from the allowlist at every
  run start — nothing replays between runs.
- **Skills (M4 implemented).** `agentskills.io`-format skills are untrusted
  instructions, not a security boundary; no scripts initially; permission
  metadata is advisory only. The backend owns tools, consent, validation
  and safety. Embedded seed skill served metadata-only via
  `GET /ai/skills`; skill text is injected as labelled untrusted
  instructions and cannot override deterministic safety.
- **Delegation/background review (M7 implemented 2026-12-30).** Review
  rides the EXISTING run machinery — no new service, queue or provider
  seam: a committed run delegates its proposal's second opinion
  AUTOMATICALLY, and the answer review is an EXPLICIT owner-triggered
  door (`POST /ai/runs/{id}/review`, completed-run only; the target IS
  the idempotency key). Reviews are a second queue kind under the
  per-process cap — they never occupy the conversation's single-flight
  slot, and queue expiry fails honestly. The reviewer is the SAME local
  provider under a strict-schema verdict (proposal/answer prompts over
  one schema; one correction retry, then an honest failed record).
  Review RECORDS never mutate autonomously — actionable things ride the
  existing doors (the person decides; the proposal card still asks).
  Persistence is the owner-scoped review plane (migration `00027`):
  hidden ≡ missing, a failed review is a record, records carry
  model/version; the audit is payload-free (`ai.review.*`). The core
  catalog is unchanged by M7 (`publish_plan`'s proposal-gated join is
  ADR 0021 D3's addendum, not an M7 addition); no new dependency or
  external connection.
- **Retrieval and capacity.** FTS5 is the initial retrieval index —
  implemented over all three corpora (memory `ai_memory_fts` M3;
  conversation + evidence `ai_message_fts`/`ai_evidence_fts` M5,
  migration `00025`) behind principal-scoped SQL prefilters, with the
  recall surfaces as in-run tools (`memory.search`,
  `conversation.search`, `evidence.search`); embeddings and vectors
  require a separate approved decision. M0
  measures the installed Pyroclast model/shim before any capacity policy;
  M1a uses one configurable per-process cap and cancellation, with no
  shared scheduler and no change to the existing coach scheduler (ADR 0027
  D3).

## 6. Structured responses, provenance, errors

- Responses that feed UI facts or saved insights must validate against a
  JSON schema (adapter `structuredOutput` where available); failures
  follow a bounded repair/retry policy, then an honest error state.
- Every quantitative claim in a saved `AiInsight` carries `source_refs`
  (entity IDs + tool names + scope digest, DOMAIN_MODEL §5.3).
  *Proposed generalisation (M10.2, discovery §8.3):* `scope_digest`
  covers per-domain `source_snapshots[]` (domain, tool, scope label,
  as-of, derivation/normalization version, contract version, snapshot
  ref, covered range, bucket) invalidated independently per domain —
  DOMAIN_MODEL §5.3 text itself is unchanged until its own gate, as it
  today mandates snapshots only for training-citing insights.
  (Kitchen snapshot/version analogues from M10.2 discovery §8.3 are
  deferred with Kitchen itself, M10.2.1 — not active AI scope.)
  Ephemeral chat answers show citations inline where the
  provider/UI supports it.
- **Citation validation is not semantic support (ADR 0029).** Mechanical
  checks prove only that a cited claim ID/source metadata/quote span exists
  and matches stored provenance. Whether the cited evidence actually
  supports the statement at the claimed strength requires a separate
  semantic-support verifier; if that verifier is unavailable or fails, the
  response is repaired or refused and is **never** labelled "verified".
- **Model limitations are stated in-product:** hallucination risk,
  staleness (context is a snapshot), and "not financial/medical advice"
  labelling, especially for health. Errors (provider down, timeout,
  rate-limit, refusal) degrade to deterministic features — the app must
  remain fully usable with AI disabled entirely.
- Cost/latency budgets and provider failover order are *Unresolved* (U-20)
  until an **external** provider is chosen; no budget is invented here. The
  local provider classes accepted in
  [ADR 0019](docs/decisions/0019-ai-foundation-and-provider-classes.md)
  D1 require no external budget and do not resolve U-20.

## 7. Future analytics (finance, workouts, health)

The same tool/consent/provenance machinery extends by domain. **Sequence
(Accepted ADR 0019 D3):** provider-agnostic AI foundation with local provider
classes (`DeterministicPlanner` + homelab LLM) alongside canonical
Training core, then training tools (over Recuerdos-normalized training
data, regardless of acquisition source — ADR 0012 D1/D5/D5′/D5″; never over
GMVoice-held data directly), then health tools (over canonical-unit
measurements; Health initially weight tracking/body composition, distinct
from Training) and side-by-side cross-domain bundles, then versioned
AI workout plans. Finance tools remain available early via the existing
`finance.Service`. Kitchen AI tools are **not** in this sequence
(deferred with Kitchen, M10.2.1; §5). Cross-domain questions use
side-by-side panels only — and, per
[ADR 0020](docs/decisions/0020-cross-domain-training-health-side-by-side-analysis.md)
(Accepted 2026-12-29; Slice 3 implemented), independent Training + Health side-by-side bundles with
date alignment only — never a merged metric or merged/pooled context
(U-54, discovery §8.1).
**Explicitly out of scope for the initial AI implementation:** fine-tuning,
embeddings, vector databases, RAG over raw documents, and any model
infrastructure beyond calling a provider adapter. **FTS5 is the approved
initial retrieval index** (ADR 0027/0028); embeddings, vector search and
`modernc.org/sqlite/vec` remain unapproved and unimported until a separate
measured need, an approved embedding provider and a governance decision.
Attachments/vision and bank-statement parsing are future features requiring
their own consent and accuracy gates.

**Harness sequence (Accepted — ADR 0027, owner 2026-12-30; M0 complete,
M1a–M7 complete):** M0 Pyroclast
configuration/measurement + FTS5 verification (complete; results in
[docs/harness-m0-measurement.md](docs/harness-m0-measurement.md)); M1a reduced backend-only
read-only slice (one conversation/run path, all existing read-only
training/health tools, streaming tool loop, durable app SSE replay,
cancellation, reference-only snapshots, one configurable per-process cap; no
scheduler, memory/search, skills, MCP, write tools, chat UI or exercise
similarity); M1b mobile-first chat/streaming UI (complete); M1c write
proposals and approval reusing the existing proposal seam (complete); M2
exercise library/similarity (complete — deterministic attribute-driven
ranking, no remote Speediance mutations); M3 Personal Context
(complete — the memory plane with revision chains + live-only FTS5,
the run-loop block/search/capture integration, the deletion table with
the asserted Litestream disclosure and the M3b review UI); M4 skills + Evidence
Coach (complete — advisory skills surface, typed evidence KB + evidence
tools, server-owned safety plane with pre-screen before generation and
payload-free ack, grounding with mechanical + semantic verification, M4b
chat UI; eval harness live 28/28 every category 1.00, thresholds approved
— 1.00 floor, coach enabled (owner 2026-12-30)); M5 FTS5 search
(complete — migration `00025`, the owner-scoped in-run
`conversation.search` tool + `evidence.search` FTS5 upgrade; 26-tool
catalog; no vectors); M6 MCP client
(complete — go-sdk v1.9.1 pinned, protocol `2026-07-28`, Streamable
HTTP only, owner-only allowlist admin with write-only credential,
per-run namespaced tool merge; the CORE catalog stays 26; the resumption
distinction implemented); M7 delegation/background review
(complete — the review plane rides the existing run queue: the proposal
second opinion is automatic at run commit, the answer review an
explicit door; the same local provider under a strict-schema verdict;
review records never mutate autonomously; migration `00027`). Every
milestone of the sequence was an independently testable slice; M7
completes it (Milestone 15's exit).

## 8. Security invariants specific to AI (release blockers)

1. A tool result never contains data outside the requester's visible
   scope; the transfer projection (SECURITY §4) applies inside tools too.
2. External-provider requests are impossible without operator config +
   current user consent for that scope; CSP `connect-src` exceptions, if
   ever needed, are reviewed per SECURITY §6.
3. Model output is untrusted: rendered as text, schema-validated where
   factual, never executed as SQL/HTML/code, never auto-applied as a
   mutation.
4. Prompts/contexts containing private data are never logged
   (SECURITY §8); provider-side retention is disclosed at consent time.
5. Conversations, runs, run-event streams, Personal Context items, memory
   retrieval and `memory.search` are authorized per principal in SQL;
   two-principal tests are release blockers for every harness path
   (SECURITY §10).
6. Personal Context is non-canonical. Origin is immutable and server-set;
   AI cannot change visibility, raise confidence, or supersede/override a
   user-declared item without explicit user review; AI proposals remain
   pending until confirmed.
7. Deletion and supersession propagate immediately to retrieval, pending
   proposals, summaries, compaction checkpoints (per-entry provenance,
   descendant invalidation and derived-payload purge — a memory deletion
   cannot be bypassed through a summary), FTS rows, context snapshots and
   SSE replay. Active runs revalidate refs before every model call, tool
   call and final commit and fail closed on a deleted/superseded/
   unauthorized ref; no silent mid-flight revision switch. UI/docs state
   the Litestream backup limitation honestly (ADR 0028 §6; ADR 0032 D5).
8. Skill, MCP, retrieved-document, tool and model content is untrusted data
   and cannot register tools, alter consent/visibility, bypass validation or
   override deterministic server-owned safety. Evidence Coach hard stops run
   server-side before model generation; skills are advisory only (ADR 0029).
9. Evidence Coach grounding separates mechanical citation/provenance checks
   from semantic support; a citation match alone is never "verified".
   Local-model evaluations run on the actual configured Pyroclast model,
   quantization and shim and must pass owner-approved thresholds before
   enablement (ADR 0029).
10. MCP protocol resumption and app SSE resumption are separate contracts:
    app SSE supports durable ordered `Last-Event-ID` replay; MCP
    `2026-07-28` has no `Last-Event-ID` stream resumption (ADR 0027 D4).
