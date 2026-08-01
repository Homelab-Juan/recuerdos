import { describe, expect, it } from 'vitest';

import { formatFinanceSignedAmount } from './currencyFormatting';

describe('formatFinanceSignedAmount', () => {
  it('preserves the negative sign', () => {
    expect(formatFinanceSignedAmount(-544.13)).toBe('-544,13 €');
  });
});
