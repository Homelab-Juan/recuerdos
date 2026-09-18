import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

const SOURCE = fs.readFileSync(path.resolve(__dirname, 'StepsGoalHistoryView.tsx'), 'utf8');

describe('StepsGoalHistoryView: plan 01-health.md §2.4 rendition', () => {
  it('uses one compact stacked layout on both viewports (no desktop branch)', () => {
    expect(SOURCE).not.toContain('useWideLayout');
    expect(SOURCE).not.toContain('useResponsiveLayout');
    expect(SOURCE).toContain('height={150}');
  });

  it('keeps the query hook above the no-tracker early return (stable hook order on load)', () => {
    const hook = SOURCE.indexOf('const result = useStepsGoalHistory();');
    const gate = SOURCE.indexOf('if (!data?.hasTracker) {');
    expect(hook).toBeGreaterThan(-1);
    expect(gate).toBeGreaterThan(-1);
    expect(hook).toBeLessThan(gate);
  });
});
