# Phase B — Transaction Watermark Fan-Out

**Status: implemented — see [`09-phase-B-fixes.md`](../fixes/09-phase-B-fixes.md)**

## Summary

When a grantee pushes a transaction for an owner's shared finance account
through `applyChanges`, the mutation currently bumps only the authenticated
grantee's watermark. The owner and other grantees watch the owner's watermark,
so they do not receive a reactive sync trigger and can remain stale until app
activation, the five-minute backstop, or an unrelated event. Reuse the existing
`bumpWatermarksForResource` helper for the `finance_transactions` insert,
update, and delete branches so every active grantee of the affected account is
notified. Keep the existing caller watermark bump. This phase intentionally
does not extend fan-out to recurring, loans, split items, categories, stores,
or budget rules.

## Ordering

This phase is second in rollout order, after Phase A. More fan-out causes more
pulls; Phase A should already have reduced the cursor-race risk before this
server notification change is deployed.

## Current Code To Touch

### Production code

- `convex/sync/index.ts:1-12`:
  imports `bumpWatermark` and grant-list helpers. Add the named import for
  `bumpWatermarksForResource` from `../finance/grants` here.
- `convex/sync/index.ts:168-309`, `applyChanges()` and the
  `finance_transactions` switch case:
  - insert branch: current account authorization and `ctx.db.insert` are at
    lines 206-279;
  - update branch: current document authorization and `ctx.db.patch` are at
    lines 280-293;
  - delete branch: current document authorization and `ctx.db.delete` are at
    lines 294-307.
- `convex/sync/index.ts:1569-1581`:
  retains the existing authenticated-caller watermark bump and the special
  `share_grants` grantee set. Do not replace or remove that logic.
- `convex/finance/grants.ts:107-127`:
  existing `bumpWatermarksForResource(ctx, resourceType, resourceId)` queries
  active finance grants and bumps each distinct grantee. Reuse it unchanged.
- `convex/sync/watermark.ts:12-27` and `47-71`:
  read for semantics only. The watch returns the caller's watermark plus
  owner watermarks; do not change this file.

### Tests

- Add `convex/tests/sync.transactionWatermarkFanout.test.ts`.
- Existing related tests:
  - `convex/tests/sync.applyChangesShareGrants.test.ts:20-72,74-191`
    covers grant-specific watermark behavior and should remain passing.
  - `convex/tests/sync.watermarkFanout.test.ts:16-132` covers watch visibility
    and owner-side semantics, but does not exercise a grantee pushing through
    `applyChanges`.
  - `convex/tests/sync.applyChanges.test.ts:16-61` provides the basic valid
    transaction insert shape.

### Files that must not be changed

- `convex/schema.ts`: no schema or index is needed.
- `convex/sync/watermark.ts`: no watch-query redesign is needed.
- `convex/finance/grants.ts`: do not modify the helper.
- Any non-transaction `applyChanges` switch branch.
- Any local client, repository, provider, or UI file.

## Implementation Steps

### Step 1 — Import the existing resource helper

At the import block around `convex/sync/index.ts:7-12`, add
`bumpWatermarksForResource` to a finance grants import. Keep the existing
`listGrantsByOwner` and `listGrantsForGrantee` imports intact.

Why: the helper already implements the correct grant lookup and deduplicates
grantees. Do not duplicate its `listGrantsForResource` query in `applyChanges`.

Do not modify `bumpWatermarksForResource`, its indexes, or grant semantics.

After this step, run the import/type validation commands in the checklist. A
failure in an existing test or type check that was green before the step is a
stop-and-report condition.

### Step 2 — Fan out after an accepted transaction insert

In the `finance_transactions` insert branch around lines 206-279:

1. Leave foreign-key resolution, account lookup, and owner/grantee
   authorization unchanged.
2. Leave `patchedPayload` construction unchanged.
3. Capture the inserted transaction ID exactly as the current code does.
4. After the insert succeeds, call:

   ```ts
   await bumpWatermarksForResource(ctx, "account", account._id)
   ```

5. Do not add the owner or grantees directly to `granteeWatermarkIds`; the
   helper performs the resource lookup and bumps each grantee. The existing
   final `bumpWatermark(ctx, userId)` still bumps the caller.

Why: `account` is already loaded and is the authoritative shared resource. If
Bruno is authenticated, the payload claims Ana as owner, and the account grant
check succeeds, the helper finds Ana's active grants to Bruno and Carla and
bumps both. If Ana is the caller, the helper preserves existing owner-write
fan-out behavior for this sync path.

