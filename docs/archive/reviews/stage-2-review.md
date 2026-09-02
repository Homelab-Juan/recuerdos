# Review: Stage 2 persistent finance tab routing

## Status
PASS_WITH_COMMENTS

## Summary
The worktree implements mounted finance tab screens with URL-based visibility and retains a Slot path for secondary routes. The main routing shape is sound, but coverage is contract-only and does not verify Expo Router runtime behavior, deep-link rendering, or back/gesture history.

## Requirements Verification
- Persistent mounted screens: implemented; all five configured screens are rendered once and hidden with `display: none`.
- Deep links `/finance`, `/finance/budget`, `/finance/wealth`, `/finance/recurrentes`: implemented by pathname mapping, including trailing-slash normalization.
- Existing configuration navigation: configuration is included as a persistent screen and its route wrapper is inert.
- Secondary routes and Slot reachability: pathname fallback returns `<Slot />` for non-tab `/finance/*` routes; static inspection supports this, but no runtime test proves it.
- Setup gate: retained before tab/secondary content selection.
- Wealth internal tabs and non-finance sections: no changes found.
- Dependencies: no new dependency.

## Code Quality Findings
- **Minor:** The five route wrappers no longer provide the previous `RouteErrorBoundary`; screen exceptions on persistent tabs will no longer receive the prior route-level error handling. Confirm this intentional tradeoff or preserve the boundary around each mounted screen.
- **Minor:** `FinanceShell.test.ts` and `tabRoutes.test.ts` are source/utility contract tests only. They do not mount the shell, mock `usePathname`/`Slot`, or exercise a deep link, secondary route, tab state preservation, setup gate, or navigation history. Add focused runtime/integration coverage before relying on this as a routing regression guard.
- Back/gesture behavior cannot be established from the current tests. The implementation avoids changing router navigation calls, but the manually mounted views do not themselves establish native screen-stack semantics.

## Boundary Violations
No new `lib/ -> convex/` or cross-domain internal import violation found. Existing `lib/convex`/sync/auth adapter imports are architectural exceptions; finance imports are same-domain.

## Test Results
- `npm run test`: **FAIL**, 154 passed files / 2 failed files; 1458 passed tests / 2 failed tests. Failures are the documented pre-existing `convex/tests/transactionTime.test.ts` and `domains/finance/screens/LoanDetailScreen.test.ts` failures; no Stage 2 test failed.
- `git diff`: reviewed all current tracked and untracked Stage 2 files.
- Boundary grep: no new boundary violations found.
- `npm run check-domains` / sync check: unavailable in this environment due command-policy restrictions.

## Verdict
Accept with comments. No major blocker is demonstrated by static review, but runtime route/back-gesture coverage is a release-risk gap. Preserve or explicitly waive the removed error boundary, and add runtime tests if navigation behavior is critical.

### stage-2
- **Commit**: worktree (no commit present)
- **Behavior match**: partial — routing intent and setup gate match; runtime deep-link/history behavior is unverified and route error boundaries were removed
- **Scope creep**: none observed
- **Rule violations**: no one-task commit exists yet; otherwise none observed
- **Boundary violations**: none found
- **Verdict**: accept
