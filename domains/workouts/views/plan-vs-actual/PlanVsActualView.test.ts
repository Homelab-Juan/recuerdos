import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

const SOURCE = fs.readFileSync(path.resolve(__dirname, 'PlanVsActualView.tsx'), 'utf8');

describe('PlanVsActualView: GA2 grid rendition (audit §6.5, proposal §6.14)', () => {
  it('derives the mobile summary from width and keeps the full stacked content in large-font mode', () => {
    expect(SOURCE).toContain("import { useResponsiveLayout, useWideLayout } from '@/shared/hooks';");
    expect(SOURCE).toContain('const { singleColumn } = useResponsiveLayout();');
    expect(SOURCE).toContain('const wide = useWideLayout();');
    expect(SOURCE).toContain('const isSummary = !wide && !singleColumn;');
  });

  it('renders the year strip (all months) on desktop and the current month in the mobile summary', () => {
    expect(SOURCE).toContain('if (!isSummary || !data?.hasData) return data?.months ?? [];');
    expect(SOURCE).toContain("const currentMonthKey = getTodayKey().substring(0, 7);");
    expect(SOURCE).toContain('data.months.find((month) => month.monthKey === currentMonthKey)');
    // No-data current month: the most recent populated month stands in.
    expect(SOURCE).toContain('current ?? data.months[data.months.length - 1]');
    expect(SOURCE).toContain('<PlanVsActualHeatmap months={monthsToRender} />');
  });

  it('keeps the legend and the dataset totals (planned / actual / both) in both renditions', () => {
    expect(SOURCE).toContain("t('workouts.plan_vs_actual_stats'");
    expect(SOURCE).toContain('planned: plannedDays');
    expect(SOURCE).toContain('actual: actualDays');
    expect(SOURCE).toContain('both: bothDays');
  });

  it('keeps the per-day actual activity table in both renditions (GA3 was not picked)', () => {
    expect(SOURCE).toContain('<ActualActivityTable rows={actualByDay} />');
    expect(SOURCE).not.toContain('ActualActivityTable rows={actualByDay.slice(0, 5)}');
  });
});
