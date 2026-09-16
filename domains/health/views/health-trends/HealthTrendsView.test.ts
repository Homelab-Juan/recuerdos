import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

const SOURCE = fs.readFileSync(path.resolve(__dirname, 'HealthTrendsView.tsx'), 'utf8');

describe('HealthTrendsView: GA2 rendition (audit §6.16, proposal §6.16)', () => {
  it('derives the mobile summary from width and keeps the full content in large-font mode', () => {
    expect(SOURCE).toContain("import { useResponsiveLayout, useWideLayout } from '@/shared/hooks';");
    expect(SOURCE).toContain('const { singleColumn } = useResponsiveLayout();');
    expect(SOURCE).toContain('const wide = useWideLayout();');
    expect(SOURCE).toContain('const isSummary = !wide && !singleColumn;');
    expect(SOURCE).toContain('const summaryOnly = isSummary && !showFull;');
  });

  it('lays out the 3 numeric chart cards in a row (min-w 320) instead of stacking them on desktop', () => {
    expect(SOURCE).toContain('const numericToRender = summaryOnly ? numericSections.slice(0, 2) : numericSections;');
    expect(SOURCE).toContain('<View className="flex-row flex-wrap gap-4">');
    expect(SOURCE).toContain('<View key={section.type} className="min-w-[320px] flex-1">');
  });

  it('collapses calories into a one-line summary (points, min–max) and hides the measurements grid on mobile', () => {
    expect(SOURCE).toContain('const collapsedSections = summaryOnly ? numericSections.slice(2) : [];');
    expect(SOURCE).toContain("t('health.trends_points_line'");
    expect(SOURCE).toContain('{!summaryOnly ? (');
    expect(SOURCE).toContain('t(\'health.trends_tracker_measurements\')');
  });

  it('limits the mobile injections table to the 3 latest rows and adds the Ver todo / Ver menos toggle', () => {
    expect(SOURCE).toContain('const injectionsToRender = summaryOnly ? injections.slice(0, 3) : injections;');
    expect(SOURCE).toContain('<InjectionsTable injections={injectionsToRender} />');
    expect(SOURCE).toContain("t('health.view_all')");
    expect(SOURCE).toContain("t('health.view_less')");
    expect(SOURCE).toContain('onPress={() => setShowFull(true)}');
    expect(SOURCE).toContain('onPress={() => setShowFull(false)}');
  });
});
