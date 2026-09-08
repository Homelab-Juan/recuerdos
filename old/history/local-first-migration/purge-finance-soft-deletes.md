# Purge Finance Soft-Deletes — Full Removal Plan

## Summary

Remove `deletedAt` / `isDeleted` fields from all 10 finance tables in Convex schema and Drizzle (local SQLite), and strip all related code (filters, guards, soft-delete mutations, indexes, trigger logic, sync handling, and tests).

The Convex DB is empty — no data migration is needed. Schema changes can be pushed directly via `npx convex dev` auto-sync.

---

## Phase 0 — Schema migration files already staged

The `convex/schema.ts` changes are already in the git working tree (see `git diff`): `isDeleted` and `isActive` fields were made `v.optional()` across 9 finance tables, and `deletedAt` was removed from `finance_transactions`. These are the prerequisite changes that allow Convex to accept docs without these fields going forward.

The temporary debug purge files (`_debugPurgeSoftDeletes.ts`, `_debugPurgeAllFinance.ts`) are also already present in the working tree and can be cleaned up after the schema changes settle.

Since the DB has no data, no cleanup mutation run is needed.

---

## Phase 1 — Convex Schema (`convex/schema.ts`)

### 1.1 Remove `deletedAt` from `finance_transactions`

**Location**: Around line 404 in the `finance_transactions` definition.

Remove this line:
```ts
deletedAt: v.optional(v.number()),
```

### 1.2 Remove `isDeleted` from the 9 other tables

Remove `isDeleted: v.boolean()` from each of these table definitions (search for `isDeleted` in schema.ts). Currently these are `v.optional(v.boolean())` in the dirty working tree — replace the entire field line with nothing.

| Table | Field line to remove |
|-------|---------------------|
| `finance_accounts` | `isDeleted: v.optional(v.boolean()),` |
| `finance_categories` | `isDeleted: v.optional(v.boolean()),` |
| `finance_recurring` | `isDeleted: v.optional(v.boolean()),` |
| `finance_loans` | `isDeleted: v.optional(v.boolean()),` |
| `finance_savings` | `isDeleted: v.optional(v.boolean()),` |
| `finance_stores` | `isDeleted: v.optional(v.boolean()),` |
| `finance_goals` | `isDeleted: v.optional(v.boolean()),` |
| `finance_budgets` | `isDeleted: v.optional(v.boolean()),` |
| `finance_budget_rules` | `isDeleted: v.optional(v.boolean()),` |

Also remove `isActive: v.optional(v.boolean())` from `finance_recurring` and `finance_goals` — they were made optional in the staged changes but are part of the same purge so they should be removed entirely (or kept as required `v.boolean()` if the field stays — check actual usage).

### 1.3 Remove or rename indexes

Replace all `by_userId_isDeleted` indexes with plain `by_userId` indexes (userId only), and `by_accountId_isDeleted` with `by_accountId`. Specific changes:

| Table | Old index definition | New definition |
|-------|--------------------|----------------|
| `finance_accounts` | `.index("by_userId_isDeleted", ["userId", "isDeleted"])` | `.index("by_userId", ["userId"])` |
| `finance_categories` | `.index("by_userId_isDeleted", ["userId", "isDeleted"])` | `.index("by_userId", ["userId"])` |
| `finance_recurring` | `.index("by_userId_isDeleted", ["userId", "isDeleted"])` | `.index("by_userId", ["userId"])` |
| `finance_recurring` | `.index("by_accountId_isDeleted", ["accountId", "isDeleted"])` | `.index("by_accountId", ["accountId"])` |
| `finance_loans` | `.index("by_userId_isDeleted", ["userId", "isDeleted"])` | `.index("by_userId", ["userId"])` |
| `finance_loans` | `.index("by_accountId_isDeleted", ["accountId", "isDeleted"])` | `.index("by_accountId", ["accountId"])` |
| `finance_savings` | `.index("by_userId_isDeleted", ["userId", "isDeleted"])` | `.index("by_userId", ["userId"])` |
| `finance_stores` | `.index("by_userId_isDeleted", ["userId", "isDeleted"])` | `.index("by_userId", ["userId"])` |

---

## Phase 2 — Drizzle Schema (`lib/db/schema/finance.ts`)

### 2.1 Remove columns from each table

