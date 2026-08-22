# Task 02 — Prune + retention

- Status: DONE
- Note: DONE — pruneSyncLogs (two-tier 7d/30d + 5k/500 caps) wired into init + AppState; 6 tests pass. Task files tsc-clean (repo has pre-existing tsc errors elsewhere)

## Goal

Add a `pruneSyncLogs()` function with two-tier retention and wire it into the
existing prune lifecycle so `sync_logs` never grows unbounded.

## Preconditions

- Task 01 (DONE) — `sync_logs` table + `syncLogs` Drizzle object must exist.

## Context

- Existing prune precedent: `lib/sync/prune.ts` → `pruneSyncedQueue()` (deletes
  `status='synced'` + older than 30 days; counts-then-deletes because some drivers
  don't expose `.run().changes`).
- Prune is triggered in `lib/sync/useSyncEngine.ts` — once on init
  (`void pruneSyncedQueue().catch(() => {})`) and once on AppState → active
  (`void pruneSyncedQueue().catch(() => {})`).
- Retention (plan §7, §9 decision 3):
  - `info`/`debug`: older than **7 days** OR beyond **5,000 rows**.
  - `warn`/`error`: older than **30 days** OR beyond **500 rows**.
- Drizzle columns available: `syncLogs.ts`, `syncLogs.level`, `syncLogs.id`.

## Steps

1. In `lib/sync/prune.ts`, add `export async function pruneSyncLogs(): Promise<number>`:
   - Compute `now = Date.now()` and the two age cutoffs (`7*24*3600*1000`, `30*24*3600*1000`).
   - Delete `info`/`debug` rows where `ts < now - 7d` (use `inArray` or two `eq` on level).
   - Enforce row caps: count rows in each tier; if over cap, delete oldest beyond cap
     (order by `ts` ascending, limit = count - cap). Match the counts-then-deletes pattern
     from `pruneSyncedQueue`.
   - Return total removed.
   - Wrap the body so a failure doesn't throw (return 0 on error) — prune must be non-fatal.
2. In `lib/sync/useSyncEngine.ts`, call `void pruneSyncLogs().catch(() => {})` next to
   both existing `pruneSyncedQueue()` calls.
3. Add a co-located test `lib/sync/pruneLogs.test.ts` using a mocked `getDb` (mirror how
   existing prune/sync tests mock the driver) asserting: old info/debug rows removed, recent
   kept, warn/error kept past 7d but removed past 30d, caps enforced.

## Acceptance criteria

- `npx tsc --noEmit` passes.
- `npm run test -- --run lib/sync/pruneLogs.test.ts` passes.
- `npm run lint` passes.
- `pruneSyncLogs()` never throws (verify by reading the try/catch).
