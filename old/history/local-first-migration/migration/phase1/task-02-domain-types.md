## Task 02 — Create domain types

**Spec section:** 2.1, 2.2
**Files created:** `lib/types/branded.ts`, `lib/types/finance.ts`, `lib/types/index.ts`
**Files modified:** none
**Done when:** `npx tsc --noEmit` passes. No imports from `convex/` in `lib/types/`.
**Depends on:** Task 01

### Prompt

Create the following files under `lib/types/`. These are the canonical domain types. **No file in `lib/types/` may import from `convex/`** — enforced by rule, not tooling.

#### `lib/types/branded.ts`

```typescript
export type Brand<T, B extends string> = T & { readonly __brand: B }

export type AccountId    = Brand<string, 'AccountId'>
export type CategoryId   = Brand<string, 'CategoryId'>
export type TransactionId = Brand<string, 'TransactionId'>
export type LoanId       = Brand<string, 'LoanId'>
export type RecurringId  = Brand<string, 'RecurringId'>
export type StoreId      = Brand<string, 'StoreId'>
export type BudgetId     = Brand<string, 'BudgetId'>
export type GoalId       = Brand<string, 'GoalId'>
export type SavingId     = Brand<string, 'SavingId'>
export type UserId       = Brand<string, 'UserId'>
export type TrackerId    = Brand<string, 'TrackerId'>
export type RoutineId    = Brand<string, 'RoutineId'>
export type ExerciseId   = Brand<string, 'ExerciseId'>
```

#### `lib/types/finance.ts`

Mirror the Convex schema fields for `finance_transactions`, `finance_accounts`, `finance_categories` exactly. Replace `Id<"table">` with branded types. Replace `v.union(...)` with TypeScript union types.

Read `convex/schema.ts` for the exact field names, types, and optionality. Also read `convex/finance/accounts.ts` lines 70-84 for the `FinanceAccountData` type. Read `convex/finance/categories.ts` lines 291-301 for the `listCategories` return shape to define `CategoryRow`.

Define these types:

- `TransactionKind` (union literal: `'income' | 'expense' | 'transfer' | 'initial_balance'`)
- `AccountType` (union literal: `'checking' | 'savings' | 'investment' | 'credit'`)
- `Transaction` — all fields from `convex/schema.ts` `finance_transactions` table
- `Account` — all fields from `convex/schema.ts` `finance_accounts` table
- `Category` — all fields from `convex/schema.ts` `finance_categories` table
- `GoalAllocation` — shape from the schema's `goalAllocationsValidator`

Additionally, define **query result types** that match what the Convex queries currently return:

- `AccountRow`: `{ id: AccountId; name: string; type: AccountType; currency: string; initialBalance: number; currentBalance: number; parentAccountId?: AccountId; creditLimit?: number; paymentDay?: number; resetDay?: number; installmentMonths?: number; interestRate?: number; closingTime?: string; timezone?: string }`
- `TransactionRow`: matches the `TransactionListRow` shape from `convex/finance/listTransactions.ts` lines 32-58 (with `Id<"table">` replaced by branded types)
- `CategoryRow`: `{ id: CategoryId; name: string; parentIds?: CategoryId[]; color?: string; icon?: string; userId: UserId; isLeaf: boolean }`

#### `lib/types/index.ts`

Barrel that re-exports everything from `branded.ts` and `finance.ts`.
