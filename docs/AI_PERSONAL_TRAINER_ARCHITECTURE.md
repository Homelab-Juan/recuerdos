# AI Personal Trainer — target architecture

- **Status:** *Proposed design*. This document specifies the target architecture for a
  Recuerdos-native AI Personal Trainer covering Training, Health and Finance. It does
  **not** implement code, migrations, endpoints or UI, and does **not** amend any ADR.
  Where it departs from an accepted decision, the departure is called out in §9 as an
  explicit ADR/U-item reconsideration.
  **Status update (2026-12-30, documentation only):** the baseline below is
  historical (`b67bce98`); M13 and AI Slices 2a–5 are now implemented or recorded
  (see the §7 progress note). The **Personal AI Harness** plan
  ([ADR 0027](decisions/0027-personal-ai-harness-runtime.md),
  [ADR 0028](decisions/0028-personal-context-and-deletion-semantics.md),
  [ADR 0029](decisions/0029-evidence-coach-safety-and-evals.md)) is
  **Accepted (owner 2026-12-30)**; implementation is tracked in ROADMAP
  Milestone 15. M0 is complete (2026-12-30; evidence in
  [harness-m0-measurement.md](harness-m0-measurement.md)); M1a is
  complete (owner decisions #2/#4 recorded; the backend slice is
  implemented, tested and live-smoke-verified 2026-12-30); **M1b is
  complete (2026-12-30)** — the mobile-first chat UI is implemented,
  tested and e2e-verified; **M1c is complete (2026-12-30)** — write
  proposals through the ADR 0026 S5b seam are implemented, tested and
  e2e-verified; **M2 is complete (2026-12-30)** — the read-only
  exercise library/similarity is implemented, tested and e2e-verified
  (no remote Speediance mutations); **M3 is complete (2026-12-30)** —
  Personal Context memory (ADR 0028) is implemented, tested and
  e2e-verified: the memory plane (migration `00020`, revision chains,
  live-only FTS5), the run-loop integration (bounded injected block
  behind the egress rule, in-run `memory.search`, `capture_memory`
  through the proposal seam), the deletion table (asserted Litestream
  disclosure) and the M3b review UI; **M4 is complete (2026-12-30)** —
  Skills + Evidence Coach (ADR 0029) is implemented, tested and
  e2e-verified: the advisory skills surface, the typed evidence KB +
  `evidence.search`/`evidence.get` tools, the server-owned safety plane
  (hard stops + warnings, payload-free ack), grounding (mechanical +
  semantic verification) and the M4b chat UI; the eval harness ran
  live — 28/28, every category 1.00 (thresholds approved — 1.00 floor,
  coach enabled, owner 2026-12-30); **M5 is complete (2026-12-30)** —
  FTS5 conversation/document search (ADR 0028 §2): migration `00025`
  (`ai_message_fts` + `ai_evidence_fts`, backfilled, write-path sync),
  the owner-scoped in-run `conversation.search` tool and the
  `evidence.search` FTS5 upgrade (26-tool catalog; tool-only, no HTTP
  route); the eval harness re-ran on the changed catalog
  ([record](harness-m4-evals.md)); **M6 is complete (2026-12-30)** —
  the MCP client (ADR 0027 D4): go-sdk v1.9.1 pinned (the FIRST new Go
  dependency of the M0–M7 sequence), protocol `2026-07-28`, Streamable
  HTTP only, owner-only allowlist admin (migration `00026` — runtime
  config, write-only credential), per-run namespaced tool merge (the
  CORE catalog stays 26); the eval reading is recorded (empty allowlist
  → core unchanged); **M7 is complete (2026-12-30)** —
  delegation/background review per ADR 0027 D6: the review plane
  (migration `00027`) rides the existing run queue; the proposal second
  opinion is AUTOMATIC at run commit, the answer review an EXPLICIT door
  (`POST /ai/runs/{id}/review`); the same local provider under a
  strict-schema verdict; review RECORDS never mutate autonomously; the
  core catalog stays 26; the 3-N2 watch-flag sample passed in isolation
  ([record](harness-m4-evals.md)). **Milestone 15 exits at M7.** Its
  milestone sequence (§7.1) replaces
  the §7 table for all future work; §7 remains as the historical record.
- **Baseline verified on branch `2.0` @ `b67bce98` (historical):** Finance and Health domains are
  implemented (44 finance + 14 health registered HTTP routes; migrations `00001`–`00011`);
  Training and AI have **no** packages, migrations, routes or UI; no provider SDK or
  `AiInsight` storage exists. See the reconnaissance findings reflected throughout below.
- **Normative companions:**
  [ADR 0012](decisions/0012-canonical-training-domain-and-provider-neutral-architecture.md)
  (Training domain), [ADR 0013](decisions/0013-canonical-health-domain-and-body-composition-architecture.md)
  + [ADR 0014](decisions/0014-health-schema-freeze-resolution.md) (Health),
  [ADR 0027](decisions/0027-personal-ai-harness-runtime.md),
  [ADR 0028](decisions/0028-personal-context-and-deletion-semantics.md),
  [ADR 0029](decisions/0029-evidence-coach-safety-and-evals.md) (Personal AI Harness),
  [AI_ARCHITECTURE.md](../AI_ARCHITECTURE.md), [DOMAIN_MODEL.md](../DOMAIN_MODEL.md)
  §§5.1–5.5/§6, [DATA_GOVERNANCE.md](../DATA_GOVERNANCE.md) §§1–11,
  [SECURITY_AND_PRIVACY.md](../SECURITY_AND_PRIVACY.md) §§3/4/7/8/10,
  [ARCHITECTURE.md](../ARCHITECTURE.md), [API_CONTRACT.md](../API_CONTRACT.md),
  [ROADMAP.md](../ROADMAP.md), [docs/training-domain-discovery.md](training-domain-discovery.md),
  [docs/SPECIFICATION_REVIEW.md](SPECIFICATION_REVIEW.md), and the local
  `speediance/speediance-cli` (`main` @ `c48c5a8`, release 2.2.0).

## 0. Status legend and summary

| Area | Implemented today | Proposed by this document | Missing / unresolved |
|---|---|---|---|
| Finance | Go service/store/summary/forecast, credit, commitments, OPFS+outbox, 44 routes | Read-only AI finance tools over existing service methods | AI consent/citations/insights; finance AI tools themselves |
| Health | Go ingest/reads/bucketed series, OkOK cloud pull, 14 routes, Mantine UI | Read-only AI health tools over existing `ReadService`; side-by-side cross-domain bundle | Health TanStack DB collection layer (docs propose, code uses `authedFetch`); health AI tools; U-53 consent |
| Training | **Nothing** (no tables, packages, routes, UI) | Canonical owner-private domain + replaceable `SpeedianceCLIAdapter` transport + plans | All of it; U-29, V1–V12 GM2 checks, U-31/U-34/U-36/U-37, two-principal privacy gate |
| AI | **Nothing** (no provider, tools, consent, `AiInsight`) | Provider interface, deterministic intent router, typed tools, citations, completeness, consent, versioned plans | U-20 provider/external egress; all AI code and tests |
| Cross-domain | **Nothing** | Deterministic side-by-side Training+Health alignment, no merged metrics | U-54 amendment (§9.3) |

**Design north star.** One Go modular monolith, one authoritative SQLite database,
one authenticated principal seam. The model is a *narrator and plan drafter*; every
number, comparison and plan constraint is computed by deterministic, principal-scoped
Go services. Speediance is an **acquisition (and later, optional publishing) peer**,
never the source of truth.

---

## 1. Canonical Training domain owned by Recuerdos

### 1.1 Authority boundary (reaffirms ADR 0012 D1–D4, D7)

Recuerdos owns the permanent training history in its single SQLite database. Field-level
authority follows ADR 0012 D1 verbatim: reported upstream values are externally authored
but *covered-window hash evidenced*, Recuerdos owns normalization/derivation/calculations/
feedback/lifecycle/visibility, and any correction is an **overlay**, never an `UPDATE` to
reported columns. Previously imported history remains fully usable when the CLI,
Speediance cloud, credentials or network are gone.

### 1.2 Proposed package and persistence shape

