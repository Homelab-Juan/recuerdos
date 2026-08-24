import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

const FILE = path.join(__dirname, 'LoanFormModal.tsx');

function read(): string {
  return fs.readFileSync(FILE, 'utf-8');
}

describe('loan form weekend toggle', () => {
  it('renders a "charge last business day" switch', () => {
    const content = read();
    expect(content).toContain('loan_charge_last_business_day');
    expect(content).toContain('form.setWeekendRule');
    expect(content).toContain("form.weekendRule === 'previous'");
  });

  it('keeps the payment-day picker with a last-day option', () => {
    const content = read();
    expect(content).toContain('DayOfMonthPicker');
    expect(content).toContain('finance.payment_day_last');
    expect(content).toContain('form.setPaymentDay');
  });
});
