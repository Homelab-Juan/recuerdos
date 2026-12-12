# Recuerdos

A private, household-oriented, multi-domain PWA. Finance is the first domain; workouts, health and AI-assisted analysis are designed as independent modules that can be added without turning the application into a distributed system.

> **Project status:** bootstrap slices 0–3 complete (repository baseline, Vite/React/Mantine + Go skeleton, TanStack DB offline PoC, SQLite/Litestream PoC) and the M4 specification set authored (2026-12-12). **No finance features and no authentication are implemented yet** — the only HTTP surface is health/readiness, a session placeholder (`501` on create), and the `POC_DEV_MODE=1`-only PoC notes demonstrator. See [`API_CONTRACT.md`](API_CONTRACT.md) §2 for the exact implemented surface. This repository is a clean rebuild: no previous Recuerdos implementation or database is migrated (ADR 0001).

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
| `AUTHENTICATION_AND_SESSIONS.md` | Auth options compared; opaque-session recommendation; bootstrap/invites; `X-Poc-Principal` replacement | Present (M4, proposed — ADR 0006) |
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
| `DECISIONS.md` | Index of ADRs 0001–0008 with statuses | Present (M4) |
| `AGENTS.md` | Mandatory working rules for coding agents | Present |
| `docs/decisions/*.md` | Architecture decision records | Present (0001–0008) |
| `docs/poc/*.md` | Slice-2 (TanStack) and slice-3 (SQLite/Litestream) PoC reports | Present |
| `docs/SPECIFICATION_REVIEW.md` | Consistency review, unresolved decisions, next milestone | Present (M4) |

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

Accepted direction is recorded in ADRs (`DECISIONS.md`). Choices involving current release-candidate APIs or browser support remain subject to proof-of-concept acceptance gates. In particular, verify TanStack DB persistence/outbox behavior on actual iOS Safari before treating offline reliability as complete — **that iOS validation has not been performed yet** (Milestone 3 in `ROADMAP.md`).

## Bootstrap and local commands

Slices 0–3 are complete (`76aeedfd`, `a2de0b5b`, `da002594`, `3d213b1c`). Local commands are in the root `Makefile` (`make help`).

Development workflow:

- `make server-run` — Go API on `:8080` (health at `/api/v1/healthz`, readiness at `/api/v1/readyz`).
- `make web-dev` — Vite app on `:5173`, proxying `/api` to the Go server (one dev origin).
- `make check` — typecheck, web tests/build, Go vet/tests.
- `make docs-check` — validate internal Markdown links/anchors (stdlib Python; also runs in CI).
- `make cross` — CGO-free Linux builds for amd64 and arm64.
- `make poc-e2e` — slice-2 browser PoC (Playwright) against the Go binary.
- `make litestream-poc` — slice-3 Litestream backup/restore demonstrator (local).
