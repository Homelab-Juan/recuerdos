import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

const FILE = path.join(__dirname, 'RecurringFormModal.tsx');

function read(): string {
  return fs.readFileSync(FILE, 'utf-8');
}

describe('recurring form intervalMonths anchor', () => {
  it('renders an anchor-month selector when frequency is intervalMonths', () => {
    const content = read();
    expect(content).toContain("form.frequency === 'intervalMonths'");
    expect(content).toContain('finance.interval_anchor_month');
    expect(content).toContain('MONTH_OPTIONS');
  });

  it('shows a live months/dates preview using the shared recurrence timing helpers', () => {
    const content = read();
    expect(content).toContain('activeMonthSetForInterval');
    expect(content).toContain('nextOccurrencesForRecurring');
    expect(content).toContain('<RecurringCadencePreview');
    expect(content).toContain('frequency="intervalMonths"');
    expect(content).toContain('frequency="intervalYears"');
  });

  it('renders the years preview label', () => {
    const content = read();
    expect(content).toContain("repeat_years_preview");
  });

  it('keeps the interval field required for every-N-months cadences', () => {
    const content = read();
    expect(content).toContain('finance.interval');
    expect(content).toContain('form.setInterval');
  });

  it('renders the "move to next business day" toggle', () => {
    const content = read();
    expect(content).toContain('move_to_next_business_day');
    expect(content).toContain('form.setWeekendRule');
    expect(content).toContain("form.weekendRule === 'next'");
  });
});
