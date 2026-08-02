import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (p: string) => readFileSync(resolve(__dirname, p), 'utf8');

const HOOK = 'useSetBudgetForMonth.ts';

describe('useSetBudgetForMonth (doc 20, Component 4)', () => {
  it('is a local hook: calls budgetRuleRepository.setBudgetForMonth, no Convex api reference', () => {
    const src = read(HOOK);
    expect(src).toContain('budgetRuleRepository.setBudgetForMonth');
    expect(src).not.toMatch(/api\s*\[/);
    expect(src).not.toMatch(/useOptimisticConvexMutation/);
    expect(src).not.toMatch(/useConvexMutation/);
  });

  it('guards on useCurrentUserId like the other migrated write hooks', () => {
    const src = read(HOOK);
    expect(src).toContain("import { useCurrentUserId } from '@/lib/auth'");
    expect(src).toContain("if (!userId) throw new Error('Not authenticated')");
  });

  it('is exported from the finance hooks barrel', () => {
    const barrel = read('index.ts');
    expect(barrel).toContain("export { useSetBudgetForMonth } from './useSetBudgetForMonth'");
  });
});
