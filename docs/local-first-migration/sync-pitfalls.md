# Sync Pitfalls

Gotchas discovered during Phase 2 migration (Convex → local SQLite + async sync).

### Hook migration pattern (Convex → repository)

When replacing `useCachedQuery` with local repository reads:

```ts
// DON'T — creates new array on every render → infinite loop
const exerciseIds = exercises.map((e) => e.id)

// DO — memoize to stabilize reference
const exerciseIds = useMemo(() => exercises.map((e) => e.id), [exercises])
```

Use a `useRef` to guard state-clearing effects from firing repeatedly:

```ts
const prevRoutineRef = useRef<RoutineId | undefined>(undefined)
useEffect(() => {
  if (!routineId) {
    if (prevRoutineRef.current !== undefined) {
      setExercises([])           // only fires on actual transition
      prevRoutineRef.current = undefined
    }
    return
  }
  prevRoutineRef.current = routineId
  // ... fetch data
}, [userId, routineId])
```

Always add a `cancelled` flag in effects to avoid stale updates:

```ts
let cancelled = false
someRepo.getData(userId).then((data) => {
  if (cancelled) return
  setState(data)
})
return () => { cancelled = true }
```

### Pull path must upsert into domain tables

`SyncEngine.applyPulledRecords` originally wrote pulled Convex data only to
`sync_queue` — it must write to the actual domain tables too.

**Key rules when upserting pulled records:**
- Strip Convex meta fields `_id` and `_creationTime` from the payload
- Use `_creationTime` as fallback for `createdAt` when the doc lacks it
- **Text-ID tables** (fitness): set `id = convexId` so the Convex ID becomes the local PK
- **Integer-ID tables** (finance): omit `id` (auto-increment), only set `convexId`
- Check existence by `convexId`, not by `id`

```ts
const { _id, _creationTime: convexCreatedAt, ...data } = payload
const existing = await db.select().from(table)
  .where(eq(table.convexId, convexId)).get()

if (existing) {
  const { id: _drop, convexId: _drop2, ...rest } = data
  await db.update(table).set({ ...rest, updatedAt: now })
    .where(eq(table.convexId, convexId))
} else {
  await db.insert(table).values({
    ...data, convexId,
    createdAt: (data.createdAt as number) ?? (convexCreatedAt as number) ?? now,
    updatedAt: now, syncedAt: now,
    ...(isTextIdTable ? { id: convexId } : {}),
  })
}
```

### Convex schema ≠ Drizzle schema

Tables can have fields in one but not the other. Common gaps:

| Missing in Convex | Table | Drizzle requires |
|---|---|---|
| `userId` | `fitness_exercises` | `notNull` — inject via routine lookup in `getChangesSince` |
| `createdAt`/`updatedAt` | Most fitness tables | `notNull` — fall back to `_creationTime` / `now` |
| `isDeleted` | All fitness tables | `default(false)` — omit from payload; SQLite applies default |
| `exercises` (JSON cache) | `fitness_routines` | optional — not in Convex; local-only |

The `getChangesSince` Convex endpoint may need to inject fields that exist in
the Drizzle schema but not in the Convex schema (e.g., `userId` for
`fitness_exercises` via `routine.userId`).

### Sync push: strip Drizzle-only fields before patching

When pushing updates from local SQLite to Convex via `applyChanges`, the
payload includes Drizzle-specific fields (`id`, `convexId`, `createdAt`,
`updatedAt`, `syncedAt`, `_id`, `_creationTime`) that are NOT in the Convex
schema. Convex rejects `ctx.db.patch()` with "Object contains extra field".

**Fix in `convex/sync/index.ts`:** strip Drizzle fields before patching:

```ts
const {
  id: _dropId, convexId: _dropCid,
  createdAt: _dropCreated, updatedAt: _dropUpdated, syncedAt: _dropSynced,
  _id: _dropConvexId, _creationTime: _dropCreationTime,
  ...patchData
} = payload as Record<string, unknown>;
await ctx.db.patch(tableName, recordId, patchData);
```

Apply this to ALL health table cases (`health_trackers`, `health_events`,
`health_tracker_items`) in `applyChanges`. Fitness tables don't have this
issue because they don't include `createdAt`/`updatedAt`/`syncedAt` in their
Drizzle schemas.