New `server/internal/training/` package following the existing thin-handler /
domain-service / repository split (`finance/service.go`, `health/sqlstore.go`):

- `transport.go` — one internal server-side port (`list_window`, `get_detail`,
  `catalogue`, `sync_status`), static implementations only; **no plugin framework**,
  no ingestion service, no GMVoice dependency (ADR 0012 D2/D5).
- `speediance_cli.go` — `SpeedianceCLIAdapter`, the transport implementation.
- `normalize.go` + `derive.go` — versioned `derivation_version` rules converting
  verbatim CLI payloads into canonical rows; labelled reported / derived / calculated /
  subjective classes (DOMAIN_MODEL §5.1).
- `service.go` — owner-scoped business rules and deterministic calculations
  (`weekly_summary`, `exercise_progression`, `personal_records`, `compare_periods`,
  `muscle_distribution` gated on U-37).
- `sync.go` — bounded covered windows, payload-hash idempotency, detail dispositions,
  four tombstone kinds, persisted concurrency-1 lease.
- `store.go` + `http.go` — repository SQL and thin handlers behind
  `identity.RequirePrincipal(false)` + `RequireOrigin` + `RequireCSRF`.

Migrations continue the single Goose series (`00012+`): `training_mappings` (subject-confirmed,
`integration_mapping` semantics per DOMAIN_MODEL §5.1.6), `training_sync_state` (merged
covered intervals + lease), `training_sessions`, `training_exercises`, `training_sets`,
`training_feedback` (owner-only, sync never writes), `training_source_payloads`
(purpose-limited archive, U-34), and in Slice 4 `ai_workout_plans` +
`ai_workout_plan_versions`. All rows carry `household_id` + `owner_user_id` with
composite-FK household agreement (ADR 0010 D3 pattern as applied by ADR 0012 D3 / ADR 0013 D3);
**no `visibility` column** — private to the mapped owner in v1 (T-1).

### 1.3 Speediance CLI as a replaceable acquisition adapter

Verified CLI surface (`speediance/speediance-cli/README.md`, `docs/MACHINE_CONTRACT.md`,
`docs/API_NOTES.md`, `internal/api/endpoints.go`, `internal/cli/*.go`):

| CLI capability | Adapter use | Constraint to handle |
|---|---|---|
| `workouts --days N --json` → `[]workout.Summary` | Cheap tail window discovery | Only `--days` relative to `time.Local`; no `--from/--to`, cursor or `updated_at` |
| `today --date YYYY-MM-DD --json` → `[{training_id, kind, info, detail}]` | Bounded chunk fetch + detail in one call | One calendar day per invocation; adapter owns chunking |
| `session <id> [--free\|--program\|--course] --json` | Targeted detail refetch on hash change | `trainingId` collides across namespaces; CLI probes up to 6 endpoints, dispatches by numeric `type` |
| `library` / `library.json` | Optional future catalogue input (U-37) | Committed GM1 snapshot; `Versioncode >= 40400` gates content with **silent omission** |
| `push <plan.json> [--dry-run] [--date]` | **Excluded from MVP and from history transport** | Machine control needs its own ADR (W-7/U-65; discovery §7.4); see §6.3 |

Adapter mechanics:

1. **Process boundary:** pinned CLI binary version, `os/exec.CommandContext` with
   per-call timeout, `--json` on stdout only; capture stderr separately as a
   fail-closed diagnostic signal, never parse it as payload or forward raw text into logs
   (which use matched route patterns only, ADR 0010 D4).
   Exit codes classify into ADR 0012 D4's closed generic taxonomy: `2` → auth-parked,
   `78`/config → parked visible, other → transient/permanent by class. Raw upstream
   codes/messages never reach storage or UI.
2. **Coverage honesty (critical):** `fetchRecords` in `internal/api/endpoints.go:59-72`
    turns any non-zero API code into an **empty list plus stderr warning**, while command
    exit may still be successful. The adapter captures stdout/stderr separately; an empty
    list accompanied by a warning, or any result for which soft-fail cannot be ruled out,
    is *failed/uncovered*, never "no workouts", and generates no tombstones. Current CLI
    warning output is not a stable machine error contract: before B′ is enabled, the
    wrapper must conservatively fail closed on warning-bearing sync calls or the pinned
    CLI contract must provide a stable machine-readable success/error signal. A window
    is covered only after the signal confirms a complete listing and all session upserts
    commit (ADR 0012 D4).
3. **Credentials and mapping:** per-mapping subject-confirmed binding
   (`training_mappings`); reversible Speediance secret stored in a `0600` server-side
   secret file outside SQLite, following `health.FileSecretStore`
   (`server/internal/health/okok_cloud.go:35-82`), with isolated CLI config/token-cache
   paths per mapping — never the CLI's shared `~/.cache/speediance/token.json` for
   multi-user mapping, never browser storage, logs, DTOs, exports or AI context.
   No inference from email/login/name; unmapped or mismatched records are rejected
   at ingestion with no quarantine copy (ADR 0012 D3).
4. **Normalization:** CLI returns `info`/`detail` **verbatim** with original field names
   and `json.Number` values (`internal/workout/model.go`, `docs/MACHINE_CONTRACT.md` §3).
   All meaning is assigned once in Recuerdos: `completionMethod` (reps vs timed vs
   duration-with-reps), `level` for Vita (`dataStatType == 6`), `leftWeights`/`rightWeights`
   over top-level `weights` on dual-cable, ragged telemetry arrays (deferred, U-32),
   account-native kg/lb with no upstream conversion (V1), unverified `calorie`/`totalCapacity`
   units displayed as reported (V10), and load comparability buckets (T-8).
5. **GM2/auth gate:** CLI is verified for Gym Monster 1 (`device_type = 1`); GM2 is
   explicitly untested. Source also shows CLI v2.2.0 sends `App_type: SOFTWARE`
   (`internal/api/client.go:setHeaders`), logs in lazily if no token exists, and logs in
   again/retries after code 91 (`Client.request`). Therefore B′ does not yet establish
   safety from login-slot displacement: owner-supervised V1/V3–V10/V12, CLI GM2 dry-run,
   and new V2′ checks (software-slot non-displacement and a supported no-auto-reauth-on-
   expiry/displacement behavior) gate backfill. The unmodified v2.2.0 CLI does not meet
   the no-auto-reauth requirement (ADR 0012 D5″, Proposed, specifies that mode as a
   minimal maintained fork — read-only/no-login — not implemented); until a supported
   mode/version and the checks exist, acquisition remains blocked. No live call is implied by this design.

**Why this is not "Speediance as source of truth":** the CLI only supplies bytes for
a date window; Recuerdos stores canonical rows keyed by
`(household_id, source_account_id, origin_system='speediance', external_id)` with
`acquired_via='speediance_cli'` provenance-only, hashes for change detection, its own
covered intervals and tombstones, and its own derivations. Switching to GMVoice Option A
or a direct HTTP connector later changes only `transport.go`; zero rows re-key (ADR 0012 D2).

---

## 2. Reusing Health and Finance without bypassing authorization

The AI layer sits **above** domain services and calls their existing principal-taking
methods with `*identity.Principal` obtained from `identity.PrincipalFromContext(r.Context())`
(`server/internal/identity/principal.go:18-36`). It never opens its own SQL connection
for user data, never accepts a `user_id`/`household_id`/`scope` argument from a model,
and never loads broad rows to redact afterwards.

| Domain | Reused server-side capability (implemented) | AI usage | Authorization inherited |
|---|---|---|---|
| Finance | `finance.Service.Summary`, `Forecast`, `ListAccounts`, `ListTransactions`, `ListCommitments`, `ListOccurrences`; `money.go` integer minor units | Read-only aggregates/series for finance questions; `Forecast.complete`, `unknownCount`/`unassignedCount`/`invisibleCount` surfaced as completeness | `visibleAccountWhere` (`finance/store.go:73`), derived balances, single-leg projection (ADR 0010), `409`/`404` existence hiding, payment-account visibility flags |
| Health | `health.ReadService.ListEvents`, `EventDetail`, `Series`; `validate.go`/`normalize.go` frozen contract; `okok_cloud.go` `SecretStore` pattern | Read-only measurement/trend/period tools; series already grouped by comparability bucket with `excludedNullUtcPoints` | Owner-scoped SQL chained through values/snapshots (`00005_health.sql`, `health/read.go`); tombstoned ≡ missing; no shared scope (H-1); frozen client-calculated estimates never recalculated |
| Training | Proposed `training.Service` reading canonical sessions/exercises/sets/feedback | Workout/progression/weekly/feedback tools and plan-draft grounding | Owner-scoped `owner_user_id = principal` chained through every table (T-1); hidden ≡ missing; two-principal privacy release blocker before any endpoint is enabled |

