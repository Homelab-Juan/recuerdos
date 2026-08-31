# Phase C — Sync Insert Cycle Accumulation

**Status: implemented — see [`10-phase-C-fixes.md`](../fixes/10-phase-C-fixes.md)**

## Summary

The local transaction repository now updates credit-card cycle accumulation in
SQLite, but a transaction arriving at Convex through `applyChanges` is inserted
directly and bypasses the Convex helper
`applyTransactionToCreditCardCycle`. The ledger row is accepted while the
server's `finance_recurring` billing-cycle amount remains stale. For this
phase, call the existing Convex helper with sign `+1` immediately after an
accepted `finance_transactions` insert, using the inserted transaction ID and
the resolved account ID. This is insert-only: do not add update/delete diff
parity, summary/account triggers, or a shared transaction-service refactor.

## Ordering

This phase follows Phase B in the selected order. It is independent at the
code level, but a synced transaction on a shared credit account benefits from
both resource fan-out and server-side cycle maintenance.

## Current Code To Touch

### Production code

- `convex/sync/index.ts:1-12`:
  add the import for `applyTransactionToCreditCardCycle` from
  `../finance/cycleAccumulation`.
- `convex/sync/index.ts:206-309`, the `finance_transactions` switch case:
  - insert branch and raw `ctx.db.insert` are at lines 206-279;
  - update and delete branches at lines 280-307 are explicitly out of scope.
- `convex/finance/cycleAccumulation.ts:87-95`:
  `CycleAttributionTx` input type.
- `convex/finance/cycleAccumulation.ts:190-370`:
  `applyTransactionToCreditCardCycle(ctx, tx, sign)`, including open-cycle,
  closed-cycle, pending-payment, and unattributed branches. Reuse it unchanged.
- `convex/finance/functions.ts:13-65`:
  custom trigger wrapper for legacy mutations. Read for distinction, but do
  not route `applyChanges` through it.

### Tests

- Add `convex/tests/sync.transactionCycleAccumulation.test.ts`.
- Existing reference tests:
  - `convex/tests/cycleAccumulation.test.ts:34-152` shows setup helpers and
    the open-cycle expected behavior.
  - `convex/tests/cycleAccumulation.test.ts:189-255` covers closed-cycle
    behavior and should remain green.
  - `convex/tests/cycleAccumulation.test.ts:608-713` covers pending-payment
    behavior and should remain green.
  - `convex/tests/sync.applyChanges.test.ts:16-61` shows the basic sync insert
    payload.
  - `convex/tests/sync.financeLoansRecurringRulesFkRemap.test.ts:20-113`
    shows same-batch ID mapping assertions.

### Files that must not be changed

- `convex/finance/cycleAccumulation.ts`: do not alter helper math or add a
  second helper.
- `convex/finance/functions.ts`: do not apply the custom trigger wrapper to
  raw sync writes.
- `convex/finance/summaryTrigger.ts`: no server account-balance or monthly
  summary work in this phase.
- `lib/repositories/finance/triggers.ts`: local Phase 2b code is not part of
  this server fix.
- `convex/schema.ts`: no schema/index change is needed.
- The `finance_transactions` update/delete branches in `applyChanges`.

## Input Contract To Preserve

The helper requires a `CycleAttributionTx` with:

- `_id`: the actual Convex transaction ID returned by `ctx.db.insert`;
- `accountId`: the resolved account ID actually written to the transaction,
  including same-batch `insertIdMap` remapping;
- `amount`, `kind`, `dayKey`, `occurredAt`, and `userId`: the corresponding
  values from the cleaned/patched transaction payload;
- optional `cycleAttributionStatus` if present in the payload.

The helper itself reads the inserted transaction again, checks that the account
is type `credit`, and finds the applicable cycle. It requires the same
`MutationCtx`, which `applyChanges` already has. The call must occur after the
insert so the helper can read the new transaction by ID, but before the
`applyChanges` mutation commits.

Do not pass the client UUID as `_id` or as `accountId` when the account was
inserted earlier in the same batch. Use the `realAccountId` already calculated
by the current insert branch and the returned transaction ID stored in
`insertIdMap[recordId]`.

## Implementation Steps

### Step 1 — Import the existing helper

At the import block around `convex/sync/index.ts:1-12`, add
`applyTransactionToCreditCardCycle` from `../finance/cycleAccumulation`.

Do not import the local Drizzle functions from
`lib/repositories/finance/triggers.ts`. Repositories and Convex runtime code
must remain separate, and the local function accepts a different DB type.

