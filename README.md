# Recuerdos

A private, household-oriented, multi-domain PWA. Finance is the first domain; workouts, health and AI-assisted analysis are designed as independent modules that can be added without turning the application into a distributed system.

> **Project status:** architecture and product specification only. This repository is intended to begin clean. No previous Recuerdos implementation or database is to be migrated unless a future decision explicitly changes this.

## Start here

1. [`ARCHITECTURE.md`](ARCHITECTURE.md) — system shape and selected technology direction.
2. [`AGENTS.md`](AGENTS.md) — mandatory working rules for coding agents.
3. [`docs/decisions/0001-bootstrap-scope-and-documentation-gap.md`](docs/decisions/0001-bootstrap-scope-and-documentation-gap.md) — bootstrap scope and verified package corrections.

> **Documentation status (bootstrap correction, 2026-12-12):** at the clean-rebuild
> commit `539f672a` this repository contained only `README.md`, `AGENTS.md`, and
> `ARCHITECTURE.md`. The further specification documents listed below were
> referenced but **not present on any branch**; see ADR 0001. They are planned
> documents, not existing sources of truth, and their content must not be
> invented by implication. The binding bootstrap requirements are in
> `AGENTS.md`, `ARCHITECTURE.md`, and this README's constraints section.

## Documentation map

| File | Purpose | Status |
|---|---|---|
| `ARCHITECTURE.md` | Application architecture, modules and technology choices | Present |
| `AGENTS.md` | Mandatory working rules for coding agents | Present |
| `docs/decisions/*.md` | Individual architecture decision records (ADRs) | Present (0001) |
| `PRODUCT.md` | Vision, intended users, goals and non-goals | Planned — not yet authored |
| `DESIGN.md` | Responsive PWA behavior, navigation and UX principles | Planned — not yet authored |
| `DOMAIN_MODEL.md` | Finance concepts, records and invariants | Planned — not yet authored |
| `SECURITY_AND_PRIVACY.md` | Threat model, authorization, privacy boundaries and cache handling | Planned — not yet authored |
| `OFFLINE_AND_SYNC.md` | TanStack DB, OPFS persistence, IndexedDB outbox and conflict handling | Planned — not yet authored |
| `API_CONTRACT.md` | REST, SSE, idempotency, concurrency and error conventions | Planned — not yet authored |
| `AI_ARCHITECTURE.md` | Model providers, typed tools and data-access rules | Planned — not yet authored |
| `INTEGRATIONS.md` | GMVoice and future integration boundaries | Planned — not yet authored |
| `DATA_GOVERNANCE.md` | Provenance, units, consent, retention, export and deletion | Planned — not yet authored |
| `DEPLOYMENT_AND_OPERATIONS.md` | Container, Kubernetes, SQLite, Litestream and runbooks | Planned — not yet authored |
| `TESTING_STRATEGY.md` | Functional, security, offline, integration and recovery tests | Planned — not yet authored |
| `ROADMAP.md` | Ordered milestones and acceptance gates | Planned — not yet authored |
| `REFERENCES.md` | Official technical references checked during architecture preparation | Planned — not yet authored |
| `DECISIONS.md` | Summary of accepted and provisional architecture decisions | Planned — not yet authored |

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

Accepted direction is recorded in ADRs. Choices involving current release-candidate APIs or browser support remain subject to proof-of-concept acceptance gates. In particular, verify TanStack DB persistence/outbox behavior on actual iOS Safari before treating offline reliability as complete.

## Bootstrap

The bootstrap prompt (historically `prompts/BOOTSTRAP.md`, not present in this
repository — see ADR 0001) directs the coding agent to validate the documented
design, scaffold the smallest useful repository foundation, and build isolated
proof-of-concepts before implementing product features. Local commands are in
the root `Makefile` (`make help`).

Development workflow:

- `make server-run` — Go API on `:8080` (health at `/api/v1/healthz`, readiness at `/api/v1/readyz`).
- `make web-dev` — Vite app on `:5173`, proxying `/api` to the Go server (one dev origin).
- `make check` — typecheck, web tests/build, Go vet/tests.
- `make cross` — CGO-free Linux builds for amd64 and arm64.
- `make poc-e2e` — slice-2 browser PoC (Playwright) against the Go binary.
- `make litestream-poc` — slice-3 Litestream backup/restore demonstrator (local).
