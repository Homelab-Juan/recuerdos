# System architecture

> **Status note (M4, updated M13):** the full specification set now lives in
> `PRODUCT.md`, `DOMAIN_MODEL.md`, `SECURITY_AND_PRIVACY.md`,
> `AUTHENTICATION_AND_SESSIONS.md`, `API_CONTRACT.md`, `OFFLINE_AND_SYNC.md`,
> `AI_ARCHITECTURE.md`, `INTEGRATIONS.md`, `DATA_GOVERNANCE.md`,
> `DEPLOYMENT_AND_OPERATIONS.md`, `DESIGN.md`, `TESTING_STRATEGY.md`,
> `ROADMAP.md`, `REFERENCES.md`, and `DECISIONS.md` (index of ADRs
> 0001–0021). This file remains the system-shape overview; where a detail
> here and a specification document disagree, fix the discrepancy and
> record it in `docs/SPECIFICATION_REVIEW.md`. M13 adds an owner-authorized
> self-test deployment of the Training implementation: owner-private Speediance cloud
> history/plans and separately confirmed create-only publishing (ADR 0021).
> No live account or Gym Monster 2 validation has been performed by the
> implementation agent. See
> `API_CONTRACT.md` §2 for the exact implemented surface and limitations.

## 1. Architectural style

A **server-authoritative modular monolith** with a single responsive PWA and a local-first client working set. Domain modules remain in one Go process and one deployment. The architecture favors clear boundaries and simple operations over independent services.

## 2. High-level topology

```mermaid
flowchart TD
  UI[React PWA] --> DB[TanStack DB collections]
  DB --> API[Go REST API]
  DB <--> OPFS[Browser OPFS SQLite persistence]
  OUTBOX[TanStack offline transaction outbox] --> API
  OUTBOX <--> IDB[IndexedDB]
  API --> SQL[(Authoritative SQLite)]
  API --> SSE[Scoped Server-Sent Events]
  SSE --> DB
  API --> GM[GMVoice API adapter]
  API --> AI[AI provider adapters]
  SQL --> BACKUP[Litestream backup replica]
```

The PWA and API should be served from the same origin where practical. The Go executable can embed the built frontend. The browser cache and backend database are separate databases with different responsibilities.

## 3. Selected technology direction

### Frontend

- React and TypeScript.
- Vite for SPA development/build.
- Mantine for components, hooks, theme and accessible primitives.
- TanStack Router for typed client routing (verify current compatibility during bootstrap).
- TanStack DB as the primary reactive application data layer.
- TanStack Query Collection adapter for REST-backed collections.
- `@tanstack/browser-db-sqlite-persistence` with `@journeyapps/wa-sqlite` for OPFS-backed browser collection persistence.
- `@tanstack/offline-transactions` for the durable pending-mutation outbox.
- TanStack DB collection data and offline mutations are persisted separately: collection rows use OPFS SQLite; the offline executor uses IndexedDB by default.

Exact package versions and current APIs must be verified and pinned together during bootstrap. Do not copy stale imports from old examples.

### Backend

- Go with the standard `net/http` server initially.
- `database/sql` for relational access.
- `modernc.org/sqlite` as the preferred pure-Go driver, with `CGO_ENABLED=0`.
- Goose SQL migrations.
- OpenAPI as the API contract; generate or validate the TypeScript client/types.
- Server-Sent Events for lightweight change notifications.

Authentication implementation is specified in `AUTHENTICATION_AND_SESSIONS.md` and ADR 0006 (status: **accepted; implemented in M6**): opaque server-side sessions in SQLite, Argon2id passwords, HttpOnly/Secure/SameSite cookies, CSRF token + custom header on mutations, CLI-only first-admin bootstrap, and invite-based second-member joining. JWT and external-IdP options are evaluated and deferred there. The PoC `X-Poc-Principal` header must never be trusted in production — production startup refuses `POC_DEV_MODE=1`.

### Operations

- One Kubernetes StatefulSet replica.
- One authoritative SQLite database on a local block-backed PVC on the same host as the application Pod.
- Litestream replication to separate backup storage.
- No second live application replica writing to the same SQLite file.

## 4. Runtime flow

