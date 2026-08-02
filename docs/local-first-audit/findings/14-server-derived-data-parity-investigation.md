# Finding #14 — Server Derived-Data Parity for Sync-Applied Finance Writes

This document investigates the server-derived-data debt deferred from
`13-consolidated-debt-status.md` item 1 (credit-card cycle parity) and widens it
to the whole class of server-side derived finance aggregates. It is based on
the current source only. No application code was changed for this
investigation.

**Headline:** the sync write path bypasses the entire server trigger system, not
just the credit-card cycle. The root cause is a single import: `applyChanges`
uses the raw Convex `mutation` from `../_generated/server`, while every
surviving direct finance mutation uses the `Triggers`-wrapped custom mutation
from `convex/finance/functions.ts`. As a result, **no sync-applied
`finance_transactions` write (insert, update, or delete) updates any
server-derived finance aggregate** — account balances, monthly summaries, loan
totals, saving totals, or credit-card cycle amounts. Phase C (fixes/10) patched
only the INSERT→cycle case inline. The original doc-13 framing ("credit-card
cycle only, insert-only") understates the true scope.

## 1. Root cause: the raw-mutation bypass

- `convex/sync/index.ts:5` imports `mutation` (and `internalQuery`) from
  `../_generated/server` — the **raw** Convex mutation decorator.
- `convex/finance/functions.ts:1-2,64-65` builds a custom mutation:
  `customMutation(rawMutation, customCtx(triggers.wrapDB))`. A
  `Triggers` instance registers a handler on `finance_transactions`
  (`functions.ts:13-62`) that:
  1. updates `finance_account_balances` per affected account
     (`functions.ts:32-52`, using `movementForAccount`); and
  2. calls `applyTransactionToSummaries` (`functions.ts:56-61` →
     `summaryTrigger.ts:227`), which maintains `finance_monthly_summaries`,
     `finance_loans.totalPaid`, and `finance_savings.totalSaved`.
- The trigger wrapper only fires for mutations created through
  `convex/finance/functions.ts`. `applyChanges` never does, so **every
  `finance_transactions` change it applies skips all of the above**.
- The surviving legacy mutation surface (`rg "export const .* = (mutation|internalMutation)" convex/finance/`)
  still funnels through the custom wrapper where it matters:
  - `createTransaction` / `updateTransaction` / `deleteTransaction`
    (`createTransaction.ts:26`, `updateTransaction.ts:27,233`) import
    `mutation` from `./functions` and additionally call the cycle helpers
    (`createTransaction.ts:171`, `updateTransaction.ts:217,268`).
  - `autoRecurring.ts:29` imports `internalMutation` from `./functions`, so the
    cron-generated transactions DO fire triggers.
  - `cycleClose.ts:128` imports `internalMutation` from `./functions`, so
    cycle-close payment creation fires triggers.
  - **`cycleOpen.ts:15` imports raw `internalMutation` from `../_generated/server`**
    — `openFirstCycleForAccount` (`cycleOpen.ts:188`) does NOT fire triggers.
    This is a second, narrower bypass.
  - `budgetRules.ts:32` uses raw `mutation` (fine — budget rules have no
    registered trigger), and `loans.ts` keeps only `setNextReviewDate` +
    the `seedRateReviewNotifications` cron.

## 2. Derived aggregates: exact per-op coverage in `applyChanges`

### 2.1 Credit-card billing-cycle amount (`finance_recurring.amount`)

`convex/sync/index.ts` `finance_transactions` branch:

- **INSERT** (lines 287-300): after `ctx.db.insert`, calls
  `applyTransactionToCreditCardCycle(ctx, tx, +1)` — this is the Phase C
  inline fix. Covered, insert-only.
- **UPDATE** (lines 305-335): `ctx.db.patch` + watermark bumps only. No
  `applyTransactionDiffToCycles`, no `applyTransactionToCreditCardCycle`. **Stale.**
- **DELETE** (lines 336-358): `ctx.db.delete` + watermark bumps only. No
  `-1` reversal. **Stale.**

### 2.2 Account balances (`finance_account_balances`)

- Maintained only by the trigger (`functions.ts:32-52`) and
  `adjustCreditAccountBalance` (`transactionHelpers.ts:59`, used by the
  cycle-close payment path). `applyChanges` never calls either for
  insert/update/delete. **Stale for all three ops.**
- `finance_account_balances` has no `TABLE_MAP` entry
  (`lib/sync/tableMap.ts`) — it is not a synced table; it is server-side-only
  (and locally mirror-only). So the staleness lives only on the server.

### 2.3 Monthly summaries (`finance_monthly_summaries`)

- Server side computed only via `summaryTrigger.ts:227`, reachable only through
  the custom wrapper. `sync/index.ts` explicitly marks the table
  server-write-only (`SERVER_WRITE_ONLY_TABLES`, `sync/index.ts:152-155`,
  `1608`). Sync-applied transactions never touch it. **Stale for all three ops.**
- The client rebuilds its OWN copy after pulling finance transactions
  (`lib/sync/SyncEngine.ts:487-491` → `rebuildFinanceAccountBalances` +
  `rebuildFinanceMonthlySummaries`), so **the client self-heals balances and
  summaries on pull**. The server copy is what stays wrong.

### 2.4 Loan/saving denormalized totals

- `finance_loans.totalPaid` and `finance_savings.totalSaved` are patched only
  inside `applyTransactionToSummaries` (`summaryTrigger.ts` ~324-342), i.e.
  only via the trigger wrapper. **Stale for all three ops.** Nothing in the
  sync path touches them.

### 2.5 Stored `finance_accounts.currentBalance`

- `currentBalance` is a **stored field on `finance_accounts`**
  (`convex/schema.ts:482`), set at account insert. No surviving server code
  ever recomputes it. The only server readers are `getFinanceAccounts`
  (`accounts.ts:38`) and `readAccountData` (`accounts.ts:32`) — which are now
  **dead code** (nothing in `convex/` calls them), so this particular
  staleness is not currently read anywhere server-side.

## 3. What actually reads the stale server data?

### 3.1 Server queries

There is exactly **one surviving query surface in `convex/finance/`**:
`countLegacySplitGroupRows` (`migrations.ts:86`), a diagnostic that scans
`finance_transactions` for legacy split rows — it reads no derived aggregate.
`accounts.ts`/`transactions.ts`/etc. are helpers or re-exports;
`billingCycles.ts` is a pure-math library; `dashboard` queries were deleted in
the doc-21/22 cleanup. Therefore no live server query reads
`finance_account_balances`, `finance_monthly_summaries`, `totalPaid`/`totalSaved`,
or stored `currentBalance`.

### 3.2 Server jobs (the load-bearing risk)

The **server cron reads derived data with real consequences**:

- `closeAllOverdueCycles` / `closeBillingCycle` / `closePendingCycle`
  (`cycleClose.ts:476,421,338`) size the auto-payment from
  `cycle.amount` (`cycleClose.ts:163`, `379`, `389`:
  `createAutoPaymentTransaction(ctx, creditAccount, cycle.amount)`). If the
  cycle amount is stale on the server because a synced transaction update/delete
  was never reflected, the **auto-generated payment amount is wrong**.
- `adjustCreditAccountBalance` (`cycleClose.ts:129,197`) patches
  `finance_account_balances` by delta on top of the (possibly stale) base.

### 3.3 Client pulls

- Monthly summaries and cycle rows ARE pulled. Client-side, balances and
  summaries are rebuilt from transactions after a pull, masking summary
  staleness. **Cycle accumulation is NOT rebuilt on pull**
  (`SyncEngine.ts:487-491` rebuilds only balances + summaries), so a pulled
  stale server cycle row **overwrites a correct local cycle amount** — this is
  exactly the "local correct value gets clobbered" case documented in
  findings/07 Finding #12 case 2, step 5. It is still unfixed.

## 4. Severity assessment (worse or better than doc 13?)

**Worse than the doc-13 framing, in three ways:**

1. The gap is not "credit-card cycle, insert-only". It is **every derived
   aggregate, every operation** — the INSERT branch that Phase C fixed is the
   only covered cell in a 4×3 matrix (4 aggregates × 3 ops). The trigger
   system exists precisely for this, and the sync path routes around it with a
   one-line import choice.
2. A **second bypass** exists in `cycleOpen.ts` (raw `internalMutation`), so
   the "cron paths are safe because they use the wrapper" assumption has an
   exception.
3. The stale **cycle amount is load-bearing**: the server's own billing-cycle
   close uses it to mint a real payment transaction. A wrong amount here is a
   wrong payment, not just a stale display.

**Better than doc 13 might have implied, in one way:**

- Server **read** exposure is currently near zero: no surviving server query
  reads the derived tables, and stored `currentBalance` readers are dead code.
  The staleness is not visible through any live server-side read surface
  today. It becomes visible through (a) server crons (cycle close), and
  (b) client pulls that clobber locally-correct cycle rows. If any future
  server query reintroduces balance/summary reads, it inherits the staleness
  silently.

Net: this is a correctness debt with a narrow but real production blast radius
(the cycle-close payment path) and a latent trap for any future server read.

## 5. Candidate fix strategies

### Strategy 14-A — Call the shared server transaction service from `applyChanges`

Extract (or expose) a non-decorated Convex helper that owns the full
transaction lifecycle — authorization, insert/update/delete, cycle
accumulation, account-balance update, summary update, and resource watermarking
— and call it from the `finance_transactions` branch of `applyChanges`
instead of raw `ctx.db`. Mirrors Strategy 12-B from findings/07 but scoped to
the sync path.

- Fixes all four aggregates for all three ops at the source, in the same
  Convex mutation (atomic with the transaction write).
- Must not double-apply: if the helper runs the cycle/balance/summary logic,
  the wrapper trigger must be excluded for the sync path, and legacy paths must
  keep exactly one owner. `applyTransactionDiffToCycles` needs the old doc
  captured before the patch (the UPDATE/DELETE branches already fetch the doc
  for ownership, so the old shape is available).
- No schema or wire change. Server-only; older clients benefit automatically.
- Medium-large: touches the three existing switch branches and requires the
  shared helper to reproduce the trigger semantics exactly. Strongly testable
  with a Convex integration test that pushes insert/update/delete through
  `applyChanges` and asserts cycle amount, balance movement, summary row,
  loan/saving totals, and watermarks.

### Strategy 14-B — Make `applyChanges` use the trigger-wrapped mutation

Import the custom `mutation`/`internalMutation` from `./finance/functions`
into `convex/sync/index.ts` and apply changes through it, so `triggers.wrapDB`
runs for every accepted write.

- The cheapest way to get the trigger side effects for free.
- **High regression risk:** `applyChanges` is the funnel for all 23+ tables;
  the trigger wrapper is registered for `finance_transactions` today but any
  future trigger on other tables would silently start firing for synced rows
  too. Also `cycleAccumulation.ts` is invoked explicitly by legacy mutations in
  ADDITION to the wrapper (cycle logic is not trigger-registered), so the sync
  branch would still need its own cycle calls — the INSERT branch's explicit
  call would double with nothing, but an UPDATE/DELETE would still be missing
  unless added. This strategy alone does not fully close the gap and risks
  double application. Not recommended as the primary fix.

### Strategy 14-C — Inline the missing derived calls in `applyChanges`

Keep the raw mutation but explicitly invoke `applyTransactionDiffToCycles`
(update), `applyTransactionToCreditCardCycle(-1)` (delete),
`adjustCreditAccountBalance`, and `applyTransactionToSummaries` in the
corresponding branches, mirroring what `updateTransaction.ts` does.

- Narrow, reversible, no wrapper-behavior surprises.
- Reproduces the same drift risk the trigger wrapper was designed to prevent:
  every future op must remember to call every helper. Combined with 14-A it is
  the pragmatic stopgap; alone it perpetuates the duplication.
- Testable per-branch with the same integration assertions as 14-A.

### Strategy 14-D — Rebuild derived data on the server after sync (repair path)

Add a server-side recompute (inline after a synced write, or a scheduled job)
that derives cycle amounts / balances / summaries from the transaction ledger
for affected accounts, rather than applying deltas. A full-restore-style repair
can also fix already-drifted production rows.

- Corrects drift even when a delta was previously missed (covers the currently
  stale production state, which 14-A/C do not retroactively repair).
- Heavier: reads many rows; needs care around closed/late/pending-payment cycle
  reconstruction and `cycleAttributionStatus`. Best used as a companion to a
  delta-correctness fix, not a replacement.

**Recommendation:** 14-A for correctness at the source (all ops, all
aggregates, atomic), paired with 14-D's rebuild as a one-time backfill for rows
already drifted, and 14-C as the interim patch if 14-A cannot land quickly. Do
not rely on 14-B.

## 6. Risk if left unfixed

- **Wrong auto-payment amount** when a credit-account transaction is
  updated/deleted via sync and then the server closes the cycle reading the
  stale `cycle.amount`. Money-affecting and currently reachable on the normal
  cross-device path.
- **Local cycle values clobbered by stale server pulls** on non-originating
  devices (balances/summaries self-heal on pull; cycles do not).
- Any future server-side read of the derived tables silently returns stale
  data; the failure is quiet until a consumer depends on it.
- `cycleOpen` continuing to bypass triggers compounds the drift for newly
  opened credit cycles.

## 7. Interactions

- **Thread 16 (cross-batch FK):** if the shared transaction service in 14-A
  runs after `insertIdMap` resolution (as the INSERT branch already does for
  the cycle helper), it must receive resolved `accountId`/`categoryId`, not
  client UUIDs. The two fixes are compatible and the same integration tests can
  cover both.
- **Thread 15 (local lifecycle divergence):** the server-side fix does not
  repair the missing local auto-linking on loan/recurring create; those are
  client-side enqueue decisions. They interact because a locally-created loan
  with no linked recurring produces no server recurring row, so no
  auto-payment is ever generated regardless of how correct the server triggers
  are.
- **findings/07 Finding #12 case 2:** this document generalizes that finding's
  "cycle-only" scope to the full derived-aggregate set and confirms its step-5
  clobber path is still open.
- **Phase 2b local triggers:** local SQLite applies all four derived updates on
  the originating device; the gap is purely the server/other-device side.

## 8. Cross-Thread Sequencing Recommendation (docs 14/15/16)

The three deferred threads are independent but ordered. Recommended sequence:

1. **Doc 16 (cross-batch FK) first.** It is a prerequisite for everything else
   because both 14 and 15 *create* multi-row groups that must survive sync:
   15-A/15-B build loan → recurring → budget rule → rate period → transaction
   groups, and 14-A calls a transaction service that must operate on resolved
   IDs. Until a persistent client UUID→`_id` map exists (16-A) and
   parent/child enqueue ordering is hardened (16-D), any new lifecycle rows
   pushed across batches can silently corrupt (share_grants, splits, rate
   periods) or be rejected (fitness children). Fixing 15 before 16 would build
   the new lifecycle on a sync path that still drops its own children.
2. **Doc 15 (local lifecycle) second.** It is the highest user-visible
   impact: loans created locally today never auto-pay (no linked recurring),
   rate reviews never change the installment, and deletes leave orphaned rows.
   Its new row groups are then protected by the 16-A map.
3. **Doc 14 (server derived parity) third.** The real blast radius is the
   server cron reading stale `cycle.amount` at cycle close (wrong auto-payment)
   and client pulls clobbering locally-correct cycle rows. It is the most
   invasive change (shared transaction service across all three sync branches)
   and the least user-visible in isolation (no surviving server query reads the
   stale aggregates). It should land after 16 so its transaction service runs
   on correctly resolved IDs.

Sequence summary: **16 → 15 → 14.** Each fix is independently testable, but
this order makes each one's new/changed rows sync-safe and avoids building on a
broken FK path.

## 9. Risk if left unfixed

- **Wrong auto-payment amount** when a credit-account transaction is
  updated/deleted via sync and then the server closes the cycle reading the
  stale `cycle.amount`. Money-affecting and currently reachable on the normal
  cross-device path.
- **Local cycle values clobbered by stale server pulls** on non-originating
  devices (balances/summaries self-heal on pull; cycles do not).
- Any future server-side read of the derived tables silently returns stale
  data; the failure is quiet until a consumer depends on it.
- `cycleOpen` continuing to bypass triggers compounds the drift for newly
  opened credit cycles.