| Table | Column to remove |
|-------|-----------------|
| `financeAccounts` | `isDeleted: integer("is_deleted", { mode: "boolean" }).notNull()` |
| `financeTransactions` | `deletedAt: integer("deleted_at")` |
| `financeCategories` | `isDeleted: integer("is_deleted", { mode: "boolean" }).notNull()` |
| `financeStores` | `isDeleted: integer("is_deleted", { mode: "boolean" }).notNull()` |
| `financeLoans` | `isDeleted: integer("is_deleted", { mode: "boolean" }).notNull()` |
| `financeRecurring` | `isDeleted: integer("is_deleted", { mode: "boolean" }).notNull()` |
| `financeBudgets` | `isDeleted: integer("is_deleted", { mode: "boolean" }).notNull()` |
| `financeBudgetRules` | `isDeleted: integer("is_deleted", { mode: "boolean" }).notNull()` |
| `financeGoals` | `isDeleted: integer("is_deleted", { mode: "boolean" }).notNull()` |
| `financeSavings` | `isDeleted: integer("is_deleted", { mode: "boolean" }).notNull()` |

After edits, regenerate migration:

```bash
npx drizzle-kit generate --config lib/db/drizzle.config.ts
node -e "
  const fs = require('fs'), path = require('path'), d = './lib/db/migrations';
  const j = JSON.parse(fs.readFileSync(path.join(d, 'meta/_journal.json'), 'utf-8'));
  const m = {};
  for (const e of j.entries) m['m'+String(e.idx).padStart(4,'0')] = fs.readFileSync(path.join(d, e.tag+'.sql'), 'utf-8');
  fs.writeFileSync(path.join(d, 'index.ts'),
    'const journal = '+JSON.stringify(j)+';\nconst migrations = '+JSON.stringify(m)+';\nconst migrationConfig = {journal,migrations};\nexport default migrationConfig;\n');
"
```

---

## Phase 3 — Convex Backend Code

### 3.1 `convex/finance/transactionHelpers.ts`

- **`coerceTransactionFromDoc`** (~line 454): Remove the `deletedAt` field from the returned object (it was only used for filtering)
- **`loadExpandedLinesForAccounts`** (line 672): Remove `|| row.deletedAt` from the continuation condition. The line becomes:
  ```ts
  if (!row || isDraftSplit(row)) continue;
  ```
- **`isBudgetedTransaction`** (line 93-100): Remove the `if (tx.deletedAt !== undefined) return false;` check (line 96). Keep only the `excludeFromBudget`, `transfer`, and `initial_balance` checks.
- **`loadAccessibleExpandedLinesInRange`** (around line 699): Remove the line that passes `deletedAt` through.

### 3.2 `convex/finance/dashboard.ts`

- **`loadFullMonthTransactions`** (line 608): Remove `.filter((d) => !d.deletedAt)`. Keep the `isDraftSplit` filter.
  ```ts
  return batches.flat().filter((d) => !isDraftSplit(d));
  ```
- **`hasAnyTransactions`** (line 1091): Change the `deletedAt` check to a simple existence check. The query already only gets non-deleted records, but since `deletedAt` no longer exists, just check:
  ```ts
  if (ownPersonal.length > 0) return true;
  ```
- Any other references to `.deletedAt` or `deletedAt` in this file — grep and remove.

### 3.3 `convex/finance/summaryTrigger.ts`

- **`txContributions`** (line 43): Remove `|| tx.deletedAt` from the early return. The line becomes:
  ```ts
  if (!tx) return zero;
  ```

### 3.4 `convex/finance/functions.ts` (trigger)

- **Trigger handler** (lines 34-39): Remove the `!oldDoc.deletedAt` / `!newDoc.deletedAt` guards. The before/after computation simplifies to:
  ```ts
  const before = oldDoc
    ? movementForAccount(oldDoc.amount, oldDoc.kind, accountId, oldDoc.accountId, oldDoc.toAccountId)
    : 0;
  const after = newDoc
    ? movementForAccount(newDoc.amount, newDoc.kind, accountId, newDoc.accountId, newDoc.toAccountId)
    : 0;
  ```

### 3.5 `convex/finance/accounts.ts`

- **`getFinanceAccounts`**: Remove the `!a.isDeleted` filter (the one filtering null accounts). Change:
  ```ts
  return dedupeById([...ownedRows, ...sharedAccounts.filter((a): a is Doc<"finance_accounts"> => a !== null)]);
  ```
- **`getOwnedAccounts`**: Change the index from `by_userId_isDeleted` to `by_userId`:
  ```ts
  .withIndex("by_userId", (q) => q.eq("userId", userId))
  ```
