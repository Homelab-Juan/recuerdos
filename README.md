# Recuerdos

A private, household-oriented, multi-domain PWA. Finance is the first domain; workouts, health and AI-assisted analysis are designed as independent modules that can be added without turning the application into a distributed system.

> **Project status:** bootstrap slices 0–3, the M4 specification set, M5 real-device iOS PWA/offline validation, M6 authentication & household foundation, **M7 finance core**, **M8 shared/private transfer & privacy hardening**, **M9 offline financial workflows**, **M10.0.2 Training architecture (ADR 0012)**, **M10.1 Health architecture (ADR 0013)**, the **M10.1.1 Health reconciliation against the native iOS audit**, the **M10.1.2 Health schema freeze resolution (ADR 0014)**, and the **M10.4 Health ingestion readiness & contract closure** (`docs/health-ingestion-readiness.md`) are documented milestones. M13 adds the Speediance account/cloud Training integration, owner-private history and plans, principal-scoped cached reads, and explicitly confirmed create-only template publishing (ADR 0021). It is deployed to the owner's self-test environment, but no successful Speediance history sync or Gym Monster 2 validation is recorded; V2′ and related owner-supervised checks remain open. The owner reports an incomplete 365-day sync attempt; Recuerdos-specific egress policies have been removed temporarily at the owner's request, and least-privilege egress should be restored after testing. Training offline writes are not supported, and the typed tool registry is not a conversational AI runtime. Finance (shared/private accounts, signed integer-minor transactions, atomic transfers with single-leg-safe projections, categories/payees, scoped summaries — ADR 0009, hardened per ADR 0010/migration 00004; **M11 credit accounts**: first-class liability accounts with credit limits, next-Monday monthly statement cycles, user-adjustable statement cutoffs, full-balance settlement by internal transfer, insufficient-funds attention and payment coverage — ADR 0017/migration 00008) is implemented server-authoritatively behind real sessions; transaction create/edit/void and transfers queue durably offline per principal and sync with idempotent replay (ADR 0011), while account/category/payee administration remains online-only. No export/SSE/attachment endpoint exists yet; each is gated on dedicated privacy tests. Authentication is real (Argon2id, opaque SQLite sessions, CSRF, invitation-only accounts — see [`AUTHENTICATION_AND_SESSIONS.md`](AUTHENTICATION_AND_SESSIONS.md) §12); the `POC_DEV_MODE=1`-only PoC notes demonstrator remains available only in non-production environments and startup with it in production is refused. See [`API_CONTRACT.md`](API_CONTRACT.md) §2 for the exact implemented surface. This repository is a clean rebuild: no previous Recuerdos implementation or database is migrated (ADR 0001).

## Start here

1. [`PRODUCT.md`](PRODUCT.md) — what the product is, first-release scope, non-goals.
2. [`SECURITY_AND_PRIVACY.md`](SECURITY_AND_PRIVACY.md) — threat model, authorization, and the shared/private transfer invariant. **Read before any finance work.**
3. [`ARCHITECTURE.md`](ARCHITECTURE.md) — system shape and selected technology direction.
4. [`AGENTS.md`](AGENTS.md) — mandatory working rules for coding agents.
5. [`docs/SPECIFICATION_REVIEW.md`](docs/SPECIFICATION_REVIEW.md) — unresolved decisions (U-1…U-28) and the recommended next milestone.

## Documentation map

