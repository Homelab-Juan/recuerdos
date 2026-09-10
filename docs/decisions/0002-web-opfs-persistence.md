# ADR 0002 — Persist the web SQLite database in OPFS with an in-memory fallback

- **Status:** Accepted (implemented 2026-09-10)
- **Date:** 2026-09-10
- **Task:** [web-opfs-persistence](../tasks/web-opfs-persistence.md)

## Context

The app is local-first: SQLite is the source of truth and the UI must render
from local data without waiting for auth, network, or sync. Native devices
persist `bitacora.db`, but the web driver opened `:memory:`, so every page
reload discarded the local database and re-downloaded everything from Convex
(several seconds), turning reloads into full restores and slowing manual testing
and E2E.

The original attempt (`9bd1dab3`) used the synchronous worker API and was
reverted (`bcfb947f`) after `RangeError` on SharedArrayBuffer and VFS
corruption. The async Drizzle adapter and the serialized operation queue added
later (`507bebf6`) removed those blockers: the web driver now performs only
async operations, and expo-sqlite's web worker already initializes its
`AccessHandlePoolVFS` (OPFS) on every open, even for `:memory:`.

## Decision

Open the web database at the persistent OPFS path `bitacora.db` through
expo-sqlite's built-in VFS, and keep `:memory:` as a tested fallback:

1. If `navigator.storage` is available, open the persistent database and verify
   it once per session with `PRAGMA quick_check(1)`.
2. On an integrity failure, close, `deleteDatabaseAsync('bitacora.db')` and
   recreate. Losing the file is safe: restore state is per user and Convex
   re-pulls on the next cycle.
3. If OPFS is unavailable, the open fails, or the recreate fails, fall back to
   the previous `:memory:` behavior and warn.
4. Keep the serialized operation queue on both paths.
5. OPFS is the only new storage; no user data is written to `localStorage`.

The open/fallback orchestration lives in
`lib/db/drivers/webPersistence.ts` with injected side effects so every failure
path is unit-tested.

## Alternatives rejected

1. **Keep `:memory:`.** Rejected: breaks the local-first contract on web and
   makes every reload a full restore.
2. **Serialize the database to IndexedDB/localStorage manually.** Rejected:
   more code, more failure modes, and it duplicates what the SQLite VFS already
   provides.
3. **A new SQLite WASM dependency with its own OPFS VFS.** Rejected: expo-sqlite
   already ships the VFS and switches to it by path; a second engine is not
   justified.

## Consequences

Positive: local writes and sync watermarks survive reloads; reloads do
incremental pulls instead of full restores; web behaves like native.

Costs and limits:

- `AccessHandlePoolVFS` holds exclusive access handles, so only one tab can use
  the database (pre-existing: expo-sqlite initializes the VFS even for
  `:memory:`).
- A persisted database outlives logout, matching native semantics; per-user
  restore state and user-scoped repositories keep data isolated.
- Corrupt data is discarded rather than repaired; the next sync restores it.
- Browsers without `navigator.storage` still cannot use expo-sqlite web at all
  (pre-existing); the driver only logs it.