- **`listAccounts`**: Remove the `archived` handling that sets `isDeleted`. The `updateAccount` mutation should just not handle archiving through isDeleted (or keep a separate `archived` field if needed — check if the form has an archive toggle).
- **`updateAccount`**: Remove `args.archived` parameter and the `isDeleted: args.archived ?? false ? true : account.isDeleted` line (~line 342). If the frontend still has an archive toggle, decide: either remove it or use a separate field. Given this is purge, remove the archive feature entirely from mutation args.
- **`deleteAccount`**: Change from soft-delete (setting `isDeleted: true`) to hard cascade delete:
  - Remove the `isDeleted: true` patch
  - Instead, delete all related transactions, splits, billing cycles, balance ledger, then the account itself
  ```ts
  // Delete all transactions for this account
  const transactions = await ctx.db
    .query("finance_transactions")
    .withIndex("by_user_account_time", (q) => q.eq("userId", account.userId).eq("accountId", args.accountId))
    .collect();
  for (const tx of transactions) {
    const splits = await ctx.db.query("finance_split_items")
      .withIndex("by_transaction", (q) => q.eq("transactionId", tx._id))
      .collect();
    for (const s of splits) await ctx.db.delete("finance_split_items", s._id);
    await ctx.db.delete("finance_transactions", tx._id);
  }
  // Delete billing cycles
  const cycles = await ctx.db.query("finance_billing_cycles")
    .withIndex("by_account", (q) => q.eq("accountId", args.accountId))
    .collect();
  for (const c of cycles) await ctx.db.delete("finance_billing_cycles", c._id);
  // Delete balance
  const bal = await ctx.db.query("finance_account_balances")
    .withIndex("by_account", (q) => q.eq("accountId", args.accountId))
    .unique();
  if (bal) await ctx.db.delete("finance_account_balances", bal._id);
  // Delete account
  await ctx.db.delete("finance_accounts", args.accountId);
  ```

### 3.6 `convex/finance/categories.ts`

- **`listCategories`**: Change `by_userId_isDeleted` → `by_userId`
- **`getCategories` / `getFinanceCategories`**: Same index change, remove `.filter((c) => !c.isDeleted)`
- **`softDeleteCategory`**: Rename to `deleteCategory`, change to `ctx.db.delete()`
- **`restoreCategory`**: Remove (no longer needed)
- **`ensureCategory` / `requireOwnedCategory`**: Remove the `!category.isDeleted` check

### 3.7 `convex/finance/stores.ts`

- Same pattern: index rename, remove `isDeleted` filters, hard delete instead of soft delete

### 3.8 `convex/finance/loans.ts`

- Same pattern: index rename, remove `isDeleted` filters, cascade delete related rate periods + amortization events, clean up loanId on transactions

### 3.9 `convex/finance/recurring.ts`

- Same pattern: index rename, remove `isDeleted` filters, nullify `recurringId` on transactions

### 3.10 `convex/finance/savings.ts`

- Same pattern

### 3.11 `convex/finance/goals.ts` + `convex/finance/financeGoals.ts`

- Remove `isDeleted` filters

### 3.12 `convex/finance/budgets.ts`

- **`archiveBudget`**: Change to hard `ctx.db.delete()`. Detach rules (null budgetId) first.
- Remove any `isDeleted` checks.

### 3.13 `convex/finance/budgetRules.ts`

- **`archiveBudgetRule`**: Change to hard `ctx.db.delete()`.
- **`archiveBudgetRuleFromMonth`**: Same.
- Remove any `isDeleted` checks.

### 3.14 `convex/finance/updateTransaction.ts`

- **`softDeleteTransaction`**: Rename to `deleteTransaction`. Change from `ctx.db.patch(tx._id, { deletedAt: now, updatedAt: now })` to `ctx.db.delete("finance_transactions", tx._id)`. Remove the `initial_balance` cannot-delete error.
- Remove the `deletedAt` reference in the `initial_balance` delete guard (line 236).

### 3.15 `convex/finance/splits.ts`

- Remove the `parent.kind === "initial_balance"` delete guard (line 378-380). With hard deletes, initial_balance is deletable like any other tx.

### 3.16 `convex/finance/grants.ts` / `convex/finance/access.ts`

- Remove any `isDeleted` checks in grant/access logic.

### 3.17 `convex/finance/transactionEnhancements.ts`

- Remove any `deletedAt` references.

### 3.18 `convex/finance/visibilityLoader.ts`

- Remove `isDeleted` filters.

### 3.19 `convex/finance/listTransactions.ts`

- In `paginatedListTransactions` (line 185): Remove `.filter((row) => !row.deletedAt)`. Since `deletedAt` field is gone, there's nothing to filter.

### 3.20 `convex/finance/transactions.ts` (barrel)

