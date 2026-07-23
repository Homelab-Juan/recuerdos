# Task 02 — Fix transfer balance bug in `lib/repositories/finance/triggers.ts`

**Spec section:** Local-First Architecture Spec §5  
**Files modified:** `lib/repositories/finance/triggers.ts`  
**Files created:** `convex/finance/triggers.test.ts` or `lib/repositories/finance/triggers.test.ts`  
**Done when:** Transfer transactions correctly update both source and destination account balances, and unit tests prove it.

## Problem

`updateAccountBalance` in `lib/repositories/finance/triggers.ts` only updates the source account. For a transfer, the destination account (`toAccountId`) is never credited. This causes account balances to drift for any transfer transaction.

Current logic:

```ts
if (operation === 'insert') {
  const delta = computeBalanceDelta(transaction.kind, transaction.amount)
  await applyBalanceDelta(db, transaction.accountId, delta)
}
```

For `transfer`, `computeBalanceDelta` returns `-amount`, so only the source account is debited.

## Invariants

- `income` and `initial_balance` increase the account balance.
- `expense` decreases the account balance.
- `transfer` debits the source account and credits the destination account.
- On update, reverse the old transaction and apply the new one.
- On delete, reverse the original transaction.

## Steps

### Step 1 — Update `computeBalanceDelta` semantics

Keep `computeBalanceDelta` returning the delta for the **source** account:

```ts
function computeBalanceDelta(kind: TransactionKind, amount: number): number {
  switch (kind) {
    case 'income':          return amount
    case 'expense':         return -amount
    case 'transfer':        return -amount   // source account
    case 'initial_balance': return amount
  }
}
```

### Step 2 — Update `updateAccountBalance` to handle `toAccountId`

For `insert`:

```ts
if (operation === 'insert') {
  const delta = computeBalanceDelta(transaction.kind, transaction.amount)
  await applyBalanceDelta(db, transaction.accountId, delta)
  if (transaction.toAccountId) {
    await applyBalanceDelta(db, transaction.toAccountId, -delta)
  }
}
```

For `update`:

```ts
} else if (operation === 'update' && previousTransaction) {
  const oldDelta = computeBalanceDelta(previousTransaction.kind, previousTransaction.amount)
  const newDelta = computeBalanceDelta(transaction.kind, transaction.amount)
  await applyBalanceDelta(db, transaction.accountId, newDelta - oldDelta)
  if (previousTransaction.toAccountId) {
    await applyBalanceDelta(db, previousTransaction.toAccountId, -oldDelta)
  }
  if (transaction.toAccountId) {
    await applyBalanceDelta(db, transaction.toAccountId, -newDelta)
  }
}
```

For `delete`:

```ts
} else if (operation === 'delete' && previousTransaction) {
  const delta = computeBalanceDelta(previousTransaction.kind, previousTransaction.amount)
  await applyBalanceDelta(db, previousTransaction.accountId, -delta)
  if (previousTransaction.toAccountId) {
    await applyBalanceDelta(db, previousTransaction.toAccountId, delta)
  }
}
```

### Step 3 — Update `updateMonthlySummary` if needed

`computeAccountMovementsDelta` already handles `toAccountId` for monthly summaries. Verify it still matches the new logic.

### Step 4 — Add unit tests

Create `lib/repositories/finance/triggers.test.ts` with tests for:

1. Insert income increases balance.
2. Insert expense decreases balance.
3. Insert transfer debits source and credits destination.
4. Update transfer changes both accounts correctly.
5. Delete transfer reverses both accounts.
6. Update from expense to transfer updates both source and destination.

Use a minimal in-memory SQLite setup or mock `DrizzleDb`.

## Acceptance criteria

1. `npx tsc --noEmit` passes.
2. New unit tests pass: `npm run test -- --run lib/repositories/finance/triggers.test.ts`.
3. Existing finance tests still pass.
4. The transfer balance bug is demonstrably fixed.

## Notes for agent

- The `Transaction` type in `lib/types/finance.ts` must have `toAccountId?: AccountId`.
- `applyBalanceDelta` uses an upsert; calling it twice in one transaction is safe.
- Make sure to handle the case where `toAccountId` is the same as `accountId` (no-op or double-apply, depending on business rules). In practice, transfers should have distinct accounts.
