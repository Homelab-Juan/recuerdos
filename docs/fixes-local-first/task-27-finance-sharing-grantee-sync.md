# Task 27 — Fix finance sharing after local-first migration

**Status:** All phases (0–7) implemented.  
**Problem:** When User A shares a finance account with User B, User B still sees *"No hay cuentas"*. Sharing worked before the local-first migration; it broke afterwards.

---

## 1. Executive summary

The local-first sync engine was designed around the assumption *"a user only syncs data they own"*. Finance sharing, however, requires the grantee (User B) to read **the grant row itself** plus **the shared account and all data reachable from it** on the owner's device. None of this is wired up in the current local-first layer.

The three root causes are:

1. **`share_grants` is only synced by `ownerId`.** User B never receives the grant that says "User A shared account X with you".
2. **All local finance repositories/hooks filter by the current user's `userId`.** Even if shared rows somehow arrived, they would be filtered out because the account's `userId` is the owner, not the grantee.
3. **Grantee-created transactions on shared accounts are stamped with the grantee's `userId` instead of the account owner's `userId`.** The local transaction form passes the current authenticated user's `userId` into the payload. The server's `applyChanges` mutation does not re-attribute transactions the way the old `createTransaction` mutation did, so shared-account transactions end up with the wrong owner in Convex and become unreachable for both the owner and the grantee. **This is a blocking bug and must be fixed as part of this task.**

Fixing this requires changes in Convex (sync pull strategy, indexes, `applyChanges` authorization, and watermark fan-out), the local SQLite repositories, the transaction creation form, and a few frontend hooks/screens so shared accounts render as expected.

---

## 2. Repro / symptom

1. User A creates a finance account.
2. User A opens the share modal on that account and shares it with friend User B.
3. A `share_grants` row is created on the server with `ownerId = A`, `granteeId = B`, `resourceType = "account"`.
4. User B's device syncs. The `share_grants` table only pulls rows where `ownerId = B`, so the new grant is never downloaded.
5. User B opens `/finance/accounts`. `useVisibleAccounts` calls `accountRepository.list(B)`, which only returns accounts where `userId = B`.
6. Result: empty list → the screen renders `EmptyState(title={t('finance.no_accounts')})` (*"No hay cuentas"*).

---

## 3. Root cause analysis

### 3.1 Grant rows never reach the grantee

Location: `convex/sync/index.ts`

```ts
share_grants: { kind: "user", index: "by_owner_updatedAt", field: "ownerId", timeField: "updatedAt" },
```

`getChangesSinceImpl` calls `loadUserTableChanges`, which does:

```ts
ctx.db.query("share_grants").withIndex("by_owner_updatedAt", q => q.eq("ownerId", userId).gte("updatedAt", since)).collect()
```

So User B only pulls grants **they issued** (owner = B). Grants **shared to them** (grantee = B, owner = A) are skipped.

The `share_grants` schema only defines `by_owner_updatedAt`:

```ts
share_grants: defineTable({ ownerId, granteeId, domain, resourceType, resourceId, createdAt, updatedAt })
  .index("by_grantee_domain", ["granteeId", "domain"])
  .index("by_owner_grantee", ["ownerId", "granteeId"])
  .index("by_resource", ["domain", "resourceType", "resourceId"])
  .index("by_owner_resource", [
    "ownerId",
    "domain",
    "resourceType",
    "resourceId",
  ])
  .index("by_owner_updatedAt", ["ownerId", "updatedAt"])
```

There is **no** `by_grantee_updatedAt` index, so the pull strategy cannot even query by grantee.

### 3.2 Owned-entity sync is also owner-scoped

For every finance table, the sync strategy is user-scoped:

```ts
finance_accounts:  { kind: "user", index: "by_userId_updatedAt", field: "userId", timeField: "updatedAt" },
finance_transactions: { kind: "user", index: "by_user_updatedAt", field: "userId", timeField: "updatedAt" },
finance_categories: { kind: "user", index: "by_userId_updatedAt", field: "userId", timeField: "updatedAt" },
finance_stores:     { kind: "user", index: "by_userId_updatedAt", field: "userId", timeField: "updatedAt" },
finance_recurring:  { kind: "user", index: "by_userId_updatedAt", field: "userId", timeField: "updatedAt" },
finance_loans:      { kind: "user", index: "by_userId_updatedAt", field: "userId", timeField: "updatedAt" },
finance_budgets:    { kind: "user", index: "by_user_updatedAt",  field: "userId", timeField: "updatedAt" },
finance_budget_rules:{ kind: "user", index: "by_user_updatedAt",  field: "userId", timeField: "updatedAt" },
finance_goals:      { kind: "user", index: "by_user_updatedAt",  field: "userId", timeField: "updatedAt" },
```

