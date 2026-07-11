## Task 11 — Create Convex sync endpoints

**Spec section:** 7, 10.10
**Files created:** `convex/sync/index.ts`
**Files modified:** none (run `npx convex codegen` after)
**Done when:** `npx convex deploy --deployment dev` succeeds. `api.sync.applyChanges` and `api.sync.getChangesSince` are available.
**Depends on:** none

### Prompt

Create `convex/sync/index.ts` with two exported functions.

**`applyChanges`** — mutation that accepts an array of `SyncChange` objects. For each change:

1. Validate the user owns the record (check `userId` field matches authenticated user)
2. Apply the change to the appropriate Convex table using an explicit table map:

```typescript
const TABLE_MAP = {
  finance_transactions: 'finance_transactions',
  finance_accounts: 'finance_accounts',
  finance_categories: 'finance_categories',
} as const

type TableName = keyof typeof TABLE_MAP
```

3. Switch on `tableName` and call `ctx.db.insert` / `ctx.db.patch` / `ctx.db.delete` with the mapped literal. `ctx.db.insert` requires a typed table reference, not a dynamic string — the switch statement provides this.
4. Return `{ accepted: string[], rejected: string[] }` — recordIds that succeeded/failed
5. Reject changes for any tableName not in `TABLE_MAP`

**`getChangesSince`** — query that returns all records from `finance_transactions`, `finance_accounts`, and `finance_categories` that have `_creationTime > since` or `updatedAt > since`. Each record is mapped to:

```typescript
{
  tableName: string,       // table name
  recordId: string,        // the Convex _id (maps to local convexId)
  convexId: string,        // same as recordId for Convex-source records
  payload: object,         // the full document
  serverTimestamp: number, // Date.now()
}
```

The returned `recordId` is the Convex `_id`. The local SQLite stores this in the `convexId` column. On initial sync, the client uses `convexId` to detect duplicates.

After creating the file, run:

```bash
npx convex codegen
npx convex deploy --deployment dev --push
```

Verify both functions are callable:

```bash
npx convex run --deployment dev --inline-query '
  const r = await ctx.db.query("finance_transactions").take(1);
  return r.length;
'
```
