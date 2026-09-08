## Goal

Extract three duplicated date utility functions (`pad2`, `buildDayKey`, `dayKeyToMonth`) from `useEditBudgetRuleForm.ts` and `useBudgetRuleForm.ts` into a shared module `domains/finance/utils/yearMonthUtils.ts`.

## Context

`dayKeyToMonth` is identical in two files:
- `domains/finance/hooks/useEditBudgetRuleForm.ts:97-101`
- `domains/finance/hooks/useBudgetRuleForm.ts:53-57`

`buildDayKey` (which depends on `pad2`) exists only in `useEditBudgetRuleForm.ts:88-90` but is conceptually useful alongside `dayKeyToMonth`. Both files are in the same domain and deal with year-month-dayKey conversions for budget rules.

## Invariants

- All existing callers of `dayKeyToMonth`, `buildDayKey`, and `pad2` must continue to work identically
- The return types must not change
- No consumer outside `domains/finance/` is affected

## Steps

### Step 1: Create `domains/finance/utils/yearMonthUtils.ts`

Write the following content:

```ts
/**
 * Pads a number to two digits (e.g. 3 → "03").
 */
function pad2(n: number): string {
  return String(n).padStart(2, "0")
}

/**
 * Builds a dayKey ("YYYY-MM-DD") for a given year, month (1-12) and day.
 * Day 15 is often used as a placeholder when only the month matters.
 */
function buildDayKey(year: number, month: number, day: number): string {
  return `${year}-${pad2(month)}-${pad2(day)}`
}

/**
 * Extracts the month number (1-12) from a dayKey ("YYYY-MM-DD").
 * Returns undefined if the input is falsy or not a valid dayKey.
 */
function dayKeyToMonth(dayKey: string | undefined): number | undefined {
  if (!dayKey) return undefined
  const month = Number(dayKey.slice(5, 7))
  if (!Number.isInteger(month) || month < 1 || month > 12) return undefined
  return month
}

export { pad2, buildDayKey, dayKeyToMonth }
```

### Step 2: Modify `useEditBudgetRuleForm.ts`

- **Remove** lines 75-102 (the three function definitions: `pad2`, `buildDayKey`, `dayKeyToMonth` with their JSDoc comments)
- **Add** import line after existing imports (after line 10):

```ts
import { buildDayKey, dayKeyToMonth } from '../utils/yearMonthUtils'
```

### Step 3: Modify `useBudgetRuleForm.ts`

- **Remove** lines 48-58 (the `dayKeyToMonth` function with its JSDoc comment)
- **Add** import line after existing imports (after line 7):

```ts
import { dayKeyToMonth } from '../utils/yearMonthUtils'
```

### Step 4: Verify

```bash
npx tsc --noEmit
grep -rn 'function dayKeyToMonth\|function buildDayKey\|function pad2' domains/finance/hooks/
npm run test -- --run
```

## Files to create

- `domains/finance/utils/yearMonthUtils.ts`

## Files to modify

- `domains/finance/hooks/useEditBudgetRuleForm.ts`
- `domains/finance/hooks/useBudgetRuleForm.ts`

## Acceptance criteria

1. `npx tsc --noEmit` passes
2. `grep -rn 'function dayKeyToMonth\|function buildDayKey\|function pad2' domains/finance/hooks/` returns no matches
3. `npm run test -- --run` baseline passes

## Notes for agent

- The relative import `../utils/yearMonthUtils` resolves correctly from `domains/finance/hooks/` to `domains/finance/utils/`
- Do NOT export from `domains/finance/utils/index.ts` — these are consumed only within the domain hooks
- `useEditBudgetRuleForm.ts` still has `frequencyOrDefault` and `toEditableRule` — leave them untouched
- After removal, line counts: `useEditBudgetRuleForm.ts` 289→264, `useBudgetRuleForm.ts` 164→152
