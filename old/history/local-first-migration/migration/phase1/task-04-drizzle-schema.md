## Task 04 — Create Drizzle schema files

**Spec section:** 3.2, 3.3
**Files created:** `lib/db/schema/finance.ts`, `lib/db/schema/sync.ts`, `lib/db/schema/index.ts`
**Files modified:** none
**Done when:** TypeScript passes. All finance tables + sync tables defined.
**Depends on:** Task 01

### Prompt

Create Drizzle ORM schema for SQLite under `lib/db/schema/`.

**`lib/db/schema/finance.ts`**

Read `convex/schema.ts` for the `finance_transactions`, `finance_accounts`, and `finance_categories` table definitions. Also read `convex/finance/validators.ts` for `goalAllocationsValidator` and `financePillarValidator`.

Create these tables matching the Convex schema exactly:

- `financeAccounts` — all fields from `finance_accounts` in `convex/schema.ts`, plus `syncedAt: integer('synced_at')` and `convexId: text('convex_id')`
- `financeTransactions` — all fields from `finance_transactions`, plus `syncedAt` and `convexId`
- `financeCategories` — all fields from `finance_categories`, plus `syncedAt` and `convexId`
- `financeAccountBalances` — denormalized: `accountId: text('account_id').primaryKey()`, `movement: real('movement').notNull().default(0)`, `updatedAt: integer('updated_at').notNull()`
- `financeMonthlySummaries` — denormalized: `id: text('id').primaryKey()`, `userId: text('user_id').notNull()`, `monthKey: text('month_key').notNull()`, `income: real('income').notNull().default(0)`, `expense: real('expense').notNull().default(0)`, `creditExpense: real('credit_expense').notNull().default(0)`, `netBalance: real('net_balance').notNull().default(0)`, `updatedAt: integer('updated_at').notNull()`
- `financeStores` (basic: id, userId, name, isDeleted, createdAt, updatedAt, syncedAt, convexId)
- `financeLoans` (basic fields — defer full implementation to Phase 2)
- `financeRecurring` (basic fields — defer full implementation to Phase 2)

Use `sqliteTable` from `drizzle-orm/sqlite-core`.
Use `integer('col', { mode: 'boolean' })` for booleans.
Use `text('col', { mode: 'json' })` for JSON arrays/objects.

**`lib/db/schema/sync.ts`**

- `syncQueue` — `id`, `clientId`, `operation` (text), `tableName`, `recordId`, `payload` (json mode), `clientTimestamp`, `serverTimestamp`, `status` (text, default 'pending'), `retryCount`, `lastError`, `createdAt`
- `syncMeta` — `key` (text, primaryKey), `value` (text)

**`lib/db/schema/index.ts`**

```typescript
export * from './finance'
export * from './sync'
```
