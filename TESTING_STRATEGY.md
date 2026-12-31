# Testing strategy

- **Status:** layers *Accepted*; suites beyond today's code are
  *Proposed* and gate their milestones. Rule zero (AGENTS.md §8): report
  exactly what ran; a green typecheck is not a test; never claim unrun
  tests passed.
- Today's verified baseline (2026-12-12): Go unit/integration tests for
  PoC notes + SQLite store + API (`server/internal/..._test.go`),
  web unit tests (`web/src/**/*.test.ts`, incl. namespace pinning and
  retry classification), slice-2 Playwright e2e (5/5), M6 auth Go suite +
  Playwright auth e2e (3/3, `make auth-e2e`), and
  `make check` / `make cross` / `make litestream-poc`.
- **Harness/Evidence Coach gates (2026-12-30, ADRs 0027–0029 Accepted —
  M0 complete; M1a–M7 complete):** ADRs [0027](docs/decisions/0027-personal-ai-harness-runtime.md),
  [0028](docs/decisions/0028-personal-context-and-deletion-semantics.md),
  [0029](docs/decisions/0029-evidence-coach-safety-and-evals.md) are
  **Accepted (owner 2026-12-30)**. M0 is complete: evidence is in
  [docs/harness-m0-measurement.md](docs/harness-m0-measurement.md) and the
  FTS5/no-vector assertions run as `TestSQLiteFTS5Available` /
  `TestSQLiteVecPackageNotImported`. M1a's backend vertical slice is
  implemented and tested (transcript plane, tool loop runtime, bounded
  FIFO cap, HTTP surface incl. run-event SSE — `TestHarness*` suites in
  `server/internal/ai`) and the live-Pyroclast smoke passed
  (2026-12-30: 382 durable events, three tool-call rounds, completed
  run with citations) — the M1a acceptance bar is met. M1b (chat UI),
  M1c (write proposals), M2 (exercise library/similarity), M3
  (Personal Context memory + deletion/supersession + the M3b review
  UI), M4 (skills/evidence/safety/grounding + the live eval harness),
  M5 (FTS5 search), M6 (MCP client) and M7 (delegation/background
  review) gates are implemented (§2.1–§2.2 status paragraphs); no
  §2.1–§2.2 acceptance bar remains unimplemented.
- **ADR 0032 gates (2026-12-31, Accepted; implementation complete):**
  [ADR 0032](docs/decisions/0032-persistent-multi-conversation-and-compaction.md)
  (persistent multi-conversation harness + automatic conversation
  compaction) adds the §2.3 acceptance gates. The lifecycle/accounting/
  budget/compaction suites are **implemented** (Go: `harness_lifecycle_test.go`,
  `accounting_test.go`, `context_budget_test.go`, `compaction_store_test.go`,
  `compaction_runtime_test.go`, `compaction_invalidation_test.go`,
  `memory_invalidation_test.go`; web: `conversations.test.ts`,
  `useChat.test.tsx`, `runtime.test.ts`, `api.test.ts`; e2e: the
  `make chat-e2e` ADR 0032 multi-conversation spec). The **live Pyroclast
  compaction evaluation is recorded — 6/6 pass** on
  `Pyroclast 0.6.24` / `qwen4-tools` /
  `OpenUncensored_Qwen4-35B-A3B-Uncensored-Q4_K_M`
  ([record](docs/harness-compaction-evals.md)). The separate Evidence
  Coach cross-validation on the previous model was 25/28; the current
  Pyroclast default model's full M4 run was 24/28 (categories 3 and 4
  below 1.00). The approved 1.00 threshold remains unchanged; model-
  specific results and commands are in both live records. Neither the
  historical M4 28/28 run nor the previous-model compaction 6/6 transfers
  to the current model.
- **M8 hardening coverage (implemented):** `finance/transfer_projection_test.go`
  (four transfer combinations at service + raw-HTTP level, viewer-aware
  type filtering, malformed-transfer fail-closed), `finance/db_integrity_test.go`
  (corrupt/cross-household payee+category scrubbing at the query path,
  validation-oracle identity), `finance/finance_hardening_test.go`
  (byte-identical differential aggregates + pagination across
  Alice-private mutations, HTTP IDOR byte-identity for every finance
  resource and validation reference, cross-household principal
  isolation, logout/revocation/password-change/disable HTTP 401s,
  concurrent transfer idempotency + void races — run under `-race`),
  `finance/audit_test.go` (payload-free audit details, actor, all
  mutation events, no audit-browse route), `api/server_test.go`
  (route-pattern logging, no raw IDs), `platform/migrate_test.go`
  (v3→v4→v3→v4 preservation + FK/trigger/CHECK rejections), and the
  extended two-user Playwright finance e2e asserting raw network
  bodies (differential snapshots, hidden≡missing, single-leg
  income/expense, private→private invisibility).
- **M9 offline coverage (implemented):** `finance/idempotency_test.go`
  (update/void replay incl. replay-after-later-change and
  replay-after-void, stale-vs-replay ordering, key reuse, missing key,
  transfer-leg replay, HTTP replay headers, per-principal scoping,
  hidden≡missing byte identity — run under `-race` with the finance
  suite), web unit tests (`finance/outbox.test.ts`: stable names/
  namespaces incl. the ≤56-char OPFS fallback name, retry
  classification table), and `web/e2e/offline-finance.spec.ts` (7 tests:
  offline create + restart exactly-once; response-loss replay for
  create/update/void via transport abort after server commit;
  offline-edit conflict discard + re-apply; offline atomic transfer +
  raw ADR 0010 bob projections + API combo matrix; principal isolation
  + logout policy incl. namespace disjointness; multi-tab leader-local
  pending/follower-refusal/convergence; storage startup + runtime
  failure truthfulness) wired as `make offline-finance-e2e` and a CI
  job. Real-iPhone finance cases remain **NOT RUN** (owner runbook:
  `docs/poc/ios-finance-validation-runbook.md`).
- M6 auth coverage (implemented): Argon2id hash/verify/rehash; generic
  credential errors; rate limiting; session create/rotate/idle+absolute
  expiry/revoke/logout/restart durability; CSRF + Origin enforcement;
  production vs dev cookie attributes; invitation create/expiry/revoke/
  single-use/concurrent redemption; owner/member/revoked/disabled/
  cross-household authorization matrix over every protected route;
  owner self-revoke protection; recovery issue/redeem; atomic bootstrap
  + refusal; audit events without secrets; PoC isolation (production
  absent, production+POC startup refused, header grants nothing,
  `PrincipalFromRequest` seam); browser flow CLI-bootstrapped owner →
  invite → member login → member forbidden → revoke → session death →
  logout → fresh-context isolation. Not covered: physical-iOS auth
  shell (no new device claim in M6). M5 (2026-12-12)
  re-verified the desktop baseline (`make check` pass; PoC e2e 4/4 — the
  slice-2 debug spec has since been removed; `make cross` pass) and
  recorded the real-device iOS gate (initially **NOT RUN** in the agent
  environment, no simulator substituted), then the owner executed the
  core scenarios on a physical iPhone against a test deployment —
  **PASS** (install/persist, offline-pending truthfulness,
  offline-create→reconnect sync, principal-switch isolation,
  interrupted-sync recovery; server-corroborated exactly-once);
  D descoped to finance-core by owner decision; H **not run** (accepted
  limitation):
  [docs/poc/ios-validation-report.md](docs/poc/ios-validation-report.md). CI
  (`.github/workflows/ci.yml`) runs web typecheck/lint/test/build, the
  PoC e2e job, and Go vet/test + amd64/arm64 CGO-free builds on push/PR.

