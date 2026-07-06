# Sharing System Redesign — Progress & Resume Plan

> Working doc for the finance sharing-system rebuild. Read this top-to-bottom
> to resume in a fresh session. Status as of this checkpoint: **backend
> redesign + frontend hooks DONE and `npx tsc --noEmit` is CLEAN**. The old
> engine still physically exists (unused by consumers) and is deleted in
> Phase 5.

---

## 1. Why (the bug) and the decision

**Reported bug (prod):** user `jx78gfgfjzb5aqfmhm85agd65181me1n` sees
transactions that user `jx7f44ec2605t00k1bncc5hqx981p4dq` does not, even though
both share all accounts.

**Root cause (code-verified):** the owner read path and the grantee read path
for the *same* account used different bounds/ordering. Owner: `by_user_time`,
cap 300, windowed. Grantee: traversal capped at `maxFanout=100`, `by_account_day`
ascending (oldest 100). So any shared account with >100 txns → grantee saw a
smaller, older subset. Whoever owned the high-volume accounts saw more.

**Decision — Option B (full redesign):**
- One unified sharing system; delete the whole old generic engine.
- Keep account **and** category/store/budget sharing.
- Group machinery removed entirely, incl. stripping `groupId` columns + group
  indexes from finance tables, deleting `finance_groups`/`finance_group_members`
  and all `social_group*` tables (bigger migration accepted).
- Scope collapses to **Mine** (`personal`, owned only) / **All** (`all`, owned +
  shared). No `group`, no separate `shared` scope.
- Revocation = hard-delete the grant row.
- Migrate existing active prod grants into the new model.

**Implementation decisions locked in:**
- `resourceType` stored WITHOUT domain prefix: `"account"|"category"|"store"|"budget"`;
  separate `domain` field = `"finance"`.
- Grantee-created transactions keep `userId = grantee`; reads key by `accountId`.
- Backend scope union still accepts `personal|group|all|shared` literals during
  transition; `scopeToAccessMode` maps `personal→"mine"`, everything else→`"all"`.
- Shared/all reads order most-recent-first.

---

## 2. New architecture

**Principle:** authorization at the resource root (account/category/store/budget
grant). Everything account-scoped (transactions, loans, recurring) cascades by
`accountId`. A child doc (category/store) referenced by an authorized transaction
is resolved by id for display without its own grant. Owner and grantee read
through the SAME id sets with the SAME bounds → symmetric by construction.

**New generic core** — `convex/shared/sharing/`:
- Table `share_grants` `{ ownerId, granteeId, domain, resourceType, resourceId, createdAt }`.
  Indexes: `by_grantee_domain [granteeId, domain]`, `by_owner_grantee [ownerId, granteeId]`,
  `by_resource [domain, resourceType, resourceId]`, `by_owner_resource [ownerId, domain, resourceType, resourceId]`.
- `grants.ts` helpers: `listGrantsForGrantee`, `listGrantsByOwner`,
  `listGrantsForResource`, `findGrant`, `createGrant` (idempotent),
  `deleteGrant` (hard delete), `shareResourceValidator`, `ShareResource` type.

**Finance access resolver** — `convex/finance/access.ts`:
- `resolveFinanceAccess(ctx, userId, "mine"|"all") → { accountIds, categoryIds, storeIds, budgetIds, accountOwner }`.
- `FINANCE_DOMAIN = "finance"`, `FinanceResourceType`, `canAccessAccount`.

**Finance grants public API** — `convex/finance/grants.ts`:
- `createShareGrant({ granteeId, resourceType, resourceId })`
- `revokeShareGrant({ grantId })` (owner OR grantee may revoke; hard delete)
- `listGrantsForEntity({ resourceType, resourceId })` → grants for requester's own entity
- `listMyGrants()` → all finance grants issued by requester
- Serialized shape: `{ grantId, ownerId, granteeId, resourceType, resourceId, createdAt }`

---

## 3. What is DONE (all compiles; `npx tsc --noEmit` clean)

### Phase 1 — new core (complete)
- `convex/schema.ts`: added `share_grants` table (near `social_share_revocations`).
- `convex/shared/sharing/grants.ts` + `index.ts` (NEW).
- `convex/finance/access.ts` (NEW).
- `convex/finance/grants.ts` (NEW).

