import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const source = readFileSync(resolve(__dirname, 'OverviewScreen.tsx'), 'utf8');

describe('Overview monthly calendar integration', () => {
  it('adds the calendar action without removing day-level dashboard behavior', () => {
    expect(source).toContain('open_month_calendar');
    expect(source).toContain('BudgetCalendarView');
    expect(source).toContain('overview.selectedDate');
    expect(source).toContain('overview.todayExpenses');
    expect(source).toContain('overview.selectedDayExpenses');
  });
});
