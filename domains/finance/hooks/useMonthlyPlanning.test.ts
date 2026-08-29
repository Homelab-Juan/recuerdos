import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = resolve(__dirname, '../../..');
const read = (file: string) => readFileSync(resolve(root, file), 'utf8');

describe('useMonthlyPlanning contract', () => {
  it('uses local repositories and a budget-scoped runtime identity', () => {
    const source = read('domains/finance/hooks/useMonthlyPlanning.ts');
    expect(source).toContain('budgetRepository');
    expect(source).toContain('budgetRepository.getById(activeBudgetId)');
    expect(source).toContain('const activeBudgetId = activeBudget?._id');
    expect(source).not.toContain('budgetRepository.getActive(userId)');
    expect(source).toContain('accountRepository');
    expect(source).toContain('recurringRepository');
    expect(source).toContain('loanRepository');
    expect(source).toContain('goalRepository');
    expect(source).toContain('computePlannedForRule');
    expect(source).toContain('budgetKey');
    expect(source).toContain('finance.monthly-planning:${monthKey}:${budgetKey}:v2');
    expect(source).not.toContain('useCachedQuery');
  });

  it('invalidates every planning source and skips empty recurring months', () => {
    const source = read('domains/finance/hooks/useMonthlyPlanning.ts');
    for (const scope of ['finance_budgets', 'finance_budget_rules', 'finance_goals', 'finance_recurring', 'finance_loans', 'finance_loan_rate_periods', 'finance_accounts', 'finance_account_balances', 'share_grants']) {
      expect(source).toContain(scope);
    }
    expect(source).toContain('plannedAmount');
    expect(source).toContain('if (dayKeys.length === 0) continue');
    expect(source).toContain('isLoanCoveredByRecurring');
  });
});
