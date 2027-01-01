# Roadmap

- **Status:** Milestone 1 *Complete (verified)*; Milestone 2 *Complete*;
  Milestone 3 *Complete (owner real-device PASS, M5)*; Milestone 4
  (*M6 in task numbering*) *Complete* (auth/household foundation,
  commits `b1abe096` backend, `0c50f360` frontend/e2e); all later
  milestones *Planned* with prerequisites and exit criteria. Near-term
  priorities (M10.2.1, 2026-12-13): **Finance**, then **Health**
  (initially weight tracking/body composition, Milestone 10) and
  **Training** (workouts, exercise knowledge and planning,
  Milestone 8) as distinct domains. Kitchen/Grocy/Mealie/Cookidoo
  were removed from the active roadmap by M10.2.1 (deferred future
  exploration — see "Deferred" below; no numbered milestone). No
  milestone is claimed complete beyond the evidence cited. Unresolved decisions
  (U-1…) live in [docs/SPECIFICATION_REVIEW.md](docs/SPECIFICATION_REVIEW.md)
  and block the milestones noted there. **Documentation-only (2026-12-25):**
  [docs/AI_PERSONAL_TRAINER_ARCHITECTURE.md](docs/AI_PERSONAL_TRAINER_ARCHITECTURE.md)
  proposes a post-v1 AI Personal Trainer; ADR 0012 D5′ (U-29) and Proposed
  [ADR 0020](docs/decisions/0020-cross-domain-training-health-side-by-side-analysis.md)
  (U-54 amendment) remain **Proposed**; [ADR 0019](docs/decisions/0019-ai-foundation-and-provider-classes.md)
  (U-20 split) is **Accepted (2026-12-28)** — the local AI foundation
  (`DeterministicPlanner` + homelab LLM; validated instance: the owner's
  always-on `pyroclast` server) is authorized and Slice 2a implementation is
  underway. No AI runtime is mounted yet; no GM2 verification or external
  provider choice is claimed. **M13 update (2026-12-26):** ADR 0021 accepts the
  maintained CLI fork for implementation and narrow explicit plan publishing; this
  branch's integration was deployed on 2026-12-26 for owner-directed self-testing.
  The provider behavior remains unvalidated. The fork
  implements read-only/no-login synchronization, while GM2 compatibility and V2′
  software-slot non-displacement remain unverified and block real-account production use.
  **ADRs accepted (2026-12-30):**
  [ADRs 0027–0029](docs/decisions/0027-personal-ai-harness-runtime.md) are
  **Accepted (owner 2026-12-30)** — the Personal AI Harness plan recorded in
  Milestone 15 below. **M0 is complete (2026-12-30):** measurements recorded in
  [docs/harness-m0-measurement.md](docs/harness-m0-measurement.md) with FTS5/no-vector
  regression tests. **M1a complete (2026-12-30):** the backend
  vertical slice is implemented — transcript plane (migration `00018`),
  bounded-FIFO multi-round tool-loop runtime, the 15-tool read-only
  catalog, the conversations/runs HTTP surface with resumable run-event
  SSE, and the homelab ToolLoop provider adapter; `TestHarness*` suites
  green and the live-Pyroclast smoke passed (382 durable events, three
  tool-call rounds, a completed run with citations). **M1b complete
  (2026-12-30):** the mobile-first chat UI (left chat FAB opposite the
  right `+` FAB, truthful run states, retracted output never committed,
  no offline chat claims) is implemented, vitest-covered and
  e2e-tested against a hermetic stub provider. **M1c complete
  (2026-12-30):** write proposals through the ADR 0026 S5b seam — the
  five proposal-gated training writes captured into ONE proposal per
  run with N changes, the resolve/decision surface (idempotency, stale
  conflict, payload-free audit), chat proposal cards, hermetic
  stub-provider e2e (accept → Applied, reject → terminal Rejected).
  **M2 complete (2026-12-30):** read-only exercise library/similarity —
  the embedded catalogue's deterministic attribute-driven ranking
  (`find_similar_exercises`, 21-tool catalog), owner-scoped
  logged-history marks, the read-feeds-write composition regression and
  hermetic stub-provider e2e; ADR 0021 unchanged (no remote writes).
  **M3 complete (2026-12-30):** Personal Context memory and
  deletion/supersession per [ADR 0028](docs/decisions/0028-personal-context-and-deletion-semantics.md) —
  the memory plane (migration `00020`: revision chains, server-stamped
  origin/visibility/confidence, FTS5 over live items only), the
  run-loop integration (bounded always-injected block behind the egress
  rule, in-run `memory.search`, `capture_memory` through the proposal
  seam — the model never mutates memory directly), the deletion table
  (memory row + conversation row; the exact Litestream disclosure
  asserted wherever deletion is offered; physical purge stays open)
  and the M3b review UI (pending review cards, asserted rows,
  conflicts surfaced never silently resolved, two distinct destructive
  confirmations); hermetic stub-provider e2e green.
  **M4 complete (2026-12-30):** Skills + Evidence Coach per
  [ADR 0029](docs/decisions/0029-evidence-coach-safety-and-evals.md) —
  the advisory skills surface (embedded untrusted instructions,
  metadata-only `GET /ai/skills`), the typed evidence KB (migration
  `00021`, vendored `0x2668/evidence-coach` seed subset — 200 claims /
  121 sources / 31 contested; the 25-tool catalog gains
  `evidence.search`/`evidence.get`; per-source redistribution flags
  enforced in tools AND exports), the server-owned safety plane
  (migration `00022`: two hard-stop rules + two warning categories in
  an extensible rule table; pre-screen BEFORE generation, reading
  continues and writes are gated; payload-free acknowledgment),
  grounding (migration `00024`: mechanical citation/provenance check +
  a separate semantic verifier on the same local model;
  verified/cited/ungrounded label discipline) and the M4b chat UI
  (safety notices first, the ack gate, claim chips, honest labels);
  the 8-category / 28-fixture eval harness ran live against the actual
  Pyroclast model — historical old-model run 2: **28/28, every category
  1.00**; the current default model's final run also passed **28/28,
  every category 1.00**, after targeted prompt/verifier fixes
  ([record](docs/harness-m4-evals.md));
  thresholds approved — 1.00 floor in every category, coach enabled
  (owner 2026-12-30). **M5 is complete
  (2026-12-30)** — FTS5 conversation/document search per ADR 0027 D6 /
  ADR 0028 §2: migration `00025` (`ai_message_fts` + `ai_evidence_fts`,
  backfilled, write-path sync), the owner-scoped in-run
  `conversation.search` tool (26-tool catalog; tool-only, recorded
  deviation) and the `evidence.search` FTS5 upgrade; the eval harness
  re-ran on the changed catalog ([record](docs/harness-m4-evals.md)).
  **M6 is complete (2026-12-30)** — MCP client per ADR 0027 D4:
  go-sdk v1.9.1 pinned (the FIRST new Go dependency of the M0–M7
  sequence; dependency-policy record in the slice-1 commit; go.mod
  stays go 1.27), protocol `2026-07-28` negotiated via `server/discover`
  (unsupported versions rejected), Streamable HTTP only (no
  stdio/OAuth/Recuerdos-as-server), owner-only allowlist admin
  (migration `00026` — runtime config, write-only credential,
  payload-free audit), per-run namespaced tool merge (the CORE catalog
  stays 26 — "26 core + allowlisted MCP tools"), and the resumption
  distinction (MCP has no `Last-Event-ID` stream resumption — a
  disconnect re-dials/re-lists; the app SSE assumptions never touch
  this path). Web untouched; the eval reading is recorded (empty
  allowlist → core unchanged).
  **M7 is complete (2026-12-30)** — delegation/background review per
  ADR 0027 D6: the review plane (migration `00027` — owner-scoped
  `ai_reviews`, one record per (household, owner, target kind, target);
  a failed review is a RECORD with its failure class, never a silent
  pass; hidden ≡ missing) rides the EXISTING run queue (reviews are a
  second queue kind under the per-process cap — they never occupy the
  conversation's single-flight slot; kind-aware expiry fails honestly);
  a committed run delegates its proposal's second opinion AUTOMATICALLY
  and the answer review is an EXPLICIT door (`POST /ai/runs/{id}/review`
  — completed-run only, `202` queued / `200` replay, no idempotency
  key — the target IS the key); the reviewer is the SAME local provider
  under a strict-schema verdict (two prompts, one schema; one
  correction retry, then an honest failed record); review RECORDS never
  mutate autonomously — actionable things ride the existing doors; the
  surfacing is one honest line + bounded flags on the proposal card and
  the run's durable event trail (`run.reviewed`/`run.review_failed` —
  non-terminal); payload-free audit `ai.review.request`/
  `ai.review.complete`. The core catalog stays 26; no new dependency or
  external connection; the 3-N2 watch-flag sample passed in isolation
  ([record](docs/harness-m4-evals.md)). **M7 exits Milestone 15.**
  **ADR 0032 (2026-12-31):** [ADR 0032](docs/decisions/0032-persistent-multi-conversation-and-compaction.md)
  — persistent multi-conversation harness + automatic conversation
  compaction — is **Accepted; implementation complete** and extends
  ADRs 0027–0029 without changing their decisions. Its lifecycle/
  accounting/budget/compaction slices are committed (2026-12-31) and
  tracked as Milestone 16 below. The current Pyroclast default model's
  final live compaction eval passed 6/6 and its Evidence Coach run passed
  28/28, every category 1.00; initial failures and fixes are recorded in
  [docs/harness-compaction-evals.md](docs/harness-compaction-evals.md).
  **Native iOS client (ADRs 0033–0036 Accepted 2027-01-01):**
  [ADR 0033](docs/decisions/0033-native-ios-client-and-bearer-session-transport.md)
  (native xtool/SwiftUI client + opaque bearer session transport),
  [ADR 0034](docs/decisions/0034-native-client-synchronization-architecture.md)
  (bounded working-set refetch, hardened local stores, durable outbox),
  [ADR 0035](docs/decisions/0035-healthkit-activity-sleep-workout-contract.md)
  (additive HealthKit health-events v2) and
  [ADR 0036](docs/decisions/0036-session-authenticated-ingest-and-embedded-scale-acquisition.md)
  (session-authenticated first-party ingest + embedded OkOkScale scale
  acquisition) are **Accepted**; the server
  slices are committed (bearer transport `14a568b3`, health events v2
  `d98e157f`) and the native client under `ios/Recuerdos/` is tracked as
  Milestone 17 below. The PWA remains fully functional; the iOS client is
  additive and shares the same server authority.

