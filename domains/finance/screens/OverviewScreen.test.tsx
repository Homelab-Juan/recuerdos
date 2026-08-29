import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const source = readFileSync(resolve(__dirname, 'OverviewScreen.tsx'), 'utf8');

describe('Overview monthly calendar integration', () => {
  it('keeps the calendar action and uses the month-level dashboard selector', () => {
    expect(source).toContain('open_month_calendar');
    expect(source).toContain('BudgetCalendarView');
    expect(source).toContain('overview.monthKey');
    expect(source).not.toContain('overview.todayExpenses');
    expect(source).not.toContain('overview.selectedDayExpenses');
  });
});
