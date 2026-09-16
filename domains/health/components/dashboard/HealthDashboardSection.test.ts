import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

const SOURCE = fs.readFileSync(path.resolve(__dirname, 'HealthDashboardSection.tsx'), 'utf8');

describe('HealthDashboardSection: DA1/DA2 rendition (audit §6.15, proposal §6.15)', () => {
  it('derives the desktop split from width while large-font mode stays stacked', () => {
    expect(SOURCE).toContain("import { useResponsiveLayout, useWideLayout } from '@/shared/hooks';");
    expect(SOURCE).toContain('const { singleColumn } = useResponsiveLayout();');
    expect(SOURCE).toContain('const wide = useWideLayout();');
    expect(SOURCE).toContain('const isDesktop = wide && !singleColumn;');
  });

  it('splits the desktop dashboard into a 55/45 two-column layout (weight/calories/progress | trend chart)', () => {
    expect(SOURCE).toContain('if (isDesktop) {');
    expect(SOURCE).toContain('<View style={{ flex: 11, gap: 16 }}>{weightCard}{caloriesCard}{progressSection}</View>');
    expect(SOURCE).toContain('<View style={{ flex: 9, gap: 16 }}>{trendCard}</View>');
  });

  it('renders the mobile summary: weight + delta, one steps line, next injection line (no chart, no calories grid)', () => {
    expect(SOURCE).toContain('summary?: boolean;');
    expect(SOURCE).toContain('dailyStepsGoal?: number;');
    expect(SOURCE).toContain('if (summary) {');
    expect(SOURCE).toContain("t('health.dashboard_steps_line'");
    expect(SOURCE).toContain("t('health.dashboard_next_injection_line'");
  });

  it('keeps the full stacked content (weight, calories, progress, trend) as the default mobile rendition', () => {
    expect(SOURCE).toContain('{weightCard}');
    expect(SOURCE).toContain('{caloriesCard}');
    expect(SOURCE).toContain('{progressSection}');
    expect(SOURCE).toContain('{trendCard}');
  });
});
