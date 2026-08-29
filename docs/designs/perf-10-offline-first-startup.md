# perf-10 — Offline-first startup and background reconciliation design

**Status:** Proposed implementation design  
**Task:** `docs/tasks/perf-10-offline-first-startup.md`  
**Date:** 2026-08-29

## Decision summary

The first frame will be owned by the local shell and SQLite only. Convex auth,
encryption-key preparation, restore, watermark subscription, and sync will be
started as independent background effects after the shell has had an opportunity
to paint. A cached identity may scope local reads, but it is never an
authorization result. Until Convex verifies that identity, network-protected
operations remain disabled and the UI is labelled as offline/cached when useful.

This task preserves the existing serialized `SyncEngine`, overlap cursor, pull
upsert, and last-write-wins behavior. Conflict detection and conflict UI are
future work.

## Current dependency chain

The current visual shell is already mounted without waiting for restore or a
sync cycle. The remaining startup coupling is `useAuthState()`: its `userId` is
derived only from `api.users.viewer`, so local repository hooks cannot select a
cached user's rows until Convex resolves.

The target flow is:

```text
module bootstrap
  ├─ read local theme + cache scope synchronously
  ├─ open/migrate SQLite in the background
  └─ mount providers and AppShell immediately

first usable frame
  └─ dashboard reads SQLite using cache scope (if available)

after first frame
  ├─ Convex auth resolves
  ├─ cache scope is verified or quarantined
  ├─ encryption key is prepared
  ├─ restore runs if required
  └─ serialized sync + watermark subscription starts
```

The dashboard must not render a full-screen loading state for any node below
`first usable frame`. Local query failures are shown as an inline empty/error
state and do not unmount the navigator.

## Interfaces

### Local session scope

Add `lib/auth/localSession.ts` with a cache-only session contract:

```ts
export type CachedSession = {
  userId: UserId
  verifiedAt: number
  sessionGeneration: string
}

export interface LocalSessionStore {
  readCachedSession(): CachedSession | null
  writeVerifiedSession(session: CachedSession): void
  clearCachedSession(): void
}

export const localSessionStore: LocalSessionStore
```

`readCachedSession()` must be synchronous and use the existing fast local KV
path. It stores only a cache scope and verification metadata; it stores no
credential and must not be used to authorize a Convex call. `sessionGeneration`
changes on verification and logout so stale async results cannot promote an old
identity.

Extend `AuthState` without changing the meaning of `isAuthenticated`:

```ts
export type AuthResolution = 'unknown' | 'authenticated' | 'signed_out' | 'offline'

export interface AuthState {
  /** Effective local scope for SQLite reads; may be cached and unverified. */
  userId: UserId | null
  /** Convex-verified identity, or null before/without verification. */
  verifiedUserId: UserId | null
  /** True only after Convex has verified the current authenticated session. */
  isAuthenticated: boolean
  /** True once the remote auth provider has resolved, including failure. */
  isLoaded: boolean
  resolution: AuthResolution
  isLocalScopeVerified: boolean
}
```

`useAuthState()` algorithm:

1. Initialize `userId` from `localSessionStore.readCachedSession()`.
2. Start the existing `viewer` query independently.
3. On a matching verified viewer, write a fresh `CachedSession`, expose the
   verified ID, and promote `isLocalScopeVerified`.
4. On a different verified viewer, stop the old user's engine, clear/quarantine
   the old local scope, and switch repository reads to the new ID. Never display
   the old user's rows under the new identity.
5. On a confirmed signed-out response, clear the cache scope and expose
   `userId: null` after the local logout procedure has run.
6. On a network/auth transport failure where no signed-out result is known,
   retain the cached scope as `resolution: 'offline'`, but keep
   `isAuthenticated: false` and disable remote-only actions.

The existing `useCurrentUserId()` can continue returning the effective local
`userId`, while route guards and `useSyncEngine()` must use
`isAuthenticated && verifiedUserId` for protected network work.

### Startup coordinator

Add a small app-level coordinator, preferably `lib/startup/startupCoordinator.ts`:

```ts
export type StartupStage =
  | 'created'
  | 'first_frame'
  | 'db_ready'
  | 'auth_ready'
  | 'restore_ready'
  | 'sync_ready'

export interface StartupSnapshot {
  stage: StartupStage
  db: 'pending' | 'ready' | 'failed'
  auth: 'pending' | 'ready' | 'offline' | 'signed_out' | 'failed'
  restore: 'pending' | 'ready' | 'skipped' | 'failed'
  sync: 'pending' | 'ready' | 'offline' | 'failed'
}

export function startLocalBootstrap(): Promise<void>
export function markFirstFrame(): void
export function subscribeStartup(listener: () => void): () => void
export function getStartupSnapshot(): StartupSnapshot
```

`startLocalBootstrap()` is idempotent. It begins `initializeDatabase()` but is
not awaited by `RootLayout` rendering. It must not call Convex, encryption, or
restore. The coordinator is observability/state aggregation only; it must not
become a new rendering gate.

### Background auth/sync lifecycle

Refactor `useSyncEngine()` around an explicit controller boundary:

```ts
export interface BackgroundSyncController {
  start(userId: UserId): Promise<void>
  stop(): void
  retry(): Promise<void>
  getStatus(): SyncStatus
}

export type SyncStatus =
  | 'idle'
  | 'initializing'
  | 'ready'
  | 'offline'
  | 'error'
```

`start()` is called from an effect after `first_frame` and only with the
verified user ID. It must continue to use one `SyncEngine` instance per active
identity. `engine.start()` remains asynchronous and must never be awaited by a
route, screen, or first-frame effect.

## Data flow and ordering

### Root and first frame

1. Module evaluation starts `startLocalBootstrap()`.
2. `RootLayout` mounts providers and `AppShell` immediately.
3. Theme is selected from the synchronous local theme preference.
4. `markFirstFrame()` is called from the existing `requestAnimationFrame` hook.
5. Dashboard hooks read from SQLite using the effective cache scope. If DB is
   not ready, their first result is an empty/stale snapshot; they retry through
   the existing local write/query invalidation path.
6. A post-frame effect starts Convex auth observation and the background
   reconciliation coordinator. Use `InteractionManager.runAfterInteractions`
   or a zero-delay task only for scheduling; do not use a fixed delay as a
   correctness mechanism.

### Auth, restore, and sync

1. Auth resolves independently of the dashboard.
2. Matching auth promotes the cached scope and starts encryption preparation.
3. Encryption failure marks sync unavailable; it does not clear or hide local
   data.
4. Restore checks `needsRestore(userId)` only after auth verification. If local
   data is present and the restore marker is done, skip restore.
5. If restore is needed, `pullAll()` runs in the background and updates local
   tables incrementally. Existing cached rows remain visible while it runs.
6. The normal engine starts after key setup and restore scheduling. Restore and
   normal sync must remain serialized through the existing `drain()` gate.
7. Watermark subscription and interval polling are attached only after the
   engine is active. A subscription callback while offline records a skipped
   trigger and does not block UI.

### Logout and identity changes

Logout is a local security boundary and must not depend on a network response:

```ts
export interface LocalLogout {
  stopBackgroundWork(): Promise<void>
  clearUserScope(userId: UserId): Promise<void>
  clearCacheScope(): void
}

export async function performLocalLogout(userId: UserId): Promise<void>
```

The operation order is:

1. Increment the session generation and stop the engine/subscriptions.
2. Prevent pending auth/sync/restore callbacks from publishing state.
3. Clear user-scoped query runtime entries.
4. Clear or quarantine the user's domain rows and restore metadata.
5. Remove pending sync rows belonging to that user only, then clear encryption
   key and cache scope.
6. Invoke Convex `signOut()` best-effort; a failure leaves the app signed out
   locally and retryable.

The current `sync_queue` has no explicit owner column. Before implementing
multi-account cache quarantine, add a nullable-to-non-null `ownerUserId` field
and populate it in `enqueueWrite({ userId, ... })`. Existing rows must be
handled by a one-time migration policy (retain them in the current account's
quarantine, or require an explicit user confirmation); never delete all queue
rows merely because logout was requested. This is a prerequisite for safe
multi-account logout, not a conflict-resolution feature.