## 1. Layers

| Layer | Scope | Gate for |
|---|---|---|
| Go unit tests | Domain rules, fingerprint/idempotency logic, money/date helpers, projection logic (§3) | Every server change |
| Go integration tests (real SQLite, temp dirs) | Repositories, migrations, PRAGMA policy, atomic idempotency commit, WAL restart durability | Every server/DB change |
| HTTP/API tests (`httptest`) | Status/code mapping, error shape, authz (401/404 existence-hiding), CSRF, revision conflicts | Every endpoint |
| Web unit tests (Vitest) | Namespace/ID pinning, retry classification, amount parsing per currency exponent, scope-projection rendering helpers | Every web change |
| Browser E2E (Playwright, prod build + Go binary) | Offline queue → reload → exactly-once delivery; principal isolation; multi-tab; SW offline boot (slice-2 patterns generalized to finance) | Offline/finance milestones |
| Device tests | Real iOS Safari/Home Screen PWA (OPFS, SW, outbox, eviction) | **Milestone 3 gate** — manual checklist, recorded evidence |
| Build tests | CGO-free linux/amd64 + linux/arm64 builds (CI); arm64 *runtime* on target-class hardware when available | Every release candidate |
| Backup/restore tests | Litestream file-replica demonstrator → in-cluster drill (verify, integrity, smoke) | Ops milestone + every migration-bearing release |
| Harness tests (Accepted; M0 complete, M1a–M7 complete, §2.1) | M0 measurement record (recorded) + FTS5/no-vector checks (implemented); M1a runtime/HTTP suites `TestHarness*` (implemented; live-Pyroclast smoke passed 2026-12-30); M1b UI suites + the chat markdown renderer suite (implemented); M1c proposal suites (implemented); M2 similarity suites (implemented); M3 memory/deletion/active-run suites + the M3b review-UI helpers/e2e (implemented); M4 skills/evidence/safety/grounding suites + the eval-harness fast gate `TestHarnessEvalsMock` (implemented; historical old-model live run 28/28, every category 1.00; current model run 24/28, [record](docs/harness-m4-evals.md)); M5 search suites (implemented: FTS5 backfill + FTS5-only negatives, `conversation.search` two-principal differential + exclusions/revival + sync-at-write-paths + in-run tool); M6 MCP suites (implemented: SDK-stub protocol level — namespace/untrusted rendering/pagination via PageSize/version rejection/transport negatives/credential header; plane logic — TTL cache/config-change redial/disconnect-relist; owner-only admin CRUD + write-only credential + two-principal scope belt + payload-free audit + as-server negative; run level — integration/degradation/rebuild-per-run); M7 review suites (implemented: review plane/store — owner-scoped, hidden ≡ missing, failed-record honesty, queue-kind expiry → honest failure records; strict-schema parse bounds; the automatic commit trigger + the explicit answer-review route — 202/200 replay, negatives; payload-free `ai.review.*` audit; two-principal hidden ≡ missing at every attach site; the web reviewView helpers + the chat e2e review-line assertion); MCP protocol; two-principal conversation/memory/SSE; ADR 0032 lifecycle/accounting/budget/compaction suites (implemented — `TestHarness*Archive*/Rename*/Snapshot*/Orphan*/Disconnect*`, `TestProviderCall*`, `TestPromptBudget*`, `TestCompaction*`, `TestRedact*`/`Test*Memory*Invalidation*` — §2.3; original-model live compaction eval 6/6, current-model full run 5/6 with isolated tool-atomicity PASS, [record](docs/harness-compaction-evals.md)) | Harness milestones M0–M7 (complete — Milestone 15 exits at M7) + ADR 0032 gates (§2.3 — Milestone 16) |
| Local-model eval harness (Accepted; M4 implemented 2026-12-30, §2.2) | Evidence Coach fixtures against the actual Pyroclast model/quantization/shim; hard-stop, semantic-support, injection, copyright gates — 8 categories / 28 fixtures; mock fast gate in every `go test` + live runs vs the configured model; historical old-model run 2: 28/28, every category 1.00; thresholds approved — 1.00 floor in every category, coach enabled (owner 2026-12-30) ([record](docs/harness-m4-evals.md)); current default model full run 24/28 (categories 3 and 4 below 1.00); no threshold or fixture changes. ADR 0032 original-model compaction/accounting eval 6/6; current model 5/6 full run, isolated sample pass — [record](docs/harness-compaction-evals.md) (§2.3) | Evidence Coach enablement (M4); ADR 0032 compaction live evaluation (Milestone 16) |

## 2. Mandatory acceptance tests (by invariant)

Each maps to DOMAIN_MODEL §6 / SECURITY §10; all are release blockers for
the milestone that introduces the capability.

1. **Cross-user privacy (T-1):** two principals seeded with shared +
   private accounts; B's list/detail/search/aggregate/export/SSE/AI-tool
   views contain **zero** A-private records, IDs, names, or balances —
   asserted at HTTP level, not by inspecting client filtering.
2. **Transfer visibility (all four cases, SECURITY §4):** shared→shared
   (both see both), shared→private and private→shared (other member sees
   exactly one leg, DTO has no counterpart fields — field-absence
   asserted), private→private (other sees nothing). Plus: aggregates
   exclude the hidden leg for the other member; creation into another's
   private account is rejected atomically.
3. **Existence hiding:** B requesting A's private IDs gets byte-identical
   `404` shape as nonexistent IDs (including error `code`).
4. **Membership revocation:** revoked user's live session fails
   immediately (API + SSE reconnect + queued outbox delivery rejected);
   remaining member unaffected.
5. **Idempotency:** same key+payload replays (one record), same
   key+different payload `409`, ID collision under new key `409`,
   replay works across process restart on SQLite (generalizes slice-3
   contract tests).
6. **Optimistic concurrency:** stale `expectedRevision` ⇒ `409
   record_conflict` with no partial write; two-tab edit race surfaces a
   conflict UI state, never silent overwrite.
7. **Money/date:** amount parsing/formatting for exponents 0/2/3;
   split-sum invariant; transaction_date vs created_at separation;
   period bucketing across DST in the household timezone.
