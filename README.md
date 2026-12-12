# Recuerdos

A private, household-oriented, multi-domain PWA. Finance is the first domain; workouts, health and AI-assisted analysis are designed as independent modules that can be added without turning the application into a distributed system.

> **Project status:** architecture and product specification only. This repository is intended to begin clean. No previous Recuerdos implementation or database is to be migrated unless a future decision explicitly changes this.

## Start here

1. [`PRODUCT.md`](PRODUCT.md) — product goals, users, boundaries and non-goals.
2. [`ARCHITECTURE.md`](ARCHITECTURE.md) — system shape and selected technology direction.
3. [`DOMAIN_MODEL.md`](DOMAIN_MODEL.md) — finance model and privacy-sensitive transfer behavior.
4. [`SECURITY_AND_PRIVACY.md`](SECURITY_AND_PRIVACY.md) — authorization and threat model.
5. [`OFFLINE_AND_SYNC.md`](OFFLINE_AND_SYNC.md) — TanStack DB persistence and offline mutation design.
6. [`API_CONTRACT.md`](API_CONTRACT.md) — HTTP contract and mutation semantics.
7. [`DEPLOYMENT_AND_OPERATIONS.md`](DEPLOYMENT_AND_OPERATIONS.md) — SQLite, Kubernetes, backups and recovery.
8. [`AGENTS.md`](AGENTS.md) — mandatory working rules for coding agents.
9. [`ROADMAP.md`](ROADMAP.md) — proof-of-concept gates and delivery sequence.
10. [`prompts/BOOTSTRAP.md`](prompts/BOOTSTRAP.md) — first OpenCode prompt.

## Documentation map

| File | Purpose |
|---|---|
| `PRODUCT.md` | Vision, intended users, goals and non-goals |
| `DESIGN.md` | Responsive PWA behavior, navigation and UX principles |
| `ARCHITECTURE.md` | Application architecture, modules and technology choices |
| `DOMAIN_MODEL.md` | Finance concepts, records and invariants |
| `SECURITY_AND_PRIVACY.md` | Threat model, authorization, privacy boundaries and cache handling |
| `OFFLINE_AND_SYNC.md` | TanStack DB, OPFS persistence, IndexedDB outbox and conflict handling |
| `API_CONTRACT.md` | REST, SSE, idempotency, concurrency and error conventions |
| `AI_ARCHITECTURE.md` | Model providers, typed tools and data-access rules |
| `INTEGRATIONS.md` | GMVoice and future integration boundaries |
| `DATA_GOVERNANCE.md` | Provenance, units, consent, retention, export and deletion |
| `DEPLOYMENT_AND_OPERATIONS.md` | Container, Kubernetes, SQLite, Litestream and runbooks |
| `TESTING_STRATEGY.md` | Functional, security, offline, integration and recovery tests |
| `ROADMAP.md` | Ordered milestones and acceptance gates |
| `REFERENCES.md` | Official technical references checked during architecture preparation |
| `DECISIONS.md` | Summary of accepted and provisional architecture decisions |
| `docs/decisions/*.md` | Individual architecture decision records (ADRs) |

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

Use the first prompt in [`prompts/BOOTSTRAP.md`](prompts/BOOTSTRAP.md). It directs the coding agent to validate the documented design, scaffold the smallest useful repository foundation, and build isolated proof-of-concepts before implementing product features.