After this import-only step, run the type/codegen checks in the validation
checklist. Stop if a previously passing check breaks.

### Step 2 — Call the helper after transaction insert

In `finance_transactions` insert around lines 265-279:

1. Keep the existing account/category FK resolution and authorization exactly
   as written.
2. Keep `patchedPayload` and `cleanPayload(..., Date.now())` unchanged.
3. Keep the insert assignment to `insertIdMap[recordId]`, because the returned
   ID is needed both by the client mapping response and by the new helper.
4. Immediately after the successful `ctx.db.insert`, call:

   ```ts
   await applyTransactionToCreditCardCycle(
     ctx,
     {
       _id: insertIdMap[recordId] as Id<"finance_transactions">,
       accountId: realAccountId as Id<"finance_accounts">,
       amount: payload.amount as number,
       kind: payload.kind as "income" | "expense" | "transfer" | "initial_balance",
       dayKey: payload.dayKey as string,
       occurredAt: payload.occurredAt as number,
       userId: payload.userId as Id<"users">,
       cycleAttributionStatus: payload.cycleAttributionStatus as "unattributed" | undefined,
     },
     +1,
   );
   ```

   Use the repository's existing TypeScript style and type aliases if a
   compatible alias is already available in the file. The semantic requirements
   are the important part: inserted ID, resolved account ID, payload values,
   and sign `+1`.
 5. Do not call the helper for update or delete.

### Step 3 — Keep unrelated derived-data behavior unchanged

Review the code after the helper call and verify:

1. `insertIdMap[recordId]` is still returned to the client.
2. The transaction is still added to `accepted` after the switch.
3. The final caller watermark bump at lines 1569-1581 remains unchanged.
4. No call to `applyTransactionToSummaries`, `finance_account_balances`, or
   the custom trigger wrapper was added.
5. The update and delete branches remain behaviorally unchanged.

This phase fixes only the server cycle field for sync inserts. The original
finding also identified server account balances and monthly summaries as raw
sync gaps; those are deliberately not part of Strategy 12-A insert-only.

### Step 4 — Add the open-cycle sync integration test

Create `convex/tests/sync.transactionCycleAccumulation.test.ts` using the
`convexTest`/`import.meta.glob` pattern. Reuse or copy the setup shape from
`convex/tests/cycleAccumulation.test.ts`, but call
`api.sync.index.applyChanges` for the transaction rather than the legacy
`createTransaction` mutation.

Test scenario:

1. Create `userA`.
2. Seed a checking account and a credit account owned by A. The credit account
   must have `type: "credit"` and the fields required by the current schema.
3. Seed a category owned by A.
4. Seed one `finance_recurring` billing-cycle row with:
   - `creditAccountId = creditAccountId`;
   - `cycleStatus = "open"`;
   - `cycleStartDayKey = "2026-08-01"`;
   - `cycleEndDayKey = "2026-08-31"`;
   - `amount = 100`;
   - `kind = "billing_cycle"` and valid recurring fields.
5. Call `api.sync.index.applyChanges` authenticated as A with one transaction
   insert:
   - fresh record ID `sync-credit-tx-1`;
   - `userId = userA`;
   - `accountId = creditAccountId`;
   - `amount = 50`;
   - `kind = "expense"`;
   - `dayKey = "2026-08-10"`;
   - numeric `occurredAt`, `createdAt`, and `updatedAt`;
   - valid `clientId` and `clientTimestamp`.
6. Assert `accepted = ["sync-credit-tx-1"]` and `rejected = []`.
7. Query the stored transaction and assert its account, amount, kind, day key,
   and user are correct.
8. Query the cycle by ID and assert `amount = 150`, `cycleStatus = "open"`,
   and the cycle ID is unchanged.
9. Assert no duplicate transaction was created.

This must fail on pre-fix code because the stored cycle remains at `100`, and
pass after the helper call.

### Step 5 — Add regression guards for non-credit and helper branches

Add these tests to the same new file. Do not modify the existing cycle helper
tests.

1. **Non-credit sync insert is a no-op for cycles.**
   - Seed a checking account and a billing-cycle row for a separate credit
     account with amount `100`.
   - Push an accepted `finance_transactions` expense through `applyChanges`
     on the checking account.
   - Assert the transaction is stored and accepted.
   - Assert the credit cycle remains amount `100` and unchanged in status.

