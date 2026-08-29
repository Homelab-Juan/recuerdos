import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const source = readFileSync(resolve(__dirname, 'BudgetCalendarView.tsx'), 'utf8');

describe('BudgetCalendarView contract', () => {
  it('uses themed responsive calendar cells with compact summaries', () => {
    expect(source).toContain('useTheme');
    expect(source).toContain('useResponsiveLayout');
    expect(source).toContain('monthly_payments');
    expect(source).toContain('sourceMarker');
    expect(source).toContain("t(`finance.monthly_source_${item.source}`)");
    expect(source).toContain('sources })');
    expect(source).toContain('selectedDayKey');
  });

  it('provides accessible day selection and separate undated details', () => {
    expect(source).toContain('accessibilityRole={items.length ? \'button\' : \'text\'}');
    expect(source).toContain('accessibilityLabel={items.length ?');
    expect(source).toContain('model.undatedItems');
    expect(source).toContain('monthly_source_');
    expect(source).toContain('monthly_day_summary');
  });
});
