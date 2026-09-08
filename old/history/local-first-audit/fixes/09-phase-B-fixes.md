# Phase B Fixes — Transaction Watermark Fan-Out

Phase B implements **Finding #10** (watermark fan-out gap) for
`finance_transactions` only, as chosen in `../plans/phase-B-watermark-fanout-plan.md`
(strategy 10-A). When a grantee pushes a transaction for an owner's shared
finance account through `applyChanges`, the owner and the other grantees now
receive an immediate watermark bump, so their `sync.watermark.watch` query
fires and triggers a pull. Before this change only the authenticated caller's
watermark was bumped, leaving the owner and peer grantees stale until app
activation, the five-minute backstop, or an unrelated event.

The production change is entirely in `convex/sync/index.ts` (`applyChanges`).
No schema, index, migration, helper, provider, repository, domain hook, or UI
file changed.

## The bug being fixed

Finding #10 trace (from `../findings/07-timing-multiuser-investigation.md`, lines 254-305):
Ana owns `acct-A`, shared with Bruno and Carla. Bruno records a 75-unit expense
on `acct-A` offline and pushes it through `applyChanges` as authenticated user
`u-bruno` with `payload.userId = u-ana`. The mutation verifies Bruno's grant,
inserts the transaction, and bumps only Bruno's watermark. Ana's watch reads
Ana's watermark (unchanged) and Carla's watch reads Carla's and Ana's
watermarks (both unchanged), so neither device pulls until a backstop fires.

## What changed

`convex/sync/index.ts` only. Four edits inside `applyChanges` plus one module
import:

| Change | Location | Detail |
| --- | --- | --- |
| `bumpWatermarksForResource` import | import block (`../finance/grants`) | Named import added alongside the existing `listGrantsByOwner` / `listGrantsForGrantee` imports. |
| Insert branch fan-out | `finance_transactions` insert case | After `ctx.db.insert`, call `bumpWatermarksForResource(ctx, "account", account._id)` (bumps every grantee of the account), then `if (account.userId !== userId) bumpWatermark(ctx, account.userId)` (bumps the resolved owner unless the caller already is the owner). |
| Update branch fan-out | `finance_transactions` update case | Record `doc.accountId` plus the payload's `accountId` (only when it is a distinct string) in `affectedAccountIds`; after `ctx.db.patch`, for each distinct account call `bumpWatermarksForResource(ctx, "account", accountId)` and, when its owner is not the caller, `bumpWatermark(ctx, owner)`. |
| Delete branch fan-out | `finance_transactions` delete case | Save `doc.accountId` before the hard delete; after the delete call `bumpWatermarksForResource(ctx, "account", doc.accountId)` and, when the account owner is not the caller, `bumpWatermark(ctx, owner)`. |

The final authenticated-caller bump (`if (accepted.length > 0) await
bumpWatermark(ctx, userId)`) and the `share_grants` `granteeWatermarkIds` loop
are retained unchanged (plan Step 5). The generic
`recordDeletion(ctx, userId, tableName, recordId)` tombstone path after the
switch is untouched; tombstone fan-out is out of scope.

## Deliberate correction to the plan's Steps 2-4

**The plan's Steps 2-4 specified only the `bumpWatermarksForResource` call and
were incomplete for the owner.** `bumpWatermarksForResource`
(`convex/finance/grants.ts:112-128`) looks up active grants on the resource and
bumps **only the grantees** — never the resource owner. This is exactly what the
plan's own Step 2 "Why" describes ("the helper finds Ana's active grants to
Bruno and Carla and bumps both"). But the plan's Summary states the goal is that
"the owner and other grantees" are notified when a grantee pushes, and Step 6
test 1 asserts `userA` (the owner) advances alongside `userB` and `userC`. With
only the helper call, test 1 would fail on the post-fix code too, because the
owner's watermark never moved (the owner watches only their own watermark:
`sync/watermark.ts:55-67` adds only `userId` plus grant owners to `ownerIds`, and
nobody grants the owner access).

Following the guidance in this task, this contradiction was reported and the
decision was made to keep the chosen strategy (10-A: reuse
`bumpWatermarksForResource` unchanged) and add an explicit owner bump in each of
the three branches. This is a deliberate correction to the plan's Steps 2-4
implementation detail, **not** a deviation from strategy 10-A or the plan's
explicit boundaries:

- The helper is reused unchanged; its grant semantics, indexes, and the
  `listGrantsForResource` query are untouched.
- The owner bump reuses the existing `bumpWatermark` helper and is scoped to the
  transaction's actual account, so it cannot notify an unrelated account's users.
- The owner bump is skipped when the owner equals the authenticated caller, so
  the existing final caller bump remains the single bump for an owner-originated
  write (no redundant duplicate call in the common path). `bumpWatermark` is
  idempotent/monotonic, so even a duplicate would be harmless.