**Invariants.** AI context assembly uses the *same* visibility/scope machinery as the API
(`SECURITY_AND_PRIVACY.md` §7, `AI_ARCHITECTURE.md` §1.3). A principal who cannot read a
record via `/api/v1/finance/*`, `/api/v1/health/*` or `/api/v1/training/*` cannot receive
it through a tool. Shared finance scope requires **both** members' consent before external
egress; private finance, Health and Training belong solely to the requester. Model output
is untrusted input: rendered as text, schema-validated for facts, never executed as
SQL/HTML and never auto-applied as a mutation.

---

## 3. AI context and orchestration layer (minimal, deterministic)

Proposed package `server/internal/ai/` with four small components — **no agent framework,
no autonomous tool-discovery loop, no vector database, no RAG over raw documents**
(`AI_ARCHITECTURE.md` §7, `AGENTS.md` §2.9):

```text
POST /api/v1/ai/ask (or /ai/plan-draft)
  │ session cookie + CSRF + Origin → identity.PrincipalFromContext
  ▼
IntentRouter (closed enum, deterministic; server-side)
  │ selects {intent, tool allow-list, bounded params, required scopes}
  ▼
ConsentGate ── deny/label unconsented scopes before any provider call
  ▼
ToolExecutor ── typed tools → finance.Service / health.ReadService / training.Service
  │ each result carries {data, source_refs, ToolResultMeta}
  ▼
ContextAssembler ── token-budgeted, scope-labelled context; no raw DB rows
  ▼
ProviderAdapter (local deterministic | homelab LLM | future external)
  │ capability negotiation: chat, toolCalling, structuredOutput, maxContextTokens
  ▼
ResponseValidator ── JSON schema + citation check + refusal rules
  ▼
AiInsight (optional explicit save) / ephemeral text response
```

**2026-12-30 harness extension (Accepted — ADR 0027, owner 2026-12-30;
M0 complete, M1a not started):**
the embedded runtime extends this provider/tool seam into a bounded,
streaming, multi-turn conversation loop inside the existing Go monolith. It
adds no agent framework, no service, no plugin framework and no vector
database. It keeps three separate persistence planes (authoritative domain
records; conversation/run/tool transcript records; Personal Context memory),
with reference-only context snapshots and payload-free audit rows. Skills and
MCP/tool/retrieved content are untrusted instructions/data, never a security
boundary; the backend owns tools, consent, validation and deterministic
safety.

### 3.1 Intent routing and tool selection

The router maps a question to one closed intent from a small catalogue:
`training_summary`, `workout_detail`, `exercise_progression`, `weekly_review`,
`training_health_review` (side-by-side), `plan_request`, `finance_summary`,
`finance_forecast`, `unsupported` (refuse with labelled reasons). For each intent it
selects the **minimum** tool set and bounded arguments (date window capped, metric
allow-list, `limit`). Model-generated tool calls are **not** permitted to choose
principals, scopes, SQL, arbitrary endpoints or unbounded history dumps; tool arguments
are validated against strict typed schemas with fixed principal/scope context.

Capability degradation follows `AI_ARCHITECTURE.md` §3: without `toolCalling`, the
server pre-fetches the selected tools' results and injects only those structured results;
without `structuredOutput`, server-side JSON schema validation + bounded repair/retry
is applied and free-text fallbacks are labelled unvalidated. Capability absence is shown
in the UI; raw data is never sent instead to compensate.

### 3.2 Provider classes and U-20 decoupling

Three provider classes remain behind one `ProviderAdapter` interface
(`AI_ARCHITECTURE.md` §2), with credentials server-side only:

1. **`DeterministicPlanner` (local, no LLM)** — produces server-computed summaries and
   rule-based plan drafts from `ToolResult` bundles. Implemented first: guarantees a
   working Personal Trainer with zero egress, zero provider dependency and a genuine
   AI-disabled baseline.
2. **`HomelabLLMProvider` (operator-configured LAN endpoint, OpenAI-compatible HTTP)** —
   LAN-only, no external egress consent, still bound by the same scope rules and
   payload-free logging. Recommended first LLM class because U-20 (external provider)
   is unresolved.
3. **`ExternalProvider` (future)** — disabled until U-20 closes; requires operator config
   + per-provider × per-scope user consent, disclosure of exact categories/aggregates,
   provider train-on-your-data terms check (DATA_GOVERNANCE §9), and CSP `connect-src`
   review (`SECURITY_AND_PRIVACY.md` §8.2).

**Provider capacity and retrieval (ADR 0027 D3):** the "3 concurrent slots"
in the 2026-12-28 probe note is a historical observation, **not** a fixed
limit. M0 must inspect the installed Pyroclast configuration and measure
actual concurrency/parallelism, queueing, 429/timeout/hang behaviour above
configured concurrency, streaming occupancy, cancellation freeing capacity,
multi-round/parallel/malformed tool calls, schema limits and structured
output before any capacity decision. M1a uses one configurable per-process
cap with cancellation and **no shared scheduler**; the existing coach
scheduler stays untouched. Pyroclast has no `/v1/embeddings` endpoint, so
initial retrieval is SQLite **FTS5** (verified in M0; `modernc.org/sqlite`
v1.64.0 compiles FTS5, no FTS3/4). Embeddings/vector search remain
unapproved and `modernc.org/sqlite/vec` stays unimported.

### 3.3 Bounded context and truthful failure

- Context is assembled fresh per request from current rights; revocation mid-conversation
  re-scopes the next request. Prior turns are included only within the same consented
  scope; prompts/contexts containing private data are **never logged**
  (`SECURITY_AND_PRIVACY.md` §8).
- Every tool result in context carries its `source_refs` and `ToolResultMeta` (§5.2).
  The validator rejects or labels any quantitative claim that is not traceable to a
  `source_ref` actually present in that request's tool output ("uncited quantitative
  claims are a defect", `AI_ARCHITECTURE.md` §1.5).
- Provider down / timeout / rate-limit / refusal degrades to deterministic tool results
  and the normal non-AI app; the UI never claims a fact the server did not compute.
- **Personal Context (ADR 0028, Accepted — M3 implemented 2026-12-30):** user-scoped non-canonical memory
  is a third context source (bounded deterministic block of active/valid items
  plus typed `memory.search` with SQL prefilter before ranking/limit). It
  never overrides domain ledgers; origin, provenance, confidence (inferred
  only), visibility (`private|shared`, server-derived), validity and
  supersession/conflicts are enforced server-side. Deletion/supersession
  propagates immediately, and active runs revalidate refs before every model
  call, tool call and final commit (fail closed; retracted stream output; no
  silent revision switch). The Litestream backup limitation is disclosed
  honestly: deleted data leaves live state immediately but remains in backup
  history until retention expires (ADR 0028 §6).
- **App SSE vs MCP streams:** the proposed chat/run SSE contract uses durable
  ordered events and reconnect via `Last-Event-ID` replay/dedup. MCP protocol
  `2026-07-28` does **not** support `Last-Event-ID` stream resumption; after
  disconnect the MCP client re-subscribes/re-lists. These contracts are never
  conflated (ADR 0027 D4).
- **Evidence Coach (ADR 0029, Accepted — not implemented):** server-owned deterministic hard
  stops run before model generation; skills/MCP/retrieved content are
  untrusted; mechanical citation/provenance validation is separate from
  semantic support verification (citation matching alone is never "verified");
  local-model evaluations run on the actual Pyroclast model/quantization/shim
  with owner-approved thresholds before enablement.

---

## 4. Cross-domain Training + Health analysis

