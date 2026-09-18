import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

const SOURCE = fs.readFileSync(path.resolve(__dirname, 'useFinanceDashboard.ts'), 'utf-8');

describe('useFinanceDashboard — consolidated month-keyed dashboard', () => {
  it('uses versioned, user- and month-specific keys for the dashboard composite read', () => {
    expect(SOURCE).toContain('user:${userId}:finance.dashboard.full:${resolvedMonthKey}:v1');
    expect(SOURCE).toContain('dashboardRepository.getFullDashboard(userId, resolvedMonthKey)');
  });

  it('keeps the grant-aware composite scope and refresh-key invalidation', () => {
    expect(SOURCE).toContain("'finance_accounts', 'finance_transactions', 'finance_monthly_summaries', 'share_grants'");
    expect(SOURCE).toContain('queryRuntime.invalidate({ key });');
  });

  it('subscribes per entity with narrow write scopes', () => {
    expect(SOURCE).toContain('user:${userId}:finance.recurring-upcoming:v1');
    expect(SOURCE).toContain("['finance_recurring', 'share_grants']");
    expect(SOURCE).toContain('user:${userId}:finance.loan-notifications:v1');
    expect(SOURCE).toContain("['finance_notifications', 'share_grants']");
    expect(SOURCE).toContain('user:${userId}:finance.month-transactions:v1:${resolvedMonthKey}');
    expect(SOURCE).toContain("['finance_transactions', 'finance_split_items', 'share_grants']");
  });

  it('exposes only unread loan notifications and the month recent transactions', () => {
    expect(SOURCE).toContain('row.readAt == null');
    expect(SOURCE).toContain('recentTransactions');
  });

  it('keeps availableAfterObligations = checkingMinusCreditBalance (no loan/recurring subtraction)', () => {
    const match = SOURCE.match(/return \{[\s\S]*?availableAfterObligations:\s*([^,\n]+)/);
    expect(match).not.toBeNull();
    expect(match![1].trim()).toBe('dashboard?.accounts?.checkingMinusCreditBalance ?? 0');
    expect(SOURCE).not.toMatch(/availableAfterObligations.*loans/);
    expect(SOURCE).not.toMatch(/availableAfterObligations.*recurring/);
  });
});