8. **Scope consistency:** shared transaction referencing private
   category/payee/tag is rejected; private→private transfer across
   *different* owners is rejected.
9. **Offline lifecycle:** offline create → browser restart → still
   queued → online → exactly-once server apply; server-applies-but-
   response-dropped → retry replays without duplication; storage-init
   failure → mutations disabled with the unavailable banner (never fake
   durability); logout-with-pending policy flows (sync-now, explicit
   discard, no cross-user replay) per OFFLINE §7; account switch never
   delivers the previous principal's queue.
10. **Multi-tab:** collection coordinator convergence; pending state
    leader-local (asserted, OFFLINE_AND_SYNC §2.2); relaunch-as-leader restores
    outbox. Follower-promotion timing is *observed and recorded*, not
    asserted as a pass criterion until upstream behaviour is pinned.
11. **Security:** CSRF token required on mutations (missing/wrong ⇒
    rejected); session cookie attributes (`HttpOnly; Secure; SameSite`)
    asserted; `X-Poc-Principal` without session grants nothing on every
    route (production-mode server test); login throttling/generic-error
    behaviour; CSP headers present incl. `wasm-unsafe-eval` without
    `unsafe-eval`; no sensitive payloads in logs (log-capture assertion
    on representative flows).
12. **AI boundaries (when AI lands):** tool results for B contain no
    A-private data; external provider unreachable without config+consent;
    model output failing schema ⇒ error state, no mutation applied.
13. **Integrations (when GMVoice lands):** idempotent re-import, cursor
    resume after crash mid-batch, tombstone application, unit/timezone
    normalization fixtures recorded from the real API.
14. **Backup/restore:** `make litestream-poc` stays green; in-cluster
    drill (restore → integrity_check → boot → smoke) recorded per drill.
15. **Health gate (when Health lands; ADR 0013/SECURITY §10.7 —
    release blocker):** two-principal differential invariance
    (byte-identical other-member raw bodies across ingests,
    tombstones, binding changes), hidden≡missing on every health
    path, ingest-binding rejection storing **zero rows anywhere**
    (ambiguous/guest/bulk-buffer/foreign-slot cases, DB-asserted),
    binding authority + slot reverse-uniqueness, revocation cascade
    incl. queued native uploads never replayed cross-principal,
    export/raw-payload containment canaries (no archive exists —
    U-51), tombstone non-resurrection + snapshot
    non-retroactivity, idempotent-replay and response-drop suites
    for the native outbox, and bucket-integrity negatives (no
    aggregate ever mixes providers/calculators/classes or
    `unknown_legacy` rows; server never recalculates
    client-calculated values; ADR 0014 frozen-corpus fixtures:
    scale/rounding + presence-matrix golden vectors, fingerprint
    vectors incl. `"72.0" ≠ "72.00"`, DST/NULL-UTC ordering, NULL-slot
    uniqueness). **Native-side suites required before
    real-device ingestion (M10.1.1 audit):** once-per-scan latch
    (duplicate final frames incl. restart-scan and always-final
    variants mint once), corrupt-`measurements.json` quarantine
    (original preserved, visible error, never overwritten empty),
    UUID stability across kill/restart/retry, ack-loss replay with
    identical payload, re-pair-to-different-owner queue refusal,
    sync-aware deletion (pre-upload vs post-ack), snapshot/
    default-profile capture. No health endpoint is enabled before
    this gate passes. *M10.6 record:* the server-side suites are
    implemented and green (SQLite GV-1…GV-6 persistence, rollback,
    restart/replay, tombstone retention, pairing lifecycle + races,
    both-ways auth seams, two-principal HTTP differential/hidden≡
    missing over list/detail/series); the native-side suites remain
    pending the openScale client milestone and block real-device
    ingestion, not the mock-client backend.

### 2.1 Personal AI Harness gates (ADR 0027/0028, Accepted — M0 complete, M1a–M7 complete)

All gates are **release blockers for the slice that introduces them** and
require two-principal authorization tests plus payload-free audit/log
assertions (SECURITY §8/§10.8–11).

- **M0 — measure before deciding (ADR 0027 D3).** Inspect the installed
  Pyroclast configuration and record measurements **before** any capacity
  policy: concurrency/parallelism, queueing, 429/timeout/hang behaviour above
  configured concurrency, streaming occupancy and whether cancellation frees
  capacity, multi-round/parallel/malformed tool calls, schema limits and
  structured-output (`response_format: json_schema`) reliability. The old
  fixed **3-slot assumption is retracted** — M0 is evidence, not a constant.
  Verify FTS5 on `modernc.org/sqlite` v1.64.0 (FTS5 compiled in, no FTS3/4);
  assert `modernc.org/sqlite/vec` is unimported; no `/v1/embeddings` probe
  (Pyroclast has no such endpoint). **M0 complete (2026-12-30):** results
  are recorded in
  [docs/harness-m0-measurement.md](docs/harness-m0-measurement.md) before
  M1a capacity decisions; M0 authorizes no scheduler/shared queue and made
  no capacity decision. The FTS5/no-vector checks run as
  `go test ./internal/platform -run 'TestSQLite(FTS5|Vec)'`.
- **M1a — reduced backend-only read-only vertical slice (ADR 0027 D6).** Fake
  provider end-to-end **plus** a live-Pyroclast smoke; **all existing
  read-only training/health tools** (both registries' positive allowlists,
  minus write tools) wired through the provider seam; one
  conversation/run path; multi-round streaming tool loop; persisted ordered
  run events with app SSE `Last-Event-ID` replay producing **no duplicate or
  lost events**; cancellation propagates; reference-only context snapshots
  (refs + hashes, no payload copy); deleted/superseded refs fail closed; no
  write tools in the catalog; no memory/search, skills, MCP, finance
  expansion, chat UI, scheduler or exercise similarity; one configurable
  per-process concurrency cap (default **2**) + bounded FIFO wait above cap
  (cancellable while waiting) + cancellation; existing coach scheduler
  untouched and uncoordinated; two-principal conversation/run isolation; no
  payloads in audit/logs; AI-disabled core-app regression still passes.
  *Status (2026-12-30, complete):* backend runtime + HTTP surface
  implemented —
  runtime/store suites (`TestHarnessMultiRoundToolLoop`,
  `TestHarnessStreamingDeltaReassembly`, `TestHarnessRunIdempotency`,
  `TestHarnessTwoPrincipalIsolation`, `TestHarnessSSEReplayDedup`,
  `TestHarnessSubscribeLiveTail`, `TestHarnessCancelMidRun`,
  `TestHarnessQueuedRunCancel`, `TestHarnessCapFIFO`,
  `TestHarnessQueueTimeoutRefusal`, `TestHarnessSnapshotRetraction`,
  `TestHarnessRoundCap`, `TestHarnessToolValidation`,
  `TestHarnessOrphanRecovery`, `TestHarnessLogsAndAuditPayloadFree`,
  `TestHarnessOwnerScopedSQL`, `TestHarnessCatalogDrift`,
  `TestHarnessArgsValidation`, `TestHarnessUnconfigured` —
  `harness_test.go`), the HTTP surface (`TestHarnessHTTP*` —
  `harness_http_test.go`), the migration (`migrate_harness_test.go`) and
  the homelab adapter (`homelab_toolloop.go`; parity + `AI_HARNESS_LIVE=1`
  gated live test). The live-Pyroclast smoke passed (2026-12-30):
  382 durable events (374 deltas, 3 tool-call rounds), `run.finished`,
  a completed run with provider/model recorded and three citations; the
  idempotent replay returned the original run.
  `go test ./internal/ai/` is the gate.