Training and Health are **distinct domains** with different acquisition pipelines, time
bases, units and value classes (`ROADMAP.md` sequencing notes, `AI_ARCHITECTURE.md` §5
U-54). Cross-domain questions must not invent merged physiology.

### 4.1 Proposed `compare_training_health_periods` tool

Deterministic, owner-scoped, read-only tool returning a **side-by-side bundle** with two
independent blocks plus a labelled date-alignment table:

| Block | Independent metrics | Required provenance / completeness |
|---|---|---|
| Training | sessions, trained days, valid load volume within one load bucket, duration, felt effort if consented | sync snapshot time, covered range, unreadable-session count, `derivation_version`, load rule + unit + origin device class, recorded timezone basis |
| Health | weight direct-mass series, composition estimates in their own comparability buckets, distinct-day counts, gaps | ingestion snapshot time, covered/requested range, point + distinct-day counts, gap summary, single comparability bucket (`calculator_id`/`unknown_legacy`), `timezone_basis`, `derivation_version`, `insufficient_data` where sparse |
| Alignment (labelled derived) | co-occurrence of training dates and measured dates only | explicitly "date alignment only — no causal or merged metric"; no averaging across domains |

Rules (preserving ADR 0012/0013 and `DATA_GOVERNANCE.md` §3):

- **No merged metric** (no "fitness score", "recovery score", "readiness %", "load-per-kg"
  as a fact, no pooled weight line without source segment labels). Health composition
  outputs are frozen client-calculated estimates with `OkOkV2Lib` provenance and are
  never recalculated on the server or blended with training load.
- **No causal narration** ("weight gain caused the plateau"), no diagnosis, healthy-range
  verdicts, metabolic-age interpretation, BMR-based prescriptions or weight targets;
  refuse or label estimate-only (`AI_ARCHITECTURE.md` §5, discovery §11).
- **Both-domains-exist gate:** if the owner has no Health data or no Training data (or
  the scope is unconsented), omit that block with an explicit labelled reason rather than
  presenting an empty panel as a zero (`U-54`).
- Finance + Training/Health remain **side-by-side panels only**; no household-level
  training/health aggregate exists.

### 4.2 What this changes about U-54

`SPECIFICATION_REVIEW.md:278` records U-54 as "Cross-domain Health×Training displays:
separate-panels-only, both-domains-exist gate Accepted in principle", open post-v1.
This design proposes amending U-54 (§9.3) to allow a **structured side-by-side AI
comparison bundle** while retaining the prohibition on merged metrics, merged context
dumps, causal claims and household aggregates. This is an ADR/U-item decision, not a
silent expansion.

---

## 5. Typed server-side tools, deterministic calculations, citations, completeness, consent

### 5.1 Tool catalog (all proposed; all principal-derived, read-only in MVP)

No tool takes a `user`, `household` or `scope` argument — these derive server-side from
`identity.Principal` per request (ADR 0012 D8 supersedes the earlier examples in
`AI_ARCHITECTURE.md` §5; the same rule is applied uniformly here).

| Tool | Intent | Backing service | Deterministic calculation | Consent scope (external) |
|---|---|---|---|---|
| `list_workouts` | training_summary | `training.Service` | Bounded session summaries in recorded timezone | `T-summary` |
| `get_workout` | workout_detail | `training.Service` | Exercises/sets assembly; reported vs derived labelled; `unreadable ≠ empty ≠ missing`; no telemetry in v1 | `T-detail` |
| `exercise_progression` | exercise_progression | `training.Service` | Top-load / best-day-volume / timed series per kind; Recuerdos PRs labelled apart from device PR flags; name lookup labelled fuzzy | `T-summary`/`T-detail` |
| `weekly_summary` | weekly_review | `training.Service` | Trained days, streak (today-without-session does not break), valid-volume with inclusions, duration, reported calories-as-reported | `T-summary` |
| `muscle_distribution` | weekly_review | `training.Service` | Catalogue-gated (U-37), attribution version + snapshot pinned; otherwise `"unavailable — catalogue incomplete"` | `T-summary` |
| `compare_periods` | weekly_review | `training.Service` | Deterministic deltas of the above over two ranges | `T-summary` |
| `get_feedback` | workout_detail | `training.Service` | Owner effort/notes; absence = not recorded; device `rpe` never merged | `T-feedback-effort` / `T-feedback-notes` (notes excluded externally by default) |
| `list_health_measurements`, `get_health_measurement` | training_health_review | `health.ReadService` | Bounded event summaries / detail with class badges, presence status, frozen profile snapshot | `H1-trend` / `H2-detail`; `H3` profile+raw impedance excluded externally by default (U-53) |
| `health_trend`, `health_period_summary`, `compare_health_periods` | training_health_review | `health.ReadService` | Point series + server-side calculations; each value or `insufficient_data` with distinct-day counts; single bucket per range (bucket change refuses) | `H1-trend` |
| `compare_training_health_periods` | training_health_review | both services | Side-by-side independent blocks + date alignment only (§4.1) | union of selected scopes |
| `get_account_balances`, `list_transactions`, `spending_by_category`, `cashflow_series` | finance_summary | `finance.Service` | Visible-set balances, period income/expense/net, category totals; signed integer minor units | `F-shared` (both members) / `F-private` |
| `get_forecast` | finance_forecast | `finance.Service.Forecast` | Available-to-spend with statement remainders counted once; `complete=false` and incomplete counts when unknown/unassigned/invisible | `F-shared` / `F-private` |
| `draft_workout_plan` | plan_request | `training.Service` + provider | **Proposal-only**: returns a structured `PlanDraft` JSON with `source_refs`; never mutates | `T-summary` (+ `T-detail` if used) |

Write-capable tools are **excluded**. A plan becomes a record only through the normal
owner-confirmed mutation path (§6). Source-payload archives (`training_source_payloads`)
are never read by any tool (ADR 0012 D7).

### 5.2 Completeness metadata envelope (mandatory on every tool output)

```text
ToolResultMeta {
  tool, scope_label, as_of,
  requested_range, covered_range,
  sync_snapshot_at | ingestion_snapshot_at,
  excluded_or_unreadable_counts (unreadable_session_count, excluded_null_utc_points),
  distinct_day_count, gap_summary,
  derivation_version, normalization_version, contract_version,
  load_rule / comparability_bucket (training | health as applicable),
  catalogue_snapshot_id (when used),
  timezone_basis,
  incomplete_reasons[]  // e.g. no_catalogue, insufficient_data, unconsented_scope_omitted
}
```

A quantitative claim made without its tool's completeness metadata is a defect
(`AI_ARCHITECTURE.md` §5, ADR 0012 D8, ADR 0013 D8). Sparse health data yields
`insufficient_data`, never narratively filled; training `unreadable` sessions are counted,
not silently dropped.

### 5.3 Consent, citations, provenance and insights

- **Consent** is per provider × data scope, default-off for external egress, granted by
  the data subject in their own session and revocable immediately. Distinct from
  source-linking consent (ADR 0012 D3 / ADR 0013 D3) and from model-training eligibility
  (DATA_GOVERNANCE §9: default OFF, separate opt-in). Before first egress and on
  scope/provider change, the UI shows the exact categories/aggregates. Local deterministic
  and homelab providers need no egress consent but still inherit §2's scope rules.
- **Citations:** tool outputs return `{entity_ids[], tool_name, ToolResultMeta}`.
  Ephemeral answers render inline citations. Saved `AiInsight`
  (`DOMAIN_MODEL.md` §5.3) stores `source='ai'`, provider/model id, prompt ref,
  `source_refs[]` and `scope_digest` with per-domain `source_snapshots[]`
  (domain, tool, scope label, as-of, derivation/normalization version,
  contract version, covered range, bucket) so derivation, sync or membership changes
  invalidate stale numbers independently per domain.
- **Visibility of an insight** = intersection of the requester's rights over all cited
  sources; never greater, never stored unless explicitly saved, excluded by default
  from financial/health aggregates (`DATA_GOVERNANCE.md` §8).
- **Audit:** payload-free events for consent grant/revoke, provider config changes,
  insight save/delete and plan accept/publish; no prompts, responses, amounts, notes,
  credentials or private entity IDs in shared contexts (`SECURITY_AND_PRIVACY.md` §8).

---

