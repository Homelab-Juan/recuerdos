# Purge Finance Soft-Deletes — Phased Plan

## Summary

Remove `deletedAt` / `isDeleted` fields from all 10 finance tables in Convex schema and Drizzle (local SQLite), and strip all related code (filters, guards, soft-delete mutations, indexes, trigger logic, sync handling, and tests).

The Convex DB is empty — no data migration is needed. Schema changes can be pushed directly via `npx convex dev` auto-sync.

---

## Execution Order

Each phase must be completed before moving to the next, because later phases depend on the schema/API changes from earlier ones.

| # | Phase | Dependencies |
|---|-------|-------------|
| 1 | Convex Schema (`convex/schema.ts`) | None |
| 2 | Drizzle Schema (`lib/db/schema/finance.ts`) | Phase 1 |
| 3 | Convex Backend Code (~26 files) | Phase 1 |
| 4 | Local SQLite Repositories (`lib/repositories/finance/`) | Phase 2 |
| 5 | Sync Layer (`lib/sync/`) | Phases 3 + 4 |
| 6 | Frontend Code (`domains/finance/`) | Phase 3 |
| 7 | Tests | Phases 3–6 |
| 8 | i18n (`i18n/`) | Phase 6 |

---

## Commit Plan (7 commits)

| Commit | Contents |
|--------|----------|
| **1** | Phase 1 (Convex schema) + Phase 2 (Drizzle schema) + Drizzle migration regeneration |
| **2** | Convex backend: accounts, categories, stores, transactions, splits, listTransactions |
| **3** | Convex backend: loans, recurring, savings, goals, budgets, budgetRules, sync (`applyChanges`) |
| **4** | Convex backend: triggers (`functions.ts`), helpers (`transactionHelpers.ts`, `summaryTrigger.ts`), visibilityLoader, transactionEnhancements, grants, access, cycleAccumulation, sharedAccess |
| **5** | Local SQLite repos (all `lib/repositories/finance/` files) + Sync layer (`SyncEngine.ts`) |
| **6** | Frontend (`domains/finance/`) |
| **7** | Tests + i18n cleanup |

---

## Phase 1 — Convex Schema (`convex/schema.ts`)

### 1.1 Remove `deletedAt` from `finance_transactions`

Remove this line from the `finance_transactions` table definition:
```ts
deletedAt: v.optional(v.number()),
```

### 1.2 Remove `isDeleted` from the 9 other tables

Remove `isDeleted: v.optional(v.boolean()),` from each of these table definitions:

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

Also handle `isActive`:
- `finance_recurring`: Remove `isActive: v.optional(v.boolean())` (or restore to required `v.boolean()` — check actual usage first)
- `finance_goals`: Remove `isActive: v.optional(v.boolean())` (same)

### 1.3 Rename indexes

Replace all `by_userId_isDeleted` indexes with plain `by_userId` (userId only), and `by_accountId_isDeleted` with `by_accountId`:

| Table | Old index | New index |
|-------|-----------|-----------|
| `finance_accounts` | `.index("by_userId_isDeleted", ["userId", "isDeleted"])` | `.index("by_userId", ["userId"])` |
| `finance_categories` | `.index("by_userId_isDeleted", ["userId", "isDeleted"])` | `.index("by_userId", ["userId"])` |
| `finance_recurring` | `.index("by_userId_isDeleted", ["userId", "isDeleted"])` | `.index("by_userId", ["userId"])` |
| `finance_recurring` | `.index("by_accountId_isDeleted", ["accountId", "isDeleted"])` | `.index("by_accountId", ["accountId"])` |
| `finance_loans` | `.index("by_userId_isDeleted", ["userId", "isDeleted"])` | `.index("by_userId", ["userId"])` |
| `finance_loans` | `.index("by_accountId_isDeleted", ["accountId", "isDeleted"])` | `.index("by_accountId", ["accountId"])` |
| `finance_savings` | `.index("by_userId_isDeleted", ["userId", "isDeleted"])` | `.index("by_userId", ["userId"])` |
| `finance_stores` | `.index("by_userId_isDeleted", ["userId", "isDeleted"])` | `.index("by_userId", ["userId"])` |