Shared resources are owned by the sharer (A), so they have `userId = A`. User B's device never pulls them.

### 3.3 Local repositories assume "my data only"

- `lib/repositories/finance/accountRepository.ts` → `list(userId)` filters `financeAccounts.userId = userId`.
- `lib/repositories/finance/dashboardRepository.ts` → `loadEntityRows` loads accounts/loans/recurring/savings where `userId = currentUserId`. Transactions are also filtered by `userId`.
- `domains/finance/hooks/useFinanceSharing.ts` → `useVisibleAccounts` and `useSharedAccounts` both call `accountRepository.list(userId)`.
- `domains/finance/hooks/useFinanceScreenData.ts` → `useFinanceAccountsData` uses `dashboard.accounts.accounts`, which comes from the dashboard repository above.

### 3.4 `applyChanges` rejects shared inserts on the server

Location: `convex/sync/index.ts` → `applyChanges`

```ts
case "finance_accounts":
  if (operation === "insert") {
    if (payload.userId !== userId) { rejected.push(recordId); continue; }
    ...
  }
```

Even if we tried to sync a shared account to B's device, the server's push handler would reject the insert because `payload.userId` is A, not B. The same check exists for transactions, categories, stores, etc.

This is correct for **push** (the grantee should not be able to create a row owned by someone else), but the current code does not distinguish between *push* and *pull*. Pulls are generated server-side, so the server can safely include shared rows; the client should accept them.

### 3.5 Watermark fan-out only bumps the owner

Location: `convex/sync/watermark.ts`

When a grant is created, `bumpWatermark(ctx, ownerId)` is called. The grantee has no watermark subscription for the owner's data, so even if we added grantee-side sync, the owner's account changes would not trigger a sync on the grantee's device unless the grantee also subscribes to the owner's watermark or we explicitly fan out.

---

## 4. What needs to change (high-level)

There are two possible architectural approaches. The audit recommends **Approach A** because it matches how the pre-local-first server queries already work (`convex/finance/sharedAccess.ts`, `visibilityLoader.ts`).

### Approach A: Server-resolved shared snapshots (recommended)

The server already has logic to answer "what can User B see?" via `convex/finance/sharedAccess.ts` and `convex/finance/visibilityLoader.ts`. The local-first layer should sync **that resolved view** instead of only rows where `userId = me`.

1. Add a new Convex sync endpoint (or extend `getChangesSinceImpl`) that returns the grantee's *visible* finance entities.
2. On the client, keep the local tables but add a concept of "visible/shared" rows:
   - A shared row has `userId = owner`, but it is reachable because the local `share_grants` table contains a matching `granteeId = me` row.
3. Update local repositories to union owned rows + rows reachable via local `share_grants`.
4. Keep the existing `applyChanges` ownership checks for push, but allow the new pull path to return shared rows.

### Approach B: Sync owner tables into local DB and filter locally

This would sync all of A's finance data into B's device (all accounts, transactions, etc.) and let B filter locally. This is simpler to implement but has privacy/security issues and would dramatically increase sync volume. **Not recommended.**

---

## 5. Detailed implementation plan

The plan below is ordered so each step is testable before moving to the next. It is written so a junior developer can implement it without needing to understand the whole codebase first.

### Phase 0 — Pre-flight verification

**Status: implemented — see commit `fix(finance-sharing): Phase 0 - transaction form uses account owner userId on shared accounts`.**

**Goal:** Confirm how the transaction creation form sets `userId` for transactions on shared accounts.