## 6. AI-generated workout plans stored in Recuerdos before optional publishing

### 6.1 Plan ownership and versioning (proposed — implemented in Slice 4; deltas recorded below)

Plans are **Recuerdos-native, owner-private domain entities**, not Speediance templates:

- `ai_workout_plans`: `id`, `household_id`, `owner_user_id`, `source='ai'`,
  `provider`, `model_id`, `prompt_ref?`, `source_refs[]`, `scope_digest`, `status`
  (`draft | accepted | archived | superseded`), `active_version_id`, `revision`,
  audit fields, soft tombstone.
- `ai_workout_plan_versions`: immutable `version_no`, structured `plan_json`
  (sessions → exercises → targets: reps/duration/level/rest/load with canonical unit,
  load rule and comparability bucket), `rationale_refs[]` (citations to tool results),
  `derivation_version`, `catalogue_snapshot_id?`, `created_by`, `created_at`.
  Edits create a new version; `expectedRevision` prevents silent LWW (DOMAIN_MODEL I-8).

Flow: `draft_workout_plan` (proposal-only) → user reviews cited context, completeness
metadata, "estimate / not medical advice" labelling → user explicitly confirms via normal
session+CSRF+Origin+`Idempotency-Key` mutation → versioned `accepted` plan in SQLite →
owner may log execution/feedback against it (online-only in v1, per ADR 0012 D6).
An AI plan is `source='ai'` and never enters training measurements or PR calculations;
completed workouts remain authoritative reported/derived records from acquisition.

