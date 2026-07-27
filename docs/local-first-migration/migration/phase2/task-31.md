# Task 31 — Account form: `useAccountForm` → local repos

## Hook

- `useAccountForm` (`domains/finance/hooks/useAccountForm.ts` — 374 lines)

## Current Convex mutations

- `api["finance/accounts"].createAccount`
- `api["finance/accounts"].updateAccount`
- `api["finance/accounts"].deleteAccount`

## Convex backend

- `convex/finance/accounts.ts` — 403 lines
  - `createAccount`: validates paymentDay/resetDay, opens billing cycle,
    creates initial balance transaction
  - `updateAccount`: updates fields
  - `deleteAccount`: validates no pending state, deletes associated billing
    cycles

## Drizzle tables available

- `finance_accounts` — exists
- `finance_account_balances` — exists
- `finance_billing_cycles` — **MISSING** (needed for createAccount logic)

## Plan

1. **Replace mutation calls** with local `accountRepository.create/update/
   softDelete` calls
2. **Enqueue sync push** after each write via `syncEngine.enqueue(table, id)`
3. **Move business logic** that was in Convex mutations (validation, initial
   balance transaction creation, billing cycle open) into the hook or
   repository layer
4. **Precondition**: `finance_billing_cycles` table must exist (Task 29) if
   account creation opens a billing cycle

## Complexity

Medium. The form state management (374 lines) stays mostly unchanged — only
the submit handler changes from `useConvexMutation(...)` to local repo +
sync enqueue. Business logic validation needs porting.

## Dependencies

- Depends on Task 29 (billing cycles Drizzle table) for create account flow
