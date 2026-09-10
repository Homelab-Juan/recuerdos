# Web SQLite Persistence (OPFS) — Task

Status: **implemented + verified** (2026-09-10). The workspace is shared with an
unrelated in-flight accessibility change set on `a11y/batch-1-tab-semantics`;
this task touched only the files listed here and did not commit or revert
anything outside them.

Scope: the **web** database driver only (`lib/db/drivers/wa-sqlite.ts` and its
dependencies). The native driver (`lib/db/drivers/expo-sqlite.ts`) is not
touched.

## Why

- The navigation audit states the pain directly:
  [NAVIGATION_STRUCTURE_MAP.md](../architecture/cross-cutting/NAVIGATION_STRUCTURE_MAP.md)
  line 8 — *"On web there is no local persistence yet: every full reload re-downloads
  data from Convex (several seconds)."*
- Native persists `bitacora.db`; web opens `:memory:` and re-pulls everything on
  each page load. That contradicts the project rule *"SQLite on the device is the
  source of truth. The UI must render and write locally without waiting for auth,
  network, or sync."*
- Manual testing and Playwright both pay a full restore per reload. Persistence
  makes web behave like native: local writes survive reloads and sync pulls
  deltas from the persisted watermark.

This is a **new task**. The archived note
([old/archive/refactor-state.md](../../old/archive/refactor-state.md), old task ID
`sync-web-persistence`) is context only — it is not reopened and its documents
are not edited.

## Behavior before this task (verified in source)

| Piece | Behavior |
| --- | --- |
| `lib/db/driver.ts:9` | Web routes to `lib/db/drivers/wa-sqlite.ts`; native to `expo-sqlite.ts`. |
| `lib/db/drivers/wa-sqlite.ts:237` | Opens `ExpoSQLite.openDatabaseAsync(':memory:')`, wraps it in the serialized queue proxy (lines 21–110), runs migrations async, resets the connection if migrations hit a VFS error. |
| `lib/db/drivers/wa-sqlite-async.ts` | Drizzle async adapter: all operations use `runAsync`/`getAllAsync`/`getFirstAsync`/`prepareAsync` — no SharedArrayBuffer path. |
| `node_modules/expo-sqlite/web/worker.ts:405` | `:memory:` → `MemoryVFS`; **any other path → `AccessHandlePoolVFS`** in the OPFS directory `expo-sqlite`. The VFS is initialized on every open, even for `:memory:`. |
| `lib/db/migrate.ts:16` | Web startup skips native style init; the web driver owns migrations (idempotent, guarded by `PRAGMA user_version`). |
| `lib/sync/restoreState.ts` | Restore marker is per user (`restoreState:<userId>`); `runRestore` resets `lastPulledAt` before a full pull. With persistence, a reload does an incremental pull instead of a full restore. |
| `metro.config.js` / `nginx.conf` | Dev server and production already send COOP/COEP; `wasm` is in Metro `assetExts`. |

History — why this was reverted before (do not repeat):

- `9bd1dab3` (2026-07-16): first attempt, `openDatabaseSync('bitacora.db')` +
  OPFS probe.
- `bcfb947f` (2026-07-21): reverted to `:memory:` because the **sync**
  worker bridge hit `RangeError` on SharedArrayBuffer and the then-current
  `AccessHandlePoolVFS + OPFS` was considered unreliable. This is the commit that
  introduced the async adapter.
- `507bebf6` (2026-07-23): hardened `:memory:` with the queued proxy and
  VFS-error reset after `Invalid VFS state` races.
- Current code already exercises `AccessHandlePoolVFS` on every web load, so
  this task only adds file association, recovery, and tests.

## Decision

Persist the web database in **OPFS** through expo-sqlite's built-in persistent
VFS (`openDatabaseAsync('bitacora.db')`), keeping today's `:memory:` behavior as
the tested fallback:

1. Try the persistent open.
2. Verify integrity once per session (`PRAGMA quick_check(1)`). On failure:
   close, `deleteDatabaseAsync('bitacora.db')`, reopen fresh. The per-user
   restore marker is gone with the file, so Convex re-pulls (same recovery as a
   corrupt native DB).
3. Any failure before a usable client exists → fall back to `:memory:` exactly
   as today and log a warning.
4. Keep the serialized queue proxy on both paths.
5. OPFS is the only new storage; no user data in `localStorage`.

## Implementation

- [x] `lib/db/drivers/webPersistence.ts` — dependency-injected open/fallback
      orchestration so every failure path is unit-testable without expo-sqlite.
- [x] `lib/db/drivers/wa-sqlite.ts` — persistent open + integrity check +
      wipe/retry + memory fallback; one `[db] web SQLite mode: …` log per session.
      Migrate-time VFS errors keep today's reset behavior (corruption is caught
      by the next open's integrity check, avoiding needless data loss).
- [x] Unit tests for the orchestration: OPFS success, unhealthy → wipe+reopen,
      open failure → memory, no OPFS → memory, reopen failure → memory.
- [x] Playwright spec: a load creates `expo-sqlite` OPFS entries with real
      content (size well above the 4 KiB pool header); reload keeps the database
      file; no fallback warning on the console.
- [x] Record the choice as ADR [0002](../decisions/0002-web-opfs-persistence.md)
      (added to `docs/decisions/` and linked from `docs/INDEX.md`).

## Out of scope / known limitations

- **Multi-tab**: `AccessHandlePoolVFS` takes exclusive sync access handles and
  expo-sqlite initializes it even for `:memory:`, so a second tab already fails
  today. No leader election here.
- Browsers without `navigator.storage` cannot use expo-sqlite web at all
  (pre-existing); this task only logs it.
- No sync-protocol, repository, or native-driver changes.
- A persisted shared DB means web matches native semantics for multi-user
  devices; pre-existing edge cases are not addressed here.
- No `navigator.storage.persist()` request (storage-eviction hardening later).

## Verification

Checks run on the shared workspace after the change:

| Check | Result |
| --- | --- |
| `npx vitest run lib/db/drivers/webPersistence.test.ts` | 7/7 passed |
| `npx vitest run lib/db` | 23 passed / 2 failed — both are the pre-existing `lib/db/schema/syncLogs.schema.test.ts` failures listed in [critical-bugfixes-status.md](./critical-bugfixes-status.md) |
| `npm test` | 16 failed / 1796 passed (1812) — the same 16 pre-existing failures as the documented baseline, plus this task's 7 new passing tests |
| `npx tsc --noEmit` | 0 errors |
| `npx eslint` on the touched files | 0 errors, 1 pre-existing warning (`catch (e)` in `wa-sqlite.ts`) |
| `npm run test:e2e` | 3/3 passed (setup + `app.spec.ts` + new `web-persistence.spec.ts`) |
| New spec repeated 6× (`--repeat-each=6`) | 7/7 passed (stable) |

Manual evidence: the same random OPFS file persisted across a reload and grew
from 172 KB to 356 KB as the interrupted restore completed; the rollback-journal
sidecar was correctly truncated after commit. A first spec version wrongly
treated that journal as "the database" and flaked ~25%; the committed spec
compares the largest file (the database) instead.

Known environment note: the saved Playwright session in
`playwright/.auth/user.json` is stale — the app bounces to `/auth/signin` a few
seconds after load (the setup project's validity check races that redirect).
Refresh it with `npm run test:e2e:setup`. The OPFS spec does not depend on the
session staying signed in because the local-first bootstrap opens the database
during cached-session resolution.