**After:** Run `npx convex codegen` to regenerate types. `npx convex dev` auto-syncs the schema.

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

### 2.2 Regenerate migration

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

- **`coerceTransactionFromDoc`**: Remove the `deletedAt` field from the returned object
- **`loadExpandedLinesForAccounts`** (line 672): Remove `|| row.deletedAt` from continuation condition:
  ```ts
  if (!row || isDraftSplit(row)) continue;
  ```
- **`isBudgetedTransaction`** (lines 93-100): Remove `if (tx.deletedAt !== undefined) return false;`
- **`loadAccessibleExpandedLinesInRange`** (line 699): Remove the line that passes `deletedAt` through

### 3.2 `convex/finance/dashboard.ts`

- **`loadFullMonthTransactions`** (line 608): Change `.filter((d) => !d.deletedAt)` to just the draft split filter:
  ```ts
  return batches.flat().filter((d) => !isDraftSplit(d));
  ```
- **`hasAnyTransactions`** (line 1091): Remove `deletedAt` check, use simple existence check
- Any other `.deletedAt` references

### 3.3 `convex/finance/summaryTrigger.ts`

- **`txContributions`** (line 43): Remove `|| tx.deletedAt` from early return:
  ```ts
  if (!tx) return zero;
  ```

### 3.4 `convex/finance/functions.ts` (trigger)

- **Trigger handler** (lines 34-39): Remove `!oldDoc.deletedAt` / `!newDoc.deletedAt` guards:
  ```ts
  const before = oldDoc
    ? movementForAccount(oldDoc.amount, oldDoc.kind, accountId, oldDoc.accountId, oldDoc.toAccountId)
    : 0;
  const after = newDoc
    ? movementForAccount(newDoc.amount, newDoc.kind, accountId, newDoc.accountId, newDoc.toAccountId)
    : 0;
  ```

### 3.5 `convex/finance/accounts.ts`

- **`getFinanceAccounts`**: Remove `!a.isDeleted` filter
- **`getOwnedAccounts`**: Change index from `by_userId_isDeleted` to `by_userId`
- **`listAccounts`**: Remove `archived`/`isDeleted` handling
- **`updateAccount`**: Remove `args.archived` parameter and the `isDeleted: args.archived ?? false ? true : account.isDeleted` line
- **`deleteAccount`**: Change from soft-delete to hard cascade delete (transactions, splits, billing cycles, balance ledger, then account)

### 3.6 `convex/finance/categories.ts`

- **`listCategories`**: Change `by_userId_isDeleted` → `by_userId`
- **`getCategories` / `getFinanceCategories`**: Same index change, remove `.filter((c) => !c.isDeleted)`
- **`softDeleteCategory`**: Rename to `deleteCategory`, change to `ctx.db.delete()`
- **`restoreCategory`**: Remove entirely
- **`ensureCategory` / `requireOwnedCategory`**: Remove `!category.isDeleted` check

### 3.7 `convex/finance/stores.ts`

- Index rename, remove `isDeleted` filters, hard delete instead of soft delete

### 3.8 `convex/finance/loans.ts`

- Index rename, remove `isDeleted` filters, cascade delete rate periods + amortization events, clean up `loanId` on transactions

### 3.9 `convex/finance/recurring.ts`

- Index rename, remove `isDeleted` filters, nullify `recurringId` on transactions

### 3.10 `convex/finance/savings.ts`

- Index rename, remove `isDeleted` filters

### 3.11 `convex/finance/goals.ts` + `convex/finance/financeGoals.ts`

- Remove `isDeleted` filters

### 3.12 `convex/finance/budgets.ts`

