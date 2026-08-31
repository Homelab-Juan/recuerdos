# Local-first architecture

**SQLite on device is the source of truth.** Convex is a cloud replica + sync
transport + auth provider.

## Key principles

| Principle | Detail |
|-----------|--------|
| **Repositories never import from `convex/`** | ESLint enforced |
| **Domain types use branded IDs** (`AccountId`, not `Id<"finance_accounts">`) | See `lib/types/branded.ts` |
| **Every write enqueues to `sync_queue`** | Automatic in repository methods via `enqueueWrite()` |
| **IDs generated client-side** (UUID v4) | `lib/sync/idGenerator.ts` — no server round-trip for inserts |
| **Screens import hooks only** | Screens never import repositories directly |
| **Web uses wa-sqlite** | `lib/db/drivers/wa-sqlite.ts` for WASM-based SQLite in browser |

## Drizzle schema (`lib/db/schema/`)

SQLite tables mirror the Convex schema with additions for sync:

```
lib/db/schema/
  finance.ts    — finance_accounts, finance_transactions, finance_categories, etc.
  fitness.ts    — fitness_routines, fitness_exercises, fitness_workouts, etc.
  health.ts     — health_trackers, health_events, health_tracker_items
  sync.ts       — sync_queue, sync_meta (sync infrastructure)
  index.ts      — barrel export
```

Every domain table includes `syncedAt` (last confirmed server sync) and
`convexId` (Convex `_id` for mapping). Text-ID tables (fitness, health) use
the Convex `_id` as the local PK. Integer-ID tables (finance) use
auto-increment with a separate `convexId` column.

## Repository layer (`lib/repositories/`)

Repository methods are pure async functions. They never import from `convex/`
or React hooks.

```ts
// Canonical pattern: lib/repositories/finance/transactionRepository.ts
export const transactionRepository = {
  async list(opts: ListOptions): Promise<Transaction[]> { /* Drizzle query */ },
  async getById(id: TransactionId): Promise<Transaction | null> { /* ... */ },
  async create(data: CreateTransaction): Promise<WriteResult<Transaction>> {
    // insert into SQLite + enqueueWrite + applyTransactionTriggers
  },
  async update(id: TransactionId, patch: Partial<Transaction>): Promise<WriteResult<Transaction>> { /* ... */ },
  async softDelete(id: TransactionId): Promise<WriteResult<void>> { /* ... */ },
}
```

**Write-path triggers** (`lib/repositories/finance/triggers.ts`) maintain
denormalized tables (`finance_account_balances`, `finance_monthly_summaries`)
on every write, replacing the old Convex server-side triggers.

## Sync Engine (`lib/sync/`)

```
SyncEngine (background loop, interval + watermark)
  → push(): sync_queue (pending) → ConvexSyncProvider.push() → convex/sync/applyChanges
  → pull(): sync_meta.lastPulledAt → ConvexSyncProvider.pull() → convex/sync/getChangesSince
```

- **Push:** selects pending rows from `sync_queue`, sends to `applyChanges` mutation.
  On success, marks as `synced`. On conflict, retries up to 3 times.
- **Pull:** calls `getChangesSince` (action wrapper around `getChangesSinceImpl`
  internal query) with cursor-based pagination across all 23+ tables.
  Upserts pulled records into local domain tables. Rebuilds finance triggers
  after pulling transactions.
- **Subscription:** Convex watermark mechanism fires a callback on remote changes.
  SyncEngine debounces (250ms) and triggers a full sync cycle.
- **Wired in app:** `useSyncEngine` hook in `lib/sync/useSyncEngine.ts` starts
  the engine on auth, stops on unmount. 300s interval + app-state listener.

Key files:
- `lib/sync/SyncEngine.ts` — orchestrates push/pull lifecycle
- `lib/sync/SyncProvider.ts` — interface (swappable)
- `lib/sync/providers/ConvexSyncProvider.ts` — Convex implementation
- `lib/sync/queue.ts` — `enqueueWrite()`
- `lib/sync/idGenerator.ts` — UUID v4
- `lib/sync/tableMap.ts` — `TABLE_MAP` (Drizzle table references by name)
- `lib/sync/keyStore.ts` / `crypto.ts` — local encryption key management
- `lib/sync/prune.ts` — cleanup old synced entries

## Convex backend roles

Convex now serves three purposes:

1. **Auth provider** — via `@convex-dev/auth`. The `useAuthState` bridge in
   `lib/auth/` wraps Convex auth.
2. **Sync endpoint** — `convex/sync/index.ts`:
   - `applyChanges` mutation: receives client changes, validates ownership,
     writes to Convex, returns `insertIdMap` (client UUID → Convex `_id`).
   - `getChangesSince` action + internal query: paginated, user-scoped pull
     across all tables using indexed pushdown (`.gte(updatedAt, since)`).
3. **Legacy domain functions** — old queries/mutations still exist in `convex/finance/`,
   `convex/health/`, etc. but are **not called from migrated hooks**. They remain
   for backward compatibility and Convex-side triggers.

## Hook migration pattern (Convex → repository)

Migrated hooks use `useState` + `useCallback` + `useEffect` instead of
`useCachedQuery` + `useConvexMutation`. **Still using `useCachedQuery`:**
social/friends (unmigrated) and share modals (need friends list) — these read
directly from Convex. See [`../reference/local-data-hooks.md`](../reference/local-data-hooks.md)
for the current runtime-backed hook pattern.

## Sync pitfalls (summary)

**Before touching sync code, read the full reference:
[`../reference/sync-pitfalls.md`](../reference/sync-pitfalls.md).**

Always-apply rules:

1. **Strip Drizzle-only fields before `ctx.db.patch()`.** Drop `id`, `convexId`,
   `createdAt`, `updatedAt`, `syncedAt`, `_id`, `_creationTime` from payloads
   that patch Convex docs. Convex rejects unknown fields.
2. **`_creationTime` timeField + UPDATE/DELETE = cross-device sync bug.** Such
   tables must not support UPDATE or DELETE in `applyChanges`. Validate with
   `bash scripts/check-sync-strategy-creationtime.sh`.
3. **Include direct resource-type grants in `list(userId)` queries** (see
   `grantRepository.ts` `getVisible<Type>Ids` helpers).
4. **Backfill `updatedAt`** after adding it to a table that already has data
   (`npx convex run migrations:runBackfillUpdatedAtAll`, and `--prod` when
   explicitly intended).
5. **Repositories never import from `convex/`.** Ever.
6. **IDs are UUID v4, generated client-side**; push maps client UUID → Convex
   `_id` via `insertIdMap`.
