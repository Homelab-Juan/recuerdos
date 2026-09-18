import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const transactionsSource = fs.readFileSync(
  path.resolve(__dirname, 'useTransactions.ts'),
  'utf8',
);
const screenDataSource = fs.readFileSync(
  path.resolve(__dirname, 'useFinanceScreenData.ts'),
  'utf8',
);
const ledgerSource = fs.readFileSync(
  path.resolve(__dirname, 'useTransactionLedger.ts'),
  'utf8',
);
const source = (file: string) => fs.readFileSync(path.resolve(__dirname, file), 'utf8');

describe('finance transaction invalidation scopes', () => {
  it('does not invalidate transaction queries for category writes', () => {
    expect(transactionsSource).toMatch(
      /useSwipeableTab\(\['finance_transactions', 'finance_split_items', 'share_grants'\]\)/,
    );
    expect(transactionsSource).not.toMatch(/finance_transactions[^\n]*finance_categories/);
  });

  it('keeps category loading independently subscribed to category writes', () => {
    expect(ledgerSource).toContain("const categoryWriteCount = useWriteCount(['finance_categories', 'share_grants']);");
    expect(ledgerSource).toMatch(/categoryRepository\.list\(userId\)[\s\S]*?\}, \[userId, categoryWriteCount\]\)/);
  });

  it('refreshes grant-aware category scopes', () => {
    expect(source('useBudgetScreenData.ts')).toContain(
      "useSwipeableTab(['finance_budgets', 'finance_budget_rules', 'finance_categories', 'share_grants'])",
    );
    // The accounts surface reads through the shared dashboard composite,
    // whose grant-aware scope is pinned in 'refreshes grant-aware
    // transaction, recurring, loan, and dashboard data'.
    expect(source('useLoanDetail.ts')).toContain(
      "'finance_loan_balance_adjustments', 'finance_categories', 'share_grants'",
    );
  });

  it('scopes the transaction screen to transactions and recurring data', () => {
    expect(ledgerSource).toContain("useSwipeableTab(['finance_transactions', 'finance_recurring', 'share_grants'])");
    // Accounts and stores are grant-aware per-entity reads owned by their
    // shared hooks (useVisibleAccounts / useStores), not by the ledger scope.
    expect(ledgerSource).not.toMatch(/useSwipeableTab\(\[[^\]]*finance_accounts[^\]]*\]/);
    expect(ledgerSource).not.toMatch(/useSwipeableTab\(\[[^\]]*finance_stores[^\]]*\]/);
  });

  it('separates planning category, loan, and recurring reloads', () => {
    expect(screenDataSource).toContain("const loanWriteCount = useWriteCount(['finance_loans', 'share_grants']);");
    expect(screenDataSource).toContain("const recurringWriteCount = useWriteCount(['finance_recurring', 'share_grants']);");
    expect(screenDataSource).toContain("}, [userId, loanWriteCount]);");
    expect(screenDataSource).toContain("}, [userId, recurringWriteCount]);");
  });

  it('covers exact dependent scopes for budget, wealth, and loans', () => {
    expect(source('useFundsSource.ts')).toContain(
      "useWriteCount(['finance_goals', 'finance_budget_rules', 'finance_transactions', 'finance_wealth_allocations'])",
    );
    expect(source('useTransferAllocation.ts')).toContain(
      "useWriteCount(['finance_goals', 'finance_budget_rules', 'finance_transactions', 'finance_wealth_allocations', 'finance_investment_assets'])",
    );
    for (const hook of ['useBudgetTree.ts', 'useBudgetYearGrid.ts', 'usePillarBubbleView.ts']) {
      expect(source(hook)).toContain(
        "'finance_transactions', 'finance_split_items', 'share_grants'",
      );
    }
    expect(source('useLoanDetail.ts')).toContain(
      "useWriteCount(['finance_loans', 'finance_recurring', 'finance_loan_amortization_events', 'share_grants'])",
    );
    expect(source('useLoanDetail.ts')).toContain(
      "useWriteCount(['finance_loans', 'finance_loan_rate_periods', 'share_grants'])",
    );
  });

  it('refreshes grant-aware transaction, recurring, loan, and dashboard data', () => {
    expect(source('usePaginatedTransactions.ts')).toContain(
      "useSwipeableTab(['finance_transactions', 'finance_split_items', 'share_grants'])",
    );
    // Year-grid + loans-summary reads folded into useRecurringsView
    // (rebuild finance 02-entities B); scopes pinned on the view hook.
    expect(source('useRecurringsView.ts')).toContain(
      "const RECURRING_SCOPES = ['finance_recurring', 'share_grants'] as const;",
    );
    expect(source('useRecurringsView.ts')).toContain(
      "const LOAN_PROJECTION_SCOPES = ['finance_loans', 'finance_loan_rate_periods', 'finance_loan_amortization_events', 'share_grants'] as const;",
    );
    expect(source('useFinanceDashboard.ts')).toContain(
      "useWriteCount(['finance_accounts', 'finance_transactions', 'finance_monthly_summaries', 'share_grants'])",
    );
    expect(source('useFinanceDashboard.ts')).toContain(
      "useSwipeableTab(['finance_accounts', 'finance_transactions', 'finance_monthly_summaries', 'share_grants'])",
    );
  });

  it('refreshes shared wealth data when grants change', () => {
    expect(source('useBudgetPillarViewData.ts')).toContain(
      "const wealthWriteCount = useWriteCount(['finance_goals', 'finance_investment_assets', 'finance_budget_rules', 'finance_wealth_allocations', 'finance_transactions', 'share_grants']);",
    );
  });
});