- **`archiveBudget`**: Change to hard `ctx.db.delete()`. Detach rules (null `budgetId`) first
- Remove `isDeleted` checks

### 3.13 `convex/finance/budgetRules.ts`

- **`archiveBudgetRule`**: Change to hard `ctx.db.delete()`
- **`archiveBudgetRuleFromMonth`**: Same
- Remove `isDeleted` checks

### 3.14 `convex/finance/updateTransaction.ts`

- **`softDeleteTransaction`**: Rename to `deleteTransaction`. Change from `ctx.db.patch(tx._id, { deletedAt: now, updatedAt: now })` to `ctx.db.delete("finance_transactions", tx._id)`. Remove the `initial_balance` cannot-delete error.

### 3.15 `convex/finance/splits.ts`

- Remove the `parent.kind === "initial_balance"` delete guard

### 3.16 `convex/finance/grants.ts` / `convex/finance/access.ts`

- Remove `isDeleted` checks

### 3.17 `convex/finance/transactionEnhancements.ts`

- Remove `deletedAt` references

### 3.18 `convex/finance/visibilityLoader.ts`

- Remove `isDeleted` filters

### 3.19 `convex/finance/listTransactions.ts`

- In `paginatedListTransactions`: Remove `.filter((row) => !row.deletedAt)`

### 3.20 `convex/finance/transactions.ts` (barrel)

- Update `softDeleteTransaction` export to `deleteTransaction`

### 3.21 `convex/finance/sharedAccess.ts`

- Remove `isDeleted` filters

### 3.22 `convex/finance/cycleAccumulation.ts`

- Remove `deletedAt` references

### 3.23 `convex/authHelpers.ts`

- If `requireOwnedCategory` or similar helpers check `isDeleted`, remove those checks

### 3.24 `convex/shared/` helpers

- Check and clean any `isDeleted` / `deletedAt` references

### 3.25 `convex/sync/index.ts` — `applyChanges`

- **`finance_transactions`**: For delete operations, use `ctx.db.delete()` directly instead of setting `deletedAt`
- Same for all other tables
- Remove `deletedAt` handling from the `finance_transactions` case in the create/update path

### 3.26 `convex/sync/index.ts` — `getChangesSince`

- Remove `deletedAt` references in sync logic

---

## Phase 4 — Local SQLite Repositories

### 4.1 `lib/repositories/finance/transactionRepository.ts`

- **`list`**: Remove `isNull(financeTransactions.deletedAt)` from conditions
- **`listPage`**: Remove `isNull(financeTransactions.deletedAt)` from `where` clause
- **`attachRunningBalances`**: Remove `isNull(financeTransactions.deletedAt)` from newer rows query
- **`softDelete`**: Rename to `delete`, change to `db.delete()`
- Update exports

### 4.2 `lib/repositories/finance/accountRepository.ts`

- **`list`**: Remove `isDeleted` from `where` clause
- **`softDelete`**: Rename to `delete`, cascade delete transactions, balances, cycles, then `db.delete()`

### 4.3 `lib/repositories/finance/triggers.ts`

- **`computeAccountMovementsDelta`**: Remove `tx.deletedAt || ` check
- **`computeCategoryTotalsDelta`**: Remove `tx.deletedAt || ` check
- **`computeLoanPaymentsDelta`**: Remove `tx.deletedAt || ` check
- **`computeSavingContributionsDelta`**: Remove `tx.deletedAt || ` check
- **`computeRecurringTransactionsDelta`**: Remove `tx.deletedAt || ` check
- **`rebuildFinanceAccountBalances`**: Remove `.where(eq(financeTransactions.deletedAt, null))` filter
- **`updateAccountBalance`**: Remove `previousTransaction.deletedAt` edge case logic

### 4.4 Other repo files

Apply the same pattern to:
- `categoryRepository.ts`
- `storeRepository.ts`
- `loanRepository.ts`
- `recurringRepository.ts`
- `savingsRepository.ts`
- `goalsRepository.ts`
- `budgetRepository.ts`
- `budgetRuleRepository.ts`

