import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (p: string) => readFileSync(resolve(__dirname, p), 'utf8');

const CELL = 'EditableBudgetCell.tsx';

describe('EditableBudgetCell (doc 20, Component 4 — local-first write)', () => {
  it('no longer imports useOptimisticConvexMutation', () => {
    const src = read(CELL);
    expect(src).not.toMatch(/useOptimisticConvexMutation/);
  });

  it('no longer references the Convex budgetRules api or the listBudgetRules cache query', () => {
    const src = read(CELL);
    expect(src).not.toMatch(/api\s*\[\s*['"]finance\/budgetRules['"]\s*\]/);
    expect(src).not.toMatch(/listBudgetRules/);
  });

  it('no longer imports the api object or useFinanceScope', () => {
    const src = read(CELL);
    expect(src).not.toMatch(/from ['"]@\/lib\/convex\/queries['"]/);
    expect(src).not.toMatch(/useFinanceScope/);
    expect(src).not.toMatch(/getScopeQueryParams/);
  });

  it('imports and calls the local setBudgetForMonth hook', () => {
    const src = read(CELL);
    expect(src).toMatch(/useSetBudgetForMonth/);
    expect(src).toMatch(
      /setBudget\(\{\s*categoryId,\s*monthKey,\s*pillar,\s*amount,?\s*\}/,
    );
  });

  it('keeps the optimistic display + revert-on-error UX (inFlightAmount)', () => {
    const src = read(CELL);
    expect(src).toMatch(/setInFlightAmount\(amount\)/);
    expect(src).toMatch(/finally\s*\{\s*setInFlightAmount\(null\);?\s*\}/);
    expect(src).toMatch(/displayAmount = inFlightAmount \?\? liveAmount/);
  });

  it('does not use localStore.getQuery/setQuery cache manipulation', () => {
    const src = read(CELL);
    expect(src).not.toMatch(/localStore/);
    expect(src).not.toMatch(/getQuery/);
    expect(src).not.toMatch(/setQuery/);
  });
});
