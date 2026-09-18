import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const source = (file: string) => fs.readFileSync(path.resolve(__dirname, file), 'utf8');

describe('post-write reload contract', () => {
  it('does not explicitly reload after audited mutations', () => {
    const transactions = source('useTransactions.ts');
    const routines = fs.readFileSync(path.resolve(__dirname, '../../routines/hooks/useRoutineLibrary.ts'), 'utf8');
    const workouts = fs.readFileSync(path.resolve(__dirname, '../../workouts/hooks/useWorkoutDay.ts'), 'utf8');
    const wealth = source('useWealthManagement.ts');

    expect(transactions).not.toMatch(/repository\.(create|update|deleteTransaction)[\s\S]{0,180}?await load\(\)/);
    expect(routines).not.toMatch(/await load\(\)|refreshExercises|exerciseRefreshKey/);
    expect(workouts).not.toMatch(/await load\(\)/);
    expect(wealth).not.toMatch(/await load\(\)/);
  });

  it('retains scoped invalidation and guards snapshots', () => {
    expect(source('useTransactions.ts')).toContain("useSwipeableTab(['finance_transactions', 'finance_split_items', 'share_grants'])");
    expect(source('useWealthManagement.ts')).toMatch(
      /useWriteCount\(\[\s*'finance_wealth_allocations',\s*'finance_investment_groups',\s*'finance_investment_assets',\s*'finance_goals',\s*'finance_transactions',\s*'share_grants',\s*'finance_emergency_funds',\s*'finance_emergency_fund_allocations',\s*\]\)/,
    );
    expect(fs.readFileSync(path.resolve(__dirname, '../../routines/hooks/useRoutineLibrary.ts'), 'utf8')).toContain("useSwipeableTab(['fitness_routines', 'fitness_exercises'])");
    expect(fs.readFileSync(path.resolve(__dirname, '../../workouts/hooks/useWorkoutDay.ts'), 'utf8')).toContain("useSwipeableTab(['fitness_workouts', 'fitness_workout_logs'])");
    // useTransactions is snapshot-guarded through the shared query runtime
    // (no manual load(), so no requestId guard); useWealthManagement keeps its.
    expect(source('useTransactions.ts')).toContain('useQueryRuntime<TransactionRow[]>');
    expect(source('useWealthManagement.ts')).toContain('requestId');
  });

  it('keeps initial loading separate from background refreshing for wealth data', () => {
    const wealth = source('useWealthManagement.ts');

    expect(wealth).toContain('const [isLoading, setIsLoading] = useState(true)');
    expect(wealth).toContain('const [isRefreshing, setIsRefreshing] = useState(false)');
    expect(wealth).toContain('setIsRefreshing(true)');
    expect(wealth).toContain('setIsRefreshing(false)');
    expect(wealth).not.toContain('setIsLoading(true)');
    expect(wealth).toContain('isLoading, isRefreshing, reload: load');
    expect(wealth).toMatch(/if \(currentRequest === requestId\.current\) \{\s*setIsLoading\(false\)\s*setIsRefreshing\(false\)/);
  });
});
