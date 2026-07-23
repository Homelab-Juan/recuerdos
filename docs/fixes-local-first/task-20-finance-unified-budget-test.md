# Task 20 — Fix `financeUnifiedBudget.test.ts` regression

**Spec section:** Local-First Architecture Spec §10  
**Files modified:** `domains/finance/hooks/financeUnifiedBudget.test.ts`, possibly `domains/finance/hooks/useFinanceScreenData.ts`  
**Files created:** none  
**Done when:** The test passes and the regression is understood.

## Problem

Current failure:

```
expect(src).toContain('recurrentesContent')
```

This is a source-contract test that expects the string `recurrentesContent` to appear in the source file.

## Invariants

- The test's intent must be preserved.
- The source file must expose the expected content or the test must be updated to match the new implementation.

## Steps

### Step 1 — Read the failing test

Open `domains/finance/hooks/financeUnifiedBudget.test.ts` and find the assertion.

### Step 2 — Read the source file

Open `domains/finance/hooks/useFinanceScreenData.ts` (or whichever file the test inspects) and locate the relevant section.

### Step 3 — Determine the correct fix

Options:

1. The source file lost the `recurrentesContent` string due to a refactor. Restore it.
2. The implementation changed legitimately and the test is outdated. Update the test to check for the new content.

### Step 4 — Run the test

```bash
npm run test -- --run domains/finance/hooks/financeUnifiedBudget.test.ts
```

## Acceptance criteria

1. `financeUnifiedBudget.test.ts` passes.
2. No other tests regress.
3. `npx tsc --noEmit` passes.

## Notes for agent

- Source-contract tests are brittle. If the test is no longer meaningful, consider deleting it rather than fixing it.
- This task is high priority because it is a new, stable failure.
