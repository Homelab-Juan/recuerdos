import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const OVERVIEW = fs.readFileSync(path.resolve(__dirname, 'useWealthOverview.ts'), 'utf8');
const GOALS = fs.readFileSync(path.resolve(__dirname, 'useWealthGoals.ts'), 'utf8');
const FUNDS = fs.readFileSync(path.resolve(__dirname, 'useWealthFunds.ts'), 'utf8');
const INVESTMENTS = fs.readFileSync(path.resolve(__dirname, 'useWealthInvestments.ts'), 'utf8');
const SAVINGS = fs.readFileSync(path.resolve(__dirname, 'useWealthSavings.ts'), 'utf8');

describe('useWealthOverview — per-entity reads over one composed surface', () => {
  it('reads each wealth entity from its own repositories', () => {
    expect(GOALS).toContain('goalRepository.list(userId)');
    expect(GOALS).toContain('goalRepository.listWithProgress(userId)');
    expect(GOALS).toContain('planMonthlyContribution');
    expect(FUNDS).toContain('emergencyFundRepository.list(userId)');
    expect(FUNDS).toContain('emergencyFundRepository.listAllocations(userId, reserve.id)');
    expect(INVESTMENTS).toContain('wealthRepository.listAssets(userId)');
    expect(INVESTMENTS).toContain('wealthRepository.listGroups(userId)');
    expect(INVESTMENTS).toContain('listAllocationsForTransactions');
    expect(SAVINGS).toContain('emergencyFundRepository.getAccountBalances(userId)');
  });

  it('keeps every mutation callback on the overview (sheets keep their props)', () => {
    for (const op of ['createReserve', 'topUpEmergencyFund', 'drawDownFromReserve', 'updateEmergencyFund', 'deactivateEmergencyFund', 'contributeToGoal']) {
      expect(OVERVIEW).toContain(op);
    }
    expect(OVERVIEW).toContain('emergencyFundRepository.create');
    expect(OVERVIEW).toContain('emergencyFundRepository.topUp');
    expect(OVERVIEW).toContain('emergencyFundRepository.drawDown');
    expect(OVERVIEW).toContain('emergencyFundRepository.deactivate');
  });

  it('uses NARROW per-entity write scopes: a single-entity write re-reads only that entity', () => {
    expect(GOALS).toContain("'finance_goals'");
    expect(GOALS).not.toContain("'finance_investment_assets'");
    expect(FUNDS).toContain("'finance_emergency_funds'");
    expect(FUNDS).toContain("'finance_emergency_fund_allocations'");
    expect(FUNDS).not.toContain("'finance_goals'");
    expect(INVESTMENTS).toContain("'finance_investment_assets'");
    expect(INVESTMENTS).toContain("'finance_accounts'");
    expect(SAVINGS).toContain("'finance_emergency_fund_allocations'");
    expect(SAVINGS).toContain("'finance_transactions'");
  });

  it('invalidates its own query-runtime key per entity (per-entity refresh, never the whole screen)', () => {
    for (const [name, src] of [['goals', GOALS], ['funds', FUNDS], ['investments', INVESTMENTS], ['savings', SAVINGS]] as const) {
      expect(src).toContain(`finance.wealth-${name}:v1`);
      expect(src).toContain('queryRuntime.invalidate({ key })');
      expect(src).toContain('useWriteCount');
    }
  });

  it('computes totals from the per-entity reads (multi-reserve + savings aggregate)', () => {
    expect(FUNDS).toContain('reservesAllocated: reserves.reduce((sum, reserve) => sum + reserve.totalAllocated, 0)');
    expect(SAVINGS).toContain('savingsAccountsTotal: savings.reduce((sum, account) => sum + account.balance, 0)');
    expect(FUNDS).toContain('funds.filter((fund) => fund.isActive)');
    // Multi-reserve netting: every active reserve's allocations leave "free" savings.
    expect(SAVINGS).toContain('getGoalReservedByAccount(userId)');
    expect(SAVINGS).toContain("reserveAllocations");
  });

  it('composes goals + general savings goal and exposes the screen surface', () => {
    expect(OVERVIEW).toContain('useWealthGoals()');
    expect(OVERVIEW).toContain('useWealthFunds()');
    expect(OVERVIEW).toContain('useWealthInvestments()');
    expect(OVERVIEW).toContain('useWealthSavings()');
    expect(OVERVIEW).toContain('goals,');
    expect(OVERVIEW).toContain('assets: investmentsRead.assets');
    expect(OVERVIEW).toContain('reserves: fundsRead.reserves');
    expect(OVERVIEW).toContain('savingsAccounts: savingsRead.savingsAccounts');
    expect(OVERVIEW).toContain('wealthTotals,');
    expect(SAVINGS).toContain('GENERAL_SAVINGS_GOAL_ID');
    expect(SAVINGS).toContain("t('wealth.general_savings')");
    expect(OVERVIEW).toContain('contributeToGeneralSavings');
  });

  it('loads and refresh state stay separate: initial load vs per-entity refetch', () => {
    for (const [name, src] of [['goals', GOALS], ['funds', FUNDS], ['investments', INVESTMENTS], ['savings', SAVINGS]] as const) {
      expect(src).toContain('isLoading: snapshot?.data === undefined');
      expect(src).toContain('isRefreshing: Boolean(snapshot?.isRefreshing)');
    }
    expect(OVERVIEW).toContain('isLoading:');
    expect(OVERVIEW).toContain('isRefreshing:');
  });

  it('exposes one prewarm job per entity for the shell warm-up', () => {
    expect(OVERVIEW).toContain('createWealthGoalsPrewarmJob(userId)');
    expect(OVERVIEW).toContain('createWealthFundsPrewarmJob(userId)');
    expect(OVERVIEW).toContain('createWealthInvestmentsPrewarmJob(userId)');
    expect(OVERVIEW).toContain('createWealthSavingsPrewarmJob(userId)');
  });
});
