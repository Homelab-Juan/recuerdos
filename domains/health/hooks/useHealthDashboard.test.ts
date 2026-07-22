import { describe, expect, it } from 'vitest';
import fs from 'fs';
import path from 'path';

const USE_HEALTH_DASHBOARD_FILE = path.resolve(__dirname, 'useHealthDashboard.ts');

function hasRefreshKeyInDeps(src: string): boolean {
  // Match a useEffect whose dependency array contains refreshKey, allowing
  // arbitrary whitespace and line breaks inside the array.
  return /useEffect\([\s\S]*?,?\s*\[[\s\S]*?\brefreshKey\b[\s\S]*?\]\s*\)\s*;/.test(src);
}

describe('useHealthDashboard — local-first tab reactivity regression', () => {
  it('reads refreshKey from useSwipeableTab so tab switches re-trigger reads', () => {
    const src = fs.readFileSync(USE_HEALTH_DASHBOARD_FILE, 'utf-8');
    expect(src).toContain("import { useSwipeableTab } from '@/shared/ui/components';");
    expect(src).toContain("const { refreshKey, writeCount } = useSwipeableTab();");
  });

  it('includes refreshKey in the data effect dependency array', () => {
    const src = fs.readFileSync(USE_HEALTH_DASHBOARD_FILE, 'utf-8');
    expect(hasRefreshKeyInDeps(src)).toBe(true);
  });

  it('does not rely on Convex useCachedQuery for dashboard data', () => {
    const src = fs.readFileSync(USE_HEALTH_DASHBOARD_FILE, 'utf-8');
    expect(src).not.toContain('useCachedQuery');
    expect(src).not.toContain("from '@/lib/convex/queries'");
  });
});