- The two-account update handling mirrors the existing `affectedAccountIds`
  logic: the old `doc.accountId` plus a distinct string `payload.accountId`.
  Owners are resolved authoritatively from each affected `finance_accounts`
  document; if an account cannot be resolved (malformed payload reference), only
  the `bumpWatermarksForResource` call is skipped for that ID and current patch
  behavior is preserved — no new validation or authorization semantics were
  invented. The plan's "stop and ask for guidance" condition around update
  account identification did not trigger because the payload's optional
  `accountId` field is reliably a string when present, so absent vs. malformed
  is distinguishable with `typeof payload.accountId === "string"`.

This correction is recorded here because Step 6 test 1 was correct (the owner
should advance) and the implementation was incomplete, not the other way around.

## Test evidence

New file `convex/tests/sync.transactionWatermarkFanout.test.ts` (5 tests). It
uses the standard `convexTest` / `import.meta.glob` pattern with users `userA`
(owner), `userB` and `userC` (grantees of `accountA`), and unrelated `userD`.
Each sandbox seeds active finance account grants (`userA → userB`,
`userA → userC`) with `resourceType: "account"`, `resourceId: String(accountA)`,
`domain: "finance"`, and a `sync_watermarks` row for all four users at
`ts = 1_000`. Watermarks are read directly via `t.run` with the `by_user`
index before each assertion, never inferred from a `watch` query, so the exact
set of bumped users is proven. All five tests drive the real
`api.sync.index.applyChanges` mutation.

| Test | Assertion |
| --- | --- |
| 1. **Grantee-originated insert notifies owner and both grantees** | `userB` inserts a transaction with `payload.userId = userA`, `accountId = accountA`, amount `75`, kind `"expense"`, `dayKey = "2026-08-01"`, `occurredAt = 12`. `accepted` contains the record ID, `rejected` is empty; the stored row has `userId = userA`, `accountId = accountA`; `userA`, `userB`, `userC` watermark `ts` each `> 1_000`; `userD` stays exactly `1_000`. |
| 2. **Owner-originated insert remains fan-out compatible** | `userA` inserts an owned transaction on `accountA`. `userA`, `userB`, `userC` advance; `userD` stays `1_000`. |
| 3. **Owner update notifies the resource grantees** | `userA` updates a seeded transaction (`amount 75 → 80`). Stored amount is `80`; `userA`, `userB`, `userC` advance; `userD` stays `1_000`. |
| 4. **Owner delete notifies the resource grantees** | `userA` deletes a seeded transaction. Row is absent; `userA`, `userB`, `userC` advance; `userD` stays `1_000`. No tombstone assertions (deliberately out of scope). |
| 5. **No unrelated resource fan-out** | A second account owned by `userA` is seeded with grants to `userB` and `userD`; a transaction is inserted on `accountA`. `userA`/`userB`/`userC` advance; `userD` (grantee of the unrelated account only) stays `1_000`. This guards that the helper is called with the transaction's actual account, not every account owned by the owner. |

