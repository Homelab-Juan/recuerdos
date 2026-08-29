import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const source = readFileSync(new URL('./useBudgetTree.ts', import.meta.url), 'utf8');

describe('useBudgetTree snapshot contract', () => {
  it('uses a user, month, and active-budget scoped runtime snapshot', () => {
    expect(source).toContain("import { queryRuntime, useQueryRuntime, type QueryPrewarmJob } from '@/lib/queryRuntime';");
    expect(source).toContain('finance.budget-tree:v1:month=${monthKey}&budget=${activeBudgetId ?? \'none\'}');
    expect(source).toContain('useQueryRuntime<BudgetTree | undefined>(runtimeKey, load, runtimeOptions)');
    expect(source).toContain('queryRuntime.invalidate({ key: runtimeKey })');
  });

  it('keeps the public loading distinction snapshot-first', () => {
    expect(source).toContain('const hasSnapshot = tree !== undefined;');
    expect(source).toContain('isLoading: !hasSnapshot && (snapshot === undefined || snapshot.isRefreshing)');
    expect(source).toContain('isRefreshing: hasSnapshot && snapshot?.isRefreshing === true');
    expect(source).not.toContain('useState<BudgetTree');
  });
});
