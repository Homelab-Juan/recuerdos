# Roadmap

- **Status:** Milestone 1 *Complete (verified)*; Milestone 2 *Complete*;
  Milestone 3 *Complete (owner real-device PASS, M5)*; Milestone 4
  (*M6 in task numbering*) *Complete* (auth/household foundation,
  commits `b1abe096` backend, `0c50f360` frontend/e2e); all later
  milestones *Planned* with prerequisites and exit criteria. No milestone
  is claimed complete beyond the evidence cited. Unresolved decisions
  (U-1…) live in [docs/SPECIFICATION_REVIEW.md](docs/SPECIFICATION_REVIEW.md)
  and block the milestones noted there.

| # | Milestone | Prerequisites | Exit criteria |
|---|---|---|---|
| 1 | **Bootstrap (slices 0–3)** | — | **Complete.** Slice 0 `76aeedfd` (baseline, Makefile, gitignore, ADR 0001); slice 1 `a2de0b5b` (Vite/React/Mantine + Go skeleton); slice 2 `da002594` (TanStack DB OPFS/outbox PoC, 5/5 e2e); slice 3 `3d213b1c` (modernc SQLite, Goose, cross builds, Litestream demonstrator PASS). Verified 2026-12-12: branch `2.0`, clean tree, 5 ahead of `origin/2.0` before M4 |
| 2 | **Specifications & security architecture (this milestone, M4)** | 1 | This document set + ADRs 0002–0008 committed; internal links validated (`make docs-check`); package names verified against lockfiles; SPECIFICATION_REVIEW lists unresolved decisions with owners/gates. No finance/auth implementation |
| 3 | **iOS OPFS/PWA validation** | 2 | On a real iPhone: Home Screen PWA cold offline boot, OPFS persistence + wa-sqlite worker/wasm under iOS CSP/SW, outbox queue + delivery on reconnect, suspension/eviction behaviour, storage-pressure behaviour — each recorded pass/fail with device/iOS versions. **Blocks committing to production offline guarantees**; failure reopens ADR 0003 (fallback: reduced offline scope) |
| 4 | **Authentication & household foundation (M6)** | 2 (3 may run parallel; required before offline *finance* reliance) | **Complete (M6).** ADR 0006 Accepted (U-12/U-13/U-14/U-15 resolved by implemented defaults); opaque SQLite sessions (14 d idle / 30 d absolute), Argon2id (m=19456, t=2, p=1), CSRF + Origin, rate limiting, bootstrap CLI (`admin bootstrap`, refusal-tested), 72 h single-use invites, owner-assisted 24 h recovery, revocation-with-session-kill; `X-Poc-Principal` ignored by the production seam and **startup refused in production with `POC_DEV_MODE=1`**; `/auth/*`, `/household/*`, `/me` in OpenAPI; Go security suite + Playwright auth e2e (3/3) + PoC e2e regression (5/5) green. Not revalidated on physical iOS in M6 |
| 5 | **Finance core domain** | 4 | **Complete (M7).** ADR 0009 (U-1/U-2/U-5/U-6/U-7 closed, U-3 budgets deferred); migration 00003; shared/private accounts, signed transactions with revisions/idempotency, atomic transfers with single-leg-safe projections, shared categories/scoped payees, viewer-scoped summaries; Mantine UI + principal-scoped TanStack collections (online-only writes). Evidence: Go finance suite (two-principal matrix incl. shared↔private transfers, idempotency races, aggregates), Playwright finance e2e (1/1), `make check`/`poc-e2e`/`auth-e2e`/`cross` green. Splits/tags deferred (no v1 consumer); exhaustive attack-oriented privacy hardening remains Milestone 6 |
| 6 | **Shared/private transfer & privacy hardening (M8)** | 5 | **Complete (M8).** Attack-surface inventory (`docs/M8_ATTACK_SURFACE.md`); ADR 0010 resolves the single-leg wire type (plain income/expense, viewer-aware filtering, generic `invalid_state` refusals) and household referential integrity (migration 00004 composite FKs/triggers, M7 data preserved); scoped joins project taxonomy only from authorized matches; differential aggregate, IDOR byte-identity, revocation, audit/log and malformed-transfer test suites green at Go + Playwright level (raw network bodies asserted); SECURITY §10 invariants re-verified (§11 record). Export/SSE/attachments/AI remain **unimplemented** and gated on their own privacy tests — explicitly deferred, not proven |
| 7 | **Offline financial workflows (M9)** | 3 passed (or scoped per its outcome), 5, 6 | **Complete (M9, desktop-verified).** ADR 0011: principal-scoped OPFS collections + IndexedDB outbox for create/edit/void/transfer with durable idempotent replay (update/void idempotency added server-side, indefinite retention U-17), bounded 200-transaction working set with stale-labelled server summaries (U-18), conflict UX (discard/re-apply), logout-with-pending policy (U-19, no leave-queued), multi-tab/restart/response-drop suites green incl. new `offline-finance-e2e` (7 tests, CI job added). **Caveat:** finance-specific real-iPhone runbook is NOT RUN — owner verification required (M5 PoC gate already passed) |
| 8 | **Training domain & Speediance data acquisition** | 2, 4, 5 (sync machinery reusable) | **Discovery complete (M10.0, 2026-12-12)** — GMVoice audited on actual `main`: it live-fetches history/detail for its own Coach but exposes **no usable history API** (`/api/ai/data/sessions` is a stub; training-cache tables dormant; Go parser drops target/level/rest/scores/telemetry). Full evidence, options A–D comparison, domain/sync design: [docs/training-domain-discovery.md](docs/training-domain-discovery.md); outcome recorded in INTEGRATIONS §7. **Not complete — no implementation claimed.** Exit: owner-approved acquisition decision (U-29: narrow GMVoice read-only history API vs independent Recuerdos connector — a general GMVoice integration is *not* the objective); Recuerdos-native private training domain (sessions/exercises/sets/feedback) with bounded-window idempotent sync + tombstones; normalization fixtures verified against the owner's real Gym Monster 2 account (V1–V12 in the discovery); two-principal privacy tests green; Recuerdos works fully with the source down |
| 9 | **AI foundation** | 4, 5 (6 for any cross-visibility context) | Provider adapter with capability negotiation; consent-gated egress (U-20 provider choice); authorized deterministic finance tools; structured responses + provenance on saved insights; AI-disable test proves core app unaffected. Workouts/health analytics only after 8 / 10 respectively |
| 10 | **Health domain** | 4 (workout domain shape per 8 lessons) | Private-by-default measurements with canonical units + provenance; manual entry first, device/integration imports only via INTEGRATIONS rules; U-10 closed |
| 11 | **Production Kubernetes deployment & operational hardening** | 3, 4, 5–7 (usable app), backup backend chosen (U-11) | StatefulSet(1) + local block PVC + Litestream sidecar to separate storage; probes wired; upgrade/rollback rehearsed; restore drill in-cluster recorded; resource limits measured; secrets via K8s Secrets; runbooks in DEPLOYMENT_AND_OPERATIONS completed. Homelab cutover is an owner-scheduled act, not a CI side effect |

## Sequencing notes

- Milestones 3 and 4 may overlap (different risk types: platform vs
  identity), but **7 must not start** until 3's verdict decides the
  offline scope and 6's privacy tests exist — offline finance on an
  unvalidated iOS stack would bake in the exact risk slices 0–2 were
  created to avoid.
- 8 (training domain) precedes 9's workout analytics/AI coach — the AI
  milestone stays gated on training-domain readiness (U-29/V-items in
  the discovery), not on any general GMVoice integration; 10 is independent and may move
  earlier by owner decision (it is ordered last among domains only
  because finance privacy is the founding risk).
- Every milestone: one independently verifiable commit series on `2.0`,
  `make check` (+ milestone suites) green, docs/ADRs updated in the same
  change where evidence shifts a decision, no push without explicit
  instruction (AGENTS.md §9).
