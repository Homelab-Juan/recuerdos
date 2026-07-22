/// <reference types="vite/client" />

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '../../..');

function read(rel: string): string {
  return readFileSync(resolve(ROOT, rel), 'utf8');
}

describe('budgetEngineRepository: shared budget data loading (Task 2)', () => {
  const src = read('lib/repositories/finance/budgetEngineRepository.ts');

  it('imports shareGrants from the schema', () => {
    expect(src).toContain('shareGrants');
    expect(src).toContain("from '@/lib/db/schema'");
  });

  it('defines a loadSharedBudgetData function', () => {
    expect(src).toContain('async function loadSharedBudgetData');
  });

  it('loadSharedBudgetData queries share_grants by granteeId + finance domain', () => {
    expect(src).toContain('eq(shareGrants.granteeId, userId)');
    expect(src).toContain("eq(shareGrants.domain, 'finance')");
  });

  it('loadSharedBudgetData loads rules, goals, and recurring by owner IDs', () => {
    expect(src).toContain('ownerIds');
    expect(src).toContain('financeBudgetRules');
    expect(src).toContain('financeGoals');
    expect(src).toContain('financeRecurring');
    // Uses inArray for the owner-ID filter (SQL-level, not JS-level)
    expect(src).toContain('inArray');
    // Filters by isActive
    expect(src).toContain('eq(financeBudgetRules.isActive, true)');
    expect(src).toContain('eq(financeGoals.isActive, true)');
    expect(src).toContain('eq(financeRecurring.isActive, true)');
  });

  it('loadSharedBudgetData returns empty arrays when no grants exist', () => {
    expect(src).toContain('if (grants.length === 0)');
    expect(src).toContain(
      'return { sharedRules: [], sharedGoals: [], sharedRecurring: [] }',
    );
  });

  it('getPillarBubbleView wires loadSharedBudgetData into shared arrays', () => {
    // The Promise.all includes loadSharedBudgetData
    expect(src).toContain('loadSharedBudgetData(userId)');
    // getPillarBubbleView passes sharedRules and sharedGoals from the result
    // sharedCategories and sharedTransactions are intentionally empty
    expect(src).toContain('sharedBudgetData.sharedRules');
    expect(src).toContain('sharedBudgetData.sharedGoals');
    // sharedCategories intentionally empty (loadCategories already loads all)
    expect(src).toContain('sharedCategories: []');
    // sharedTransactions intentionally empty (matches Convex behavior)
    expect(src).toContain('sharedTransactions: []');
  });

  it('getBudgetTree wires loadSharedBudgetData into shared arrays', () => {
    // buildTreeForMonth takes sharedRecurring (unlike buildPillarBubbleView)
    expect(src).toContain('sharedBudgetData.sharedRecurring');
    // sharedCategories intentionally empty
    expect(src).toContain('sharedCategories: []');
  });

  it('getBudgetTreeForYear wires loadSharedBudgetData into shared arrays', () => {
    // Same shared arrays as getBudgetTree, used in the year loop
    expect(src).toContain('sharedBudgetData.sharedRules');
    expect(src).toContain('sharedBudgetData.sharedGoals');
    expect(src).toContain('sharedBudgetData.sharedRecurring');
  });

  it('no longer hardcodes empty sharedRules/sharedGoals/sharedRecurring', () => {
    // The old pattern was hardcoded empty arrays in all three methods.
    // After the fix, only sharedCategories and sharedTransactions remain
    // intentionally empty (with justification in comments).
    // Count occurrences of each pattern:
    const sharedRulesEmpty = (src.match(/sharedRules:\s*\[\]/g) ?? []).length;
    const sharedGoalsEmpty = (src.match(/sharedGoals:\s*\[\]/g) ?? []).length;
    const sharedRecurringEmpty = (src.match(/sharedRecurring:\s*\[\]/g) ?? []).length;

    // sharedRules: [] should only appear in the "no grants" early return
    expect(sharedRulesEmpty).toBe(1);
    // sharedGoals: [] should only appear in the "no grants" early return
    expect(sharedGoalsEmpty).toBe(1);
    // sharedRecurring: [] should only appear in the "no grants" early return
    expect(sharedRecurringEmpty).toBe(1);
  });

  it('documents why sharedCategories and sharedTransactions are empty', () => {
    // The comments use backticks around the key names
    expect(src).toContain('intentionally empty');
    expect(src).toContain('sharedCategories');
    expect(src).toContain('sharedTransactions');
    expect(src).toContain('loadCategories');
    expect(src).toContain('Convex behavior');
  });
});
