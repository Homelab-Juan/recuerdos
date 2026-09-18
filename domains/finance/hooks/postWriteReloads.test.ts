import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const source = (file: string) => fs.readFileSync(path.resolve(__dirname, file), 'utf8');

describe('post-write reload contract', () => {
  it('does not explicitly reload after audited mutations', () => {
    const transactions = source('useTransactions.ts');
    const routines = fs.readFileSync(path.resolve(__dirname, '../../routines/hooks/useRoutineLibrary.ts'), 'utf8');
    const workouts = fs.readFileSync(path.resolve(__dirname, '../../workouts/hooks/useWorkoutDay.ts'), 'utf8');
    const wealth = source('useWealthOverview.ts');

    expect(transactions).not.toMatch(/repository\.(create|update|deleteTransaction)[\s\S]{0,180}?await load\(\)/);
    expect(routines).not.toMatch(/await load\(\)|refreshExercises|exerciseRefreshKey/);
    expect(workouts).not.toMatch(/await load\(\)/);
    expect(wealth).not.toMatch(/await load\(\)/);
  });

  it('retains scoped invalidation and guards snapshots', () => {
    expect(source('useTransactions.ts')).toContain("useSwipeableTab(['finance_transactions', 'finance_split_items', 'share_grants'])");
    // Wealth is now FOUR per-entity reads, each with its own NARROW write
    // scope: a single-entity write re-reads only that entity.
    expect(source('useWealthGoals.ts')).toContain("useWriteCount([...WEALTH_GOALS_SCOPES])");
    expect(source('useWealthGoals.ts')).toContain("['finance_goals', 'finance_wealth_allocations', 'share_grants']");
    expect(source('useWealthFunds.ts')).toContain("useWriteCount([...WEALTH_FUNDS_SCOPES])");
    expect(source('useWealthFunds.ts')).toContain("['finance_emergency_funds', 'finance_emergency_fund_allocations', 'share_grants']");
    expect(source('useWealthInvestments.ts')).toContain("useWriteCount([...WEALTH_INVESTMENTS_SCOPES])");
    expect(source('useWealthInvestments.ts')).toContain("['finance_investment_groups', 'finance_investment_assets', 'finance_wealth_allocations', 'finance_accounts', 'share_grants']");
    expect(source('useWealthSavings.ts')).toContain("useWriteCount([...WEALTH_SAVINGS_SCOPES])");
    expect(source('useWealthSavings.ts')).toContain("'finance_emergency_fund_allocations'");
    expect(fs.readFileSync(path.resolve(__dirname, '../../routines/hooks/useRoutineLibrary.ts'), 'utf8')).toContain("useSwipeableTab(['fitness_routines', 'fitness_exercises'])");
    expect(fs.readFileSync(path.resolve(__dirname, '../../workouts/hooks/useWorkoutDay.ts'), 'utf8')).toContain("useSwipeableTab(['fitness_workouts', 'fitness_workout_logs'])");
    // Every wealth read is snapshot-guarded through the shared query runtime.
    expect(source('useTransactions.ts')).toContain('useQueryRuntime<TransactionRow[]>');
    expect(source('useWealthGoals.ts')).toContain('useQueryRuntime<WealthGoalsRead>');
  });

  it('keeps initial loading separate from background refreshing for wealth data', () => {
    // Per-entity: isLoading only until the first read lands; isRefreshing
    // for every background refetch; the overview composes both surfaces.
    for (const file of ['useWealthGoals.ts', 'useWealthFunds.ts', 'useWealthInvestments.ts', 'useWealthSavings.ts']) {
      const entity = source(file);
      expect(entity).toContain('isLoading: snapshot?.data === undefined');
      expect(entity).toContain('isRefreshing: Boolean(snapshot?.isRefreshing)');
    }
    expect(source('useWealthOverview.ts')).toContain('isLoading:');
    expect(source('useWealthOverview.ts')).toContain('isRefreshing:');
  });
});