### Phase 2 — reads (transactions + snapshots) (complete)
- `convex/finance/transactionHelpers.ts`:
  - Added `scopeToAccessMode` (exported), `msToUtcDayKey`, `loadExpandedLinesForAccounts`,
    `loadAccessibleExpandedLinesInRange` (exported).
  - Rewrote `listAllFinanceTransactions` / `listFinanceTransactionsInMonth`
    (+`…UpTo` variants) to the accessible-account model (`userGroupIds` ignored via `void`).
  - Deleted `loadOwnedExpandedLinesInRange` and `mergeAndDedupeLines`.
  - `listSharedFinanceTransactions` → no-op shim returning `[]` (sharing now folded
    into the accessible loaders).
  - **Write auth repointed to `share_grants`:** `requireAccessibleAccount`,
    `requireAccessibleCategory`, `requireAccessibleStore`, `assertUserCanWrite`,
    `hasBudgetRootGrant`, `hasCategoryOrAncestorGrant`, and `hasAnyAccountGrantFromOwner`
    now use a new `hasResourceGrant(ctx, userId, resourceType, resourceId)` helper
    backed by `listGrantsForGrantee`. Imports `FINANCE_DOMAIN` + `listGrantsForGrantee`.
  - `SharedFinanceSnapshot` type import repointed to `./sharedAccess`.
- `convex/finance/listTransactions.ts`:
  - `listTransactions` query → accessible loader (removed shared merge, `mergeLines`,
    the `console.log`). Imports `loadAccessibleExpandedLinesInRange`.
  - `listTransactionsPage` **`all` branch** → `loadAccessibleExpandedLinesInRange`
    + in-memory cursor pagination (owner + grantee symmetric). `personal` branch
    unchanged (owned via `by_user_time`). Group/shared branches remain but are
    effectively dead.
- `convex/finance/sharedAccess.ts` (NEW — the **bridge**): re-implements the
  grantee-side snapshots from `share_grants`. Exports `SharedFinanceSnapshot`,
  `SharedCategorySnapshot`, `SharedStoreSnapshot`, `collectSharedDocs`,
  `loadSharedFinanceSnapshots`, `loadSharedCategorySnapshots`, `loadSharedStoreSnapshots`.
  - **Snapshots carry NO transactions** (`transactions: []`) to avoid double-counting
    — money now flows through the unified account-id loaders.
  - Account root → account + loans + recurring + categories/stores referenced by
    the account's txns + rules/goals for those categories.
  - Category root → category + descendants + rules + goals. Store root → store.
    Budget root → budget + its rules + goals.
- `convex/finance/visibilityLoader.ts`: **KEPT** (owner-side visibility engine),
  repointed off `social_share_grants` → `share_grants` via `listGrantsForGrantee` /
  `listGrantsByOwner` + `FINANCE_DOMAIN`. (`loadUserVisibleAccountIds`,
  `loadUserVisibleBudgetIds`, `loadUserVisibleCategoryIds`.)
- Repointed all snapshot consumers' imports `./sharedVisibility → ./sharedAccess`:
  `categories.ts`, `dashboard.ts`, `accounts.ts`, `recurring.ts`, `stores.ts`,
  `transactionHelpers.ts`, `budgetRules.ts`, `loans.ts`, `budgetTree.ts`,
  `budgetEngine.ts`, `financeGoals.ts`.
- `budgetRules.ts`: removed the `snap.access.root` usage (bridge has no `access`
  field); now derives accessible categories from `snap.categories` + rule `categoryId`s.

### Phase 3 — frontend (mostly complete)
- `domains/finance/hooks/useFinanceSharing.ts`: rewritten to new API.
  - `useVisibleAccounts` → `api['finance/accounts'].listAccounts` (scope params).
  - `useSharedAccounts` → `listAccounts { scope: 'all' }`.
  - `useGrantsForAccount` → `api['finance/grants'].listGrantsForEntity`.
  - `useMyIssuedGrants` → `api['finance/grants'].listMyGrants`.
  - `useEntityVisibility` → grant-based (`listGrantsForEntity`), simplified
    `FriendVisibilityInfo` (cascadeSources always `[]`, effectiveAccess = hasDirectGrant).
  - `FinanceGrantListItem` new shape; `Id<'share_grants'>`.
- `domains/finance/hooks/useShareAccountModal.ts`, `useShareBudgetModal.ts`,
  `useShareCategoryModal.ts`, `useShareStoreModal.ts`: all migrated to
  `createShareGrant` / `revokeShareGrant({ grantId })` / `listGrantsForEntity`,
  `Id<'share_grants'>`, `resourceType`/`resourceId` (removed `buildGrantRoot`).
