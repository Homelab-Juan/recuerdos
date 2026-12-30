# ADR 0027 — Personal AI Harness: embedded runtime, MCP, skills and milestones

- **Status:** **Accepted (owner 2026-12-30)** — implementation is tracked in
  [ROADMAP Milestone 15](../../ROADMAP.md). **M0 complete (2026-12-30):**
  measurements recorded in
  [harness-m0-measurement.md](../harness-m0-measurement.md); **M1a complete
  (2026-12-30)** — owner decisions #2 and #4 recorded 2026-12-30 below;
  the backend slice is implemented, tested and live-smoke-verified;
  **M1b complete (2026-12-30)** — the mobile-first chat UI is
  implemented, tested and e2e-verified;
  **M1c complete (2026-12-30)** — write proposals through the ADR 0026
  S5b seam are implemented, tested and e2e-verified;
  **M2 complete (2026-12-30)** — read-only exercise library/similarity
  is implemented, tested and e2e-verified (the 21-tool catalog; ADR 0021
  unchanged);
  **M3 complete (2026-12-30)** — Personal Context per ADR 0028 is
  implemented, tested and e2e-verified (memory plane, run-loop
  integration, deletion lifecycle, M3b review UI; the catalog now stands
  at 23 tools);
  **M4–M7 complete (2026-12-30):** Skills + Evidence Coach, FTS5
  search, the MCP client and delegation/background review are
  implemented, tested and recorded (Context below; D6's rows carry each
  milestone's record)
- **Extends:** ADR 0019 (AI foundation and provider classes), ADR 0020
  (training/health tool surface), ADR 0021 (Speediance cloud history and
  confirmed plan publishing), ADR 0023/0024 (external-egress programme and
  offline working set), ADR 0026 (vendored openGym program, proposal seam
  S5b)
- **Related:** [AI_PERSONAL_TRAINER_ARCHITECTURE.md](../AI_PERSONAL_TRAINER_ARCHITECTURE.md),
  [SPECIFICATION_REVIEW.md](../SPECIFICATION_REVIEW.md),
  [AI_ARCHITECTURE.md](../../AI_ARCHITECTURE.md),
  [API_CONTRACT.md](../../API_CONTRACT.md),
  [INTEGRATIONS.md](../../INTEGRATIONS.md),
  [TESTING_STRATEGY.md](../../TESTING_STRATEGY.md),
  [SECURITY_AND_PRIVACY.md](../../SECURITY_AND_PRIVACY.md)
- **Companion ADRs:**
  [0028 — personal context and deletion semantics](0028-personal-context-and-deletion-semantics.md),
  [0029 — evidence coach safety and evals](0029-evidence-coach-safety-and-evals.md)

## Context

The AI foundation (ADR 0019/0020), the cited-insight pipeline, the
proposal/confirm coach flow (ADR 0023/0024) and the openGym vendor program
(ADR 0026) produced a working but request-shaped assistant: one ask, one
answer, one insight. The owner's direction (2026-12-30) is a **Personal AI
Harness** — a conversational, multi-turn runtime with persistent memory, tool
calls, MCP servers and skills. The specification review
(`docs/SPECIFICATION_REVIEW.md`) and the harness sketch in
`AI_PERSONAL_TRAINER_ARCHITECTURE.md` describe the target shape; this ADR
fixes its boundaries, its milestone sequence and what is *not* yet
authorized.

What already exists and stays as-is:

- `ProviderAdapter`, the `HomelabLLMProvider` seam, `DeterministicPlanner`,
  the consent gate, `AiInsight` persistence and the served training/health
  tools (slices 2a–5, ADR 0019/0020/0023/0024).
- The openGym proposal seam: `ai.ToolProposal` / `ai.ToolPlanSink` from ADR
  0026 S5b, which the harness reuses rather than re-inventing.
- ADR 0021's Speediance boundary — cloud history in, confirmed plans out,
  **no remote mutations** — is preserved unchanged.

This ADR is **Accepted (owner 2026-12-30)**: implementation is tracked in
ROADMAP Milestone 15. **M0 is complete (2026-12-30)** — evidence is recorded
in [harness-m0-measurement.md](../harness-m0-measurement.md); the owner
resolved decisions #2 (capacity) and #4 (seed tool catalog) on
**2026-12-30**, so **M1a ran and completed (2026-12-30)**: the backend
slice is implemented, tested and live-smoke-verified; **M1b ran and
completed (2026-12-30)** — the chat UI is implemented, tested and
e2e-verified; **M1c ran and completed (2026-12-30)** — write proposals
through the S5b seam are implemented, tested and e2e-verified;
**M2 ran and completed (2026-12-30)** — read-only exercise
library/similarity is implemented, tested and e2e-verified (no remote
Speediance mutations; ADR 0021 unchanged); **M3 ran and completed
(2026-12-30)** — Personal Context per ADR 0028 is implemented, tested
and e2e-verified (memory plane, run-loop integration, deletion
lifecycle, M3b review UI); **M4 ran and completed (2026-12-30)** —
Skills + Evidence Coach per ADR 0029 is implemented, tested and
e2e-verified (skills surface, evidence KB + tools, safety plane,
grounding, M4b chat UI, local-model eval harness); M5 (FTS5
conversation/document search) is implemented; **M6 ran and completed
(2026-12-30)** — the MCP client per D4 is implemented: go-sdk v1.9.1
pinned (the first new Go dependency of the M0–M7 sequence), protocol
`2026-07-28`, Streamable HTTP only, the owner's allowlist (migration
`00026`, runtime config — owner-only admin routes, write-only
credential), per-run namespaced tool merge (the CORE catalog stays 26)
and the resumption distinction implemented at both levels; **M7 ran
and completed (2026-12-30)** — delegation/background review per D6: the
review plane (migration `00027`, owner-scoped, hidden ≡ missing, a
failed review is a record) rides the EXISTING run queue (a second queue
kind under the per-process cap); the proposal second opinion is
AUTOMATIC at run commit and the answer review an EXPLICIT door
(`POST /ai/runs/{id}/review`, completed-run only — the target IS the
idempotency key); the reviewer is the SAME local provider under a
strict-schema verdict (one correction retry, then an honest failed
record); review RECORDS never mutate autonomously; the surfacing rides
the existing chat machinery; payload-free audit `ai.review.*`. Every
milestone of the sequence was an independently testable code slice with
its own acceptance bar; M7 completes it (Milestone 15's exit).

## Decisions

### D1 — The harness runtime is embedded in the existing Go modular monolith

The runtime lives in `server/internal/ai`, extending the existing provider
and tool seams as implementation lands. It sits behind the existing
session/CSRF/Origin authentication. There is **no new service, no broker, no
plugin framework, no agent framework and no vector database**. The modular
monolith invariant (AGENTS §2.2) holds: the harness is a capability of the
API, not a peer of it.

### D2 — Three separate persistence planes

1. **Authoritative domain records** — households, training, health, plans,
   the existing tables. Unchanged semantics.
2. **Harness transcript records** — conversations, runs, tool calls,
   streamed events. A distinct plane with its own lifecycle.
3. **Personal Context memory** — the long-term memory layer specified in
   ADR 0028 (deletion/supersession semantics live there).

The transcript and audit planes never collapse into each other: audit rows
carry no payloads (existing rule), transcripts carry the conversation, and
context references carried into a run are **reference-only snapshots** per
ADR 0028 — a reference to a domain record or memory item, never a copy that
outlives its target.

### D3 — Provider runtime: measure before deciding capacity

The provider seam is extended in implementation (not re-designed). Before any
capacity decision, **M0 must inspect the installed Pyroclast configuration and
measure actual model/shim behavior**:

- concurrency and parallelism of the shim; queueing behaviour;
- 429/timeout/hang behaviour above configured concurrency;
- streaming occupancy and whether cancellation frees capacity;
- multi-round tool calls, malformed tool arguments, parallel tool calls and
  schema limits;
- structured output (`response_format: json_schema`) reliability.

**M0 completed (2026-12-30):** results are recorded in
[harness-m0-measurement.md](../harness-m0-measurement.md) — installed
configuration, concurrency/queueing (no 429 up to 5 concurrent; provider
queues silently beyond 3 slots), cancellation freeing a slot, tool-call
behavior (the shim does not validate tool definitions/arguments), supported
`json_schema` subset, and FTS5 verification on `modernc.org/sqlite` v1.64.0
(FTS5 compiled in; no FTS3/4; `modernc.org/sqlite/vec` unimported). M0 made
no capacity-policy decision. This **retracts the old assumption of a fixed
3-slot limit** recorded in the ADR 0019 probe note. Pyroclast's documented
API has **no `/v1/embeddings`**; retrieval therefore starts with **FTS5**.

**M1a capacity policy (owner decision 2026-12-30):** a single configurable
per-process concurrency cap **defaulting to 2**, derived from M0
measurements, plus run cancellation. Above the cap, a new run **waits in
process in bounded FIFO order** (deterministic order; cancellable while
waiting; bounded wait timeout before a clear refusal) — no unbounded queue.
**No shared scheduler, fairness or queueing layer in M1a.** The existing
coach scheduler stays untouched and **uncoordinated**; harness runs and
coach jobs keep independent caps, because M0 measured no coach contention
and the owner chose independence. Coordination is revisited only if
observed contention justifies it.

### D4 — MCP client, pinned and bounded

- Dependency: exactly `github.com/modelcontextprotocol/go-sdk v1.9.1`.
- The SDK requires a minimum of Go 1.26.0; `server/go.mod` declares
  go 1.27 — do not drop the toolchain below 1.26.0.
- Target protocol **`2026-07-28`**: stateless requests/version metadata,
  `server/discover`, tools-only capability advertisement. Reject unsupported
  protocol versions rather than guessing compatibility.
- Transport: **Streamable HTTP only**. No stdio, no OAuth client flow, and
  Recuerdos is **not exposed as an MCP server** in this scope. Operator
  allowlist of servers; static server-side credentials.
- Tool namespace: `mcp__<server>__<tool>`. Tool annotations and results are
  **untrusted** data. Pagination and result TTLs are honored. No vector
  search and no "extensions" now.

**CRITICAL distinction — app SSE vs MCP streams.** The Recuerdos app chat/run
SSE is a separate contract with durable, ordered events and reconnect via
`Last-Event-ID` replay/dedup. MCP `2026-07-28` does **not** support
`Last-Event-ID` stream resumption: MCP streams have no replayable history, so
after a disconnect the client re-subscribes/re-lists. The app SSE resume
assumptions are never reused for MCP connections.

**Implemented (M6, 2026-12-30).** The pin landed exactly as pinned:
`github.com/modelcontextprotocol/go-sdk v1.9.1` is the FIRST new Go
dependency of the M0–M7 sequence (dependency-policy record in the
slice-1 commit — why + the alternatives D4 itself excluded); `go.mod`
stays at go 1.27. Protocol `2026-07-28` is negotiated via
`server/discover`; an unsupported negotiated version is REJECTED, never
guessed. Streamable HTTP only — the stdio/OAuth-client-flow/
Recuerdos-as-server negatives are tests, not just prose. The owner's
M6 decision (2026-12-30, recorded): the allowlist is RUNTIME CONFIG
(migration `00026`, no restart); the admin routes are OWNER-ONLY (the
household invitation precedent — hidden ≡ missing); the credential is
WRITE-ONLY (never returned, never logged — `has_credential` is the
honest metadata); the operator allowlist IS the trust/consent decision
for M6 (no additional per-scope gate); the CORE catalog stays 26 —
allowlisted MCP tools join a run's tool set PER-RUN under
`mcp__<server>__<tool>` (the reading: "26 core + allowlisted MCP
tools"). The resumption distinction is implemented at both levels: a
mid-run disconnect re-dials ONCE and re-lists fresh (never replayed);
the tool set is rebuilt from the allowlist at every run start.

### D5 — Skills are instructions, not security

Agentskills.io-format skill instructions are **not a security boundary**.
No scripts initially; permission metadata inside a skill is advisory. The
backend owns tools, consent, validation and safety. A skill cannot register
tools, alter consent, bypass validation or override deterministic safety.
Skill text, like MCP/tool/RAG content, is untrusted data against prompt
injection (consistent with SECURITY_AND_PRIVACY rules).

### D6 — Milestones (documentation sequence; each an independently testable slice — complete at M7)

| Milestone | Scope | Explicitly excluded |
|---|---|---|
| **M0** | **Complete (2026-12-30).** Documentation + Pyroclast installed-config/measurement (D3) + FTS5 verification on `modernc.org/sqlite` v1.64.0, no embeddings probe. Results recorded in [harness-m0-measurement.md](../harness-m0-measurement.md) **before** capacity decisions; FTS5/no-vector regression tests added. | Any capacity/scheduler decision |
| **M1a** | Reduced backend-only read-only vertical slice: one conversation/run path, **all existing read-only training/health tools** (the positive allowlists of both registries, minus write tools — owner decision 2026-12-30, decision #4), multi-round streaming tool loop through the provider seam, persisted ordered run events with app SSE `Last-Event-ID` replay, cancellation, reference-only context snapshots, audit/transcript/run separation, one configurable per-process concurrency cap, default **2**, above-cap **bounded FIFO wait**, cancellable while waiting (below). | Shared scheduler/fairness/queue layer, memory/search, skills, MCP, write tools, chat UI, finance expansion, exercise similarity |
| **M1b** | **Complete (2026-12-30).** Mobile-first chat UI + streaming states: left chat FAB opposite the existing right `+` FAB; truthful pending/streaming/retracted/failed states; **no offline chat persistence claims**. | Offline chat |
| **M1c** | **Complete (2026-12-30).** Write proposals + approval flow reusing the existing proposal seam (`ai.ToolProposal`/`ai.ToolPlanSink`): idempotency, `expectedRevision` stale conflicts, two-principal tests, coach proposal card. Models never mutate directly. | Direct model mutation |
| **M2** | **Complete (2026-12-30).** Exercise library/similarity: read-only Speediance library capture, mappings, curated constraint tags, deterministic similarity tool. NO remote Speediance mutations; ADR 0021 boundary unchanged. | Remote writes |
| **M3** | **Complete (2026-12-30).** Personal Context per ADR 0028: memory plane (revision chains, live-only FTS5, server-stamped origin/provenance/confidence/visibility), run-loop integration (bounded injected block behind the egress rule, in-run `memory.search`, `capture_memory` through the proposal seam), the deletion table with the asserted Litestream disclosure, and the M3b review UI. The ADR 0028 open decisions are recorded as documented defaults (see that ADR); the list stays open. | Physical purge (open); revise UI (later slice) |
| **M4** | **Complete (2026-12-30).** Skills + Evidence Coach per ADR 0029: advisory skills surface (embedded untrusted instructions, metadata-only `GET /ai/skills`), typed evidence KB (migration `00021`, vendored seed subset, 25-tool catalog with `evidence.search`/`evidence.get`, per-source redistribution flags enforced in tools AND exports), server-owned safety plane (migration `00022`: two hard stops + two warning categories, pre-screen before generation, payload-free ack gating writes), grounding (migration `00024`: mechanical citation/provenance check + separate semantic verifier on the same local model, label discipline), M4b chat UI, and the 8-category eval harness — live run 2: 28/28, every category 1.00; thresholds approved — 1.00 floor, coach enabled, owner 2026-12-30 ([record](../harness-m4-evals.md)). | — |
| **M5** | **Complete (2026-12-30).** FTS5 conversation/document search per ADR 0028 §2 (initial recall; not vectors): migration `00025` (`ai_message_fts` + `ai_evidence_fts`, backfilled, write-path sync — no triggers); owner-scoped in-run `conversation.search` (26-tool catalog: 20 reads + 6 writes; tool-only, no HTTP route — recorded deviation like `memory.search`); `evidence.search` upgraded LIKE → FTS5 (weighted bm25; substring → token-OR semantics change recorded). Principal-scoped SQL prefilter before bm25/limit; deleted/redacted content never revives; two-principal differential + FTS5-only negatives; the eval harness re-ran on the changed catalog ([record](../harness-m4-evals.md)). | Vector search |
| **M6** | **Complete (2026-12-30).** MCP client as pinned in D4: go-sdk v1.9.1 (the first new Go dep of M0–M7), protocol `2026-07-28` via `server/discover` (version rejection), Streamable HTTP only (stdio/OAuth/as-server negatives), owner-only allowlist admin (migration `00026` — runtime config, write-only credential, payload-free audit, two-principal scope belt), per-run namespaced tool merge (the CORE catalog stays 26), resumption distinction implemented (no `Last-Event-ID`; disconnect re-dials/re-lists; tool set rebuilt per run). | MCP server exposure, stdio, OAuth, vector extensions |
| **M7** | **Complete (2026-12-30).** Delegation/background review: the review plane (migration `00027` — owner-scoped `ai_reviews`, UNIQUE per (household, owner, target kind, target); a failed review is a record with its failure class, never a silent pass; hidden ≡ missing) rides the existing run queue (a second queue kind under the per-process cap — reviews never occupy the conversation's single-flight slot; kind-aware expiry fails honestly); the proposal second opinion is AUTOMATIC at run commit, the answer review an EXPLICIT door (`POST /ai/runs/{id}/review` — completed-run only, `202` queued / `200` replay, no idempotency key — the target IS the key); the reviewer is the SAME local provider under a strict-schema verdict (one correction retry, then an honest failed record); review RECORDS never mutate autonomously — actionable things ride the existing doors; the surfacing is one honest line + bounded flags on the proposal card and the run's durable event trail; payload-free audit `ai.review.request`/`ai.review.complete`; the core catalog stays 26; no new dependency; the 3-N2 watch-flag sample passed in isolation ([record](../harness-m4-evals.md)). | — |

**M1a acceptance bar:** independently testable end-to-end with a fake
provider plus a live-Pyroclast smoke; every existing read-only training
and health tool (the positive allowlists, minus writes) wired through the
provider seam; multi-round read-only
tool use; app SSE resume produces no duplicate/lost events; cancellation
propagates; deleted/superseded context refs fail closed; no write tools in
the catalog; two-principal conversation/run isolation; no payloads in
audit/logs. Exercise similarity is **not** part of M1a (it is M2), and no
shared scheduler or fairness/queueing layer is built in M1a.

**Vectors are NOT a milestone.** Embeddings require a separate measured need,
an approved non-Pyroclast embedding provider and a governance decision;
`modernc.org/sqlite/vec` stays unimported until then.

## Acceptance/test bar

Per milestone (details in TESTING_STRATEGY and SPECIFICATION_REVIEW):

- Deletion/supersession semantics for context references per ADR 0028.
- Evidence Coach evals per ADR 0029.
- App SSE resume (`Last-Event-ID` replay/dedup) tested separately from MCP
  re-subscribe behaviour (D4).
- Two-principal authorization tests for every conversation/run path
  (AGENTS §8).
- No payloads in audit/logs/metrics.
- The app remains fully functional with `AI_ENABLED` off (AI-disabled app).

## Open decisions (owner)

1. ~~Approve ADRs 0027–0029~~ — **done (owner 2026-12-30)**; the remaining
   open decisions below are unaffected by the approval.
2. ~~Pyroclast M0 results → concurrency policy and coach-coordination
   choice~~ — **done (owner 2026-12-30)**: cap default **2**; above-cap
   behavior **bounded FIFO wait** (cancellable while waiting); coach
   coordination **independent** (existing coach scheduler untouched, no
   shared scheduler in M1a). M0 evidence:
   [record](../harness-m0-measurement.md).
3. MCP allowlist, credential storage, and future stdio/OAuth/server-exposure
   questions.
4. ~~Which two existing read-only training/health tools seed M1a~~ —
   **done (owner 2026-12-30)**: seed the **full existing read-only
   training/health catalog** (the positive allowlists of both registries,
   minus write tools): owner quoted *"all that's needed for a useful
   assistant. I'm not afraid of sending data, all will be in local models
   :)"* — payload size is not a constraint, local inference is. The
   read-only finance tool scope for later expansion remains open.
5. Chat/COACH UI consolidation.
6. Exercise constraint-tag curation (M2).
7. Vector thresholds (if ever needed).
8. Separate Speediance research stream.