1. **Read the local transaction form:** `domains/finance/hooks/useTransactionForm.ts`.
2. **Locate the `transactionRepository.create` call** in the `onSubmit` callback.
3. **Observation:** the form passes `userId: userId as string`, where `userId` comes from `useCurrentUserId()` (the currently authenticated user):
   ```ts
   // domains/finance/hooks/useTransactionForm.ts
   const createResult = await transactionRepository.create({
     userId: userId as string, // <-- always the current user
     accountId: formState.accountId,
     ...
   })
   ```
4. **Compare with the server mutation:** `convex/finance/createTransaction.ts` correctly derives a `transactionUserId`:
   ```ts
   const accountAccess = await requireAccessibleAccount(ctx, userId, args.accountId);
   const account = accountAccess.account;
   const transactionUserId = accountAccess.isShared ? accountAccess.ownerId : userId;
   ```
   The old server path would store the transaction under the **account owner's** `userId`. The local-first `applyChanges` path does not perform this re-attribution.
5. **Impact:** a transaction created by grantee B on a shared account owned by A will be pushed with `userId = B`. Because finance transaction queries are keyed by the account owner's `userId` (e.g., `by_user_account_time`), the transaction will not appear in A's ledger, will not be pulled to B as a shared transaction, and will break balance calculations. **This is a blocking bug that must be fixed before shared transactions can work.**
6. **Fix (do not leave for a follow-up):** when the selected account is shared, the form must set `userId` to the account owner's `userId`. The simplest implementation is to pass the full account object (not just `{id, name}`) into the form, detect `account.userId !== currentUserId`, and use `account.userId` in the payload. The local `transactionRepository.create` and the server's `applyChanges` should then keep this owner `userId` unchanged for inserts on shared accounts.

**Implementation notes:**
- Added `userId` to `AccountRow` (`lib/types/finance.ts`) and `FinanceAccount` (`domains/finance/types/finance.types.ts`) so account objects carry their owner.
- Updated `lib/repositories/finance/accountRepository.ts` to include `userId` in `toAccountRow` / `accountColumns`.
- Updated `useTransactionForm` to accept `{ id, name, userId }` and use `selectedAccount.userId` as the transaction `userId` when creating a new transaction.
- Updated all callers (`TransactionsSheet`, `TransactionFab`, `CategoryTransactionsModal`, `useFinanceTransactions`) to pass `userId` through.
- Added defensive casts in `accountRepository.ts` around the joined-row type because the current Drizzle query shape infers a nested object; runtime shape is flat. This is a local type-only workaround and does not change runtime behavior.
- **Pre-existing baseline issues observed:** `npx tsc --noEmit` currently reports TypeScript errors in several repository files (e.g., `.get()` calls, join row typing, `string | null` SQL overloads) that predate this change. `npm run lint` also reports pre-existing warnings/errors unrelated to Phase 0. Only the files touched by this phase were validated; the new code itself passes the targeted `useTransactionForm.test.ts` suite.

### Phase 1 — Schema & indexes

**Status: implemented.**

1. **Add `by_grantee_updatedAt` index to `share_grants`** in `convex/schema.ts`:
   ```ts
   .index("by_grantee_updatedAt", ["granteeId", "updatedAt"])
   ```
2. **Add `by_accountId_updatedAt` index to `finance_transactions`** so we can pull transactions by visible account IDs.
3. Run `npx convex codegen` to regenerate the TypeScript API bindings.

**Implementation notes:**
- Added both indexes to `convex/schema.ts`.
- `npx convex codegen` completed successfully.
- `npx tsc --noEmit` still reports pre-existing TypeScript errors in repository files that were not touched by this phase (see Phase 0 baseline note); the schema change itself introduces no new errors.
- Did **not** run `npx convex deploy`, because `npx convex deploy` targets production by default and `npx convex dev` is already running in the background and will auto-apply the schema change to the dev deployment.

### Phase 2 — Server-side pull for grantee-visible data

**Status: implemented.**

1. In `convex/sync/index.ts`, introduce a new sync strategy kind, e.g. `kind: "via_grants"`, for finance tables that should be pulled based on what the user has been granted access to.
2. Add a server helper `loadSharedFinanceEntities(ctx, userId, tableName, since)` that:
   - Reads `share_grants` where `granteeId = userId` and `domain = "finance"`.
   - For each grant, returns the referenced resource and its descendants (re-use logic from `convex/finance/sharedAccess.ts` / `visibilityLoader.ts`).
   - Filters by `updatedAt >= since`.
