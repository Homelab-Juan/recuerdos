import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const hook = fs.readFileSync(path.resolve(__dirname, 'useLoanBalanceAdjustment.ts'), 'utf8');
const modal = fs.readFileSync(path.resolve(__dirname, '../components/forms/LoanBalanceAdjustmentModal.tsx'), 'utf8');
const barrel = fs.readFileSync(path.resolve(__dirname, 'index.ts'), 'utf8');

describe('useLoanBalanceAdjustment (adjustment write behind a hook)', () => {
  it('owns the loanBalanceAdjustmentRepository.create call', () => {
    expect(hook).toContain('loanBalanceAdjustmentRepository.create');
    expect(hook).toContain('export function useLoanBalanceAdjustment');
  });

  it('is exported from the finance hooks barrel', () => {
    expect(barrel).toContain("export { useLoanBalanceAdjustment } from './useLoanBalanceAdjustment'");
  });

  it('keeps LoanBalanceAdjustmentModal free of repository writes', () => {
    expect(modal).toContain('useLoanBalanceAdjustment(');
    expect(modal).not.toContain('loanBalanceAdjustmentRepository');
  });
});