1. The PWA authenticates and receives a server-derived opaque cache scope.
2. TanStack DB opens the matching local persistence namespace and loads its persisted collections.
3. Query Collections fetch authorized server records and reconcile them with persisted rows.
4. Mutations update the local collections optimistically and register a named offline mutation with the executor.
5. The offline executor persists the outbox record before the UI claims the operation is durably queued.
6. When online, the executor calls the API with its stable idempotency key.
7. The API authenticates, authorizes, validates expected record versions and applies the mutation atomically with its idempotency result.
8. The API responds with the canonical authorized representation. The client reconciles/refetches.
9. SSE sends a minimal, scope-filtered invalidation event to relevant sessions. Clients refetch authorized data.

## 5. Backend module boundaries

```text
server/internal/
  auth/          identity, sessions, CSRF, household membership
  household/     household configuration and member access
  finance/       accounts, entries, operations, categories, payees, reports
  workouts/      normalized workout domain
  health/        normalized health observations and consent
  ai/            provider adapters, tool catalog, request policy
  integrations/  external-system adapters, including GMVoice
  platform/      database, HTTP middleware, events, logging, config
```

This is a conceptual organization. Do not create empty packages for every future module during initial bootstrap. Implement modules when a milestone needs them. Domain code must not import HTTP handlers or another module's persistence internals.

## 6. API and event boundaries

- Versioned REST API under `/api/v1` (conventions and proposed endpoints: `API_CONTRACT.md`).
- OpenAPI contract maintained with the implementation.
- SSE event stream proposed at `/api/v1/events` (not implemented yet; frame format and scoping rules in `API_CONTRACT.md` §4).
- SSE payloads are invalidation hints with only the minimum authorized identifiers; no private record content.
- No browser access to the database file.
- No GMVoice database sharing.

## 7. State ownership

| Data | Authority | Local persistence |
|---|---|---|
| Users, households, memberships | Go server / SQLite | Minimal session-derived client state |
| Finance accounts and entries | Go server / SQLite | Authorized scoped TanStack DB collections |
| Pending finance mutations | Server after acceptance | TanStack offline outbox in IndexedDB until acknowledged |
| Workout records | Go server — canonical system of record after ingestion from the selected Speediance CLI cloud provider (ADR 0012 + 0021); GM2 account/session behavior remains unverified | Authorized owner-scoped persisted summaries/plans; details fetched on demand; no offline write outbox (OFFLINE_AND_SYNC §12) |
| Health observations (body-composition events/values/snapshots) | Go server / SQLite — canonical system of record after ingestion from the native iOS acquisition app (ADR 0013 D1/D5 as reconciled M10.1.1: composition values are frozen client-calculated outputs, never server-recalculated; direct monolith ingestion, no gateway, no raw archive) | Authorized owner-scoped collections, bounded working set (OFFLINE_AND_SYNC §13); no PWA writes in v1 |
| Model configuration | Server-side settings plus explicit client choice | No secrets in browser storage |
| AI model weights in browser | User device/browser | Browser-managed model cache if enabled |

## 8. Deliberate non-choices

Do not add PostgreSQL, Redis, Kafka/NATS, microservices, a vector database or a full bidirectional sync engine at the beginning. Do not adopt TanStack Start merely to serve an SPA with a separate Go backend. Do not make the browser SQLite database authoritative.

## 9. Architecture validation gates

Status at M4: the first two and the amd64 build/run items are PoC-proven on
desktop Linux (slices 2–3); the rest are open gates owned by `ROADMAP.md`
milestones. See `DEPLOYMENT_AND_OPERATIONS.md` §2 for the verified-vs-untested
evidence table and `TESTING_STRATEGY.md` for the mandatory test list.

- TanStack DB OPFS persistence + Query Collection restoration across reload and offline start. *(PoC-proven, desktop Chrome)*
- Offline transaction outbox recovery, idempotency and multi-tab behavior. *(PoC-proven with documented limits, OFFLINE_AND_SYNC §2)*
- iOS Safari Home Screen PWA behavior on a real device. *(Not yet run — Milestone 3)*
- Server-side private/shared authorization and mixed-scope transfer privacy. *(Specified in SECURITY_AND_PRIVACY §4; tested from Milestones 5–6)*
- `modernc.org/sqlite` Linux amd64/arm64 builds with CGO disabled. *(Builds proven; arm64 runtime pending)*
- SQLite WAL backup and full restore under the intended Kubernetes volume layout. *(Local file-replica PoC proven; in-cluster pending Milestone 11)*