- `domains/finance/components/forms/ShareEntitySheet.tsx`: `grant.grantedAt → grant.createdAt`.
- `domains/finance/context/FinanceScopeProvider.tsx`: dropped
  `api['finance/groups'].listUserGroups`; `groups` always `[]` (group scope inert).
- `domains/finance/hooks/usePaginatedTransactions.ts`: removed the separate
  `listSharedTransactions` query + merge — `listTransactionsPage 'all'` now unifies
  owned + shared.

---

## 4. What REMAINS

### Phase 3 leftovers (verify first in new session)
- Re-grep the WHOLE frontend for stragglers referencing deleted APIs BEFORE
  deleting backend files:
  ```
  grep -rnE "finance/visibility|finance/visibilityCheck|social/grants|social/revocations|finance/groups|listVisibleAccounts|checkEntityEffectiveVisibility|listGrantsForFinanceEntity|listGrantsCreatedByUser|createFinanceGrant" domains/ app/ components/ lib/ shared/
  ```
  Known remaining (non-blocking): `domains/finance/hooks/financeSharing.test.ts`
  (structure test asserting OLD strings — rewrite in Phase 6),
  `domains/finance/hooks/useCategoryForm.ts:17` (a stale code comment only).
- Consider a real **Mine/All scope selector UI** (optional). Current provider
  still exposes `isGroup`/`isShared` but they never activate. `finance.types`
  `FinanceScope` union + `financeScopeUtils` group logic can stay (inert) or be
  trimmed. Low priority; not blocking.

### Phase 2 write-mutation verification (should already work via helpers)
- `requireAccessibleAccount` etc. are the choke points and already repointed.
  Spot-check `convex/finance/createTransaction.ts`, `updateTransaction.ts`,
  `transactionEnhancements.ts`, `recurring.ts`, `loans.ts` still call the
  `requireAccessible*` helpers (they do) — no per-file change expected. Add a test
  in Phase 6 for "grantee can create a tx on a shared account".

### Phase 4 — prod data migration (`@convex-dev/migrations`)
Order matters (widen → migrate → narrow):
1. **Migrate grants:** for each `social_share_grants` row with `isActive && !revokedAt`
   and `root.domainId === "finance"`, insert a `share_grants` row
   `{ ownerId, granteeId, domain: "finance", resourceType: root.entityType,
   resourceId: root.entityId, createdAt: grantedAt }`. Idempotent (skip if exists
   via `findGrant`).
2. **Strip groupId + delete group data:** unset `groupId` on all
   `finance_transactions/accounts/categories/recurring/budgets/budget_rules` docs
   (any table that has it); delete all `finance_groups`, `finance_group_members`,
   `social_groups`, `social_group_members`, `social_group_invites`,
   `social_group_grants`, `social_share_revocations`, and finally
   `social_share_grants` rows.
- Run on **dev** first (`--deployment dev`), verify, then prod. Follow the
  Production Safety rules in AGENTS.md. Never `--push` to prod.
- Deployments: dev `joyous-goldfinch-620`, prod `mild-echidna-341`.

### Phase 5 — delete old engine + narrow schema
Delete (verify zero importers first with grep):
- `convex/finance/`: `sharedVisibility.ts`, `shareTraversal.ts`, `shareContract.ts`,
  `visibility.ts`, `visibilityCheck.ts`, `groups.ts`.
  - NOTE: KEEP `visibilityLoader.ts` (repointed, still used by budget/category/goals).
- `convex/social/`: `grants.ts`, `grantLookups.ts`, `groups.ts`, `revocations.ts`.
- `convex/shared/social/`: `contracts.ts`, `resolver.ts`, `testHelpers.ts`,
  `inviteTokens.ts`. Trim `types.ts`, `validators.ts`, `helpers.ts`, `index.ts` to
  friends-only (keep `canonicalFriendPair`, friendship guards, `entityRootValidator`
  only if still referenced by schema during transition — remove once schema narrowed).
- `convex/workout/shareContract.ts`.
- Then remove from `convex/schema.ts`: `social_share_grants`, `social_group_grants`,
  `social_group_members`, `social_group_invites`, `social_groups`,
  `social_share_revocations`, `finance_groups`, `finance_group_members`; strip
  `groupId` field + `by_group*` / `by_groupId_*` indexes from finance tables
  (`finance_transactions`, `finance_accounts`, `finance_categories`,
  `finance_recurring`, `finance_budgets`, `finance_budget_rules`, `finance_stores`).
  Schema narrowing must come AFTER the data migration unsets those fields/rows.
