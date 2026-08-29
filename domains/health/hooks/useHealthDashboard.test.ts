import { describe, expect, it } from 'vitest';
import fs from 'fs';
import path from 'path';

const USE_HEALTH_DASHBOARD_FILE = path.resolve(__dirname, 'useHealthDashboard.ts');

describe('useHealthDashboard — local-first tab reactivity regression', () => {
  it('reads refreshKey from useSwipeableTab so tab switches re-trigger reads', () => {
    const src = fs.readFileSync(USE_HEALTH_DASHBOARD_FILE, 'utf-8');
    expect(src).toContain("import { useSwipeableTab } from '@/shared/ui/components';");
    expect(src).toContain("useSwipeableTab(['health_trackers', 'health_events'])");
  });

  it('does not rely on Convex useCachedQuery for dashboard data', () => {
    const src = fs.readFileSync(USE_HEALTH_DASHBOARD_FILE, 'utf-8');
    expect(src).not.toContain('useCachedQuery');
    expect(src).not.toContain("from '@/lib/convex/queries'");
  });

  it('uses a user/day snapshot and preserves data while refreshing', () => {
    const src = fs.readFileSync(USE_HEALTH_DASHBOARD_FILE, 'utf-8');
    expect(src).toContain("useQueryRuntime");
    expect(src).toContain('health.dashboard:v1:day=${todayKey}');
    expect(src).toContain('snapshot?.data !== undefined && snapshot.isRefreshing');
    expect(src).toContain("queryRuntime.invalidate({ key: runtimeKey })");
  });
});