| File | Purpose | Status |
|---|---|---|
| `PRODUCT.md` | Vision, users, first-release vs future scope, non-goals | Present (M4) |
| `DOMAIN_MODEL.md` | Entities, money/dates/IDs, relationships, invariants I-1…I-10 | Present (M4) |
| `SECURITY_AND_PRIVACY.md` | Threat model, authorization, transfer projection, access matrix | Present (M4) |
| `AUTHENTICATION_AND_SESSIONS.md` | Auth options compared; opaque-session design; M6 implementation record (§12: parameters, CLI bootstrap, PoC isolation) | Present (M4; implemented M6 — ADR 0006 Accepted) |
| `API_CONTRACT.md` | Versioning, errors, pagination, idempotency, concurrency, SSE; implemented vs proposed endpoints | Present (M4) |
| `OFFLINE_AND_SYNC.md` | TanStack DB/OPFS/IndexedDB-outbox contract + verified PoC findings/limits | Present (M4) |
| `AI_ARCHITECTURE.md` | Provider adapters, consent, authorized tools, provenance | Present (M4, proposed) |
| `INTEGRATIONS.md` | GMVoice versioned-API contract; no endpoints invented | Present (M4, proposed) |
| `DATA_GOVERNANCE.md` | Ownership, provenance, retention, deletion, export, training consent | Present (M4) |
| `DEPLOYMENT_AND_OPERATIONS.md` | Single-instance SQLite, Litestream, probes, upgrade/rollback; PoC vs Kubernetes evidence | Present (M4) |
| `DESIGN.md` | Responsive/Mantine UX principles, truthful states, privacy visuals | Present (M4) |
| `TESTING_STRATEGY.md` | Test layers, mandatory acceptance tests, RC regression tests | Present (M4) |
| `ROADMAP.md` | Milestones 1–11 with prerequisites and exit criteria | Present (M4) |
| `REFERENCES.md` | Official sources and claim-to-source map, verified 2026-12-12 | Present (M4) |
| `ARCHITECTURE.md` | Application architecture, modules and technology choices | Present |
| `DECISIONS.md` | Index of ADRs 0001–0021 with statuses | Present (updated through M13 / ADR 0021) |
| `AGENTS.md` | Mandatory working rules for coding agents | Present |
| `docs/decisions/*.md` | Architecture decision records | Present (0001–0021) |
| `docs/health-domain-discovery.md` | M10.1 Health synthesis + M10.1.1 audit reconciliation (§12, V13–V20) + M10.1.2 freeze resolution (§13) | Present (M10.1; §12 M10.1.1; §13 M10.1.2) |
| `docs/health-ingestion-readiness.md` | M10.4 readiness closure: U-38…U-58 table, `OkOkMeasurement` payload mapping, golden vectors GV-1…GV-6, schema recommendation, implementation sequence, owner-validation procedure | Present (M10.4) |
| `docs/M8_ATTACK_SURFACE.md` | M8 route/query/audit/logging inventory with findings F-1…F-9 | Present (M8) |
| `docs/poc/*.md` | Slice-2 (TanStack) and slice-3 (SQLite/Litestream) PoC reports | Present |
| `docs/SPECIFICATION_REVIEW.md` | Consistency review, unresolved decisions, next milestone | Present (M4) |
| `docs/training-domain-discovery.md` | M10.0 Training discovery: GMVoice audit + Speediance reference-project audit + four-reviewer reconciliation (§14) | Present (M10.0.2) |
| `docs/personal-life-workspace-discovery.md` | M10.2 personal-life workspace research (Kitchen/Grocy/Mealie/Cookidoo — deferred future exploration) | Present (M10.2; historical) |
| `docs/AI_PERSONAL_TRAINER_ARCHITECTURE.md` | Proposed post-v1 AI Personal Trainer design (gated slices 1–4; no runtime claimed) | Present (Proposed, 2026-12-25) |
| `docs/redesign/` | M10.2 shell/navigation redesign working set (SPEC, DECISIONS, FINDINGS, tasks) | Present (implemented on `2.0`, ADR 0015) |

## Current architecture in one sentence

A React + TypeScript + Vite PWA using Mantine and TanStack DB, backed by a Go modular monolith with an OpenAPI-described REST/SSE API and one authoritative SQLite database using the pure-Go `modernc.org/sqlite` driver; browser collections persist to OPFS SQLite, while Tanstack's offline transaction outbox uses IndexedDB.

## Important constraints

- The server is authoritative. Browser data is a scoped working cache, not a second source of truth.
- Finance visibility is enforced by the server at account and record level, not by client-side filtering.
- A shared-to-private transfer must reveal the shared-account outflow but must not reveal the private destination or any private-side metadata to the other household member.
- Offline operations require stable idempotency keys and explicit conflict handling.
- GMVoice remains a separate application. Recuerdos consumes a versioned API contract; it does not share GMVoice's database or internal packages.
- AI is optional. Deterministic, permission-scoped server functions provide data; models do not receive unrestricted SQL access.
- Start as a modular monolith. Do not add distributed infrastructure without a demonstrated requirement.
- Keep dependency count low and prefer mainstream, actively maintained projects.

## Decisions are not all equally final

Accepted direction is recorded in ADRs (`DECISIONS.md`). Choices involving current release-candidate APIs or browser support remain subject to proof-of-concept acceptance gates. TanStack DB persistence/outbox behavior on actual iOS Safari was validated on a real device in M5 (`docs/poc/ios-validation-report.md`); the M6 auth shell itself has not been revalidated on a physical iPhone (desktop-Chrome e2e only).

## Bootstrap and local commands

Slices 0–3 are complete (`76aeedfd`, `a2de0b5b`, `da002594`, `3d213b1c`). Local commands are in the root `Makefile` (`make help`).

Development workflow:

- `make server-run` — Go API on `:8080` (health at `/api/v1/healthz`, readiness at `/api/v1/readyz`).
- `make web-dev` — Vite app on `:5173`, proxying `/api` to the Go server (one dev origin).
- `make check` — typecheck, web tests/build, Go vet/tests.
- `make docs-check` — validate internal Markdown links/anchors (stdlib Python; part of `make check`).
- `make cross` — CGO-free Linux builds for amd64 and arm64.
- `make poc-e2e` — slice-2 browser PoC (Playwright) against the Go binary.
- `make auth-e2e` — M6 auth flow (Playwright) with a real CLI-bootstrapped database.
- `make litestream-poc` — slice-3 Litestream backup/restore demonstrator (local).

### First administrator (M6)

With the server stopped, provision the first owner against the same data
directory the server will use. Passwords are prompted (never argv/env):

```
DATA_DIR=/path/to/data recuerdos admin bootstrap
DATA_DIR=/path/to/data PORT=8080 recuerdos   # then log in; invite member two from the UI
```

Emergency recovery on the host: `recuerdos admin reset-password <login>`
(same `DATA_DIR`). Full configuration reference:
[`AUTHENTICATION_AND_SESSIONS.md`](AUTHENTICATION_AND_SESSIONS.md) §12.
