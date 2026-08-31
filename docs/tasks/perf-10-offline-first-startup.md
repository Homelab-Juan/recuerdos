# perf-10 — Offline-first startup and background reconciliation

**Priority:** P1  
**Status:** completed (commit `d5098eb`; review `../reviews/p1-perf-10-review.md`)  
**Depends on:** `bug-finance-overview-warm-loading` (done), current local-first dashboard work (done)

## Objective

Make the initial app render depend only on local UI state and SQLite. Convex
authentication, encryption setup, restore, watermark subscriptions, and sync
must run after the first usable frame and must never replace the dashboard with
a loading state. Offline mode must remain usable for cached user data and local
CRUD operations.

This task is Phase 1 of a larger reconciliation feature. It does not introduce
conflict resolution yet; it must preserve the current sync behavior while
making its timing independent from initial rendering.

## Scope

- Identify and remove any remaining Convex/network dependency from the initial
  render path, including user identity/session hydration where safe.
- Start sync and restore as background work after the shell/dashboard can paint.
- Keep local cached data visible while auth, restore, or sync is pending.
- Surface offline/background-sync state without blocking navigation or CRUD.
- Add focused tests for startup ordering, offline rendering, and sync failure
  isolation.
- Preserve repository boundaries and existing sync correctness behavior.

## Out of scope

- Server-side optimistic concurrency or conflict detection.
- A `sync_conflicts` table or conflict-resolution popup.
- Field-level merges or automatic three-way merge.
- Changes to Convex sync semantics unless required to preserve existing startup
  behavior.

## Acceptance criteria

1. The dashboard can mount and render cached SQLite data when Convex is slow,
   unavailable, or disconnected.
2. No initial route or shell loading gate waits for `useAuthState`, restore, or
   a sync cycle, except where authentication is strictly required for access
   control and a local session cannot be safely established.
3. A failed background auth/sync/restore operation does not blank or unmount
   the dashboard.
4. Local writes remain available offline and continue to enqueue for later
   reconciliation.
5. Startup instrumentation distinguishes first frame, DB ready, auth ready,
   restore ready, and first sync completion.
6. Existing sync, restore, and domain-boundary tests remain at baseline.

## Required design questions

- What local session identifier can safely scope SQLite reads before Convex
  identity resolves?
- Which screens genuinely require a live Convex identity versus cached local
  data?
- How should logout clear or quarantine cached data without making startup
  network-dependent?
- How should a later conflict-resolution phase capture base/local/remote
  versions without breaking existing queued writes?