- Update `softDeleteTransaction` export to `deleteTransaction`. Check the barrel at `convex/finance/transactions.ts` (~line 2) and update accordingly.

### 3.21 `convex/finance/sharedAccess.ts`

- Remove any `isDeleted` filters.

### 3.22 `convex/finance/cycleAccumulation.ts`

- Remove `deletedAt` references.

### 3.23 `convex/authHelpers.ts`

- If `requireOwnedCategory` or similar helpers check `isDeleted`, remove those checks.

### 3.24 `convex/shared/` helpers

- Check if any shared helpers reference `isDeleted` or `deletedAt` and clean them.

### 3.25 `convex/sync/index.ts` — `applyChanges`

- Remove the `deletedAt` handling in the `finance_transactions` case. For delete operations, just delete the doc directly:
  ```ts
  await ctx.db.delete("finance_transactions", recordId as Id<"finance_transactions">);
  ```
- Same for `finance_accounts` and other tables — no more soft-delete patches.

### 3.26 `convex/sync/index.ts` — `getChangesSince`

- The sync pull for `finance_transactions` no longer has a `deletedAt` field. Remove any references in the sync logic. The pull still needs to send all current data, but there will be no "soft delete" changes — only hard deletes (which are captured by the `_creationTime > since` cursor, but hard deletes are NOT captured by the current sync since it only scans live docs). This means:
  - ⚠️ **Hard deletes are invisible to pull-based sync** — the Convex pull endpoint only iterates live documents. If you hard-delete a transaction from one client, other clients won't know it was deleted.
  - The old soft-delete mechanism allowed other clients to pick up the `deletedAt` change via `updatedAt` (if it were indexed) or `_creationTime` (but `getChangesSince` only checks `_creationTime`).
  - **Decision needed**: For the sync layer, when you hard-delete a finance doc, you need a "tombstone" mechanism — either push the delete action to other clients, or accept that deleted docs may persist locally until a full re-sync.
  - Simplest approach for now: just remove the soft-delete handling in `applyChanges` and `applyPulledRecords`. The `applyChanges` for delete operations will do `ctx.db.delete(...)` directly. Other clients will not see the delete immediately (they'll have stale data until a reinstall or a future full-sync mechanism). This is acceptable for a local-first app where each client manages its own data lifecycle.

---

## Phase 4 — Local SQLite Repositories

### 4.1 `lib/repositories/finance/transactionRepository.ts`

- **`list`**: Remove `isNull(financeTransactions.deletedAt)` from conditions. The conditions array starts with only `[eq(financeTransactions.userId, userId)]`.
- **`listPage`**: Remove `isNull(financeTransactions.deletedAt)` from the `where` clause.
- **`attachRunningBalances`**: Remove `isNull(financeTransactions.deletedAt)` from the newer rows query.
- **`softDelete`**: Rename to `delete`, change from setting `deletedAt` to actually calling `db.delete()`.
- Update exports.

### 4.2 `lib/repositories/finance/accountRepository.ts`

- **`list`**: Remove `isDeleted` from the `where` clause.
- **`softDelete`**: Rename to `delete`, cascade delete transactions, balances, cycles, then `db.delete()` the account.
- Update exports.

### 4.3 `lib/repositories/finance/triggers.ts`

- **`computeAccountMovementsDelta`** (line 97): Remove `tx.deletedAt || ` from the check.
- **`computeCategoryTotalsDelta`** (line 86): Remove `tx.deletedAt || ` from the check.
- **`computeLoanPaymentsDelta`** (line 122): Remove `tx.deletedAt || ` from the check.
- **`computeSavingContributionsDelta`** (line 138): Remove `tx.deletedAt || ` from the check.
- **`computeRecurringTransactionsDelta`** (line 155): Remove `tx.deletedAt || ` from the check.
- **`rebuildFinanceAccountBalances`** (line 365-385): Remove the `.where(eq(financeTransactions.deletedAt, null as unknown as number))` filter. Now all transactions in the table are active, so just scan all of them.
- **`updateAccountBalance`** (lines 44-67): Remove the `previousTransaction.deletedAt` edge case logic (the restore-bug case). The function simplifies to just insert/update/delete deltas since there's no soft-delete toggle.

### 4.4 Other repo files in `lib/repositories/finance/`

- **`categoryRepository.ts`**: Same pattern — remove `isDeleted` filters, rename `softDelete` → `delete`
- **`storeRepository.ts`**: Same
- **`loanRepository.ts`**: Same
- **`recurringRepository.ts`**: Same
- **`savingsRepository.ts`**: Same
- **`goalsRepository.ts`**: Same
- **`budgetRepository.ts`**: Same
- **`budgetRuleRepository.ts`**: Same

### 4.5 `lib/repositories/finance/dashboardRepository.ts`

- Remove any `isNull(deletedAt)` or `deletedAt` filters from all queries.

### 4.6 `lib/repositories/finance/budgetEngine.ts`

- **`isBudgetedTransaction`**: Remove the `deletedAt` check.
- Update any index references from `by_userId_isDeleted` to `by_userId`.

---

## Phase 5 — Sync Layer

### 5.1 `lib/sync/SyncEngine.ts`

- **`applyPulledRecords`**: Remove the special handling for `deletedAt` during upsert. The payload from Convex no longer has `deletedAt` field, so no special treatment needed on insert/update.
- Post-pull `rebuildFinanceAccountBalances` call stays the same but now scans all transactions (since the SQL filter was removed in Phase 4.3).

### 5.2 `lib/sync/tableMap.ts`

- No changes needed (the table definitions remain the same, just the `deletedAt`/`isDeleted` fields are gone from the Drizzle schemas).

---

## Phase 6 — Frontend Code

### 6.1 `domains/finance/components/transactions/FinanceTransactionEditorModal.tsx`

- Remove the `showDelete = form.kind !== 'initial_balance'` guard (line 227). With hard deletes, all txs are deletable.
- Remove any other `initial_balance` delete guard references in this file.

### 6.2 `domains/finance/hooks/useTransactionForm.ts`

- Remove the `initial_balance` delete guard block (around line 366) that handles the localized `validation_initial_balance_delete` error.

### 6.3 `domains/finance/hooks/useAccountForm.ts`

- Remove the `handleDelete` function's reliance on `isDeleted`. With hard deletes, `accountRepository.delete()` just removes the record.

### 6.4 Other frontend files

- Search for any `isDeleted` or `deletedAt` references in `domains/finance/` and `shared/` and remove them. Likely candidates:
  - `domains/finance/components/forms/AccountFormModal.tsx` (archive/delete toggle)
  - `domains/finance/screens/AccountsScreen.tsx` (delete handling)
  - `domains/finance/screens/CategoriesScreen.tsx`
  - `domains/finance/screens/StoresScreen.tsx`

---

## Phase 7 — Tests

### 7.1 Convex integration tests (`convex/tests/`)

Search for all tests that seed or assert on `isDeleted` or `deletedAt`. Likely files:

- `convex/tests/finance.dashboardQueries.test.ts` — may have deleted transaction tests
- `convex/tests/finance.loans.test.ts` — may test loan deletion
- `convex/tests/crossOwnership.test.ts` — may test access on deleted accounts
- `convex/tests/finance.cycleClose.test.ts` — may test deleted txs in cycles

For each:
- Remove test cases that specifically test soft-delete behavior
- Update seed data to remove `isDeleted: true` / `deletedAt` fields
- Update assertions that check for soft-delete behavior

### 7.2 Frontend contract tests (`domains/finance/*/`)

- Test files that check file content (contract tests) may reference `isDeleted` or `deletedAt` in expected source strings:
  - `domains/finance/hooks/financeSharing.test.ts`
  - `domains/finance/context/financeScope.test.ts`

Update or remove those assertions.

### 7.3 Local repo tests

- Any `.test.ts` files in `lib/repositories/finance/` that reference soft-delete behavior.

---

## Phase 8 — i18n

### 8.1 `i18n/es.ts` and `i18n/en.ts`

- Remove `validation_initial_balance_delete` key (or repurpose it if the string is used elsewhere).
- Remove any other keys that reference soft-delete behavior.

---

## Execution Order

Each phase must be completed before moving to the next, because later phases depend on the schema/API changes from earlier ones:

1. **Phase 1** (Convex schema) — `npx convex dev` auto-sync pushes the change
2. **Phase 2** (Drizzle schema) — needs `npx drizzle-kit generate` after Phase 1
3. **Phase 3** (Convex backend) — can be done alongside Phase 4, needs `npx convex codegen` after
4. **Phase 4** (Local repos) — can be done alongside Phase 3
5. **Phase 5** (Sync layer)
6. **Phase 6** (Frontend)
7. **Phase 7** (Tests)
8. **Phase 8** (i18n)

After all changes, run:
```bash
npx tsc --noEmit
npm run lint
npm run test
npm run check-domains
```

After approval, clean up temp debug files:
```bash
rm convex/finance/_debugPurgeSoftDeletes.ts convex/finance/_debugPurgeAllFinance.ts
npx convex codegen
```
