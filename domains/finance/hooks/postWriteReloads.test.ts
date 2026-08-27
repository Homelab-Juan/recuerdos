import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const source = (file: string) => fs.readFileSync(path.resolve(__dirname, file), 'utf8');

describe('post-write reload contract', () => {
  it('does not explicitly reload after audited mutations', () => {
    const transactions = source('useTransactions.ts');
    const routines = fs.readFileSync(path.resolve(__dirname, '../../routines/hooks/useRoutines.ts'), 'utf8');
    const workouts = fs.readFileSync(path.resolve(__dirname, '../../workouts/hooks/useWorkoutDetail.ts'), 'utf8');
    const wealth = source('useWealthManagement.ts');

    expect(transactions).not.toMatch(/repository\.(create|update|deleteTransaction)[\s\S]{0,180}?await load\(\)/);
    expect(routines).not.toMatch(/await load\(\)|refreshExercises|exerciseRefreshKey/);
    expect(workouts).not.toMatch(/await load\(\)/);
    expect(wealth).not.toMatch(/await load\(\)/);
  });

  it('retains scoped invalidation and guards snapshots', () => {
    expect(source('useTransactions.ts')).toContain("useSwipeableTab(['finance_transactions', 'finance_split_items', 'finance_accounts', 'finance_stores'])");
    expect(source('useWealthManagement.ts')).toMatch(
      /useWriteCount\(\[\s*'finance_wealth_allocations',\s*'finance_investment_groups',\s*'finance_investment_assets',\s*'finance_goals',\s*'finance_transactions',\s*'finance_budget_rules',\s*'finance_categories',\s*'share_grants',\s*\]\)/,
    );
    expect(fs.readFileSync(path.resolve(__dirname, '../../routines/hooks/useRoutines.ts'), 'utf8')).toContain("useSwipeableTab(['fitness_routines', 'fitness_exercises'])");
    expect(fs.readFileSync(path.resolve(__dirname, '../../workouts/hooks/useWorkoutDetail.ts'), 'utf8')).toContain("useSwipeableTab(['fitness_workouts', 'fitness_workout_logs', 'fitness_exercise_notes'])");
    for (const file of ['useTransactions.ts', 'useWealthManagement.ts']) expect(source(file)).toContain('requestId');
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