| # | Milestone | Prerequisites | Exit criteria |
|---|---|---|---|
| 1 | **Bootstrap (slices 0–3)** | — | **Complete.** Slice 0 `76aeedfd` (baseline, Makefile, gitignore, ADR 0001); slice 1 `a2de0b5b` (Vite/React/Mantine + Go skeleton); slice 2 `da002594` (TanStack DB OPFS/outbox PoC, 5/5 e2e); slice 3 `3d213b1c` (modernc SQLite, Goose, cross builds, Litestream demonstrator PASS). Verified 2026-12-12: branch `2.0`, clean tree, 5 ahead of `origin/2.0` before M4 |
| 2 | **Specifications & security architecture (this milestone, M4)** | 1 | This document set + ADRs 0002–0008 committed; internal links validated (`make docs-check`); package names verified against lockfiles; SPECIFICATION_REVIEW lists unresolved decisions with owners/gates. No finance/auth implementation |
| 3 | **iOS OPFS/PWA validation** | 2 | On a real iPhone: Home Screen PWA cold offline boot, OPFS persistence + wa-sqlite worker/wasm under iOS CSP/SW, outbox queue + delivery on reconnect, suspension/eviction behaviour, storage-pressure behaviour — each recorded pass/fail with device/iOS versions. **Blocks committing to production offline guarantees**; failure reopens ADR 0003 (fallback: reduced offline scope) |
| 4 | **Authentication & household foundation (M6)** | 2 (3 may run parallel; required before offline *finance* reliance) | **Complete (M6).** ADR 0006 Accepted (U-12/U-13/U-14/U-15 resolved by implemented defaults); opaque SQLite sessions (14 d idle / 30 d absolute), Argon2id (m=19456, t=2, p=1), CSRF + Origin, rate limiting, bootstrap CLI (`admin bootstrap`, refusal-tested), 72 h single-use invites, owner-assisted 24 h recovery, revocation-with-session-kill; `X-Poc-Principal` ignored by the production seam and **startup refused in production with `POC_DEV_MODE=1`**; `/auth/*`, `/household/*`, `/me` in OpenAPI; Go security suite + Playwright auth e2e (3/3) + PoC e2e regression (5/5) green. Not revalidated on physical iOS in M6 |
| 5 | **Finance core domain** | 4 | **Complete (M7).** ADR 0009 (U-1/U-2/U-5/U-6/U-7 closed, U-3 budgets deferred); migration 00003; shared/private accounts, signed transactions with revisions/idempotency, atomic transfers with single-leg-safe projections, shared categories/scoped payees, viewer-scoped summaries; Mantine UI + principal-scoped TanStack collections (online-only writes). Evidence: Go finance suite (two-principal matrix incl. shared↔private transfers, idempotency races, aggregates), Playwright finance e2e (1/1), `make check`/`poc-e2e`/`auth-e2e`/`cross` green. Splits/tags deferred (no v1 consumer); exhaustive attack-oriented privacy hardening remains Milestone 6 |
| 6 | **Shared/private transfer & privacy hardening (M8)** | 5 | **Complete (M8).** Attack-surface inventory (`docs/M8_ATTACK_SURFACE.md`); ADR 0010 resolves the single-leg wire type (plain income/expense, viewer-aware filtering, generic `invalid_state` refusals) and household referential integrity (migration 00004 composite FKs/triggers, M7 data preserved); scoped joins project taxonomy only from authorized matches; differential aggregate, IDOR byte-identity, revocation, audit/log and malformed-transfer test suites green at Go + Playwright level (raw network bodies asserted); SECURITY §10 invariants re-verified (§11 record). Export/SSE/attachments/AI remain **unimplemented** and gated on their own privacy tests — explicitly deferred, not proven |
| 7 | **Offline financial workflows (M9)** | 3 passed (or scoped per its outcome), 5, 6 | **Complete (M9, desktop-verified).** ADR 0011: principal-scoped OPFS collections + IndexedDB outbox for create/edit/void/transfer with durable idempotent replay (update/void idempotency added server-side, indefinite retention U-17), bounded 200-transaction working set with stale-labelled server summaries (U-18), conflict UX (discard/re-apply), logout-with-pending policy (U-19, no leave-queued), multi-tab/restart/response-drop suites green incl. new `offline-finance-e2e` (7 tests; its CI job was removed 2026-12-13 by owner decision — see `.github/workflows/ci.yml`). **Caveat:** finance-specific real-iPhone runbook is NOT RUN — owner verification required (M5 PoC gate already passed) |
| 8 | **Training domain & Speediance data acquisition** | 2, 4, 5 (ADR 0011 patterns reusable; finance outbox not reused unchanged) | **Architecture established (M10.0.2, 2026-12-12) — [ADR 0012](docs/decisions/0012-canonical-training-domain-and-provider-neutral-architecture.md):** Recuerdos is the system of record for permanent training history (field-level authority, D1); external systems are replaceable acquisition providers — GMVoice is the existing conditional candidate (D5), Speediance auth **not validated**. **No implementation claimed; no migration/API/component.** Discovery complete (M10.0) — GMVoice audited on actual `main`: live-fetches history/detail for its Coach but exposes **no usable history API** (`/api/ai/data/sessions` stub; cache dormant; parser drops fields). Full evidence: [docs/training-domain-discovery.md](docs/training-domain-discovery.md) §14 (final decision as amended by M10.0.2); outcome in INTEGRATIONS §7. **Training v1 scope (ADR 0012):** overview, workout history, workout detail, exercise progression, optional post-workout feedback (online-only in v1); deferred: workout generation, scheduling, voice/live control, social features, AI coaching, manual creation UX, telemetry/catalogue entities. *(M10.2: routine planning/scheduling, exercise knowledge, manual execution, planned-vs-actual are a Proposed post-v1 amendment to ADR 0012 — discovery §7.5 — with M8 v1 scope/exit above unchanged.)* *(2026-12-25, Proposed only: ADR 0012 D5′ recommends conditional Option B′ `SpeedianceCLIAdapter` (`acquired_via='speediance_cli'`) for MVP instead of Option A; U-29 remains Open and GM2 V1/V3–V10/V12, CLI GM2 dry run, V2′ software-slot/no-reauth behavior and a reliable CLI soft-fail signal remain unverified; current v2.2.0 cannot meet the no-auto-reauth requirement without a supported mode/version (ADR 0012 D5″, Proposed, specifies that mode as a minimal maintained fork — read-only/no-login — not implemented). Per-mapping secret/cache isolation is required; any uncertain empty result is uncovered (no tombstones); `push` publishing is excluded. Failed checks block acquisition and do not auto-select A; see `docs/AI_PERSONAL_TRAINER_ARCHITECTURE.md` §9.2. D5 itself remains the current conditional decision unless D5′ is Accepted.)* Exit (implementation milestone, still gated): U-29 owner acquisition decision + V1/V2/V11 (and V3–V12 for parser scope; B′ additionally requires GM2 V1/V3–V10/V12 + CLI dry run + V2′ no-reauth behavior + reliable soft-fail signal); Recuerdos-native private training domain with bounded-window/hash sync + tombstone precedence; normalization fixtures verified against the owner's real Gym Monster 2 account; two-principal privacy tests green (release blocker); Recuerdos works fully with the source down |
| 9 | **AI foundation** | 4, 5 (6 for any cross-visibility context) | **Split exit criteria (ADR 0019 Accepted, 2026-12-28).** *Foundation (no external provider):* one `ProviderAdapter` interface with capability negotiation; `DeterministicPlanner` + `HomelabLLMProvider` (validated homelab instance: the owner's `pyroclast` server, probe recorded in ADR 0019); authorized deterministic tools over typed registries (Training implemented in M13; finance via the existing `finance.Service`); structured responses + citations/provenance; payload-free audit; AI-disable test proves the core app unaffected. *External egress (U-20, narrowed):* provider identity, cost/latency budgets, failover order and train-on-your-data terms stay Open and fail-closed on operator config + per-provider × per-scope consent. Workouts/health analytics only after 8 / 10 respectively; side-by-side Training + Health bundles governed by [ADR 0020](docs/decisions/0020-cross-domain-training-health-side-by-side-analysis.md) (Accepted 2026-12-29) / U-54 resolved. The slice sequence lives in Milestone 14 |
| 10 | **Health domain** | 4 (workout domain shape per 8 lessons) | **Architecture established (M10.1) and reconciled with the native iOS audit (M10.1.1, 2026-12-12) — [ADR 0013](docs/decisions/0013-canonical-health-domain-and-body-composition-architecture.md) as amended:** Recuerdos is the system of record for permanent body-composition history; the existing native iOS OKOK app is acquisition-only (BLE/decode/stable-reading/local persistence — never PWA Bluetooth), direct single-event ingestion into the monolith behind a per-device credential bound to a subject-confirmed binding; composition outputs are **client-calculated frozen estimates** (phone `OkOkV2Lib`, audited — not provider-reported) in comparability buckets (only weight/impedance direct); frozen profile snapshots required for new events (legacy `missing`); no gateway/plugin framework; **no raw archive (U-51 closed)**. Synthesis + audit: [health-domain-discovery.md](docs/health-domain-discovery.md) §§1–13. **Freeze resolution M10.1.2 ([ADR 0014](docs/decisions/0014-health-schema-freeze-resolution.md), 2026-12-13): canonical event schema + API contract FROZEN; metric registry CONDITIONAL (promotion gated on U-38 owner checks + formatter/golden vectors); database representation + native iOS payload NOT FROZEN.** **No implementation claimed; no migration/API/component.** **Health v1 scope (ADR 0013 D5):** device ingestion, permanent storage, owner-scoped history API, basic weight/composition history UI with deterministic trends/comparisons, owner tombstone/restore; manual entry deferred past v1 (U-49, amends the former "manual entry first" line below); deferred: BP/HR/sleep/nutrition/medication/clinical kinds, goals/zones, diagnostics, shared scope, cross-domain views, AI tools (gated on provider class + principal-derived scope authorization per Accepted ADR 0019; external health egress requires U-53/U-20 + explicit consent). Exit (implementation milestone, still gated): registry promotion gates (U-38 owner checks + client formatter/golden vectors) and U-48 physical picks (table form/digest DDL); native prerequisites (persistence fix first, then latch/snapshot/outbox/credential — ADR 0013 D5); two-principal health privacy suites green (release blocker); Recuerdos works fully with the app/scale/vendor gone. **M10.6 backend implemented (2026-12-13):** registry promoted for new-contract events only + layer-4 DDL frozen (ADR 0014 M10.6 addendum; installed binary unverified, legacy import deferred); migration `00005` health-specific tables + atomic SQLite repository; session pairing-token flow + device-credential ingestion mounted in production wiring; owner-scoped list/detail/series reads; minimal Settings pairing UI; OpenAPI updated. Remaining exit gates: native openScale pairing/sync client — **superseded by [ADR 0036](docs/decisions/0036-session-authenticated-ingest-and-embedded-scale-acquisition.md) §3 (2027-01-01): embedded acquisition in the native client (Milestone 17); OkOkScale retired as a product, its repository untouched**; formatter vectors from client code, `measuredLocal` grammar pin, real-device acceptance, legacy-import confirmation (U-45). **OkOK cloud pull provider (ADR 0016, 2026-12-14, implemented):** migration `00007`, cloud client+mapper, provider-aware ingestion, link/preview/sync endpoints, Health Settings card; openScale push retained unchanged; two-principal + credential-absence tests green. Live probe done 2026-12-14 (53/53 imported; naive local datetimes derive via household zone per ADR 0016 addendum). Remaining deploy prerequisite: FQDN egress `intl.chips-cloud.com:443` in the homelab netpol (diagnosed: syncs otherwise fail `502 upstream unavailable`). **Nutrition daily aggregates admitted (ADR 0035 addendum, 2027-01-01):** kind `nutrition_daily_aggregate` + metrics `dietary_energy`/`dietary_carbohydrates`/`dietary_fat_total`/`dietary_protein` (migration `00034` CHECK extension); iOS captures per-completed-day totals and shows them; web renders read-only once a PWA v2 health view exists (none as of 2027-01-01 — formatter-entries-only constraint stands, no PWA capture) |
| 11 | **Production Kubernetes deployment & operational hardening** | 3, 4, 5–7 (usable app), backup backend chosen (U-11) | StatefulSet(1) + local block PVC + Litestream sidecar to separate storage; probes wired; upgrade/rollback rehearsed; restore drill in-cluster recorded; resource limits measured; secrets via K8s Secrets; runbooks in DEPLOYMENT_AND_OPERATIONS completed. Homelab cutover is an owner-scheduled act, not a CI side effect |
| 12 | **Financial commitments & cash-flow forecasting (task-series M12)** | 5 (finance core), M11 credit statements (ADR 0017) | **Complete (M12).** ADR 0018: recurring payments + finite installment plans on one occurrence model (migrations `00010`/`00011), per-commitment weekend policies with distinct nominal/adjusted/override/effective dates, per-occurrence amount/account overrides, explicit transaction reconciliation (suggestions never auto-link), and a unified server forecast consuming M11 statement remainders exactly once with incomplete labelling for unknown/unassigned/invisible obligations. No loan principal, no bank instructions, no auto-created transactions. Evidence: Go domain/forecast/privacy suites, Playwright commitments e2e (1/1, incl. 390px), credit/finance/offline/auth e2e regressions green, independent review findings fixed with regression tests. (Numbering note: the withdrawn Kitchen "Milestone 12" of M10.2 stays withdrawn — this is a Finance milestone in the M-series task numbering, Kitchen remains deferred exploration.) |
| 13 | **Speediance cloud account integration and confirmed plan publishing** | 8 (Training principles), ADR 0021 | **Deployed 2026-12-26 for owner-directed self-testing; provider validation remains open.** Migration `00012`, owner-scoped connection/token custody, read-only monthly raw-history sync, immutable imported sessions, plan revisions, principal-scoped OPFS reads, and separate preview/confirm create-only publishing are implemented. Go race/vet, web typecheck/lint/tests (16 files / 88 tests), OpenAPI YAML/reference/route checks, migration up/trigger/down behavior, Docker image build, and Linux amd64/arm64 builds pass. The owner reported an incomplete 365-day sync before the egress-policy changes; a full year is not yet verified. GM2/V2′ remain unvalidated. Per owner request, Recuerdos-specific egress policies were removed for testing (see DEPLOYMENT_AND_OPERATIONS §10); restore least-privilege egress after the self-test. The implementation agent did not initiate provider calls or handle credentials. |
| 14 | **AI Personal Trainer (post-v1, gated)** | 4, 5, 8 (M13 training core) | **Gated post-v1 milestone — Slices 2a–5 per [docs/AI_PERSONAL_TRAINER_ARCHITECTURE.md](docs/AI_PERSONAL_TRAINER_ARCHITECTURE.md) §7; ADR 0019 Accepted.** **Slice 2a implemented + live-verified (2026-12-28), Slice 2b implemented (2026-12-29):** `server/internal/ai` foundation + cited `training_summary` over the implemented Training ToolRegistry (`POST /api/v1/ai/ask`, `GET /api/v1/ai/status`), homelab endpoint via operator env; live probe: chat+toolCalling negotiated, model auto-resolved, cited narration, payload-free audit. 2b: full intent router, consent gate, `AiInsight` persistence (migration `00013`) with invalidation labelling, response validator with bounded repair retry. 3 implemented (health tool registry + the ADR 0020 side-by-side bundle; U-54 resolved). 4 implemented (versioned AI plans: migration `00014`, deterministic draft composition over the training registry, idempotent owner confirmation, revision-guarded immutable versions, plan-linked feedback; the confirmation UI lives with openGym's Coach per ADR 0022 D4 — recorded deviation; live-verified end to end on a persistent stack). 5 recorded (ADRs [0023](docs/decisions/0023-external-ai-provider-egress-programme.md) + [0024](docs/decisions/0024-offline-training-working-set.md) Proposed; fail-closed egress service test + health-scope gate test landed; measured working set ≪ 1 MB). **All five slices implemented or recorded**; remaining Open items are owner/device-gated (external provider selection, GM2 publishing checks, U-36 scope, Speediance reconnect for live sync). Per-slice exit: two-principal privacy tests, citation completeness, AI-disabled regression; no external egress without consent. **Personal AI Harness extension (2026-12-30, ADRs 0027–0029 Accepted — M0 complete, M1a–M7 complete):** [ADRs 0027–0029](docs/decisions/0027-personal-ai-harness-runtime.md) define the follow-on M0–M7 sequence recorded in Milestone 15; M0 measurements are recorded in [docs/harness-m0-measurement.md](docs/harness-m0-measurement.md) and FTS5/no-vector tests landed, making no capacity-policy decision. M1a's backend runtime, migration `00018`, conversations/runs/SSE routes and the homelab ToolLoop adapter exist and are tested; no existing AI slice, ADR 0026 S5b proposal seam or ADR 0021 boundary changes |
| 15 | **Personal AI Harness (post-v1, ADRs 0027–0029 Accepted — M0 complete; M1a–M7 complete)** | 14; ADRs 0027–0029 accepted (owner 2026-12-30); owner decisions #2 (capacity) and #4 (tool catalog) resolved 2026-12-30 | **ADRs Accepted (owner 2026-12-30); M0 complete (2026-12-30): measurements in [docs/harness-m0-measurement.md](docs/harness-m0-measurement.md) + FTS5/no-vector tests; M1a complete (2026-12-30) — cap default 2, above-cap bounded FIFO wait, coach uncoordinated, full read-only training/health catalog; backend runtime (migration `00018`, bounded-FIFO multi-round tool loop, 15-tool catalog), conversations/runs/run-event-SSE HTTP surface and the homelab ToolLoop adapter implemented and tested (`TestHarness*`); live-Pyroclast smoke passed (382 durable events, three tool-call rounds, completed run with citations); M1b complete (2026-12-30) — mobile-first chat UI (left chat FAB, truthful run states, no offline chat claims), hermetic stub-provider e2e; M1c complete (2026-12-30) — write proposals through the S5b seam (20-tool catalog, proposal plane migration `00019`, decision door with idempotent resolve, models never mutate directly); M2 complete (2026-12-30) — read-only exercise library/similarity (21-tool catalog, deterministic attribute-driven ranking over the embedded catalogue, owner-scoped logged-history marks, read-feeds-write composition regression; ADR 0021 unchanged); M3 complete (2026-12-30) — Personal Context memory and deletion/supersession per ADR 0028 (23-tool catalog, memory plane migration `00020` with revision chains + FTS5 over live items only, bounded always-injected block behind the egress rule, in-run `memory.search`, `capture_memory` through the proposal seam, the deletion table with the asserted Litestream disclosure, M3b review UI with two distinct destructive confirmations); M4 complete (2026-12-30) — Skills + Evidence Coach per ADR 0029 (advisory skills surface with metadata-only `GET /ai/skills`; typed evidence KB, migration `00021`, vendored seed subset 200 claims / 121 sources / 31 contested, 25-tool catalog with `evidence.search`/`evidence.get` and per-source redistribution flags enforced in tools AND exports; server-owned safety plane, migration `00022` — two hard-stop rules + two warning categories in an extensible rule table, pre-screen before generation, payload-free ack gating writes; grounding, migration `00024` — mechanical citation/provenance check + separate semantic verifier on the same local model, verified/cited/ungrounded label discipline; M4b chat UI; 8-category / 28-fixture eval harness live against the actual Pyroclast model — run 2: 28/28, every category 1.00, thresholds approved — 1.00 floor in every category, coach enabled (owner 2026-12-30), [record](docs/harness-m4-evals.md)); M5 complete (2026-12-30) — FTS5 conversation/document search per ADR 0027 D6 / ADR 0028 §2: migration `00025` (`ai_message_fts` + `ai_evidence_fts`, backfilled, write-path sync — no triggers); owner-scoped in-run `conversation.search` (26-tool catalog: 20 reads + 6 writes; tool-only, no HTTP route — recorded deviation like `memory.search`); `evidence.search` upgraded LIKE → FTS5 (weighted bm25; semantics change recorded: substring → token-OR + ranking); principal-scoped SQL prefilter before bm25/limit; deleted/redacted content never revives; two-principal differential + FTS5-only negatives; eval harness re-run on the changed catalog ([record](docs/harness-m4-evals.md)); web untouched; no dependency install or deployment yet.** M6 complete (2026-12-30) — MCP client per ADR 0027 D4: go-sdk v1.9.1 pinned (the FIRST new Go dependency of the M0–M7 sequence; dependency-policy record in the slice-1 commit; go.mod stays go 1.27), protocol `2026-07-28` negotiated via `server/discover` (unsupported versions rejected), Streamable HTTP only (stdio/OAuth/Recuerdos-as-server negatives), owner-only allowlist admin (migration `00026` — runtime config, write-only credential, payload-free audit, two-principal scope belt), MCPPlane + per-run namespaced tool merge (the CORE catalog stays 26 — the drift test says so loudly; the reading: "26 core + allowlisted MCP tools"), resumption distinction implemented at both levels (plane: a mid-run disconnect re-dials ONCE and re-lists fresh; run: the tool set is rebuilt from the allowlist at every run start — nothing replays); web untouched; the eval reading is recorded (empty allowlist → core unchanged); nothing pushed.** **M7 complete (2026-12-30) — delegation/background review: the review plane (migration `00027` — owner-scoped, hidden ≡ missing, a failed review is a record) rides the existing run queue (a second queue kind under the per-process cap — reviews never occupy the conversation's single-flight slot); the proposal second opinion is AUTOMATIC at run commit, the answer review an EXPLICIT door (`POST /ai/runs/{id}/review`, completed-run only, 202/200 replay — the target IS the idempotency key); the same local provider under a strict-schema verdict (one correction retry, then an honest failed record); review RECORDS never mutate autonomously; the surfacing is one honest line + bounded flags on the proposal card and the run's durable event trail; payload-free audit `ai.review.*`; the core catalog stays 26; no new dependency; the 3-N2 watch-flag sample passed ([record](docs/harness-m4-evals.md)). Milestone 15 exits at M7.** Sequence ([ADR 0027](docs/decisions/0027-personal-ai-harness-runtime.md) D6): **M0** measure installed Pyroclast config/behavior (concurrency/parallelism, queueing, 429/timeout/hang above concurrency, streaming occupancy and cancellation, multi-round/malformed/parallel tool calls, schema limits, `response_format: json_schema`) and verify FTS5 on `modernc.org/sqlite` v1.64.0 with `modernc.org/sqlite/vec` unimported; retracts the fixed 3-slot assumption; no `/v1/embeddings` probe; results recorded before capacity decisions; no scheduler/shared queue in M0. **M1a** reduced backend-only read-only vertical slice: one conversation/run path, **all existing read-only training/health tools** (positive allowlists, minus writes) via the provider seam, multi-round streaming tool loop, persisted ordered run events with app SSE `Last-Event-ID` replay/dedup, cancellation, reference-only snapshots, deleted/superseded refs fail closed, one configurable per-process concurrency cap, audit/transcript separation, two-principal isolation; **no shared scheduler** (existing coach scheduler untouched), **no exercise similarity** (M2), no memory/search/skills/MCP/write tools/chat UI/finance expansion. **M1b** mobile-first chat UI (left chat FAB opposite right `+` FAB; truthful states; retracted output never committed; no offline chat persistence claims). **M1c** write proposals through the ADR 0026 S5b `ai.ToolProposal`/`ai.ToolPlanSink` seam (idempotency, `expectedRevision`, stale conflict, two-principal tests, models never mutate directly). **M2** read-only exercise library/similarity (no remote Speediance mutations; **ADR 0021 unchanged**). **M3** Personal Context memory and deletion/supersession per [ADR 0028](docs/decisions/0028-personal-context-and-deletion-semantics.md). **M4** skills + Evidence Coach per [ADR 0029](docs/decisions/0029-evidence-coach-safety-and-evals.md) (server-owned hard stops before generation, citation validation distinct from semantic support, publisher copyright/redistribution flags, local-model evals on the actual Pyroclast model/quantization/`qwen4-tools` shim with owner-approved thresholds). **M5** FTS5 conversation/document search (no vectors/embeddings). **M6** MCP client pinned exactly `github.com/modelcontextprotocol/go-sdk v1.9.1` (minimum Go 1.26.0; repo stays at its higher declared version), protocol `2026-07-28`, Streamable HTTP only, operator allowlist + static server-side credentials, tools-only, no stdio/OAuth/Recuerdos-as-server/vector extensions; MCP has **no `Last-Event-ID` stream resumption**, distinct from the app run-event SSE. **M7** delegation/background review (no autonomous mutation). Vectors/embeddings are **not a milestone**. Every slice requires [TESTING_STRATEGY.md](TESTING_STRATEGY.md) §2.1–§2.2 gates, two-principal authorization tests, payload-free logs/audit, AI-disabled core-app regression and honest reporting of tests not run. No existing AI slice or U-item is closed by these ADRs (M0–M7 complete — Milestone 15 exits at M7; Milestone 15 STAYS complete at M7 — ADR 0032's persistent multi-conversation + compaction continues the harness sequence as Milestone 16 below) |
| 16 | **Persistent multi-conversation and compaction (ADR 0032, Accepted; implementation complete 2026-12-31)** | 15 (M0–M7 complete); [ADR 0032](docs/decisions/0032-persistent-multi-conversation-and-compaction.md) accepted | **Implementation complete.** The original-model ADR 0032 compaction eval passed 6/6; after targeted fixes, the current Pyroclast model passes full compaction 6/6 and Evidence Coach 28/28, every category 1.00. Thresholds and fixtures are unchanged; see [the eval records](docs/harness-compaction-evals.md) and [docs/harness-m4-evals.md](docs/harness-m4-evals.md). **D1 implemented:** conversations are independent owner-scoped transcript aggregates (migration `00030` `archived_at`); create/rename/archive/restore/delete; `?status=active\|archived\|all` list filter; archive linearized transactionally with run start (archiving never cancels an accepted run; a new run on an archived conversation is `409 conversation_archived` until restore; archived reads + proposal review stand); deterministic first-message auto-title (explicit rename overrides); the PWA stores only a per-principal last-selected hint — no transcript in browser storage; persistent switcher inside the existing chat sheet (no new route). **D2 implemented:** context reconstructed from the persisted transcript (never provider-side state); atomic transcript units (user message / complete assistant response / tool-call batch + all results — never split; only committed units compacted); terminal-state/terminal-event/final-message atomic commit. **D3 implemented:** per-call payload-free accounting (migration `00031` — every provider attempt: assistant rounds, retries and compaction calls, with call kind + round/attempt, provider/model/shim identity, effective capacity, estimator version, estimated tokens + component breakdown, reported usage NULL≠0, outcome/failure class); COMPLETE prompt budget through the send serialization (system/safety/skills/memory/tools/summary/transcript/output reservation/framing + serialization overhead); effective capacity `min(provider, deployment max)` with the deployment maximum enforced; honest `context_budget_exceeded` failure before inference; versioned conservative estimator (`bytes-runes-v1`) calibrated against reported usage. **D4 implemented:** lazy incremental compaction above the configurable trigger waterline (defaults 0.70 trigger / 0.50 target, validated `target < trigger < 1` — adjustable, not architectural); older committed units compacted, recent complete turns verbatim (≥2 where they fit, never over budget); versioned structured summary schema; malformed summary/provider failure/budget-inability preserves the previous valid checkpoint and fails the run honestly; delimited UNTRUSTED summary (never overrides instructions/safety/authorization/facts; summarizer receives committed conversational units only, never calls tools; never promoted into Personal Context, never FTS-indexed). **D5 implemented:** immutable conversation-scoped checkpoints with lineage + source digests + per-ENTRY provenance (migration `00032`; invented refs reject); ONE active head per conversation replaced atomically by CAS against previous head + source digest (concurrent attempts cannot overwrite a newer valid checkpoint); deletion/supersession propagation (precise entry redaction only when provably safe, else checkpoint + descendants invalidated with immediate derived-payload purge; Personal Context refs propagate — memory deletion cannot be bypassed through a summary; conversation deletion purges the plane in the same transaction; Litestream limitation continues). **D6 implemented:** one-transaction snapshot bootstrap with the SSE resume cursor (no second request); SSE `?after=`/`Last-Event-ID` strict-after replay (no duplicates/gaps; subscribe-before-replay ordering); disconnect-never-cancels; idempotent startup orphan recovery (exactly one durable `run.interrupted` event + payload-free audit in the same transaction; partial streamed content honest, never a completed answer). **D7 tests implemented:** Go lifecycle/accounting/budget/compaction/invalidation suites (`TestHarness*Archive*/Rename*/Snapshot*/Orphan*/Disconnect*`, `TestProviderCall*`, `TestPromptBudget*`, `TestCompaction*`, `TestRedact*`/`Test*Memory*Invalidation*`), web vitest suites (`conversations.test.ts`, `useChat.test.tsx`, `runtime.test.ts`, `api.test.ts`) and the `make chat-e2e` ADR 0032 multi-conversation spec; the current-model LIVE Pyroclast compaction evaluation (actual summarization, accounting calibration, compaction behaviour) passes **6/6** against `Pyroclast 0.7.5` / `qwen4-tools` / `Qwen4-35B-A3B-UD-Q4_K_XL` ([record](docs/harness-compaction-evals.md)); the current-model M4 run passed 28/28 with every category 1.00, alongside the historical old-model 28/28 record ([record](docs/harness-m4-evals.md)); deterministic mocks remain the fast gates. **Docs updated in the same changes:** DESIGN §5.1, TESTING_STRATEGY §2.3, AI_ARCHITECTURE §5.1, API_CONTRACT §3.7/§4.2, DATA_GOVERNANCE, DEPLOYMENT_AND_OPERATIONS, DECISIONS.md and the ADR itself. No new service, broker, vector store or runtime dependency. **Exit:** the live compaction evaluation recorded (with any owner threshold decisions) + the completion report per AGENTS §11 |
| 17 | **Native iOS client (ADRs 0033–0036, Accepted 2027-01-01; in progress)** | 4 (session foundation), 5 (finance core), 10 (health domain); ADRs 0033–0036 accepted | **Server foundation complete:** bearer session transport on the existing opaque SQLite sessions (`14a568b3` — `transport:"bearer"` login, exclusive bearer/CSRF-bypass identity, own-session list/revoke, rotation winner in `X-Recuerdos-Session-Token`) and additive HealthKit health-events v2 (`d98e157f` — migration `00033`, `POST/GET /api/v1/health/events`, `contractVersion:"2.0"`, strict decode, decimal-string metrics, owner-scoped idempotency, leak-free reads; v1 weigh-in contract untouched). **Native client implemented under `ios/Recuerdos/`** (xtool/SwiftUI, Foundation-only `RecuerdosCore`): bearer session auth with Keychain `AfterFirstUnlockThisDeviceOnly` storage, bounded working-set refetch (no delta endpoint), hardened versioned local stores (verify-before-commit, rolling backups, quarantine), durable queue-before-send outbox with idempotency + expectedRevision, HealthKit local-first capture (steps/energy/distance/sleep/workouts/body mass → additive v2 events) over the device-pairing write-only seam, truthful offline states. **ADR 0036 slices:** Phase 1 complete — session-authenticated first-party ingest on the v1+v2 ingest routes with idempotent subject-binding provisioning (`973dbfe5`; device credential stays as the legacy alternative; no installation cap on the session path → multi-device). Phase 2 complete — session-first health upload in the native client (`e55081a6`; pairing is no longer an upload prerequisite; legacy device-scoped entries still deliver under their validated credential; cross-principal delivery structurally impossible). Phase 3 complete — embedded OkOkScale acquisition with the OkOkScale app retired: core port (`2593514d` — parser, frozen composition math, exactly-once finalization, stable-reading capture, frozen v1 payload builder, hardened local history, durable outbox, session-auth sync orchestration; 144 ported tests), Apple Health write mapping (`34e05e1e` — bodyMass/bodyFatPercentage/leanBodyMass export with plausibility gates and ledger), and embedded scale UX + wiring (`8ae38f24` — broadcast-only BLE scanner, Scale tab, principal-scoped history/queue stores, principal-derived owner scope, v1 session-rotation capture, Apple Health ledger flow). Verified: SwiftPM core test suite on Linux (`swift test`, 265 tests incl. the session-authenticated upload paths and the ported scale-acquisition suites, xtool toolchain), `xtool dev build --ipa` unsigned IPA, server session-ingest suite (16 tests; `go test ./...` all 13 packages green, amd64/arm64 cross-builds); **not verified:** signed IPA (blocked on Apple Developer API authentication — Personal Team signing identity/Apple auth required), physical-device Keychain/HealthKit/background-delivery behaviour, real-device ingestion. Exit criteria: full core suite green incl. v2 contract tests; PWA regression unaffected; physical-device runbook (Keychain, HealthKit auth, background delivery, offline outbox replay, account-switch isolation) recorded pass/fail with device/iOS versions; no claim beyond evidence |

**M13 update:** this supersedes the earlier Milestone 8 “no implementation” claim
for the code in the current worktree. Milestone 8's canonical domain principles
remain; the real-account and release gates are not complete.

**Deferred future exploration (no active milestone, M10.2.1):**
Kitchen, Grocy, Mealie and Cookidoo are **not** in the active
roadmap above. The M10.2 Milestone 12 entry is withdrawn: there is
no Kitchen milestone number, prerequisite set, exit criteria, ADR,
adapter or Cookidoo pilot in near-term scope, and U-59/U-60/U-61/
U-62/U-68 no longer gate or sequence any active milestone
([SPECIFICATION_REVIEW.md](docs/SPECIFICATION_REVIEW.md) §3k). This
is a deferral, not a permanent exclusion: the M10.2 research
([discovery §6](docs/personal-life-workspace-discovery.md),
[INTEGRATIONS.md](INTEGRATIONS.md) §10, [REFERENCES.md](REFERENCES.md)
§5) is retained as historical/future-reference material. Reopening
Kitchen would require a fresh owner decision, inspection of the
owner's real Grocy/Mealie instances, and a Kitchen ADR assigning
its own milestone/exit criteria at that time.

## Sequencing notes

- Milestones 3 and 4 may overlap (different risk types: platform vs
  identity), but **7 must not start** until 3's verdict decides the
  offline scope and 6's privacy tests exist — offline finance on an
  unvalidated iOS stack would bake in the exact risk slices 0–2 were
  created to avoid.
- 8 (training domain) precedes 9's workout analytics/AI coach — the AI
  milestone stays gated on training-domain readiness (U-29/V-items in
  the discovery), not on any general GMVoice integration. Accepted
  [ADR 0019](docs/decisions/0019-ai-foundation-and-provider-classes.md)
  (2026-12-28) allows the provider-agnostic AI foundation (local deterministic +
  homelab classes, no external egress) to proceed without external
  provider selection (U-20); Training AI tools still depend on 8 readiness
  and the slice order in `docs/AI_PERSONAL_TRAINER_ARCHITECTURE.md` §7; 10 is independent and may move
  earlier by owner decision (it is ordered last among domains only
  because finance privacy is the founding risk). Health v1 is
  **device-first** (native iOS scale app ingestion per ADR 0013 D5);
  manual entry is deferred past v1 — this amends Milestone 10's
  former "manual entry first" sequencing (owner confirmation U-49),
  and its implementation stays gated on the M10.1.2 promotion/physical
  gates (U-38 owner checks, formatter/golden vectors, U-48 picks —
  ADR 0014 D5) and the native prerequisites (M10.1.1), not on
  Training's U-29/V-items.
- M10.2 fences as scope-aligned by M10.2.1 (discovery §10 superseded
  for Kitchen): Kitchen/Grocy/Mealie/Cookidoo are deferred future
  exploration (see "Deferred" above) — no Kitchen ADR, inspection,
  adapter, AI tool or permission scope is sequenced, and no read-only
  Kitchen inspection is scheduled by this roadmap; the training
  planner waits for Training v1 gate-green + U-37/V8 via an ADR 0012
  amendment; a shell/router generalisation slice (U-66) is a
  prerequisite for the first new-domain UI; AI tools stay finance-first
  (9), while Accepted ADR 0019 reorders the *foundation* to Training
  core + provider-agnostic AI foundation (finance tools available early
  via existing services) and Proposed ADR 0020 governs side-by-side
  Training + Health bundles (U-54 remains Open). Health (10 — initially
  weight tracking/body composition) and
  Training (8 — workouts, exercise knowledge and planning) are
  distinct near-term domains, each keeping its own gate track —
  neither serialized behind nor accelerated by workspace work, and
  neither merged with the other. "Workspace" never licenses a
  plugin/sync/search/calendar layer (discovery §1.2/§12).
- Personal AI Harness (Milestone 15; ADRs 0027–0029 Accepted — owner
  2026-12-30; M0–M3 complete): M0 measurements of the
  installed Pyroclast instance are recorded in
  [docs/harness-m0-measurement.md](docs/harness-m0-measurement.md) and
  precede any capacity decision (the fixed 3-slot assumption is retracted;
  no `/v1/embeddings`, FTS5 initially, no vector milestone); M1a is
  complete (owner decisions #2/#4 recorded 2026-12-30; live-Pyroclast
  smoke passed 2026-12-30): a reduced
  backend-only read-only slice with all existing read-only training/health
  tools, cap default 2 with bounded FIFO wait, no shared scheduler (existing
  coach scheduler untouched and uncoordinated) and no exercise similarity
  (M2); M1b's chat UI, M1c's proposal seam, M2's library/similarity and
  M3's Personal Context memory (ADR 0028 — the memory plane, the
  deletion table and the review UI) are complete; MCP is
  client-only with pinned SDK/protocol and no `Last-Event-ID` resumption
  distinct from the app run-event SSE; ADR 0021's boundary and the ADR 0026
  S5b proposal seam are preserved unchanged.
- Personal AI Harness continuation (Milestone 16; [ADR 0032](docs/decisions/0032-persistent-multi-conversation-and-compaction.md)
  Accepted; implementation complete 2026-12-31): persistent
  multi-conversation + automatic compaction ride the Milestone 15
  machinery — the same runtime, store, run queue, provider seam and
  SQLite transcript plane (no new service, broker, vector store or
  dependency) — and Milestone 15 stays complete at M7. The
  lifecycle/accounting/budget/compaction slices and the live Pyroclast
  compaction evaluation (6/6 pass) are recorded. The separate Evidence
  Coach cross-validation result is 25/28 on the latest full run; the
  existing 1.00-per-category threshold and N2 variance decision stand,
  with exact results in [the eval record](docs/harness-compaction-evals.md).
- Every milestone: one independently verifiable commit series on `2.0`,
  `make check` (+ milestone suites) green, docs/ADRs updated in the same
  change where evidence shifts a decision, no push without explicit
  instruction (AGENTS.md §9).