**Slice-4 implementation deltas (2026-12-29):** the shipped tables
deviate from the proposed shape in three recorded ways. (1) No
`scope_digest`/`active_version_id` columns — the plan row's `revision`
*is* the current-version pointer, and insight-style invalidation lives
on `AiInsight`, not on plans. (2) The draft is a read endpoint
(`GET /api/v1/ai/plans/draft`), not a `draft_workout_plan` registry
tool: composing a draft mutates nothing, so a write tool would misreport
the M13 proposal-only boundary. (3) `catalogue_snapshot_id?` ships as
`catalogue_labels[]` (reported names) — U-37's verified catalogue does
not exist yet, so plans carry the §6.2 "reported names" posture with no
fuzzy reattachment; `rationale_refs` carry tool citations instead of
`source_refs[]`. The confirmation/acceptance UI defers to openGym's
Coach per ADR 0022 D4 (recorded in ADR 0019's Slice-4 record).

### 6.2 Manual/recuerdos-native execution first

The Personal Trainer is useful **before** any machine integration: plans and feedback
live in Recuerdos, while completed machine sessions arrive through the CLI adapter when
available. A plan references canonical exercise identifiers only when a verified
catalogue exists (U-37); otherwise it uses reported names with an explicit
"no stable exercise ID / catalogue incomplete" label, never fuzzy-reattached as identity.

### 6.3 Optional Speediance publishing — separate, gated programme

Publishing a Recuerdos plan *to* the Speediance machine via CLI `push` is:
- **Out of MVP and out of the history transport** — explicitly excluded by ADR 0012 D5
  and `docs/personal-life-workspace-discovery.md` §7.4 (W-7/U-65 requires its own ADR);
- **Not reversible authority**: a published template is a copy on Speediance; canonical
  plan versions remain in Recuerdos, and completed sessions come back through normal
  acquisition;
- **Gated on evidence**: GM2 `deviceType` and exercise catalogue IDs verified (CLI only
  tested GM1), account unit kg/lb confirmed (`API_NOTES.md` §7 — pushing kg values to a
  lb account loads ~45% of intended resistance), and `push --dry-run` preview confirmed;
- **Failure-honest**: CLI exit `3` means the template was created but the calendar
  reservation failed — never blindly retry `push` (would duplicate); report
  `template_code` with `scheduled_date: null` for manual resolution
  (`docs/MACHINE_CONTRACT.md` §5/§6).

---

## 7. Pragmatic MVP and implementation sequence

Prioritize a working Personal Trainer over a complete platform. Each slice is an
independently verifiable commit series on `2.0` with `make check`, domain + HTTP tests,
and two-principal privacy tests before enabling any new endpoint.

| Slice | Deliverable | Exit evidence / gates |
|---|---|---|
| **0. Decisions & verification** | Reopen U-20/U-29/U-54 (§9); owner-supervised GM2 CLI checks V1/V3–V10/V12; fix OpenAPI drift (22 missing operations) and `DECISIONS.md` ADR 0016 row / ADR 0015 status | Written ADR amendments; CLI fixtures recorded **without live calls in CI**; no production credentials in repo |
| **1. Canonical Training + CLI acquisition** | `server/internal/training` core, migrations `00012+`, `SpeedianceCLIAdapter`, deterministic derivation, covered-window/hash sync, owner-scoped read API, minimal Mantine history/detail UI (read-mostly, online-only feedback) | **Release blocker:** two-principal differential + hidden≡missing + tombstone-override non-resurrection + generic error classification + CLI fixture replay (uncovered windows never produce tombstones). Two-principal training privacy suite green before endpoints enabled |
| **2. AI foundation + Training tools** | `server/internal/ai` (provider interface, `DeterministicPlanner` + `HomelabLLMProvider`, intent router, consent gate, typed tool registry, `ToolResultMeta`, citation/response validator, `AiInsight`, payload-free audit); training tools from §5.1 | AI-disabled regression proves core app unaffected; uncited quantitative claim refused; principal-derived scope test (model-supplied `user`/`scope` ignored); external egress impossible without consent + operator config; no prompt logging |
| **3. Health tools + side-by-side cross-domain** | Health tools over existing `health.ReadService`; `compare_training_health_periods` with independent blocks and date alignment (§4), U-54 amended | Bucket-mixing negative tests; `insufficient_data` behaviour; no merged metric/causal claim; health H1/H2/H3 consent enforcement; two-principal health privacy (release blocker) |
| **4. Versioned AI plans** | `ai_workout_plans` + `ai_workout_plan_versions`, `draft_workout_plan` proposal flow, owner confirmation/versioning/acceptance UI, plan-linked feedback | Concurrency/revision tests; `source='ai'` excluded from aggregates; no direct model mutation; catalogue-incomplete labelling |
| **5. Optional, separate ADRs** | External AI provider egress (U-20 closed) → [ADR 0023](decisions/0023-external-ai-provider-egress-programme.md); Speediance `push` publishing (W-7/U-65) → ADR 0021's programme; optional offline training working set (U-36) → [ADR 0024](decisions/0024-offline-training-working-set.md) | Fresh ADRs + consent/egress privacy tests + GM2 dry-run checks; never bundled into Slices 1–4. **Recorded 2026-12-29:** ADRs 0023/0024 Proposed with their Slice-5 tests; publishing stays ADR 0021's owner-supervised programme; the live training sync needs the owner's reconnect (expired cloud token) |

**Why this order works early:** Slice 1 can use the already verified CLI commit to
populate training history; Slice 2 needs no health training-data dependency and no
external provider (U-20 decoupled); Slice 3 reuses the *implemented* `health.ReadService`
and *implemented* `finance.Service` rather than building domain foundations. A useful
Personal Trainer (training review + plan draft + optional finance/health side panels)
is available at the end of Slice 4 without any external AI egress or machine control.

**Progress note (2026-12-28/29):** Slice 1's deliverables were satisfied by
M13/ADR 0021 (training core, migration `00012`, the pinned CLI adapter,
owner-scoped reads and UI; its recorded evidence covers the slice gates).
Slice 2a was implemented and live-verified on 2026-12-28 (mounted
`server/internal/ai` endpoints, provider negotiation against the owner's
pyroclast endpoint, cited narration, payload-free audit). Slice 2b was
implemented on 2026-12-29: the full intent router (five served training
intents + labelled staged refusals), the consent gate (local classes
allow, external fail-closed), `AiInsight` persistence (migration
`00013`, save-on-ask, requester-only visibility, snapshot/digest
invalidation labelling) and the response validator (numeric traceability
with one bounded repair retry, then labelled). Slice 3 was implemented
the same day under Accepted ADR 0020: the health tool registry (five
read-only tools over the owner-scoped ReadService with the §5.2 health
completeness envelope), the `compare_training_health_periods`
side-by-side bundle (independent per-domain blocks, date alignment
only), the `training_health_review` intent, and H1/H2/H3 scope labels;
U-54 is resolved. Slice 4 was implemented the same day: the
versioned AI-plan record (migration `00014` — `ai_workout_plans`,
immutable `ai_workout_plan_versions`, `ai_plan_feedback`,
`ai_idempotency`), deterministic draft composition over the training
registry (recent sessions, best reported set per movement, tool-cited
rationale — no model composes it), idempotent owner confirmation
(session+CSRF+Origin+Idempotency-Key; plan + version 1 + payload-free
audit row in one transaction), revision-guarded edits that append
immutable versions (stale = explicit `record_conflict`), soft-tombstone
deletion (hidden ≡ missing) and plan-linked owner feedback. An AI plan
is `source='ai'` and never enters training measurements or PR
calculations. **Scope deviation:** §6.1's acceptance UI is not built in
the PWA — ADR 0022 D4 gives training coaching/UI to openGym's Coach, so
the Recuerdos surface is the household record + API; a native
confirmation UI remains a future shell item. The proposal-only
`draft_workout_plan` tool ships as a read endpoint (a draft mutates
nothing). Slice 5 was recorded the same day:
[ADR 0023](decisions/0023-external-ai-provider-egress-programme.md)
(external-egress closure programme — Proposed; service-level fail-closed
test, health-scope gate test and the `providerClass()` seam landed with
it) and [ADR 0024](decisions/0024-offline-training-working-set.md)
(offline training working set — Proposed, measure before build; measured
evidence: 7 session details ≈ 430 KB + library ≈ 268 KB → ≪ 1 MB working
set). **All five slices are now implemented or recorded**; the remaining
Open items are owner/device-gated (external provider selection, GM2
publishing checks, U-36 scope choice, the Speediance reconnect for live
sync).

### 7.1 Personal AI Harness sequence (2026-12-30, ADRs 0027–0029 Accepted — M0 complete, M1a–M7 complete)

[ADR 0027](decisions/0027-personal-ai-harness-runtime.md),
[ADR 0028](decisions/0028-personal-context-and-deletion-semantics.md) and
[ADR 0029](decisions/0029-evidence-coach-safety-and-evals.md) specify the
harness, Personal Context/deletion and Evidence Coach safety/evals. This
subsection **supersedes the §7 table for all future work**; §7 remains the
historical record of the already implemented/recorded slices. The ADRs are
**Accepted (owner 2026-12-30)**. M0 is complete (measurements in
[harness-m0-measurement.md](harness-m0-measurement.md) with FTS5/no-vector
tests); the owner resolved decisions #2 (capacity) and #4 (tool catalog) on
2026-12-30, so **M1a ran and completed (2026-12-30)** — the backend
runtime, migration, endpoints and homelab adapter exist and are tested
(live-Pyroclast smoke passed); **M1b ran and completed (2026-12-30)** —
the chat UI is implemented, tested and e2e-verified; **M1c ran and
completed (2026-12-30)** — write proposals through the S5b seam are
implemented, tested and e2e-verified; **M2 ran and completed
(2026-12-30)** — the read-only exercise library/similarity is
implemented, tested and e2e-verified; **M3 ran and completed
(2026-12-30)** — Personal Context per ADR 0028 (memory plane, run-loop
integration, deletion lifecycle, M3b review UI); **M4 ran and completed
(2026-12-30)** — Skills + Evidence Coach per ADR 0029 (skills surface,
evidence KB + tools, safety plane, grounding, M4b chat UI) and the
local-model eval harness ran live: 28/28 fixtures, every category 1.00
(thresholds approved — 1.00 floor, coach enabled,
owner 2026-12-30 — [harness-m4-evals.md](harness-m4-evals.md));
**M5 ran and completed (2026-12-30)** — FTS5 conversation/document
search per ADR 0028 §2 (migration `00025`, the owner-scoped in-run
`conversation.search` tool + `evidence.search` FTS5 upgrade; 26-tool
catalog); the eval harness re-ran on the changed catalog
([record](harness-m4-evals.md)); **M6 ran and completed
(2026-12-30)** — the MCP client per ADR 0027 D4 (go-sdk v1.9.1 pinned,
protocol `2026-07-28`, Streamable HTTP only, owner-only allowlist admin
with write-only credential, per-run namespaced tool merge; the CORE
catalog stays 26 — "26 core + allowlisted MCP tools"; the eval reading
is recorded); **M7 ran and completed (2026-12-30)** — delegation/background
review (the review plane migration `00027` rides the existing run queue;
automatic proposal second opinion + explicit answer-review door;
strict-schema verdicts; records never mutate autonomously; the core
catalog stays 26).

| Milestone | Scope | Exclusions / gates |
|---|---|---|
| **M0** | Documentation + Pyroclast installed-config inspection and measurement: concurrency/parallelism, queueing, 429/timeout/hang above configured concurrency, streaming occupancy, cancellation freeing capacity, multi-round/parallel/malformed tool calls, schema limits, structured output. Verify FTS5 on `modernc.org/sqlite` v1.64.0 (FTS5 compiled, no FTS3/4); no embeddings probe (Pyroclast has no `/v1/embeddings`). Record results before any capacity decision. | Retracts the old fixed **3-slot assumption** (ADR 0019 probe note was a historical observation, not a limit). No capacity/scheduler decision before results. |
| **M1a** | Reduced backend-only read-only vertical slice: one conversation/run path using **all existing read-only training/health tools** (positive allowlists, minus writes — owner decision 2026-12-30), streaming multi-round tool loop through the provider seam, persisted ordered run events with app SSE `Last-Event-ID` replay/dedup, cancellation, reference-only context snapshots, transcript/audit/run separation, one configurable per-process concurrency cap derived from M0. | No shared scheduler/fairness/queue layer (existing coach scheduler untouched); no memory/search, skills, MCP, write tools, chat UI, finance expansion, or exercise similarity. Acceptance: fake-provider end-to-end + live-Pyroclast smoke; resume no duplicate/lost events; cancellation; deleted/superseded refs fail closed; no write tools; two-principal isolation; no payload logs. |
| **M1b** | **Complete (2026-12-30).** Mobile-first chat UI and streaming states: left chat FAB opposite the existing right `+` FAB; truthful pending/streaming/tool/retracted/failed states; no offline chat persistence claims. | No offline chat durability promise. |
| **M1c** | **Complete (2026-12-30).** Write proposals + approval flow reusing the existing `ai.ToolProposal`/`ai.ToolPlanSink` seam (ADR 0026 S5b); idempotency, `expectedRevision` stale conflicts, two-principal tests, coach proposal card. | Models never mutate directly. |
| **M2** | **Complete (2026-12-30).** Exercise library/similarity: read-only Speediance library capture, mappings, curated constraint tags, deterministic similarity tool. | No remote Speediance mutations; ADR 0021 boundary unchanged. Exercise similarity lives here, not M1a. |
| **M3** | **Complete (2026-12-30).** Personal Context per ADR 0028 (structured constraints/habits, provenance, origin, confidence, visibility, validity, supersession/conflicts, SQL-prefiltered retrieval, pending review, deletion semantics). | No canonical ledger duplication/override. |
| **M4** | **Complete (2026-12-30).** Skills + Evidence Coach per ADR 0029 (skills advisory only; deterministic hard stops; separate citation vs semantic support; local-model evals on actual Pyroclast model/quant/shim). Live eval harness ran: 28/28 fixtures, every category 1.00 ([record](harness-m4-evals.md)). | Owner-approved thresholds before enablement — **approved (1.00 every category, owner 2026-12-30): the coach is enabled**; no web evidence initially. |
| **M5** | **Complete (2026-12-30).** FTS5 conversation/document search (initial recall; not vectors): migration `00025` (`ai_message_fts` + `ai_evidence_fts`, backfilled, write-path sync), owner-scoped in-run `conversation.search` + `evidence.search` FTS5 upgrade (26-tool catalog; tool-only, no HTTP route). | No embeddings/vector index. |
| **M6** | **Complete (2026-12-30).** MCP client: pin exactly `github.com/modelcontextprotocol/go-sdk v1.9.1` (minimum Go 1.26.0; repo keeps its higher declared version), protocol `2026-07-28`, Streamable HTTP only, operator allowlist/static credentials, tools-only, no stdio/OAuth/expose-server; app SSE vs MCP no-`Last-Event-ID` distinction. Owner-only admin routes (migration `00026`, runtime config, write-only credential); per-run namespaced tool merge (the CORE catalog stays 26). | No vector extensions; no reuse of app SSE resume assumptions for MCP. |
| **M7** | **Complete (2026-12-30).** Delegation/background review: the review plane (migration `00027` — owner-scoped, hidden ≡ missing, a failed review is a record) rides the existing run queue (a second queue kind under the per-process cap); the proposal second opinion is AUTOMATIC at run commit, the answer review an EXPLICIT door (`POST /ai/runs/{id}/review`); the same local provider under a strict-schema verdict (one correction retry, then an honest failed record); review RECORDS never mutate autonomously. | Separate slice; no autonomous mutation. |

**Vectors are not a milestone.** Embeddings/vector search require a separate
measured need, an approved non-Pyroclast embedding provider and a governance
decision; `modernc.org/sqlite/vec` remains unimported.

---

## 8. Constraints, non-goals and test bars

**Hard constraints (no silent overrides):**
- Go modular monolith + authoritative single-instance SQLite; WAL/local block PVC;
  Goose series; `CGO_ENABLED=0`; no new service, broker, vector DB or plugin framework
  (`AGENTS.md` §2, ADR 0004/0005, ADR 0012 D2, ADR 0013 D5).
- No arbitrary SQL for models; no browser-held provider credentials; no external egress
  without operator config + user consent; no `POC_DEV_MODE` in production.
- Training and Health stay private to their owner; household owner has no admin read;
  hidden IDs byte-identical to missing IDs.
- No merged cross-domain metric, no diagnosis / injury prediction / recovery scores /
  weight targets / BMR prescriptions / causal claims; AI outputs `source='ai'` excluded
  from deterministic aggregates.
- No OPA/agent framework dependency: one `ProviderAdapter` interface, one deterministic
  `IntentRouter`, one typed `ToolRegistry`.
- **Harness boundaries (Accepted — ADR 0027–0029; M1a–M7
  implemented):** embedded in the existing
  monolith behind session/CSRF/Origin; three separate persistence planes
  (domain records, transcript/run records, Personal Context memory); no new
  service, broker or vector DB; FTS5 initial retrieval (embeddings/`vec`
  unapproved); skills, MCP/tool results, RAG content and model output are
  untrusted data; deterministic server-owned safety cannot be overridden;
  Personal Context is non-canonical with immutable server-set origin and
  immediate deletion/supersession propagation (active runs fail closed);
  Evidence Coach distinguishes mechanical citation validation from semantic
  support and requires local-model evals on the actual configured Pyroclast
  model/quantization/shim.

**Mandatory tests beyond `make check`:** two-principal authorization at domain and HTTP
boundaries for every new Training path and every tool; differential hidden≡missing;
consent-egress negative tests; prompt-injection / untrusted-model-output tests; citation
and completeness-metadata presence; semantic invalidation of saved insights on
derivation/sync change; CLI fixture replay and response-drop/auth-failure tests;
AI-disabled core-app test; plan revision/conflict and no-direct-mutation tests; harness
gates in TESTING_STRATEGY §2.1 (M0 measurements, M1a/M1b/M1c, deletion/supersession/
active-run/Litestream, MCP protocol/resumption distinction, two-principal conversation/
memory/transcript/retrieval) and §2.2 (Evidence Coach local-model evals, hard stops,
semantic-support false-acceptance, copyright/redistribution).

---

## 9. ADRs and decisions that need reconsideration

**Status of the three proposals (2026-12-25; updated 2026-12-29):** —
[ADR 0012](decisions/0012-canonical-training-domain-and-provider-neutral-architecture.md)
D5′ (U-29 Option B′; implementation accepted via
[ADR 0021](decisions/0021-speediance-cloud-history-and-confirmed-plan-publishing.md), M13),
[ADR 0019](decisions/0019-ai-foundation-and-provider-classes.md) (U-20 split;
**Accepted 2026-12-28**; Slices 2a/2b/4 implemented),
[ADR 0020](decisions/0020-cross-domain-training-health-side-by-side-analysis.md)
(U-54 side-by-side bundles; **Accepted 2026-12-29**; Slice 3 implemented),
with consequential updates in `AI_ARCHITECTURE.md`, `DECISIONS.md`,
`SPECIFICATION_REVIEW.md`, `ROADMAP.md` and `INTEGRATIONS.md`. Slice 5's
programmes are recorded as [ADR 0023](decisions/0023-external-ai-provider-egress-programme.md)
(external egress — Proposed) and [ADR 0024](decisions/0024-offline-training-working-set.md)
(offline working set — Proposed, measure before build). U-29 real-account
gates, the narrowed U-20 (external-provider selection), the GM2 publishing
checks and U-36's owner scope choice remain **Open**; ADR 0022 additionally
makes openGym the house training plane.

### 9.1 U-20 — AI provider is blocking the entire AI milestone (reconsider)

- **Resolved (2026-12-28):** [ADR 0019](decisions/0019-ai-foundation-and-provider-classes.md)
  Accepted — see its owner decision record (validated `pyroclast` homelab
  instance; Slice 2a/2b implementation shape). The analysis below is retained
  as the decision record.

- **Current:** `SPECIFICATION_REVIEW.md:86` U-20 ("AI provider(s), homelab endpoint,
  costs, provider training terms") gates Roadmap 9; `AI_ARCHITECTURE.md:206-207` leaves
  cost/latency budgets and failover unresolved; ADR 0012 D8 and ADR 0013 D8 say
  "gated on U-20".
- **Problem:** no provider has been selected, yet the domain services, tool catalog,
  authorization, consent plumbing, citations and plan storage are provider-independent.
  Keeping U-20 as a single gate delays the Personal Trainer indefinitely.
- **Proposal (new ADR amending Roadmap 9 / AI_ARCHITECTURE §2):** split U-20 into
  (a) *AI foundation provider class* — resolved by choosing `DeterministicPlanner` +
  operator-configured LAN `HomelabLLMProvider`, with **no external egress**, and
  (b) *external provider selection* — U-20 remains open for provider identity, cost/
  latency budgets, failover order and train-on-your-data terms. Proposed ADR 0019 would
  reword ADR 0012/0013 D8 from "gated on U-20" to "gated on provider class +
  principal-derived scope authorization"; external egress additionally requires U-20
  and explicit consent. U-20 is not resolved by selecting the local foundation.

### 9.2 U-29 — GMVoice Option A vs Recuerdos connector (reconsider; do not close yet)

- **Current:** ADR 0012 D5 marks GMVoice Option A "preferred conditionally"
  (U-29, V1/V2/V11, GMVoice maintainer approval), with Option B pre-designed;
  `INTEGRATIONS.md` §7 and `ROADMAP.md:27` state Speediance authentication is not
  validated and no implementation is claimed.
- **New evidence:** `speediance/speediance-cli` v2.2.0 is an independent,
  unofficially reverse-engineered Go CLI with `--json` reads, 0600 token cache,
  exit-code discipline and documented wire traps; it is **GM1-only tested**. Source
  shows `App_type: SOFTWARE`, lazy login and automatic login/retry on API code 91
  (`internal/api/client.go:setHeaders` / `Client.request`). It is therefore a candidate
  Option B′ transport, not yet a safe or validated one and not evidence that login-slot
  displacement is avoided.
- **Proposal (amend ADR 0012 D5; U-29 stays Open):** recast the candidate comparison as
  **A (GMVoice API) vs B′ (Recuerdos `SpeedianceCLIAdapter`)** and recommend B′ for MVP
  only after owner decision, GM2 checks V1/V3–V10/V12 + CLI GM2 dry run, new V2′
  non-displacement/no-reauth verification, and a reliable CLI soft-fail signal.
  Current v2.2.0 does not meet the no-auto-reauth requirement without a supported CLI
  mode/version (ADR 0012 D5″, Proposed, specifies that mode as a minimal maintained fork —
  read-only/no-login — not implemented). If any gate fails, acquisition stays blocked;
  there is no automatic fallback to A. This avoids GMVoice maintainer dependency, **not** a proven login-slot
  risk. D1–D4/D6–D8 principles remain unchanged. Other CLI constraints: no covered-window
  echo, no cursor/`updated_at`, static GM1 catalogue, per-mapping secret/cache isolation,
  and `push` excluded.

### 9.3 U-54 — Cross-domain Health×Training is currently display-only (reconsider)

- **Current:** U-54 accepts "separate-panels-only, both-domains-exist gate" in principle
  and is open post-v1 (`SPECIFICATION_REVIEW.md:278`); `AI_ARCHITECTURE.md:170-174,218-219`
  forbids merged metrics and cross-domain context while allowing side-by-side panels.
- **Problem:** a Personal Trainer asked "how did my training and weight track this month"
  needs one coherent answer; "separate panels only" is ambiguous about whether an AI
  response may align the two domains' periods.
- **Proposal (ADR amending U-54):** allow a **deterministic side-by-side comparison
  bundle** with independent metrics, provenance, comparability buckets and date-only
  alignment, plus explicit omission/labelling of unconsented or missing domains; retain
  the ban on merged metrics, merged raw context, household aggregates and causal
  narration. Keep U-54's both-domains-exist gate.

### 9.4 Other existing decisions and documents to update (not silently change)

1. **Roadmap 8 / 9 sequencing:** `ROADMAP.md:55` says "8 precedes 9's workout
   analytics/AI coach", and M8's v1 scope explicitly defers "AI coaching" and
   "workout generation". This design proposes a new gated post-v1 milestone (or ADR 0012
   amendment) for AI PT, with Slices 2–4 sequenced as §7; update M8/M9 exit criteria
   and sequencing notes in the same ADR that closes U-29/U-20.
2. **AI_ARCHITECTURE §5 / ADR 0012 D8 / ADR 0013 D8 principal wording:** examples such as
   `getAccountBalances(scope)` imply a caller-supplied scope parameter; standardize on
   "principal derived server-side from session; no user/scope tool argument" across all
   three domains, and add the side-by-side bundle tool to §5.
3. **DOMAIN_MODEL §5.3 `scope_digest`:** adopt the already-proposed per-domain
   `source_snapshots[]` generalization (AI_ARCHITECTURE §6 / M10.2 discovery §8.3) so
   training derivation/sync changes invalidate training-citing insights independently
   of health/finance snapshots; DOMAIN_MODEL §5.3 text itself stays unchanged until its
   own gate.
4. **ADR 0012 D6 / ADR 0013 D6 offline posture:** keep Training feedback online-only
   and Health PWA reads online-only for MVP; U-36 training working-set sizing stays open
   and the finance outbox is not reused unchanged. Health frontend's use of direct
   `authedFetch` hooks rather than TanStack DB collections (vs `AGENTS.md` §4 /
   `OFFLINE_AND_SYNC.md` §13) should be explicitly reconciled in docs.
5. **AI_ARCHITECTURE §7 "Finance first, then workouts, then health":** with Training as
   the Personal Trainer's core, reorder to *Training core + provider-agnostic AI
   foundation → training tools → health + side-by-side → plans*, while keeping
   finance tools available early via existing services.
6. **Documentation hygiene (already evidenced drift):** `server/internal/api/openapi.yaml`
   is missing 22 operations (M11 credit, M12 commitments/forecast, `DELETE
   /api/v1/health/measurement-events/{id}`); `DECISIONS.md` omits ADR 0016 and still
   marks ADR 0015 "implementation in progress"; `ARCHITECTURE.md` status note is M4-era.
   Reconcile these in Slice 0 so the AI contract is built on a current OpenAPI baseline.

### 9.5 Personal AI Harness decisions (2026-12-30, ADRs 0027–0029 Accepted — M0 complete, M1a–M7 complete)

[ADR 0027](decisions/0027-personal-ai-harness-runtime.md) (embedded harness
runtime, three persistence planes, M0 Pyroclast measurement, exact MCP
pin/protocol/resumption boundary, skills advisory, M0–M7 sequence),
[ADR 0028](decisions/0028-personal-context-and-deletion-semantics.md) (Personal
Context model, retrieval prefilter, deletion/supersession propagation,
active-run invalidation, exact Litestream limitation) and
[ADR 0029](decisions/0029-evidence-coach-safety-and-evals.md) (Evidence Coach
source/license boundary, skills-not-security, deterministic hard stops vs
warnings, mechanical citation vs semantic support, copyright limits,
local-model evals) extend this architecture. They do **not** amend ADR 0021
or ADR 0026 S5b. The §7.1 milestone sequence supersedes §7 for future work.
All three ADRs are **Accepted (owner 2026-12-30)**; implementation is
tracked in ROADMAP Milestone 15. M0 is complete (measurements in
[harness-m0-measurement.md](harness-m0-measurement.md) with FTS5/no-vector
tests); the owner resolved decisions #2 (capacity) and #4 (tool catalog) on
2026-12-30, so **M1a ran and completed (2026-12-30)** — the backend
runtime, migration, endpoints and homelab adapter exist and are tested
(live-Pyroclast smoke passed); **M1b ran and completed (2026-12-30)** —
the chat UI is implemented, tested and e2e-verified; **M1c ran and
completed (2026-12-30)** — write proposals through the S5b seam are
implemented, tested and e2e-verified; **M2 ran and completed
(2026-12-30)** — the read-only exercise library/similarity is
implemented, tested and e2e-verified, and no U-item is
closed by them; **M3–M6 ran and completed (2026-12-30)** — Personal
Context memory + deletion lifecycle + M3b review UI (ADR 0028), Skills
+ Evidence Coach + the local-model eval harness (ADR 0029; 28/28, every
category 1.00, thresholds approved), FTS5 conversation/document search
(26-tool catalog; eval harness re-run) and the MCP client (ADR 0027 D4:
go-sdk v1.9.1, protocol `2026-07-28`, Streamable HTTP only, owner-only
allowlist admin with write-only credential, per-run namespaced tool
merge — the CORE catalog stays 26; the eval reading is recorded);
**M7 ran and completed (2026-12-30)** — delegation/background review
(the review plane migration `00027` rides the existing run queue; the
proposal second opinion is automatic at run commit, the answer review
an explicit door; strict-schema verdicts; records never mutate
autonomously; the core catalog stays 26; the 3-N2 watch-flag sample
passed — [record](harness-m4-evals.md)).

---

## 10. Explicitly open questions

- **U-20:** external provider identity, cost/latency budgets, failover order, training-terms
  approval (does not block MVP once §9.1 is accepted).
- **U-29 / V1–V12:** transport A vs B′, GM2 unit/region/deviceType, detail payload
  coverage, load rules, catalogue completeness, throttling budget; **no live calls have
  been made**.
- **U-53:** health AI consent granularity H1/H2/H3 defaults (external egress only).
- **U-54:** amendment scope for side-by-side analysis (§9.3).
- **U-31 / U-34 / U-36 / U-37:** training canonical load representation, payload-archive
  cap/retention, offline working-set sizing, catalogue ownership/snapshot supersession.
- **U-4 / U-8:** revoked-user end-state and per-user timezone override; both affect
  insight invalidation and day attribution.
- **W-7 / U-65:** separate ADR required before any Speediance `push` publishing.
- **Harness (ADR 0027–0029, Accepted — owner approval 2026-12-30):**
  M0 Pyroclast measurement results and the consequent per-process cap/coach
  coordination choice; which two read-only training/health tools seed M1a
  and later finance tool scope; app chat/coach UI consolidation; Personal
  Context retention, superseded-history visibility, shared-memory edit/delete
  rights, inferred default visibility/review and confidence representation;
  harness endpoint/schema shapes and SSE replay window; MCP server allowlist,
  credential storage and future stdio/OAuth/server-exposure questions;
  Evidence Coach hard-stop/warning rule sets and localization, semantic
  verifier choice, owner-approved local-model eval thresholds, KB
  curation/licensing and quotation/redistribution limits; Litestream
  retention/restore-reconciliation and SQLite physical-purge policy.