Do not call the helper before the transaction insert is accepted. Do not use
`payload.userId` as the resource ID or as the owner ID. Do not call it for
categories, stores, recurring rows, loans, split items, or budget rules.

### Step 3 — Fan out after an accepted transaction update

In the update branch around lines 280-293:

1. Keep the current `doc` lookup and `doc.userId !== userId` authorization
   check unchanged.
2. Before patching, record `doc.accountId` as an affected account.
3. If the update payload includes a different `accountId`, also record that
   target account ID. The current update path does not perform same-batch FK
   remapping for updates; do not introduce FK remapping here. Treat the payload
   value as the target Convex ID under the existing update contract.
4. Apply the existing patch unchanged.
5. After the patch succeeds, call `bumpWatermarksForResource` once for each
   distinct affected account ID, using `"account"` as the resource type.


Do not add `applyTransactionDiffToCycles` in this phase. Do not
call any summary or balance trigger. Do not make the helper responsible for
the caller watermark.

If the existing payload type cannot safely distinguish an absent account ID
from a malformed one, preserve current patch behavior and call the helper only
for `doc.accountId`; stop and ask for guidance rather than inventing new
authorization or validation semantics. The expected current shape has an
optional `accountId` patch field and should support the two-account handling.

### Step 4 — Fan out after an accepted transaction delete

In the delete branch around lines 294-307:

1. Keep the current document lookup and `doc.userId !== userId` check.
2. Save `doc.accountId` before deleting the document.
3. Perform the existing hard delete unchanged.
4. After the delete succeeds, call
   `bumpWatermarksForResource(ctx, "account", doc.accountId)`.
5. Leave the generic `recordDeletion(ctx, userId, tableName, recordId)` after
   the switch untouched. This phase does not expand tombstone fan-out.

Why: the account resource still exists in the deleted transaction's document,
so the helper can find its active grantees after the transaction is deleted.
The owner and other grantees need a pull to remove their local transaction.

Do not fan out through `recordDeletion`; that is a distinct tombstone-visibility
problem. Do not call the helper after the document has been deleted if that
would require re-querying the transaction. Do not change split-child deletion
behavior.

### Step 5 — Preserve final watermark behavior

Review `convex/sync/index.ts:1569-1581`:

1. Keep `if (accepted.length > 0) await bumpWatermark(ctx, userId)`.
2. Keep the `granteeWatermarkIds` loop for `share_grants`.
3. Do not add a second generic fan-out loop; the transaction branch calls the
   resource helper directly.

The helper bumps resource grantees inside the same mutation. The final caller
bump remains necessary for the authenticated device. Repeated
watermark bumps are safe because `bumpWatermark` advances to a larger value,
but avoid unnecessary calls in the transaction branch.



### Step 6 — Add deterministic three-user integration tests

Create `convex/tests/sync.transactionWatermarkFanout.test.ts` using the existing
`convexTest`/`import.meta.glob` pattern. Use users `userA`, `userB`, `userC`,
and unrelated `userD`:

- `userA` owns `accountA`.
- Seed active finance account grants `userA → userB` and `userA → userC`.
- Seed a `sync_watermarks` row for all four users at `ts = 1_000` so every
  change can be compared precisely.
- Use `resourceType: "account"`, `resourceId: String(accountA)`, and
  `domain: "finance"` in both grant rows.
- Read watermark documents directly with `t.run` and `by_user` before each
  operation. Do not infer a bump only from a `watch` query; direct values prove
  the exact users changed.


1. **Grantee-originated insert notifies owner and both grantees.**
   - Call `api.sync.index.applyChanges` as `userB`.
   - Submit one `finance_transactions` insert with a fresh record ID,
     `payload.userId = userA`, `accountId = accountA`, amount `75`, kind
     `"expense"`, `dayKey = "2026-08-01"`, `occurredAt = 12`, and valid
     `createdAt`/`updatedAt` numbers.
   - Assert `accepted` contains the record ID and `rejected` is empty.
   - Assert the stored transaction has `userId = userA` and `accountId =
     accountA`.
   - Assert `userA`, `userB`, and `userC` watermark `ts` values are each
     greater than `1_000`.
   - Assert `userD` remains exactly `1_000`.
   - This is the concrete owner + two grantee scenario and must fail on the
     pre-fix code because only B changes.

2. **Owner-originated insert remains fan-out compatible.**
   - Reset or create a fresh sandbox with the same A/B/C/D setup.
   - Call `applyChanges` as `userA` with a transaction owned by A on
     `accountA`.
   - Assert A, B, and C advance and D does not.
   - This guards that the new helper does not regress the existing owner-write
     behavior.