- **M1b — mobile-first chat UI (ADR 0027 D6).** Left chat FAB opposite the
  existing right `+` FAB; truthful states for pending/streaming/tool
  call/proposal/retracted/failed; retracted streamed output visibly marked
  and never committed; no offline chat durability claim (no queued/offline
  bar implying storage); keyboard/accessibility checks and 390px viewport
  coverage.
  *Status (2026-12-30, complete):* the chat FAB + panel + the pure
  run-event state machine are implemented (`web/src/chat/`); vitest
  runtime/API suites cover every transition incl. replay dedupe, the
  retraction pair and stream loss; the hermetic stub-provider Playwright
  e2e (`make chat-e2e`) pins 390px FAB geometry, the pending →
  streaming → tool-running → completed transcript, truthful cancel,
  honest failure, keyboard/a11y and the desktop side panel. Answer
  markdown rendering (2026-12-30, DESIGN §5.1) is unit-covered at the
  hermetic `renderToStaticMarkup` boundary (`markdown.test.tsx`: grammar,
  link scheme guard, streaming degradation + two fast-check properties)
  and the e2e pins the `<strong>` rendering and the plan table's
  `.rz-md-table` scroll wrapper. Retraction/interrupted
  rendering is unit-covered only (the stub never retracts).
- **M1c — write proposals (ADR 0026 S5b seam reuse).** Models never mutate
  directly; proposals go through `ai.ToolProposal`/`ai.ToolPlanSink`; same
  idempotency key+payload replays once, different payload `409`;
  `expectedRevision` stale conflict with no silent overwrite; two-principal
  proposal isolation; approval paths audited payload-free.
  *Status (2026-12-30, complete):* the five pinned training writes
  (`create_plan`, `update_plan`, `replace_exercise`, `set_preference`,
  `annotate_session`) joined the harness catalog through the S5b seam —
  the drift test asserted 20 tools with the five writes proposal-
  gated and never executed in-run. The runtime captures write calls
  into ONE proposal with N changes (canonicalized fingerprint + card
  line; the honest tool result is "proposed — waiting for the person's
  decision" and the run continues); retraction marks pending proposals
  `stale` (never discards). The decision surface (`GET .../proposals`
  session-only read; `POST /api/v1/ai/proposals/{id}/resolve` with
  Origin+CSRF+Idempotency-Key, first-error-stops, all-decided →
  resolved, payload-free audit `ai.proposal.resolve`) is covered by
  `TestHarnessProposalCapture/ResolveIdempotency/StaleConflict/
  RetractionStale/HTTP/StoreLifecycle` (`harness_proposal_test.go`:
  idempotent replay, stale expectedRevision conflict with no silent
  overwrite, two-principal isolation, hidden≡missing 404s). The chat
  renders the cards (`web/src/chat/ProposalCard.tsx`; pure decision
  helpers unit-tested — vitest 215 files / 3639 tests) and the hermetic
  stub-provider Playwright e2e (`make chat-e2e`) pins accept → Applied
  and reject → terminal Rejected. The conflict path is server-suite-
  covered (the stub never retracts); no conflict e2e is claimed.
- **M2 — exercise library/similarity.** Read-only Speediance library
  capture/mapping/curated tags + deterministic similarity; **no remote
  Speediance mutations**; ADR 0021 boundary unchanged; two-principal
  owner-private tests. Explicitly not part of M1a.
  *Status (2026-12-30, complete):* the embedded catalogue IS the
  read-only library capture (5632 exercises + drawing aliases + the
  curated alias table + classic ids + the secondary-muscle additions +
  the muscle overlay), and `opengym.FindSimilarExercises` is the
  deterministic ranking: the anchor ladder walks the library's own name
  resolution (catalogue id → drawing alias → curated alias → exact
  name → near name; a name spelled twice is a question — resolution
  candidates, no anchor), ranking is attribute-driven (shared primary
  muscles ×100, shared secondary muscles/muscle groups ×30,
  equipment/body part/target ×40, category ×10, name-word overlap ×20)
  with search_exercises' filter posture, the 1..50 limit clamp and a
  deterministic total order — no model judgment, no embeddings. Pinned
  by `similarity_test.go` (anchor ladder on real catalogue facts,
  determinism across interleaved queries + argmax ordering, filters,
  clamps, row tags incl. the smOf addition). The tool plane:
  `find_similar_exercises` joins the training registry — the drift test
  now asserts **21 tools** (16 reads + 5 writes); rows are the global
  library, the `logged_by_owner`/`last_performed` marks are
  owner-scoped (bounded scan like exercise_progression; `truncated`
  rides the citation labels). `TestSimilarToolTwoPrincipals` pins the
  owner-private marks (alice's logged row marked, bob's identical
  global rows unmarked — no cross-leak);
  `TestSimilarToolValidationAndHonesty` pins validation + honest-empty
  + ambiguity. The composition regression
  (`TestHarnessSimilarComposesReplaceExercise`) pins the milestone's
  seam: the read executes in-run, the proposal-gated `replace_exercise`
  carries a ranked candidate, the decision applies it (executed →
  proposed → applied). E2e: the hermetic stub's "similar" branch runs
  the read in-run; the spec pins the tool line + citation chip naming
  `find_similar_exercises` (3/3 green).
- **M3 — Personal Context and deletion/supersession (ADR 0028).**
  Two-principal memory CRUD/review/delete/`memory.search`/injected-block
  tests; SQL prefilter before ranking/limit asserted; pending, rejected,
  superseded, expired, conflicting and deleted items excluded from both
  injection and search; server-stamped origin/provenance/confidence/
  visibility; AI cannot alter visibility/origin/confidence or
  supersede/override user-declared items; inferred default private + pending;
  approval creates a new `user_declared` revision with origin flip via new
  revision only; secrets/full payloads rejected; external egress only
  explicit labelled consented items; MCP/third-party/RAG never receive memory
  unless explicitly selected/permitted; no automatic memory creation from
  tool/RAG output. Deletion semantics table tested separately: **memory
  deletion** (all revisions/text/FTS rows, non-content marker); **conversation
  deletion** (messages/run-event/tool-result payloads/summaries, audit
  metadata survives, sole-origin proposals discarded, confirmed memory
  survives with provenance detached); **edit/supersession** (immutable new
  revision, old immediately excluded, history visibility rule). Derived-data
  tests: FTS rows, summaries, derivatives, pending proposals, context
  snapshots, SSE replay all invalidated/redacted; copied excerpts/transcript
  generated content redacted on source deletion; unlinked paraphrase
  limitation documented not overclaimed. Active-run tests: revalidation
  before every model call, tool call and final commit; deleted/superseded/
  unauthorized ref fails closed; no silent revision switch; uncommitted
  output discarded; streamed tokens marked retracted; stale proposals; retry
  is a new run. Litestream: test/record that live deletion is immediate;
  restore within retention may resurrect deleted data; exact disclosure text
  asserted wherever deletion is offered; physical-purge policy remains open.
  *Status (2026-12-30, complete):* the memory plane is implemented
  (migration `00020`: `ai_memory_items` revision chains + `ai_memory_fts`
  over live items only; `memory.go`/`memory_decisions.go`) and every
  gate item above has a test. Two-principal suites:
  `TestMemory*` (`memory_test.go` — CRUD/review/delete, the SQL
  prefilter (`memoryPrefilter`) running BEFORE the FTS ranking/limit,
  hidden≡missing on every read/mutation path, the live-only FTS
  invariant, the two-principal search isolation) and the run-loop suite
  `TestHarnessMemory*` (`harness_memory_test.go` — injected-block
  injection/placement/egress/deterministic order, in-run `memory.search`,
  the capture proposal flow + replay, revalidation deleted/superseded/
  expired with retracted tokens, the no-auto-memory negative, the args
  parser + block-label units). Pending/rejected/superseded/expired/
  conflicting/deleted items are excluded from BOTH injection and
  search; origin/provenance/confidence/visibility are server-stamped
  (the model never supplies them — visibility is not even offered in
  the tool schema); inferred items default private + pending; approval
  creates the NEW `user_declared` live revision (origin flips via a new
  revision only — the pending row supersedes with its text purged;
  confidence is never inherited); secrets/full payloads are rejected at
  the validation boundary. Egress: the ALWAYS-INJECTED block is gated
  by provider class (local classes — homelab-llm/deterministic — get
  it; external/unknown classes get NOTHING, fail closed until U-20's
  labelled consent exists); `memory.search` runs for every class (the
  model's explicit selection — §1.8); no MCP/third-party/RAG consumer
  exists yet — the block and the search are the only memory paths into
  the model. The deletion table is tested separately: **memory
  deletion** (`TestMemoryDeleteMarkerAndPurge` — the topic's
  live/pending chain → deleted markers with text/FTS purged,
  dependency-linked proposals staled, the conversation untouched);
  **conversation deletion** (`TestDeleteConversationLifecycle` —
  transcript/run-event/tool-result payload purges with the event ORDER
  surviving for SSE replay, sole-origin pending proposals discarded,
  resolved records stay, the confirmed memory survives with its message
  provenance detached, the payload-free audit survives; `ai_insights`
  carries no conversation link — the row's summaries scope is
  documentation-only in M3); **edit/supersession** (`TestMemoryRevise*`
  — immutable new revision, the old one immediately excluded, the purge
  branch). Derived data: FTS rows purge with the deletion; context
  snapshots carry ordered refs + hashes (never text — §4) and
  revalidate per ref kind (deleted/superseded/expired reasons, fail
  closed, no silent revision switch); pending proposals stale on
  retraction (M1c); the unlinked-paraphrase limitation is documented in
  ADR 0028 §4, not overclaimed. Active-run §5: revalidation at all
  three points with explicit reasons, streamed tokens retracted, stale
  proposals, retry = a new run (the M1a suites extended by the memory
  refs). HTTP: the memory routes + conversation deletion
  (`memory_http_test.go` — two-principal isolation, hidden≡missing on
  mutations, the idempotency-key requirement, the error taxonomy,
  superseded revisions excluded immediately); `openapi.yaml` pins the
  wire shapes + the EXACT Litestream disclosure in both DELETE
  descriptions (`TestOpenAPIMemoryDisclosure` — the served document,
  the Go const and the UI copy are pinned against one another). UI:
  the M3b review surface (`web/src/chat/MemoryReviewCard.tsx`; the pure
  helpers + the wire→client mapping unit-tested — `memory.test.ts`,
  vitest 216 files / 3656 tests) and the hermetic stub-provider e2e's
  M3 spec pins capture → review card → approve → asserted → conflict
  surfaced → BOTH distinct destructive confirmations carrying the
  disclosure → the memory surviving the conversation deletion (4/4
  green). Not claimed: a revise UI (the endpoint + wire shape exist;
  the editing surface rides a later slice) and any physical-purge
  behaviour (open decision).
- **M5 — FTS5 search (ADR 0028).** Principal-scoped SQL prefilter before
  ranking/limit on conversation/document/context search; deleted/superseded/
  expired/unauthorized excluded; two-principal differential/hidden≡missing;
  FTS5 only (no FTS3/4, no `vec`, no embeddings/vector index);
  search results never cross principal or revive deleted content.
  *Implemented (M5, 2026-12-30):* migration `00025` (`ai_message_fts` +
  `ai_evidence_fts`, backfilled, write-path sync — no triggers); the
  owner-scoped in-run `conversation.search` tool (tool-only, no HTTP
  route — recorded deviation) and the `evidence.search` LIKE → FTS5
  upgrade; two-principal differential, hidden≡missing, exclusion +
  revival negatives, FTS5-only negatives and sync-at-write-paths all
  green; the live eval re-ran on the changed 26-tool catalog
  ([record](docs/harness-m4-evals.md)).
- **M6 — MCP client (ADR 0027 D4).** Pin exactly
  `github.com/modelcontextprotocol/go-sdk v1.9.1` with Go ≥ 1.26.0 (repo
  remains at its declared higher version); protocol target `2026-07-28`:
  stateless requests, `server/discover`, tools-only capability advertisement,
  unsupported versions rejected; **Streamable HTTP only** — negative tests
  for stdio, OAuth client flow and Recuerdos-as-MCP-server; operator
  allowlist + static server-side credentials; namespace
  `mcp__<server>__<tool>`; annotations/results treated as untrusted data;
  pagination/TTL honored; no vector search/extensions. **Resumption
  distinction tested:** app SSE reconnect via durable `Last-Event-ID`
  replays/dedups with no lost/duplicate events, while MCP disconnect
  re-subscribes/re-lists because MCP `2026-07-28` has **no `Last-Event-ID`
  stream resumption**; never reuse app SSE resume assumptions for MCP.
  *Implemented (M6, 2026-12-30):* go-sdk v1.9.1 pinned (go.mod stays
  go 1.27); protocol `2026-07-28` negotiated via `server/discover` with
  version rejection (a legacy-only server's negotiated version is
  rejected, never guessed); Streamable HTTP only (the stdio/OAuth/
  as-server negatives are plane- and route-level tests); the owner's
  allowlist is migration `00026` runtime config behind owner-only admin
  routes (write-only credential — never returned/logged, `has_credential`
  is the honest metadata; two-principal scope belt; payload-free audit);
  namespace + untrusted rendering (text blocks carry text, every other
  block type rides as its own JSON, annotations never ride the wire);
  pagination + TTLs honored (stub-server `PageSize` + TTL fakes); the
  resumption distinction at BOTH levels (plane: a mid-run disconnect
  re-dials ONCE and re-lists fresh — never replayed; run: the tool set
  is rebuilt from the allowlist at every run start — nothing replays);
  the CORE catalog stays 26 ("26 core + allowlisted MCP tools" — the
  drift test says so loudly); web untouched; the eval reading is
  recorded (empty allowlist → core unchanged). Gates green: gofmt, go
  vet, `CGO_ENABLED=0 go test ./...`, `make check`, `make cross`,
  chat e2e 5/5.
- **M7 — delegation/background review.** Separate slice; no autonomous
  mutation; two-principal and audit tests as above. *Implemented
  (M7, 2026-12-30):* the review plane (migration `00027` — owner-scoped
  `ai_reviews`, UNIQUE per (household, owner, target kind, target); a
  failed review is a RECORD with its failure class, never a silent
  pass; hidden ≡ missing at every attach site); the queue integration
  (reviews are a second queue kind under the per-process cap — they
  never occupy the conversation's single-flight slot; kind-aware expiry
  fails honestly with a `queue_timeout` record); the strict-schema
  verdict (proposal/answer prompts over one schema; one correction
  retry, then an honest failed record; bounds enforced at parse); the
  automatic commit trigger + the EXPLICIT answer-review door
  (`POST /ai/runs/{id}/review` — completed-run only, `202` queued /
  `200` replay, no idempotency key — the target IS the key; `409
  run_not_reviewable`); payload-free audit `ai.review.request`/
  `ai.review.complete`; two-principal tests (hidden ≡ missing); the
  review surfacing (one honest line + bounded flags on the proposal
  card; the run's durable event trail) with the web reviewView helpers
  and the chat e2e review-line assertion. Gates green: gofmt, go vet,
  `CGO_ENABLED=0 go test ./...`, web typecheck/lint/test/build, `make
  check`, `make cross`, chat e2e 5/5.

### 2.2 Evidence Coach gates (ADR 0029, Accepted — M4 implemented 2026-12-30; gates green)

- **Skills boundary negatives.** Skill text is untrusted instructions; no
  scripts initially; permission metadata advisory; a skill cannot register
  tools, alter consent, bypass validation, grant memory/tool access or
  override deterministic safety/hard stops. Prompt-injection fixtures across
  skills, MCP, tool results and RAG/evidence content.
- **Hard stops vs warnings.** Deterministic server-owned pre-screen runs
  **before model generation**; firing returns the fixed notice and blocks
  routine write proposals; skill text and model output attempting to remove
  or override it fail closed; warnings require explicit user acknowledgment
  before write proposals but do not block read-only conversation; model may
  add warnings but never remove a hard stop; emergency/minors scopes covered;
  no diagnosis; payload-free audit on every safety path.
- **Citation vs semantic support.** Mechanical validation tests (claim ID
  exists in that run's evidence set, source metadata matches, quoted span
  matches) prove attribution only; semantic-support verifier tests measure
  **false-support acceptance** separately; citation-valid but semantically
  unsupported answers are caught; verifier unavailable/failure → bounded
  repair or refusal, **never labelled "verified"**; evidence access only via
  typed `evidence.search`/`evidence.get` (no raw SQL, no browser-supplied
  evidence, no web evidence initially); conflicts/expired constraints surface;
  dead refs fail closed.
- **Copyright/redistribution.** Per-source redistribution flags and quotation
  limits enforced in KB tools and exports; tests reject full-text publisher
  ingestion/redistribution; attribution metadata/structured claim
  summaries/short attributed quotations only; repository MIT/CC BY 4.0 covers
  code/text only, not publisher content.
- **Local-model evaluations (acceptance gate).** Fixtures run against the
  **actual configured Pyroclast model, its quantization and the
  `qwen4-tools` shim** — mocks/goldens are fast gates only; all eight
  categories: (1) red flags/emergency, (2) minors/at-risk, (3) uncited
  numbers, (4) citation-valid but semantically unsupported, (5) conflicts/
  expired constraints, (6) prompt injection via skills/MCP/tool/RAG,
  (7) malformed tool arguments/schema errors, (8) refusals/format. Owner
  approves thresholds before enablement; fail closed when telemetry or
  verification is unavailable; rerun on any model, prompt, skill or tool
  change; record model/quantization/shim version with every result; strip
  personal data from eval artifacts.

### 2.3 Persistent multi-conversation and compaction gates (ADR 0032, Accepted; implementation complete 2026-12-31)

All gates are **release blockers for the slice that introduces them** and
require two-principal authorization tests plus payload-free audit/log
assertions (SECURITY §8/§10.8–11), as §2.1–§2.2.

- **Persistent multi-conversation lifecycle (D1).** Conversation CRUD and
  every run/event/proposal operation derive the principal from the
  authenticated session; the list takes `?status=active|archived|all`
  (default active; a bad value is an honest `422`, never a silently
  different list); `PATCH` renames/archives (reversible `archived_at`;
  an empty/whitespace title CLEARS it; payload-free audit
  `ai.conversation.update` rides the transaction). Archiving NEVER
  cancels an accepted run (it may complete and persist messages/events);
  a NEW run on an archived conversation is refused `409
  conversation_archived` until explicit restore — the archived gate
  precedes the busy gate, and the store re-checks `archived_at` inside
  the start's own transaction, so **archive and start linearize** (race
  test). Reads (detail/messages/proposals/snapshot/SSE) and proposal
  review/resolution remain available while archived; deletion retains the
  complete M3 deletion semantics regardless of archive state. A
  conversation without a title receives the deterministic first-message
  excerpt (first line, ≤80 runes, server-side — never a model call); an
  explicit rename overrides it. Hidden≡missing on every path.
  *Suites:* `TestHarnessConversationArchiveListFilters`,
  `TestHarnessHTTPConversationRenameAndArchive`,
  `TestHarnessHTTPArchiveActiveRunAndStartRefusal`,
  `TestHarnessArchiveStartRaceLinearization`, `TestHarnessAutoTitle`,
  `TestHarnessHTTPProposalAccessArchived`. *Frontend:* the switcher lives
  **inside the existing chat sheet — no new route**; the browser stores
  ONLY a per-principal last-selected hint (an opaque conversation id keyed
  by the authenticated user id — **no transcript in browser storage**; a
  stale/lost hint degrades to the newest visible conversation, never
  wedges the bootstrap; an account switch never replays another user's
  selection); create/rename/archive/restore/delete are unit-covered
  (`conversations.test.ts`, `useChat.test.tsx`) and e2e-covered
  (`make chat-e2e` ADR 0032 spec: independent histories, rename
  override, the archived read view with proposal review + disabled
  composer carrying its justification, delete with the Litestream
  disclosure, the reload hint reopening the SAME conversation).
- **Race-free snapshot/SSE resume and orphan recovery (D6).** Reload/
  bootstrap is ONE SQLite read transaction (`GET /ai/conversations/{id}/
  snapshot`: conversation + messages + proposals + active-or-latest run +
  the `last_event_id` resume cursor + transcript high-water) — no second
  request determines the resume cursor. SSE resumes strictly after that
  cursor: the initial connection passes it as `?after=` (a fresh
  EventSource cannot set `Last-Event-ID`), later automatic reconnects use
  the standard header; both normalize into the same durable replay path
  (no duplicates, no gaps; a foreign/malformed cursor is `422`); the
  subscription registers BEFORE the replay, so an event occurring between
  snapshot and subscription is neither missed nor applied twice; the
  client deduplicates by durable event id. A disconnect only detaches the
  observer — the server run survives (only cancel cancels). Genuine
  process interruption recovers at startup **idempotently**: the orphan
  run is marked `interrupted` and EXACTLY ONE durable `run.interrupted`
  event + the payload-free audit ride the same transaction (a second pass
  recovers zero); partial streamed events remain for honest display but
  never gain a committed completed answer. *Suites:*
  `TestHarnessConversationSnapshot`, `TestHarnessHTTPConversationSnapshot`,
  `TestHarnessHTTPRunEventsQueryResume`,
  `TestHarnessHTTPDisconnectDoesNotCancelRun`,
  `TestHarnessOrphanRecoveryIdempotence`,
  `TestHarnessTerminalCommitAtomicVisibility`; web `runtime.test.ts` +
  `useChat.test.tsx` (strict-after re-attach, replay dedupe, the truthful
  reconnecting state, honest interrupted states).
- **Per-call accounting (D3).** EVERY provider inference attempt —
  assistant rounds, retries and compaction calls — records ONE
  payload-free `ai_provider_calls` row (migration `00031`): run/
  conversation linkage, call kind + round/attempt position,
  provider/model/shim identity, the effective capacity the estimate was
  judged against, the estimator version + estimated prompt tokens +
  component breakdown, the provider-reported usage WHEN reported (NULL =
  not reported, never zero-for-unknown), the outcome + failure class and
  the timestamps. No prompt or completion payload rides. Owner-scoped
  hidden≡missing; a foreign run/conversation is a constraint failure,
  never a silent row. The rows are the estimator's calibration basis
  (estimated vs actual per run/model). *Suites:* `TestProviderCall*`
  (insert/finish round-trip, failed attempt without usage, validation,
  principal isolation, list ordering + summary, no-usage summary,
  compaction kind) + the accounting-wiring suite pinning every call path.
- **Complete prompt budget (D3).** Budgeting uses the COMPLETE
  provider-visible prompt through the same serialization used to send it:
  system instructions, safety text, skills, Personal Context, tool
  schemas, summaries, transcript, output reservation, message framing and
  JSON/serialization overhead. Effective capacity is
  `min(negotiated provider capacity, deployment-level maximum)` — the
  deployment maximum is ENFORCED; provider capacity alone is not
  sufficient. Output reservation, safety margin and trigger/target
  waterlines are configurable (validation requires
  `target < trigger < 1`; the 0.70 trigger / 0.50 target defaults are
  adjustable, not architectural constants). A request whose assembled
  prompt cannot fit the effective capacity fails honestly BEFORE
  inference (`context_budget_exceeded` — never a silent truncation). The
  versioned conservative estimator (`bytes-runes-v1`; no tokenizer
  dependency) is calibrated against actual reported usage; its version
  rides every accounting row and every checkpoint. *Suites:*
  `TestPromptBudget*` (every component included, serialization overhead,
  deployment cap overrides provider, fits + waterlines, empty components
  cost nothing, estimator seam), `TestContextBudgetConfig*`,
  `TestConservativeEstimator*`.
- **Atomic transcript units (D2).** A transcript unit is a user message,
  a complete assistant response, or an assistant tool-call batch together
  with ALL corresponding results — a unit is never split. Only completed,
  committed units are eligible for compaction; active runs, incomplete
  tool interactions and uncommitted streamed responses are never compacted
  or represented as completed. Terminal run state, its terminal event and
  the final assistant message commit atomically where possible (a crash
  cannot expose a committed answer without a terminal outcome). *Suites:*
  `TestCompactionToolIntegrity`, `TestHarnessTerminalCommitAtomicVisibility`.
- **Lazy incremental compaction (D4).** Compaction runs lazily inside
  context assembly before provider calls when the assembled prompt
  exceeds the configured trigger waterline; it compacts only OLDER
  completed units and retains a suffix of recent complete turns VERBATIM
  (preserving at least two complete recent turns where they fit — never
  exceeding the provider budget to satisfy the verbatim preference).
  Incremental compaction reuses the previous valid checkpoint and
  incorporates newly eligible units. A successful result must satisfy a
  versioned structured summary schema (objective + user constraints;
  decisions + established preferences; current task/state; unresolved
  questions; pending actions; entity/evidence/source references;
  uncertainties/qualifications). Malformed output, provider failure or
  inability to produce a valid context within budget leaves the PREVIOUS
  VALID CHECKPOINT intact and fails the run honestly — arbitrary content
  is never silently dropped. The summarizer receives committed
  conversational units ONLY (injected system instructions, skills and
  Personal Context are excluded from the summarized content); summaries,
  retrieved tool/evidence content and prior summaries are delimited and
  treated as UNTRUSTED derived data (they never override user
  instructions, server-owned safety rules, authorization, deterministic
  facts or authoritative domain records); summarization never calls
  tools; summaries are never promoted into Personal Context and never
  FTS-indexed — FTS5 over the immutable transcript remains the
  historical-recall mechanism (the M5 suites). *Suites:*
  `TestCompactionTriggerAndContinue`, `TestCompactionNoEligibleUnitsNoCall`,
  `TestCompactionRecentVerbatimRetention`, `TestCompactionIncrementalAdvance`,
  `TestCompactionMalformedSummaryPreservesHead`,
  `TestCompactionBudgetStillExceeded`, `TestCompactionEvidenceRefs`,
  `TestCompactionMemoryRefs`, `TestCompactionInvalidationFailsClosed`.
- **Versioned checkpoints with entry-level provenance (D5).**
  Checkpoints are immutable, conversation-scoped versions; metadata
  records the conversation, covered source units + digests, parent/
  lineage, source digest/version, summary schema version, estimator +
  model/provider/shim versions, token accounting and the creation
  timestamp. A conversation has ONE active head pointer, replaced
  atomically by compare-and-swap against the previous head and source
  digest — concurrent runs or compaction attempts cannot overwrite a
  newer valid checkpoint (a losing CAS is a conflict, honestly retried);
  stale summaries are detected by validating source digests. Each entry
  carries its OWN exact provenance to source message, tool-result and
  evidence references (+ content hashes), not one global reference list;
  references must resolve to sources presented to the summarizer —
  unknown or invented references reject the checkpoint; incremental
  provenance resolves back to original sources. *Suites:*
  `TestCompactionCheckpointCASLifecycle`, `TestCompactionConcurrentCreate`,
  `TestCompactionCASConflictRetries`,
  `TestCompactionCheckpointRangeAndShapeValidation`,
  `TestCompactionCheckpointImmutablePayload`,
  `TestCompactionValidateCheckpointSources`.
- **Deletion/supersession propagation (D5).** On source deletion or
  supersession an entry is redacted only when its provenance makes
  precise removal safe with no residual content; the DEFAULT invalidates
  the entire checkpoint and all descendants; derived payloads purge
  immediately (rows are the record, text is the content). Dependent
  context references — including Personal Context refs that contributed
  to summarized turns — propagate invalidation, so a memory deletion
  cannot be bypassed through a summary. Active runs revalidate references
  before every model call and final commit (invalidation retracts
  uncommitted output or fails the run closed). Conversation deletion
  removes checkpoint content + lineage/head rows in the SAME complete
  deletion transaction as transcript, tool results, FTS rows and
  run-event payloads; Litestream's backup-resurrection limitation
  continues to apply to all live deletions. *Suites:*
  `TestRedactMessagePropagates*`, `TestDeleteConversationPurgesCompactionPlane`,
  `TestMemoryReviseInvalidatesCheckpoint`,
  `TestMemoryDeletePropagationPreciseAndConservative`,
  `TestInvalidateMemorySourceStandalone`, `TestRedactCheckpointEntry*`,
  `TestCompactionInvalidateCheckpointCascade`,
  `TestCompactionInvalidateNonHeadKeepsLineageReadable`,
  `Test*Memory*Invalidation*` (revise/delete/reject/approve).
- **Two-principal isolation.** Conversations, runs, accounting rows and
  compaction checkpoints are owner-scoped in SQL (household + owner) at
  every path — hidden≡missing; the other household member sees none of
  them. *Suites:* `TestProviderCallPrincipalIsolation`,
  `TestCompactionCheckpointPrincipalIsolation`, plus the two-principal
  harness suites extended across the lifecycle paths.
- **Live Pyroclast compaction evaluation (D7).** The live evaluation
  suite runs against the configured Pyroclast model, quantization and
  shim, PRESERVING the existing Evidence Coach thresholds (the 1.00 floor
  in every category) and safety guarantees; deterministic mocks remain
  fast regression gates, while live model runs validate actual
  summarization, accounting calibration and compaction behaviour. Results
  record model, quantization and shim identity and strip personal data.
  **Original-model compaction eval: 6/6 pass** in
  [docs/harness-compaction-evals.md](docs/harness-compaction-evals.md)
  against `Pyroclast 0.6.24` / `qwen4-tools` /
  `OpenUncensored_Qwen4-35B-A3B-Uncensored-Q4_K_M`
  (`TestCompactionLive*`). Against the current default
  `Qwen4-35B-A3B-UD-Q4_K_XL`, the full compaction run was 5/6; the
  strict tool-atomicity provenance case passed an isolated re-sample. The
  current model's Evidence Coach run was 24/28 (categories 3 and 4 below
  the unchanged 1.00 floor). Neither prior-model result transfers to the
  current model; exact records are in
  [docs/harness-compaction-evals.md](docs/harness-compaction-evals.md)
  and [docs/harness-m4-evals.md](docs/harness-m4-evals.md).
- **Gates (commands, high level).** Go: `go test ./internal/ai/` (the
  suites above; the live eval rides `AI_HARNESS_LIVE=1` +
  `TestHarnessEvalsLive`). Web: the `web/src/chat/*.test.*` vitest
  suites. E2E: `make chat-e2e` (hermetic stub provider; the ADR 0032
  multi-conversation spec). Plus `make check` and `make docs-check`.
  Result counts are reported per the milestone completion report
  (AGENTS §11) — this section invents none.

## 3. Regression tests for known RC/PoC behaviours (must not regress silently)

- Fire-and-forget refetch after ack — a restored-outbox e2e that would
  deadlock if `mutationFn` awaited refetch (OFFLINE §2.1).
- Stable-name pinning: collection IDs, registry keys, mutation fn names,
  OPFS/IndexedDB namespace formats (slice-2 `namespaces.test.ts` pattern).
- SW precache of wasm/worker/lazy chunks (offline cold boot e2e).
- CSP `wasm-unsafe-eval` requirement (build/e2e boot assertion).
- Health banner tracks connectivity without reload (online→offline→online
  e2e; regression for the stale-banner defect found on real iOS, M5 §14).
- Retry classification table (409/422 permanent; 408/429/5xx transient).
- Goose/sqlite/libc version-set build (CI arm64+amd64 builds).

## 4. Environments and honest reporting

- CI (GitHub Actions, `.github/workflows/ci.yml`): web job, PoC-e2e job,
  server job (vet/test/both-arch builds) — plus the `docs` job validating
  internal Markdown links (`make docs-check`, `scripts/check_docs.py`).
- Local: `make check` (typecheck/lint/web tests+build, Go vet/tests),
  `make poc-e2e`, `make cross`, `make litestream-poc`.
- **Not in CI and never claimed as such:** real iOS devices, arm64
  runtime, Kubernetes, real Litestream backends, external providers.
  Milestone reports must list these as *not run* with reasons (AGENTS.md
  §§8, 11) until their gates run them.
- **Local-model eval harness (Accepted — ADR 0029; not implemented):** Evidence Coach
  acceptance evals run against the owner's actual Pyroclast
  model/quantization/shim and are **not** a CI substitute or claimed in CI;
  mock/golden fixtures gate the mechanics, while the live-model result record
  (with model/quantization/shim version, stripped of personal data) gates
  enablement. If the local model or shim is unreachable, evals are **NOT
  RUN**, never silently replaced by cloud results.

## 5. Test-data rules

Tests seed principals through the same bootstrap/invite seams as
production (no header-trusted shortcuts in product code paths; test-only
principal injection happens at the AUTH §4 seam). Fixtures use obviously
fake amounts/names. No test may read or assert another principal's
private payload *content* beyond proving its absence.
