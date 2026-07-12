# Task 25 — Final verification pass

## Goal
Run the full verification suite: typecheck, lint, domain boundary check, tests, and a manual end-to-end validation. Fix any regressions.

## Context
- After 24 tasks of implementation, there may be type errors, lint violations, domain boundary violations, or test failures
- This task catches all regressions before Phase 2 is considered complete
- Test baseline: ~1165 tests pass (a few pre-existing failures are unrelated to most work)

## Invariants
- All architecture invariants must hold (see master reference)
- No Convex imports in `lib/types/` or `lib/repositories/`
- Screens only import hooks, never repositories directly

## Steps

**Step 1:** `npx tsc --noEmit` — fix any type errors. Pay special attention to:
- Branded type mismatches (string vs. `AccountId` etc.)
- Repository return types not matching hook expectations
- Missing `syncedAt`/`convexId` columns in any Drizzle table
- Any `Id<'...'>` that should be a branded type

**Step 2:** `npm run lint` — fix any lint violations. Check specifically:
- `no-restricted-imports` violations (Convex imports in `lib/` code)
- Domain boundary violations (cross-domain deep imports)
- Unused imports after hook rewrites

**Step 3:** `npm run check-domains` — run the domain boundary check specifically. Ensure no domain reaches into another domain's internal files.

**Step 4:** `npm run test` — run all tests. Address issues:
- A rotating Convex failure in `finance.cycleClose` is flaky — re-run once to confirm
- Any NEW stable failure is a regression that must be fixed
- Pay special attention to finance-related tests since the most complex changes were in Block C

**Step 5:** Verify no Convex imports leaked into:
- `lib/types/` (check: `grep -r "convex/_generated" lib/types/`)
- `lib/repositories/` (check: `grep -r "from ['\"]convex" lib/repositories/`)

**Step 6:** Verify the app builds for both native and web:
- `npx expo export --platform web` — confirm web build succeeds
- `npx tsc --noEmit` — already ran in Step 1

**Step 7:** Run `npx convex codegen` to ensure the generated API is up to date after all sync endpoint changes.

## Files to modify
None specifically — fix issues discovered during verification

## Acceptance criteria
- `npx tsc --noEmit` passes with zero errors
- `npm run lint` passes
- `npm run check-domains` passes
- Test suite passes at baseline level (~1165 tests, accounting for known flaky failures)
- Zero Convex imports in `lib/types/` and `lib/repositories/`
- Web build succeeds (`npx expo export --platform web`)
- `npx convex codegen` completes successfully
