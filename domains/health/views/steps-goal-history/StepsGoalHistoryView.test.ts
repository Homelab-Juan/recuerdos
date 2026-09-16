import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

const SOURCE = fs.readFileSync(path.resolve(__dirname, 'StepsGoalHistoryView.tsx'), 'utf8');

describe('StepsGoalHistoryView: GA1 rendition (audit §6.17, proposal §6.17)', () => {
  it('derives the desktop rendition from width while large-font mode stays stacked', () => {
    expect(SOURCE).toContain("import { useResponsiveLayout, useWideLayout } from '@/shared/hooks';");
    expect(SOURCE).toContain('const { singleColumn } = useResponsiveLayout();');
    expect(SOURCE).toContain('const wide = useWideLayout();');
    expect(SOURCE).toContain('const isDesktop = wide && !singleColumn;');
  });

  it('splits desktop into a 60/40 two-column layout (chart left, goal changes right)', () => {
    expect(SOURCE).toContain('if (isDesktop) {');
    expect(SOURCE).toContain('<View style={{ flex: 6 }}>');
    expect(SOURCE).toContain('<View style={{ flex: 4 }}>');
    expect(SOURCE).toContain('<View className="flex-row items-stretch gap-6">');
  });

  it('gives the desktop chart more vertical room (260 vs 150) while mobile stays the compact stacked view', () => {
    expect(SOURCE).toContain('height={isDesktop ? 260 : 150}');
  });

  it('keeps the responsive hooks above the no-tracker early return (stable hook order on load)', () => {
    const hooks = SOURCE.indexOf('const wide = useWideLayout();');
    const gate = SOURCE.indexOf('if (!data?.hasTracker) {');
    expect(hooks).toBeGreaterThan(-1);
    expect(gate).toBeGreaterThan(-1);
    expect(hooks).toBeLessThan(gate);
  });
});