### Sync push rejects all changes — check `pushed: 0, conflicts: N`

If `SyncEngine` logs `push result: {"conflicts": N, "pushed": 0}`, the
`applyChanges` mutation is rejecting all changes. Common causes:

1. **Drizzle fields in payload** — Convex schema rejects unknown fields (see above)
2. **Wrong recordId** — `recordId` must match the Convex `_id`, not the local PK
3. **Missing doc** — `ctx.db.get()` returns null; check the doc exists in Convex
4. **UserId mismatch** — auth context userId ≠ payload.userId

### Drizzle migrations

- Migration SQL is in `lib/db/migrations/0000_*.sql` and `0001_*.sql`
- `lib/db/migrations/index.ts` bundles all SQL for runtime — **regenerate after
  `drizzle-kit generate`**:
  ```bash
  node -e "
    const fs = require('fs'), path = require('path'), d = './lib/db/migrations';
    const j = JSON.parse(fs.readFileSync(path.join(d, 'meta/_journal.json'), 'utf-8'));
    const m = {};
    for (const e of j.entries) m['m'+String(e.idx).padStart(4,'0')] = fs.readFileSync(path.join(d, e.tag+'.sql'), 'utf-8');
    fs.writeFileSync(path.join(d, 'index.ts'),
      'const journal = '+JSON.stringify(j)+';\nconst migrations = '+JSON.stringify(m)+';\nconst migrationConfig = {journal,migrations};\nexport default migrationConfig;\n');
  "
  ```
- Runner is in `lib/db/drivers/expo-sqlite.ts` (`runMigrations`) — uses
  `sqlite.execSync()` with try-catch for "already exists" rows (development
  safety). Tables that already exist are skipped with a warning.

### Common runtime errors & fixes

| Error | Cause | Fix |
|---|---|---|
| `Maximum update depth exceeded` | Un-memoized `exerciseIds` calling setState in effect | `useMemo` + `useRef` guard |
| `no such table` | Migrations never ran | `runMigrations()` in driver init |
| `table already exists` | Migration re-runs on restart | `catch (e) { if (e.includes('already exists')) warn else throw }` |
| `datatype mismatch` | Inserting string ID into integer PK column | Split text-ID vs integer-ID table handling |
| `NOT NULL constraint failed: fitness_exercises.user_id` | Convex schema lacks `userId` | Inject via routine lookup in `getChangesSince` |
| Sync push `conflicts: N, pushed: 0` | Drizzle fields (`createdAt`, `updatedAt`, `convexId`, etc.) in payload rejected by Convex | Strip Drizzle-only fields before `ctx.db.patch()` in `applyChanges` |
| Sync returns 0 changes after first pull | `lastPulledAt` set to `Date.now()` even when 0 changes returned, jumping timestamp to future | Only update `lastPulledAt` when `changes.length > 0` |
| Health dashboard shows "--" for goal fields | `goalWeight` never persisted to tracker config; `estimatedGoalDayKey` hardcoded undefined | Save `goalWeight`/`desiredLossRate` in tracker config; calculate `estimatedGoalDayKey` from loss rate |
| Stale `api.*` types after adding/renaming Convex function | `convex/_generated/` not regenerated | Run `npx convex codegen` |
| Sync misses updates after first pull (cross-device) | Table uses `timeField: "_creationTime"` but supports UPDATE/DELETE | Switch to `timeField: "updatedAt"` with `by_*_updatedAt` index; set `updatedAt` on every UPDATE in `applyChanges` |

### Sync strategy validation

A table that uses `timeField: "_creationTime"` in `TABLE_SYNC_STRATEGY` but
accepts UPDATE/DELETE in `applyChanges` has a silent cross-device sync bug:
`_creationTime` never changes on patch/delete, so pulls after the first insert
miss subsequent modifications.

Run this check after touching `convex/sync/index.ts`:

```bash
bash scripts/check-sync-strategy-creationtime.sh
```

The script reads `TABLE_SYNC_STRATEGY`, finds all tables with
`timeField: "_creationTime"`, then checks their `case` block in
`applyChanges` for UPDATE/DELETE operations. Violations exit non-zero and
list the tables at risk.