2. **Transaction outside the cycle is still accepted and flagged.**
   - Seed a credit account with the open cycle `[2026-08-01, 2026-08-31)`.
   - Push a sync insert with `dayKey = "2026-09-15"`, amount `25`, kind
     `"expense"`.
   - Assert the transaction is accepted, the cycle remains `100`, and the
     stored transaction has `cycleAttributionStatus = "unattributed"`.
   - This exercises the helper's branch (c) through the sync path.

3. **Existing legacy cycle behavior remains green.**
   - Run `convex/tests/cycleAccumulation.test.ts` and assert its open,
     closed, pending-payment, self-heal, and non-credit cases remain passing.
   - Do not duplicate or alter those fixtures merely to test the sync path.

4. **Same-batch remapped-account guard.**
   - Do not force a cycle and its fresh account into one `applyChanges` batch;
     a cycle needs a real account ID and this is not required for the chosen
     insert-only fix.
   - The main test must use the real seeded account ID. Existing Phase 2e FK
     tests remain the coverage for same-batch account remapping.

Each newly added positive test must fail on the pre-fix code for the intended
reason and pass after. Do not call the legacy create mutation in the test that
proves `applyChanges` behavior.

## Explicit Boundaries

This phase does **not**:

- Add cycle accumulation to `finance_transactions` update or delete. Those
  require old-document capture and `applyTransactionDiffToCycles`; defer them
  to a later phase.
- Invoke the custom trigger wrapper or add server account-balance and monthly
  summary trigger behavior. The raw sync path remains raw except for this
  explicit insert cycle helper call.
- Rebuild or repair pre-existing stale cycles. It fixes future accepted sync
  inserts only; a migration/repair strategy is separate.
- Change the local SQLite cycle implementation from Phase 2b.
- Change `cycleAccumulation.ts` math, closed-cycle payment handling,
  pending-payment handling, or watermark behavior.
- Fix #7 cursor safety, #10 fan-out for other tables, FK remapping, shared
  child loading, or any non-transaction table.
- Guarantee server `finance_account_balances` or
  `finance_monthly_summaries` parity for sync-applied writes. Those remain
  explicitly deferred from this insert-only plan.

The resulting fix document's **Noticed but not fixed** section must list update
and delete parity, server balance/summary triggers, historical cycle repair,
and future shared-resource interactions. It should state that non-credit
transactions are intentionally unaffected.

Stop and ask for guidance only if the helper cannot be called with the current
`MutationCtx`, if the inserted transaction lacks a required helper input that
cannot be obtained from the current payload/schema, or if calling it after the
insert causes an unavoidable double cycle mutation. Do not substitute a full
rebuild or shared transaction service without a new decision.

## Rollout and Safety

- Server-only production change in `convex/sync/index.ts` plus Convex tests.
- No schema, index, migration, or client wire-protocol change is required.
- Run `npx convex codegen` after the Convex source edit. A normal Convex
  deployment is sufficient; no separate migration or index backfill is needed.
- Existing clients remain compatible. The server mutation response shape is
  unchanged.
- The helper adds reads of the account, transaction, and applicable cycle, plus
  writes to the cycle/possibly payment transaction and watermark, inside the
  existing `applyChanges` transaction. Convex atomicity means a helper failure
  rolls back the inserted transaction.
- Do not deploy this server change to production until targeted tests,
  codegen, typecheck, lint, and sync checks pass.

## Validation Checklist

Run and record results after each implementation step:

1. Inspect `git diff --check` and confirm only the planned Phase C production
   and test files are changed.
2. Run the new focused test:
   `npm run test -- --run convex/tests/sync.transactionCycleAccumulation.test.ts`.
3. Run the existing cycle tests:
   `npm run test -- --run convex/tests/cycleAccumulation.test.ts convex/tests/cycleClose.test.ts`.
4. Run related sync tests:
   `npm run test -- --run convex/tests/sync.applyChanges.test.ts convex/tests/sync.financeLoansRecurringRulesFkRemap.test.ts convex/tests/sync.getChangesSince.test.ts`.
5. Run `npx convex codegen` immediately after the Convex source edit and record
   success.
6. Run `npm run test` and record pass/fail counts, including documented
   pre-existing failures and the known timestamp flake behavior.
7. Run `npx tsc --noEmit`, `npm run lint`, `npm run check-domains`, and
   `npm run check-sync`.
8. Stop and report if any previously passing test breaks. Do not modify
   unrelated tests or broaden the code change to hide a regression.

Every new regression test must demonstrate fail-before/pass-after behavior.
Record the pre-fix failure reason, post-fix pass count, and final full-suite
counts in the resulting phase fix document.
