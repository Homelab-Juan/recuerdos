import { describe, expect, it } from 'vitest';
import fs from 'fs';
import path from 'path';

const USE_HEALTH_TIMELINE_FILE = path.resolve(__dirname, 'useHealthTimeline.ts');

describe('useHealthTimeline — local-first tab reactivity regression', () => {
  it('reads refreshKey from useSwipeableTab so tab switches re-trigger reads', () => {
    const src = fs.readFileSync(USE_HEALTH_TIMELINE_FILE, 'utf-8');
    expect(src).toContain("import { useSwipeableTab } from '@/shared/ui/components';");
    expect(src).toContain("useSwipeableTab(['health_trackers', 'health_events'])");
  });

  it('does not rely on Convex useCachedQuery for history data', () => {
    const src = fs.readFileSync(USE_HEALTH_TIMELINE_FILE, 'utf-8');
    expect(src).not.toContain('useCachedQuery');
    expect(src).not.toContain("from '@/lib/convex/queries'");
  });

  it('keys snapshots by tracker selection and range (the new (trackerId, range) contract)', () => {
    const src = fs.readFileSync(USE_HEALTH_TIMELINE_FILE, 'utf-8');
    expect(src).toContain("useQueryRuntime");
    expect(src).toContain('health.timeline:v1:tracker=${trackerId ?? \'all\'}&days=${rangeDays}&day=${todayKey}');
    expect(src).toContain('data !== undefined && snapshot?.isRefreshing === true');
    expect(src).toContain('isLoading: snapshot === undefined || (data === undefined && snapshot.isRefreshing)');
    expect(src).toContain("queryRuntime.invalidate({ key: runtimeKey })");
  });
});
