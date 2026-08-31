# Task 01 — `sync_logs` schema + migrations

- Status: DONE
- Note: DONE — sync_logs table + 3 indexes added to Drizzle schema, native (migrate.ts) and web (wa-sqlite.ts) DDL; test passes, lint clean, tsc adds no new errors (pre-existing baseline)

## Goal

Add the `sync_logs` table to the Drizzle schema and both SQLite migration paths
(native + web) so the logger has somewhere to write. No runtime logging yet.

## Preconditions

None.

## Context

- Drizzle schema: `lib/db/schema/sync.ts` (already has `syncQueue`, `syncMeta`, `syncIdMap`).
  Barrel export: `lib/db/schema/index.ts`.
- Native migrations: `lib/db/migrate.ts` — raw `sqlite.execSync('CREATE TABLE IF NOT EXISTS …')`
  statements (see how `sync_id_map` is created near the bottom).
- Web migrations: `lib/db/drivers/wa-sqlite.ts` — same pattern with `execAsync`.
- ID generator: `lib/sync/idGenerator.ts` (`generateId()` → UUID v4).

Schema to add (fields exactly as in the plan §1):

```ts
sync_logs (
  id          TEXT PRIMARY KEY,
  cycle_id    TEXT NOT NULL,
  ts          INTEGER NOT NULL,
  level       TEXT NOT NULL,      -- 'debug' | 'info' | 'warn' | 'error'
  event       TEXT NOT NULL,
  trigger     TEXT,               -- nullable
  table_name  TEXT,               -- nullable
  record_id   TEXT,               -- nullable
  data        TEXT,               -- nullable (JSON object string)
  client_id   TEXT NOT NULL,
  app_version TEXT                -- nullable
)
```

Indexes: `(ts)`, `(cycle_id)`, `(level, ts)`.

## Steps

1. In `lib/db/schema/sync.ts`, add `export const syncLogs = sqliteTable("sync_logs", { … })`
   with the columns above and the three indexes (mirror the `syncIdMap` index pattern).
2. Add `syncLogs` to `lib/db/schema/index.ts` barrel export.
3. In `lib/db/migrate.ts`, add `CREATE TABLE IF NOT EXISTS "sync_logs" (…)` plus the
   three `CREATE INDEX IF NOT EXISTS` statements (match `sync_id_map`'s style).
4. In `lib/db/drivers/wa-sqlite.ts`, add the same DDL to the web schema setup block
   (find the existing `CREATE TABLE IF NOT EXISTS` group and append).
5. Add a small test (co-located, e.g. `lib/db/schema/syncLogs.schema.test.ts`) that
   asserts the table + index names are defined in both the Drizzle schema object and
   both migration files (string-match the DDL for `"sync_logs"` and each index name).
   This is the guard against the "web silently lacks the table" risk.

## Acceptance criteria

- `npx tsc --noEmit` passes.
- `npm run test -- --run lib/db/schema/syncLogs.schema.test.ts` passes.
- `npm run lint` passes (schema files don't trip domain boundaries).
- `grep -c "sync_logs" lib/db/migrate.ts` ≥ 1 AND `grep -c "sync_logs" lib/db/drivers/wa-sqlite.ts` ≥ 1.
- The three index names appear in both migration files.