### 4.5 `lib/repositories/finance/dashboardRepository.ts`

- Remove `isNull(deletedAt)` / `deletedAt` filters

### 4.6 `lib/repositories/finance/budgetEngine.ts`

- **`isBudgetedTransaction`**: Remove `deletedAt` check
- Update index references from `by_userId_isDeleted` to `by_userId`

---

## Phase 5 — Sync Layer

### 5.1 `lib/sync/SyncEngine.ts`

- **`applyPulledRecords`**: Remove special `deletedAt` handling during upsert

### 5.2 `lib/sync/tableMap.ts`

- No changes needed (table definitions remain, just fields are gone)

---

## Phase 6 — Frontend Code

### 6.1 `domains/finance/components/transactions/FinanceTransactionEditorModal.tsx`

- Remove `showDelete = form.kind !== 'initial_balance'` guard
- Remove other `initial_balance` delete guard references

### 6.2 `domains/finance/hooks/useTransactionForm.ts`

- Remove `initial_balance` delete guard block (localized `validation_initial_balance_delete` error)

### 6.3 `domains/finance/hooks/useAccountForm.ts`

- Remove `handleDelete` reliance on `isDeleted`

### 6.4 Other frontend files

Search for `isDeleted` / `deletedAt` in `domains/finance/` and `shared/`. Likely candidates:
- `domains/finance/components/forms/AccountFormModal.tsx`
- `domains/finance/screens/AccountsScreen.tsx`
- `domains/finance/screens/CategoriesScreen.tsx`
- `domains/finance/screens/StoresScreen.tsx`

---

## Phase 7 — Tests

### 7.1 Convex integration tests (`convex/tests/`)

Search for tests that seed or assert on `isDeleted` / `deletedAt`:
- `convex/tests/finance.dashboardQueries.test.ts`
- `convex/tests/finance.loans.test.ts`
- `convex/tests/crossOwnership.test.ts`
- `convex/tests/finance.cycleClose.test.ts`
- And others

For each:
- Remove test cases that specifically test soft-delete behavior
- Update seed data to remove `isDeleted: true` / `deletedAt` fields
- Update assertions

### 7.2 Frontend contract tests (`domains/finance/*/`)

- `domains/finance/hooks/financeSharing.test.ts`
- `domains/finance/context/financeScope.test.ts`

Update or remove assertions referencing `isDeleted` / `deletedAt`.

### 7.3 Local repo tests

- Any `.test.ts` files in `lib/repositories/finance/`

---

## Phase 8 — i18n

### 8.1 `i18n/es.ts` and `i18n/en.ts`

- Remove `validation_initial_balance_delete` key
- Remove any other keys referencing soft-delete behavior

---

## Validation

After all phases, run:

```bash
npx convex codegen
npx tsc --noEmit
npm run test
npm run lint
npm run check-domains
```

## Cleanup

After approval, remove temp debug files:

```bash
rm convex/finance/_debugPurgeSoftDeletes.ts convex/finance/_debugPurgeAllFinance.ts
npx convex codegen
```

---

## ⚠️ Key Decisions & Notes

1. **Hard deletes don't sync to other clients** — Since Convex pull sync only scans live docs, hard-deleting a finance doc on one client won't propagate to others. Acceptable for local-first: each client manages its own data lifecycle.

2. **`isActive` on `finance_recurring` / `finance_goals`** — These were made `v.optional()` in the staged schema changes. Usage check needed: if they're still used as a feature toggle (not a soft-delete), they should be restored as required `v.boolean()`. If they're truly part of the soft-delete mechanism, remove entirely.

3. **`listAccounts` "archive" toggle** — The frontend may have an archive/delete toggle for accounts. With soft-deletes gone, this UX needs a decision: keep as a separate `archived` boolean field, or remove entirely.
