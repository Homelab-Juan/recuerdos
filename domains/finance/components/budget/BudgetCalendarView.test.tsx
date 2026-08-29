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

  it('keeps empty days quiet and summarizes a single payment without its name', () => {
    expect(source).toContain('disabled={!items.length}');
    expect(source).toContain('monthly_day_empty');
    expect(source).toContain('monthly_payment_count');
    expect(source).toContain('markerSources.map');
    expect(source).not.toContain('numberOfLines={1} style={styles.dayTotal}');
  });

  it('summarizes multiple payments and keeps full names in the selected-day list', () => {
    expect(source).toContain('dayTotal(items)');
    expect(source).toContain('selectedItems.map');
    expect(source).toContain('item.label');
    expect(source).toContain('monthly_payment_detail');
    expect(source).toContain('accessibilityElementsHidden');
  });

  it('uses full-width cells in compact layout while preserving the wide grid width', () => {
    expect(source).toContain('compact && styles.compactCell');
    expect(source).toContain("compactCell: { width: '100%' }");
    expect(source).toContain("cell: { width: '14.2857%'");
  });
});