## Offline behavior and errors

- SQLite open/migration failure: keep the shell mounted, expose a retryable
  local-storage error, and disable CRUD operations that cannot be persisted.
- Convex unavailable before auth: retain cached scope as offline-only; no
  redirect or blank dashboard solely because the request timed out.
- Convex confirms signed out: clear the local session and route to sign-in.
- Key setup failure: leave cached data and local reads available; mark sync as
  failed and offer retry after connectivity/auth recovery.
- Restore failure: retain all existing local rows, mark restore failed, and
  expose a non-blocking retry affordance.
- Sync cycle failure: retain local writes and queued operations; mark the
  background status error and retry via watermark, app-state, interval, or an
  explicit retry. Do not reset dashboard loading state.
- Identity mismatch: stop old-user background work before switching scope; do
  not merge rows between IDs.

## Tests

Add focused tests without requiring a live Convex deployment:

### Auth/session

- cached scope is available synchronously before viewer resolves;
- cached scope does not set `isAuthenticated`;
- matching viewer promotes the scope;
- different viewer invalidates/quarantines the old scope before exposing the new
  one;
- auth transport failure produces offline mode rather than signed-out mode;
- confirmed signed-out response clears the scope;
- stale async auth result cannot overwrite a newer session generation.

### Startup ordering

- `AppShell`/dashboard mount before auth, restore, and sync promises settle;
- first-frame marker is emitted before background auth/key/restore work begins;
- DB readiness is observable but not a render gate;
- background failures do not unmount or replace the dashboard;
- restore and ordinary sync remain serialized through one engine drain.

### Offline/local CRUD

- cached rows render with Convex unavailable;
- local create/update/delete remains persisted and enqueued offline;
- reconnect starts reconciliation without clearing the local snapshot;
- logout stops the engine and prevents late callbacks from repopulating the
  previous user's UI.

### Regression coverage

Retain existing SyncEngine pagination, cursor overlap, restore, encryption,
queue, and domain-boundary tests. Do not change pull conflict semantics in this
task.

## Observability

Use the existing opt-in performance diagnostics and emit one-shot markers:

```text
startup.root-mounted
startup.first-frame
startup.db-ready
startup.auth-ready
startup.restore-ready
startup.first-sync-complete
startup.offline-cache-visible
startup.logout-local-cleared
```

Add durations for:

```text
startup.root-to-first-frame
startup.first-frame-to-db-ready
startup.first-frame-to-auth-ready
startup.first-frame-to-first-sync-complete
startup.db-open
startup.restore
```

Background errors should include stage, user ID prefix, session generation, and
network status, but never credentials, plaintext encrypted payloads, or full
record IDs. The performance harness should record whether the first frame used
cached data, empty local state, or a DB error.

## Migration path for conflicts

This task deliberately leaves current last-write-wins behavior intact. The
following fields and boundaries should be reserved now so a later migration is
safe:

1. Add a durable local `sync_conflicts` table keyed by `(ownerUserId,
   tableName, recordId, operation)`.
2. Extend queue records with `baseVersion`/`baseUpdatedAt` and, eventually,
   `basePayload` or a field-level patch. Existing queue rows remain valid with
   null base metadata.
3. Change server push responses from a generic rejection to a structured
   `conflict` containing remote version/payload metadata. Do not silently mark
   these rows as retryable forever.
4. Preserve three versions locally: base (last observed), local (queued), and
   remote (pulled/rejected). The resolver can then offer Keep local, Keep
   remote, or Review later.
5. For field-level merging, compare local and remote patches against base;
   automatically merge independently changed fields and prompt only for
   overlapping changes.

The startup/session design must not assume that server wins are final. In
particular, pull application should later detect a queued local edit for the
same record and preserve the remote version in `sync_conflicts` instead of
overwriting it.

## ADRs

Record ADR-01, below, before implementation. No Convex sync semantic change is
required for perf-10; a future conflict task should record a separate ADR after
the versioning protocol is designed.