- `convex/finance/scope.ts`: `getUserGroupIds`, `matchesScope`, `normalizeScopeArgs`,
  `requireGroupMembership`, `getScopedRows` — most consumers now ignore
  `userGroupIds`. Trim/remove once callers are cleaned; keep `ScopeArgs`/`FinanceScope`
  type (still referenced) or simplify the union to `personal|all`.
- Run `npx convex codegen` after deletions; fix any dangling `api.*` references.

### Phase 6 — tests + validation
- **Rewrite** (currently seed via old `api.social.grants.createFinanceGrant`):
  - `convex/tests/finance.dashboardQueries.test.ts` (3 shared window/cutoff tests)
    → seed via `api.finance.grants.createShareGrant`.
  - `convex/tests/finance.visibility.test.ts` (old `visibility.ts` queries + `scope:"shared"`)
    → rewrite against new access model or delete.
  - `convex/tests/finance.grants.test.ts`, `finance.shareContract.test.ts`,
    `finance.budgetShare.test.ts`, `*OwnerVisibility.test.ts`,
    `finance.accountBalanceBackfill.test.ts` → migrate to `createShareGrant`.
- **Delete** engine-only tests: `grantLookups.test.ts`, `visibilityLoader.test.ts`
  (or rewrite for repointed loader), `social-sharing.foundation.test.ts`,
  `groupInviteHardening.test.ts`.
- **Frontend structure tests:** `domains/finance/hooks/financeSharing.test.ts`
  (asserts old `api['finance/visibility']...` / `api['social/grants']...` strings)
  and `domains/finance/components/forms/shareAccountModal.test.ts` → update strings.
- **Add** a regression test: two users share an account with >100 txns → both
  `listTransactions`/`listTransactionsPage` return identical id sets (symmetry).
- **Add** a write test: grantee creates a tx on a shared account; owner sees it.
- i18n: keep `finance.share_*` keys; drop any group-only keys (`errors.social_grant_*`
  can stay — still thrown by `finance/grants.ts`).

---

## 5. Test baseline (for regression comparison)
After the transaction-read rewrite, `npx vitest run convex/tests/` = **9 failed / 785**,
all accounted for (NONE are real regressions from the redesign):
- 2 `finance.visibility.test.ts` — old engine + `scope:"shared"` (delete in Phase 6).
- 3 `finance.dashboardQueries.test.ts` shared window/cutoff — seed via OLD
  `createFinanceGrant`; fixed when tests migrate to `createShareGrant`.
- 2 dashboardQueries loan double-count + 2 `finance.loans` — PRE-EXISTING baseline
  per AGENTS.md (loan math untouched).

Whole-project `npx tsc --noEmit` = CLEAN.

---

## 6. Validation commands
```bash
npx tsc --noEmit            # authoritative typecheck (currently CLEAN)
npx convex codegen         # after adding/renaming/deleting convex files
npm run test               # vitest
npx vitest run convex/tests/finance.grants.test.ts   # single file
npm run lint               # expo lint + domain-boundary check
npm run check-domains
```
Dev DB inline query pattern (read-only, admin) for prod/dev inspection is in AGENTS.md.

---

## 7. Gotchas / rationale to remember
- **No double-counting:** the bridge snapshots deliberately return `transactions: []`.
  Transaction money flows ONLY through the accessible-account loaders
  (`loadAccessibleExpandedLinesInRange` and `budgetEngine.loadMonthTransactions`,
  which now include shared accounts via the repointed `loadUserVisibleAccountIds`).
  If you re-add txns to snapshots, budget/dashboard will double-count.
- **Two transaction loaders both include shared now:** `loadUserVisibleAccountIds`
  (owner-side, used by budgetEngine/budgetTree/categories/financeGoals) AND
  `resolveFinanceAccess` (used by the transaction loaders) both read `share_grants`.
  Keep them consistent.
- **`listTransactionsPage` deep pagination:** the `all` branch loads the bounded
  accessible set (≤300 most-recent, 5-yr window) and paginates in memory. Deep
  history beyond ~300 rows won't page in `all` scope (acceptable per plan; `personal`
  still true-paginates via `by_user_time`).
- **Old files still present but unused** until Phase 5 — the build is intentionally
  green in this hybrid state.
- **`by_account_day` index is central** and MUST be kept when narrowing schema.
