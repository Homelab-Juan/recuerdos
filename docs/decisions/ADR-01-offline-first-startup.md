# ADR-01: Local-only first frame with verified remote session

- **Status:** Proposed
- **Date:** 2026-08-29
- **Task:** `perf-10`

## Context

The app uses SQLite as its source of truth, but local repository reads currently
need the `userId` returned by a Convex viewer query. This makes cached data
appear unavailable while auth/network resolution is pending. Restore, key setup,
and sync are already background-capable, but their lifecycle must be explicitly
separated from rendering.

## Decision

Mount the shell and dashboard from local UI state and SQLite without waiting for
Convex auth, encryption, restore, or sync. Persist a cache-only last-verified
user scope locally so cached rows can be selected immediately. Treat that scope
as untrusted for authorization: only Convex verification sets
`isAuthenticated` and enables remote work.

Identity changes and logout stop background work before clearing or quarantining
the old scope. All asynchronous work is guarded by a session generation. Sync
continues to use one serialized engine and existing pull correctness rules.

## Alternatives rejected

1. **Wait for Convex auth before mounting the dashboard.** Rejected: violates
   local-first startup and makes offline cached data appear lost.
2. **Treat a cached user ID as authenticated.** Rejected: a cache scope is not
   proof of current authorization and could expose stale data after account
   changes.
3. **Start a second sync engine for offline/online transitions.** Rejected:
   duplicate engines can overlap pushes, pulls, restore, and watermark work.
4. **Resolve conflicts during startup in perf-10.** Rejected: conflict
   preservation needs versioned base/local/remote data and is a separate
   protocol/UI migration.

## Consequences

Positive: cached dashboards can paint offline, background failures are isolated,
and the startup timeline is measurable by stage.

Costs: auth state gains an explicit offline/unverified mode; logout needs
user-scoped queue ownership before multi-account quarantine is fully safe; the
first frame may show stale data until reconciliation completes.

## Guardrails

- `isAuthenticated` means remotely verified only.
- Local writes remain SQLite-first and enqueue for later sync.
- One `SyncEngine` remains active per verified identity.
- Auth, restore, sync, and logout callbacks must check session generation.
- No UI loading gate may await Convex or a sync cycle.
- Conflict resolution remains a later task with durable base/local/remote
  preservation.