3. **Owner update notifies the resource grantees.**
   - Seed a transaction owned by A on `accountA` and watermark baselines of
     `1_000`.
   - Call `applyChanges` as A with an update for that transaction, changing
     amount from `75` to `80` and supplying the required patch payload.
   - Assert the stored amount is `80`, A/B/C advance, and D remains `1_000`.

4. **Owner delete notifies the resource grantees.**
   - Seed a transaction owned by A on `accountA` and watermark baselines.
   - Call `applyChanges` as A with a delete for the real transaction ID.
   - Assert the transaction is absent, A/B/C advance, and D remains unchanged.
   - Do not assert that B/C receive tombstones from this phase; the existing
     generic deletion path still records only the caller's tombstone and that
     is deliberately out of scope.

5. **No unrelated resource fan-out.**
   - In any of the above setups, seed another account owned by A with a grant
     to B only, and perform the transaction on `accountA`.
   - Assert the unrelated account's grantee watermark does not change unless
     that user is also a grantee of `accountA`.
   - This guards that the helper is called with the transaction's actual
     account, not every account owned by the owner.

The tests must use the actual `applyChanges` mutation, not call
`bumpWatermarksForResource` directly. Verify each new positive test fails on
the pre-fix code and passes after the implementation. Existing tests must
remain green.

## Explicit Boundaries

This phase does **not**:

- Add fan-out for `finance_recurring`, `finance_loans`,
  `finance_split_items`, `finance_categories`, `finance_stores`,
  `finance_budget_rules`, or any non-finance table.
- Generalize `granteeWatermarkIds` into a new all-table affected-user
  framework.
- Change `bumpWatermarksForResource`, grant indexes, or the watermark watch
  query.
- Change transaction authorization. In particular, do not make update/delete
  accept a grantee merely because the account is shared.
- Fix the cursor race (#7), skipped pulls, 300-row truncation, tombstone
  fan-out, or deletion record delivery.
- Guarantee that a notified client successfully pulls the row. Phase A's
  cursor mitigation reduces one risk, but notification and delivery remain
  separate.
- Add server-side cycle accumulation. That is Phase C and must remain a
  separate change.

The resulting fix document's **Noticed but not fixed** section should state
that fan-out is complete only for transactions in this phase and list every
deferred shared-capable table above. It should also record that update moves
may require additional resource coverage if the current payload does not
support reliable old/new account identification, and that tombstone fan-out
remains separate.

Stop and ask for guidance only if `finance_transactions` update/delete cannot
identify the existing account before mutation, or if the existing grant helper
cannot query account grants with the current `resourceId` representation. Do
not broaden the phase to solve other table types.

## Rollout and Safety

- Server-only production change in `convex/sync/index.ts` plus Convex tests.
- No schema change, new table, migration, or new index is required. The helper
  already uses the existing `listGrantsForResource` query/index.
- Run `npx convex codegen` after the Convex source change as required by the
  repository rules. A normal Convex deployment is sufficient; no migration or
  separate index backfill is needed.
- Existing clients and the existing push/pull wire protocol remain compatible.
  Old clients pushing through the server still receive the improved fan-out
  once the server is deployed.
- The helper adds one grant lookup and one watermark write per distinct grantee
  for each accepted transaction mutation. This is expected; do not replace it
  with an unbounded global scan.

## Validation Checklist

Run and record results after each implementation step:

1. Inspect `git diff --check` and confirm only the planned Phase B production
   and test files are changed.
2. Run the new focused test:
   `npm run test -- --run convex/tests/sync.transactionWatermarkFanout.test.ts`.
3. Run related existing tests:
   `npm run test -- --run convex/tests/sync.applyChanges.test.ts convex/tests/sync.applyChangesShareGrants.test.ts convex/tests/sync.watermarkFanout.test.ts convex/tests/sync.getChangesSince.test.ts`.
4. Run `npx convex codegen` immediately after the Convex source edit and record
   success.
5. Run `npm run test` and record pass/fail counts, including documented
   pre-existing failures and the possible isolated/full-suite timestamp flake.
6. Run `npx tsc --noEmit`, `npm run lint`, `npm run check-domains`, and
   `npm run check-sync`.
7. Stop and report if any previously passing test breaks. Do not weaken an
   assertion or alter unrelated tests to make the suite pass.

Every new regression test must demonstrate fail-before/pass-after behavior in
addition to passing in the final full-suite run.