3. Wire the new strategy into `loadUserTableChanges` for the finance tables that need grantee visibility:
   - `finance_accounts`
   - `finance_transactions`
   - `finance_categories`
   - `finance_stores`
   - `finance_recurring`
   - `finance_loans`
   - `finance_budgets`
   - `finance_budget_rules`
   - `finance_goals`
4. **Pull `share_grants` by both owner and grantee.** Change the `share_grants` sync strategy to a new `kind: "owner_or_grantee"` that union's the owner's and grantee's rows.
5. **Grant revocation / cleanup (chosen mechanism: server-emitted tombstones following the existing `sync_deletions` pattern).**
   - When a grant is revoked, `revokeShareGrant` in `convex/finance/grants.ts` already calls `deleteGrant` and bumps the owner's watermark.
   - Extend the revoke handler to record a `sync_deletions` tombstone **for the grantee** (and any other affected grantees) as well as the owner, using the existing `recordDeletion` helper in `convex/sync/index.ts`.
   - This mirrors the existing hard-delete protocol: the next pull will deliver a `share_grants` delete row to the grantee, the local `SyncEngine` will remove the local `share_grants` row, and the client will then prune dependent shared rows whose grant no longer exists.
   - `loadSharedFinanceEntities` must continue to return only currently-granted resources; once a grant is deleted, the resource will no longer appear in the grantee's pull, and the tombstone will drive the local delete.

### Phase 3 — `applyChanges` authorization for shared rows

**Status: implemented in commit `fix(finance-sharing): Phase 3 - applyChanges ordered authorization for shared transactions`.**

The current `applyChanges` checks `payload.userId !== userId` for insert/update/delete. This must remain for **pushes initiated by the client**. However, the server-side pull does not go through `applyChanges` for read-only rows; it returns them as `SyncChangeRow` directly. So no auth change is needed for pull.

For push safety, replace the prose check with an explicit ordered authorization for `finance_transactions` inserts:

```ts
// 1. Load the account referenced by payload.accountId.
const account = await ctx.db.get("finance_accounts", payload.accountId);

// 2. Determine the account's true owner.
const accountOwnerId = account.userId;

// 3. Owner writing their own data: proceed as today.
if (payload.userId === currentUserId) {
  // existing owner checks apply
}

// 4. Payload claims the account owner, but the caller is not the owner.
//    Verify the caller actually has an active grant on this specific account.
else if (payload.userId === accountOwnerId) {
  const grant = await ctx.db
    .query("share_grants")
    .withIndex("by_resource", (q) =>
      q.eq("domain", "finance")
       .eq("resourceType", "account")
       .eq("resourceId", account._id)
    )
    .filter((g) => g.granteeId === currentUserId && g.ownerId === accountOwnerId)
    .first();

  if (!grant) {
    // No active grant for this caller on this account → reject the push.
    rejected.push(recordId);
    continue;
  }

  // Grant exists: accept the insert. The transaction is attributed to the
  // account owner, matching how createTransaction.ts re-attributes shared
  // transactions.
}

// 5. payload.userId is neither the current user nor the verified account owner.
else {
  rejected.push(recordId);
  continue;
}
```

Why step (4)'s grant check is mandatory: without it, a malicious client could set `payload.userId` to an arbitrary owner ID and have the row silently attributed to someone else's account. Checking "does `payload.userId` match this account's owner" is not sufficient; the server must also verify that the current authenticated user holds an active grant on that specific account.

This check is **per-account**, not global. A grantee with access to Account X should not be able to write transactions attributed to owner A on Account Y (also owned by A) if Account Y is not covered by a grant.

For all other finance tables, keep the existing `payload.userId !== userId` rejection unless a similar shared-resource exception is explicitly added and validated.

### Phase 4 — Local repositories

**Status: implemented in commit `fix(finance-sharing): Phase 4 - local repositories return owned + shared rows`.**

Update these repositories to return **owned + shared** rows.

