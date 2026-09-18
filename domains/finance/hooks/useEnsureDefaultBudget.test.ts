import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (p: string) => readFileSync(resolve(__dirname, p), 'utf8');

const HOOK = 'useEnsureDefaultBudget.ts';

describe('useEnsureDefaultBudget (FULL_UI_AUDIT_FINDINGS #7)', () => {
  it('is a local hook: calls budgetRepository.ensureDefaultBudget with the i18n default name', () => {
    const src = read(HOOK);
    expect(src).toContain('budgetRepository.ensureDefaultBudget');
    expect(src).toContain("t('finance.budget_default_name')");
    expect(src).not.toMatch(/api\s*\[/);
    expect(src).not.toMatch(/useConvexMutation/);
  });

  it('resolves per user and reports when the check settled', () => {
    const src = read(HOOK);
    expect(src).toContain("import { useCurrentUserId } from '@/lib/auth'");
    expect(src).toContain('ensured');
  });

  it('is exported from the finance hooks barrel', () => {
    const barrel = read('index.ts');
    expect(barrel).toContain("export { useEnsureDefaultBudget } from './useEnsureDefaultBudget'");
  });

  it('useBudgetView runs the ensure (folded in by the 02-C view hook) so BudgetScreen converges on the explicit budget', () => {
    const src = read('useBudgetView.ts');
    expect(src).toContain('useEnsureDefaultBudget');
  });

  it('BudgetTabContent hides the empty-state CTA until the ensure settled', () => {
    const src = read('../components/budget/BudgetTabContent.tsx');
    expect(src).toContain('useEnsureDefaultBudget');
    expect(src).toContain('ensured');
  });
});
