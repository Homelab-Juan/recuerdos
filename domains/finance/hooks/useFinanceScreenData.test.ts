import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const source = readFileSync(new URL('./useFinanceScreenData.ts', import.meta.url), 'utf8');

describe('finance planning snapshot contract', () => {
  it('shares keyed snapshots for categories, loans, and recurring data', () => {
    expect(source).toContain('finance.categories:v2:planning');
    expect(source).toContain('finance.loan-status:v2:planning');
    expect(source).toContain('finance.recurring-list:v2:planning');
    expect(source).toContain('createPlanningPrewarmJobs');
    expect(source).toContain('useQueryRuntime<FinanceCategory[]>(categoriesKey, categoriesJob?.loader');
    expect(source).toContain('useQueryRuntime<{ loans: LoanStatusRow[] }>(loansKey, loansJob?.loader');
    expect(source).toContain('useQueryRuntime<{ recurring: RecurringRow[] }>(recurringKey, recurringJob?.loader');
  });

  it('invalidates each planning snapshot by its own write scope and keeps empty data loaded', () => {
    expect(source).toContain('queryRuntime.invalidate({ key: categoriesKey })');
    expect(source).toContain('queryRuntime.invalidate({ key: loansKey })');
    expect(source).toContain('queryRuntime.invalidate({ key: recurringKey })');
    expect(source).toContain('const categories = categoriesSnapshot?.data;');
    expect(source).toContain('const loanStatus = loansSnapshot?.data;');
    expect(source).toContain('const recurringStatus = recurringSnapshot?.data;');
    expect(source).not.toContain('const loaded = useRef');
  });
});