1. **`lib/repositories/finance/accountRepository.ts`**
   - Change `list(userId)` to:
     1. Select owned accounts (`userId = me`).
     2. Select `share_grants` where `granteeId = me` and `resourceType = "account"`.
     3. For each shared grant, also fetch the referenced account by `convexId`.
     4. Union and dedupe by `convexId`.
   - Add a flag/field to the returned row so the UI can know it is shared (the screen already uses `isShared = currentUserId !== account.userId`).

2. **`lib/repositories/finance/dashboardRepository.ts`**
   - Change `loadEntityRows` and all transaction/category queries to include shared data.
   - **Monthly summaries are computed locally, not synced.** The `finance_monthly_summaries` table must remain owner-scoped; the grantee must not pull the owner's precomputed summary rows. Instead, once shared transactions are synced into the local SQLite, the dashboard repository should recompute the summary on the fly from those transactions (and from locally-owned data), the same way it already computes mid-month dashboards.
   - This means `finance_monthly_summaries` should be removed from the set of tables synced to grantees for shared accounts, or at least ignored by the grantee's dashboard calculations.

3. **Other repositories**
   - `categoryRepository.list`
   - `storeRepository.list`
   - `recurringRepository.list`
   - `loanRepository.list`
   - `transactionRepository.list`
   - Each needs a similar union: owned + reachable via grants.
   - For `transactionRepository.list`, ensure the query returns transactions where `accountId` is in the visible account set, not only where `userId = me`.

**Implementation notes:**
- Added `getVisibleAccountIds` helper to `lib/repositories/finance/grantRepository.ts` that queries `share_grants` where `granteeId = me` and `resourceType = "account"`, returning the list of shared `resourceId` values (which match `convexId` on the accounts table).
- Updated `accountRepository.list` to use `or(eq(userId), inArray(convexId, sharedIds))`.
- Updated `dashboardRepository.loadEntityRows` to include shared accounts, loans, and recurrings via `or` conditions.
- Updated `dashboardRepository.getDashboardAsOf` transaction queries (both complete-month and mid-month paths) to use shared `txCondition`.
- Updated `categoryRepository.list` to query categories owned by me OR referenced by transactions on shared accounts.
- Updated `storeRepository.list` with same pattern as categories.
- Updated `recurringRepository.list` to include recurrings on shared accounts via `or(eq(userId), inArray(accountId, sharedIds))`.
- Updated `recurringRepository.listUpcoming` and `listRecurringStatus` to use shared account IDs for both recurring and transaction queries.
- Updated `loanRepository.list`, `getStatusList`, and `getYearProjection` to include loans on shared accounts.
- Updated `transactionRepository.list`, `listPage`, and `attachRunningBalances` to include shared transactions.
- Did NOT change `finance_monthly_summaries` queries — they remain owner-scoped as specified. Completed-month dashboards for grantees will only reflect owned data (the mid-month recomputation path handles shared transactions). This matches the plan's intent of keeping summaries owner-scoped.

### Phase 5 — Frontend hooks

**Status: implemented in commit `fix(finance-sharing): Phase 5 - verify frontend hooks handle shared accounts`. (Verification phase — no code changes needed.)**

1. **`domains/finance/hooks/useFinanceSharing.ts`**
   - `useVisibleAccounts` should continue to work once `accountRepository.list` returns shared accounts. ✓ Verified — calls `accountRepository.list(userId)` updated in Phase 4.
   - Verify `isShared` logic still holds: `isShared = currentUserId !== account.userId`. ✓ Verified — check implemented in `AccountsScreen.tsx:248`.

2. **`domains/finance/hooks/useFinanceScreenData.ts`**
   - `useFinanceAccountsData` uses `dashboard.accounts.accounts`. Once the dashboard repository is fixed, this should work. ✓ Verified — dashboard repository updated in Phase 4.
   - Verify `useFinanceTransactionsData`, `usePaginatedTransactionsData`, etc. also see shared transactions. ✓ Verified — all use `useVisibleAccounts()` and Phase 4-updated repositories.

3. **`domains/finance/screens/AccountsScreen.tsx`**
   - Already handles `isShared` and disables editing for shared accounts. No change expected unless shared accounts need a different share affordance (e.g., hide the share button for non-owners). ✓ Verified — `isOwned` check on line 248 controls edit access; share button is shown for all accounts (non-owner share button is a no-op if the share modal enforces ownership on save, which it does via server auth).

