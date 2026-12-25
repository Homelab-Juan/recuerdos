# AGENTS.md — Engineering contract for coding agents

This file is mandatory guidance for every automated coding agent working in this repository. Read it and the linked project documents before changing code.

## 1. Required reading

Before implementation, read:

- `README.md`
- `PRODUCT.md`
- `ARCHITECTURE.md`
- `DOMAIN_MODEL.md`
- `SECURITY_AND_PRIVACY.md`
- `AUTHENTICATION_AND_SESSIONS.md`
- `OFFLINE_AND_SYNC.md`
- `API_CONTRACT.md`
- `AI_ARCHITECTURE.md` (AI work)
- `INTEGRATIONS.md` (GMVoice/integration work)
- `DATA_GOVERNANCE.md`
- `DEPLOYMENT_AND_OPERATIONS.md`
- `DESIGN.md` (frontend work)
- `TESTING_STRATEGY.md`
- `ROADMAP.md`
- `REFERENCES.md`, `DECISIONS.md`, `docs/SPECIFICATION_REVIEW.md` (unresolved decisions)
- relevant ADRs under `docs/decisions/`

When a task conflicts with a documented decision, identify the conflict and propose an ADR update before silently changing architecture.

## 2. Product and architecture invariants

1. Treat this as a clean rebuild. Do not migrate, copy, or depend on the previous Recuerdos implementation or its data.
2. Keep the application a modular monolith until measurable requirements justify a service boundary.
3. The Go API and its domain services are authoritative for business rules, permissions and durable data.
4. The PWA's TanStack DB collections are a scoped local working set, not an authority.
5. Do not implement authorization by hiding UI elements or filtering records only in the browser.
6. Never reveal a private account, private balance, private transaction, private destination, cross-scope transfer link or private metadata to another household member.
7. Never let an AI model compose or execute arbitrary SQL. Expose typed, authorized server-side tools.
8. GMVoice remains independent. Integrate over an explicit, versioned API contract.
9. Do not add PostgreSQL, Redis, a message broker, a vector database or a distributed sync engine without a documented, measured need.
10. The primary server database is SQLite on storage local to the single application instance. Do not put a live SQLite WAL database on NFS/SMB or another network filesystem.

## 3. Dependency policy

- Inspect the existing repository and dependency tree before adding a package, component or abstraction.
- Prefer platform capabilities and already-selected libraries over a new dependency.
- Use official documentation and release notes to verify current package names, compatibility and APIs. Do not trust memory or obsolete examples.
- Pin exact compatible versions in lockfiles. Update tightly coupled TanStack RC packages as a tested set.
- Record why a new runtime dependency is needed and what alternative was considered.
- Avoid wrappers that simply re-export another dependency without adding meaningful domain value.
- Do not use prerelease dependencies beyond the explicitly accepted TanStack DB family without documenting and approving the risk.

## 4. Frontend conventions

- React + TypeScript + Vite PWA.
- Mantine is the default component system. Reuse its components, hooks, theme and accessibility support before writing custom controls.
- TanStack DB is the primary application data abstraction. Avoid mixing arbitrary component-level fetch calls with collection access.
- Use the TanStack Query Collection adapter for the REST API where appropriate. The package is `@tanstack/query-db-collection` (verified; there is no `@tanstack/query-collection-adapter` on npm — ADR 0001/0002).
- Use TanStack DB browser SQLite persistence for synchronized collection rows, with a stable collection ID and schema version.
- Use `@tanstack/offline-transactions` for durable pending mutations after the PoC validates the required lifecycle.
- Browser collection persistence and the offline outbox are separate stores and have separate multi-tab coordination. Do not assume one coordinator covers both.
- Never cache API responses indiscriminately in the service worker. Authenticated application data belongs in the user-scoped TanStack DB persistence layer.
- Show truthful states: saved locally, pending sync, synchronized, conflict, failed, or offline storage unavailable. Never claim an offline write is durable until the outbox has acknowledged persistence.

## 5. Backend conventions

- Go, standard `net/http` unless a specific requirement justifies a router/framework.
- `database/sql` and `modernc.org/sqlite` are the default SQLite access path; preserve the ability to replace the driver behind database initialization/repository boundaries.
- `CGO_ENABLED=0` is the preferred build mode. Verify Linux amd64 and arm64 builds.
- Goose SQL migrations are versioned and applied at startup under a single-instance/single-migrator guarantee.
- Keep HTTP handlers thin. Domain services own business rules; repositories own SQL.
- Use context cancellation, explicit timeouts, structured logs and graceful shutdown.
- Use integer minor units for money; never use floating point for monetary arithmetic.
- Use UTC instants for timestamps and explicit IANA time-zone identifiers for local schedules.

## 6. Security and privacy rules

