import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

const SOURCE = fs.readFileSync(
  path.resolve(__dirname, 'useFinanceOverview.ts'),
  'utf-8',
);

describe('useFinanceOverview — availableAfterObligations', () => {
  it('equals checkingMinusCreditBalance (no longer subtracts loans or recurring)', () => {
    const match = SOURCE.match(/availableAfterObligations:\s*([^,\n]+)/);
    expect(match).not.toBeNull();
    expect(match![1].trim()).toBe(
      'dashboard?.accounts?.checkingMinusCreditBalance ?? 0',
    );
  });

  it('does NOT subtract loansMonthlyPayment in the formula', () => {
    expect(SOURCE).not.toMatch(/availableAfterObligations.*loans/);
  });

  it('does NOT subtract recurringEffectiveCost in the formula', () => {
    expect(SOURCE).not.toMatch(/availableAfterObligations.*recurring/);
  });
});