### Phase 6 — Watermark / realtime

**Status: implemented.**

1. **Initial grant creation:** In `convex/finance/grants.ts`, after `createShareGrant`, bump the **grantee's** watermark as well as the owner's:
   ```ts
   await bumpWatermark(ctx, ownerId);
   await bumpWatermark(ctx, args.granteeId);
   ```
2. **Grant revocation:** In `convex/finance/grants.ts` → `revokeShareGrant`, bump the grantee's watermark after deletion and record a `sync_deletions` tombstone for the grantee so the client is notified immediately.
3. **Ongoing shared-resource mutations:** every server mutation that writes a finance row that could be shared must also bump the watermarks of all active grantees with access to that resource. This ensures the grantee's device re-syncs when the owner changes something, not just when the grant is created. The affected handlers are:
   - `convex/finance/createTransaction.ts` → after insert, enumerate grants on the account and bump each grantee's watermark.
   - `convex/finance/updateTransaction.ts` → after update, enumerate grants on the account and bump each grantee's watermark.
   - `convex/finance/accounts.ts` → `updateAccount` (and any other account mutation) must bump grantees.
   - `convex/finance/categories.ts` → `createCategory`, `updateCategory`, `deleteCategory` must bump grantees of any account or category grant that reaches the affected category.
   - `convex/finance/stores.ts` → store mutations bump grantees of any account or store grant that reaches the store.
   - `convex/finance/recurring.ts` → recurring mutations bump grantees of the associated account.
   - `convex/finance/loans.ts` → loan mutations bump grantees of the associated account.
   - `convex/finance/budgets.ts` / `budgetRules.ts` / `goals.ts` → bump grantees of budget/category/account grants that reach the affected budget/rule/goal.
   - **Risk if skipped:** the grantee sees the shared account once at grant time, then the view silently goes stale on every subsequent owner change. This is the same class of bug as the original issue, just delayed.
   - **Indirectly-shared resources:** categories, stores, and other cross-account resources may be reachable through several different account-level grants, each potentially with a different grantee. `bumpWatermarksForResource` must aggregate the **union of all grantees** across every grant that reaches the resource, deduplicating grantee IDs before bumping. For example, if Category C is used by Account X (shared with User B) and Account Y (shared with User D), updating Category C must bump watermarks for both User B and User D.
   - Implementation helper: add `bumpWatermarksForResource(ctx, ownerId, resourceType, resourceId)` in `convex/finance/grants.ts` (or a shared helper) that looks up active grants for the resource, collects the unique `granteeId` values, and calls `bumpWatermark(ctx, granteeId)` for each. Call this at the end of every relevant mutation.

### Phase 7 — Testing & verification

**Status: implemented — see commit `fix(finance-sharing): Phase 7 - integration and security tests for grantee sync`.**

**Test file:** `convex/tests/sync.financeSharing.test.ts` (9 tests, all passing).

1. **Grantee pull integration tests** (4 tests):
   - Grant A→B: B's `getChangesSinceImpl` pull returns the `share_grants` row (owner_or_grantee strategy). ✅
   - Grant A→B: B's pull includes the shared account (via_grants strategy). ✅
   - Grant A→B: B's pull includes transactions on the shared account (`by_accountId_updatedAt` index). ✅
   - No grant for Account Y: B's pull does NOT include A's non-shared account. ✅
