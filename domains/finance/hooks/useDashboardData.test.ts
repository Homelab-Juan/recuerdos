import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

const SOURCE = fs.readFileSync(path.resolve(__dirname, 'useDashboardData.ts'), 'utf-8');

describe('useDashboardData — query runtime contract', () => {
  it('uses versioned, user- and input-specific keys for both dashboard methods', () => {
    expect(SOURCE).toContain("finance.dashboard.${method === 'getFullDashboard' ? 'full' : 'as-of'}:${key}:v1");
    expect(SOURCE).toContain('dashboardRepository.getFullDashboard(userId, key)');
    expect(SOURCE).toContain('dashboardRepository.getDashboardAsOf(userId, key)');
  });

  it('keeps dashboard invalidation scopes and refresh-key invalidation', () => {
    expect(SOURCE).toContain("'finance_accounts', 'finance_transactions', 'finance_monthly_summaries', 'share_grants'");
    expect(SOURCE).toContain('queryRuntime.invalidate({ key: runtimeKey })');
  });

  it('preserves skip behavior and stale data on refresh errors', () => {
    expect(SOURCE).toContain('if (skip) return { data: undefined, hasData: false, isLoading: false, isRefreshing: false, error: undefined }');
    expect(SOURCE).toContain('error: snapshot?.error');
    expect(SOURCE).toContain('data,\n    hasData: data !== undefined');
  });
});
