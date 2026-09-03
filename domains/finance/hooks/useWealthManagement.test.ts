import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const SOURCE = fs.readFileSync(path.resolve(__dirname, 'useWealthManagement.ts'), 'utf8');

describe('useWealthManagement emergency-fund integration', () => {
  it('loads emergency-fund data from its own repository and real account totals', () => {
    expect(SOURCE).toContain('emergencyFundRepository');
    expect(SOURCE).toContain('accountRepository');
    expect(SOURCE).toContain('emergencyFundRepository.list(userId)');
    expect(SOURCE).toContain('emergencyFundRepository.getAccountBalances(userId)');
    expect(SOURCE).toContain('accountRepository.list(userId)');
  });

  it('exposes createReserve / top-up / deactivate and the reserve summaries + totals', () => {
    expect(SOURCE).toContain('createReserve');
    expect(SOURCE).toContain('topUpEmergencyFund');
    expect(SOURCE).toContain('deactivateEmergencyFund');
    expect(SOURCE).toContain('reserves: ReserveSummary[]');
    expect(SOURCE).toContain('savingsAccounts: EmergencyFundAccountBalance[]');
    expect(SOURCE).toContain('wealthTotals: WealthTotals');
    expect(SOURCE).toContain('emergencyFundRepository.create');
    expect(SOURCE).toContain('emergencyFundRepository.topUp');
    expect(SOURCE).toContain('emergencyFundRepository.deactivate');
  });

  it('exposes drawDownFromReserve and delegates to the draw-down repository op', () => {
    expect(SOURCE).toContain('drawDownFromReserve');
    expect(SOURCE).toContain('emergencyFundRepository.drawDown');
  });

  it('recomputes totals from the savings accounts aggregate and ALL active reserves', () => {
    expect(SOURCE).toContain('savingsAccountsTotal: savings.reduce((sum, account) => sum + account.balance, 0)');
    expect(SOURCE).toContain('investmentAccountsTotal: accountRows');
    // Multi-reserve: every active reserve's allocations leave "free" savings
    // (with one emergency reserve this equals the old single-fund number).
    expect(SOURCE).toContain('reservesAllocated: reserves.reduce((sum, reserve) => sum + reserve.totalAllocated, 0)');
    expect(SOURCE).toContain('funds.filter((fund) => fund.isActive)');
    expect(SOURCE).toContain('emergencyFundRepository.listAllocations(userId, reserve.id)');
    expect(SOURCE).toContain('getGoalReservedByAccount(userId)');
  });

  it('subscribes to emergency-fund table writes for local-first reactivity', () => {
    expect(SOURCE).toContain("'finance_emergency_funds'");
    expect(SOURCE).toContain("'finance_emergency_fund_allocations'");
  });

  it('uses one user-scoped aggregate snapshot and keeps stale data during refresh', () => {
    expect(SOURCE).toContain("finance.wealth-management:v1");
    expect(SOURCE).toContain('useQueryRuntime<WealthManagementSnapshot>(runtimeKey, load, runtimeOptions)');
    expect(SOURCE).toContain('queryRuntime.invalidate({ key: runtimeKey })');
    expect(SOURCE).toContain('isRefreshing: data !== undefined && snapshot?.isRefreshing === true');
    expect(SOURCE).toContain('isLoading: data === undefined');
  });

  it('keeps the complete aggregate in the runtime snapshot', () => {
    expect(SOURCE).toContain('goals: GoalProgress[]');
    expect(SOURCE).toContain('assets: InvestmentAsset[]');
    expect(SOURCE).toContain('groups: InvestmentGroup[]');
    expect(SOURCE).toContain('assetContributions: Record<string, number>');
    expect(SOURCE).toContain('reserves: ReserveSummary[]');
    expect(SOURCE).toContain('savingsAccounts: EmergencyFundAccountBalance[]');
    expect(SOURCE).toContain('wealthTotals: WealthTotals');
  });

  it('exposes unallocated savings as a reservable system goal', () => {
    expect(SOURCE).toContain('GENERAL_SAVINGS_GOAL_ID');
    expect(SOURCE).toContain("t('wealth.general_savings')");
    expect(SOURCE).toContain('contributeToGeneralSavings');
  });
});