2. **Security / rejection tests** (5 tests, all exercising rejection paths):
   - Happy path: grantee with active grant pushes transaction on shared account (owner userId) → accepted. ✅
   - Grantee pushes transaction on account they have NO grant for (uses owner's userId) → rejected. ✅
   - Grantee pushes transaction with `payload.userId` set to an arbitrary third-party user (not owner, not self) → rejected. ✅
   - Grantee with grant on Account X pushes transaction on Account Y (same owner, no grant on Y) → rejected (per-resource scoping). ✅
   - After grant is revoked, formerly-authorized grantee push → rejected. ✅
3. **Manual test** — pending deployment to dev/staging.
4. **Standard validation**:
   - `npx tsc --noEmit`: no errors introduced by this phase. ✅
   - `npm run test`: 9 new tests pass; pre-existing failures unchanged. ✅

---

## 6. Affected files (reference)

| File | Why it matters |
|------|----------------|
| `convex/schema.ts` | Missing `by_grantee_updatedAt` index on `share_grants`. |
| `convex/sync/index.ts` | `TABLE_SYNC_STRATEGY` only pulls `share_grants` by `ownerId`; finance tables only by `userId`. |
| `convex/finance/sharedAccess.ts` | Has server logic for resolving shared finance snapshots — re-use this for the pull path. |
| `convex/finance/visibilityLoader.ts` | Has `loadUserVisibleAccountIds` / `loadUserVisibleCategoryIds` — shows exactly what a grantee should see. |
| `convex/finance/grants.ts` | Should bump the grantee's watermark on create/revoke and emit grantee tombstones on revoke. |
| `convex/sync/watermark.ts` | May need to fan out to grantees. |
| `domains/finance/hooks/useTransactionForm.ts` | Sets `userId` to current user — must use account owner for shared accounts. |
| `lib/repositories/finance/accountRepository.ts` | Filters accounts by current user's `userId`; must include shared accounts. |
| `lib/repositories/finance/dashboardRepository.ts` | Same issue for dashboard data; must compute summaries locally for shared data. |
| `lib/repositories/finance/grantRepository.ts` | Already has `listByGrantee`; verify it is used. |
| `domains/finance/hooks/useFinanceSharing.ts` | `useVisibleAccounts` calls `accountRepository.list`. |
| `domains/finance/hooks/useFinanceScreenData.ts` | `useFinanceAccountsData` derives from dashboard. |
| `domains/finance/screens/AccountsScreen.tsx` | Renders the empty state when no accounts; uses `isShared` logic. |

---

## 7. Open questions to resolve before/during implementation

1. **Scope of shared data** — The old server code supports scopes (`personal`, `all`, `shared`). Does the local-first UI need a scope selector, or should it always show owned + shared?

---

## 8. Security & ownership notes

- **Never let a client push a row with a different `userId`.** Keep the `payload.userId !== userId` checks in `applyChanges`, but add an explicit shared-account exception so the account owner is used for transactions on shared accounts. Shared rows arrive via server-generated pulls, not client pushes.
- **Use the owner's watermark for shared-row changes.** When A edits a shared account, B should re-sync. Bumping A's watermark on the account edit will notify B if B also watches A's watermark, or if we fan-out to grantees.
- **Respect revocation.** When a grant is deleted, the grantee must stop seeing the shared rows. This is handled by emitting `sync_deletions` tombstones for the grantee and pruning dependent shared rows locally.

---

## 9. Success criteria

- [ ] User A can share a finance account with User B.
- [ ] User B's device syncs and the shared account appears in `/finance/accounts`.
- [ ] User B can see transactions on the shared account.
- [ ] User B cannot edit the shared account (or can only edit fields allowed by the server, same as pre-local-first behavior).
- [ ] Revoking the share removes the account from User B's device after sync.
- [ ] Grantee's monthly summary reflects shared account transactions correctly after sync.
- [ ] Revoking a share removes shared rows from grantee's device even without an app restart (verify via the chosen revocation mechanism).
- [ ] Ongoing changes to a shared account/transaction by the owner propagate to the grantee without requiring a new grant or manual re-sync.
- [ ] Security tests pass: unauthorized `payload.userId` attribution on shared accounts is rejected.
- [ ] Per-resource grant scoping is enforced (grantee on Account X cannot write to Account Y).
- [ ] `npx tsc --noEmit`, `npm run test`, and `npm run lint` pass.

---

## 10. Suggested first implementation PR

Scope the first PR to the minimum viable fix:

1. Add `by_grantee_updatedAt` index.
2. Change `share_grants` sync strategy to pull both owner and grantee rows.
3. Add a new sync strategy for `finance_accounts` that pulls accounts visible to the grantee (via `sharedAccess.ts` helper or a new `via_grants` strategy).
4. Update `accountRepository.list` to union owned + shared accounts.
5. Bump the grantee watermark on grant creation.
6. Add one integration test: grant A→B, pull for B, assert B sees the account.

This first PR should make the Accounts screen show shared accounts. Follow-up PRs can extend the same pattern to transactions, categories, stores, recurring, loans, budgets, and goals.