- Authorization is enforced on every request and every query path, including list, detail, search, aggregate, export, event stream, attachment and AI tool routes.
- Query data using the authenticated principal's permitted household/account scope. Do not load broad records and redact them afterwards.
- Private/shared visibility is determined server-side from persisted ownership and access policy, not from caller-provided fields.
- Do not expose private relationship IDs in shared response DTOs, logs, metrics, analytics, notifications, SSE events or error messages.
- Use opaque public IDs. Do not assume an unpredictable ID is authorization.
- Use secure, HttpOnly, SameSite cookies for browser sessions, CSRF protection for state-changing requests, HTTPS in deployment and safe security headers.
- Never trust the PoC `X-Poc-Principal` header in production. Since M6 it exists only behind `POC_DEV_MODE=1` in non-production environments (`APP_ENV=development|test`); production configuration (`APP_ENV=production`, the default) must refuse startup when `POC_DEV_MODE=1` or cookies are insecure. The production principal comes exclusively from a valid server-side session via `PrincipalFromRequest` (ADR 0006, AUTHENTICATION_AND_SESSIONS §12).
- Never log credentials, session cookies, full financial payloads or health details. Request logs use the matched route pattern, never raw URL paths (which contain resource IDs) — M8/ADR 0010 D4.
- Browser caches and outboxes must be scoped to the authenticated user. Account switching must not replay one user's pending changes under another user's session.
- Do not introduce cloud AI processing of personal data without explicit provider configuration and user consent.

## 7. Offline and mutation rules

- Every mutating request from the offline executor carries its stable idempotency key.
- The backend stores the idempotency result atomically with the mutation, scoped to principal and operation, and returns the original result for a duplicate key with the same request fingerprint.
- Reuse of a key with a different request fingerprint is a conflict.
- Updates carry an expected record version/ETag. A stale version produces an explicit conflict; never silently last-write-wins financial edits.
- Outbox mutation function names, collection registry keys and collection IDs must remain stable across app restarts/releases, or have a documented migration.
- Retry only transient errors. Classify validation, authorization and semantic conflicts as non-retriable until the user resolves them.
- Logout/account-switch behavior must preserve or explicitly resolve queued writes without cross-user replay.

## 8. Testing requirements

- Add tests at the domain/service boundary and HTTP boundary for all security-sensitive behavior.
- Every finance feature touching account scope must have two-principal authorization tests.
- The shared-to-private transfer privacy test is a release blocker.
- Offline tests must include reload/restart, repeated delivery, multi-tab, stale edits, queue replay and a server that applies a request but drops the response.
- Run tests after each independently verifiable slice, not only at the end.
- A green typecheck is not a substitute for tests.
- Report exactly which tests ran and which did not. Never claim unrun tests passed.

## 9. Git and worktree discipline

- Inspect `git status`, current branch and recent history before any changes.
- Preserve all pre-existing and unrelated worktree changes. Never overwrite, reset, clean, stash or amend them without explicit instruction.
- Commit each completed milestone or independently verifiable slice before starting the next one.
- Use descriptive commit messages.
- Do not push, publish releases, deploy or change remote configuration unless explicitly requested.
- Do not rewrite shared history.
- If the worktree is dirty, isolate your own files and commits; do not absorb unrelated changes.

## 10. Scope discipline

- Work only on the requested milestone. Do not opportunistically build future modules.
- Prefer a small working vertical slice over elaborate abstractions.
- Do not generate placeholder business logic and label it complete.
- Update relevant documentation and ADRs when evidence changes a decision.
- When a package's current API differs from these documents, verify official documentation and update the docs with evidence before continuing.

## 11. Completion report

At the end of each milestone report:

- What changed and why.
- Architecture decisions made or deferred.
- Commands run and exact outcomes.
- Tests not run and reasons.
- Cross-platform builds attempted and results.
- Known limitations and risks.
- Commit hashes created.
- Explicit confirmation that nothing was pushed.

## 12. Continuity across harnesses

When the owner asks `what's next`, `and now what?`, `que sigue` or `continue`
in this repository, the request may refer to the cross-project Homelab Operator
loop rather than this app's roadmap. Before answering:

1. For Recuerdos work, read `ROADMAP.md`, `DECISIONS.md` and
   `docs/SPECIFICATION_REVIEW.md`.
2. For homelab/operator work, read
   `/home/juanr/Proyectos/homelab/homelab-operator/docs/HANDOFF.md` and
   `docs/NEXT.md` in that repository.
3. Choose exactly one highest-value next action; report evidence, blockers,
   cost and the smallest safe command. Do not reconstruct from chat history.

Respect the Homelab Operator repository's safety contract (read-only default,
approval-gated mutations). This section does not change the engineering
contract above.