Test 5 follows the plan's setup ("seed another account owned by A with a grant
to B") and adds `userD` as an additional grantee of the unrelated account so the
negative assertion is meaningful: the plan's literal "grant to B only" cannot
distinguish over-fan-out because B is already a grantee of `accountA` and is
bumped by its fan-out regardless. Granting the unrelated account to `userD`
(member of the "unless that user is also a grantee of accountA" clause in the
plan's assertion) makes the guard observable.

### Fail-before / pass-after evidence

Each new regression test was run against the **pre-fix** implementation
(`convex/sync/index.ts` reverted to HEAD) and recorded failing for the intended
reason, then run against the fixed implementation and recorded passing:

| Test | Pre-fix result | Pre-fix failure reason | Post-fix |
| --- | --- | --- | --- |
| 1. Grantee-originated insert notifies owner and both grantees | **FAIL** | `expected 1000 to be greater than 1000` — pre-fix bumped only the caller (`userB`), so `userA` (the owner) stayed at the seeded `1_000`; no owner or peer-grantee fan-out | **PASS** (A/B/C advance, D stays `1_000`) |
| 2. Owner-originated insert remains fan-out compatible | **FAIL** | `expected 1000 to be greater than 1000` — pre-fix bumped only the caller (`userA`), so grantees `userB`/`userC` stayed at `1_000` | **PASS** (A/B/C advance, D stays `1_000`) |
| 3. Owner update notifies the resource grantees | **FAIL** | `expected 1000 to be greater than 1000` — pre-fix bumped only the caller; grantees not notified | **PASS** (stored amount `80`, A/B/C advance, D stays `1_000`) |
| 4. Owner delete notifies the resource grantees | **FAIL** | `expected 1000 to be greater than 1000` — pre-fix bumped only the caller; grantees not notified | **PASS** (row absent, A/B/C advance, D stays `1_000`) |
| 5. No unrelated resource fan-out | **FAIL** | `expected 1000 to be greater than 1000` — pre-fix bumped only the caller; the A/B/C advance assertion failed before the D guard was even reached | **PASS** (A/B/C advance, unrelated-account grantee D stays `1_000`) |

On the pre-fix code all five tests failed for the same root reason: the
watermark fan-out was missing, so at least one of `{userA, userB, userC}` never
advanced past the seeded `1_000`.

### Targeted existing tests (re-run after each implementation step)

`convex/tests/sync.applyChanges.test.ts`,
`convex/tests/sync.applyChangesShareGrants.test.ts`,
`convex/tests/sync.watermarkFanout.test.ts`, and
`convex/tests/sync.getChangesSince.test.ts`:

- **Baseline (before any change):** 35/35 pass.
- **After Step 1 (import):** 35/35 pass (one isolated run showed the documented
  `sync.getChangesSince` off-by-one-ms flake; the file passed 5/5 on re-run and
  in every subsequent run — unrelated to this change, matches prior phases).
- **After Step 2 (insert fan-out):** 35/35 pass.
- **After Step 3 (update fan-out):** 35/35 pass.
- **After Steps 4 & 5 (delete fan-out + final-bump review):** 35/35 pass.
- **After the owner-bump correction and new test file:** 35/35 pass plus the new
  5/5 file.

## Final Validation

| Check | Result |
| --- | --- |
| `git diff --check` | clean; only the two intended Phase B files changed (`convex/sync/index.ts`, `convex/tests/sync.transactionWatermarkFanout.test.ts`) |
| New focused test file | **5/5 pass** after fix; **5/5 fail** on pre-fix code (all for the intended fan-out reason) |
| Existing related sync tests | 35/35 pass (`sync.applyChanges`, `sync.applyChangesShareGrants`, `sync.watermarkFanout`, `sync.getChangesSince`) |
| `npx convex codegen` | pass after the Convex source edit (required by repo rules; types regenerated) |
| `npm run test` (full suite) | **1458 passed, 11 failed** (1469 total, +5 new tests) |
| `npx tsc --noEmit` | 44 errors — identical to the documented baseline, none in touched files |
| `npm run lint` (expo lint + domain boundaries) | pass |
| `npm run check-domains` | pass |
| `npm run check-sync` | pass |

The 11 failures are the exact pre-existing set from `AGENTS.md` and every prior
phase doc: `finance.dashboardQueries` (2), `finance.loans` (2),
`LoanDetailScreen` (1), `useRecurringStatus` (3), `dashboardExclusion` (1),
`transactionTime` (1), `finance.loanMath` (1). No new or rotating flake fired in
the final full-suite run.

## Noticed but not fixed

From the plan's **Explicit Boundaries** (out of scope for Phase B):

1. **Fan-out is complete only for `finance_transactions` in this phase.** The
   following shared-capable tables remain deferred — no fan-out was added for:
   - `finance_recurring`
   - `finance_loans`
   - `finance_split_items`
   - `finance_categories`
   - `finance_stores`
   - `finance_budget_rules`
   - and any non-finance table
2. **Update moves may need additional resource coverage.** The update branch
   fans out to the old account (`doc.accountId`) and, when present as a distinct
   string, the payload's `accountId`. If the current payload representation ever
   cannot reliably identify old vs. new account on a move, this coverage would
   need revisiting; the plan records this as a possible follow-up.
3. **Tombstone fan-out remains separate.** Deletes still record only the
   caller's tombstone via the generic `recordDeletion` path. Grantees and the
   owner are notified (watermark) that something changed and will pull, but
   deletion *delivery* for shared rows is a distinct problem not addressed here.
4. **No all-table affected-user framework.** `granteeWatermarkIds` is not
   generalized; each branch calls the resource helper directly.
5. **No change to authorization.** Update/delete still require `doc.userId ===
   userId`; a grantee is not granted write access merely because the account is
   shared. The insert grant check is unchanged.
6. **Not fixing #7 (cursor race), skipped pulls, 300-row truncation, or
   notification delivery.** A notified client is not guaranteed to successfully
   pull the row; Phase A's cursor mitigation reduces one risk, but notification
   and delivery remain separate.
7. **No server-side cycle accumulation.** That is Phase C and remains a
   separate change.

## Rollout

- Server-only production change in `convex/sync/index.ts` plus Convex tests. No
  schema change, new table, migration, or new index is required; the helper
  already uses the existing `listGrantsForResource` query/index
  (`by_resource`).
- Existing clients and the existing push/pull wire protocol remain compatible.
  Old clients pushing through the server receive the improved fan-out once the
  server is deployed.
- Cost: for each accepted transaction mutation the helper adds one grant lookup
  and one watermark write per distinct grantee, plus at most one account lookup
  and owner watermark write. This is expected per the plan; no unbounded global
  scan was introduced.
