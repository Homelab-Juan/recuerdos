// Unit tests for the shared HH:mm validator + helper.
//
// The regex is consumed by:
//   - convex/finance/createTransaction.ts (validate + persist)
//   - convex/finance/updateTransaction.ts (validate + persist)
//   - convex/finance/transactionEnhancements.ts (validate + persist)
//   - domains/finance/hooks/useTransactionForm.ts (client-side check)
//
// Keeping a single test file pins the contract: any change to the
// regex (e.g. switching to a 12-hour format with AM/PM) MUST be
// reflected everywhere, and these tests fail loudly if a future
// contributor inverts the validation logic.

import { describe, expect, it } from 'vitest';

import { HHMM_REGEX, isValidHHMM } from './validators';

describe('finance HH:mm validator', () => {
  describe('accepts valid 24h times', () => {
    const valid = [
      '00:00', '00:01', '00:59',
      '09:00', '09:30', '12:00',
      '13:00', '17:45', '23:59',
      // Boundary cases
      '01:00', '02:59', '10:00', '19:30',
    ];
    for (const value of valid) {
      it(`accepts ${value}`, () => {
        expect(HHMM_REGEX.test(value)).toBe(true);
        expect(isValidHHMM(value)).toBe(true);
      });
    }
  });

  describe('rejects invalid strings', () => {
    const invalid = [
      '', // empty
      ' ', // single space
      '9:00', // missing leading zero
      '09:0', // minute too short
      '24:00', // hour 24 is invalid (range is 00..23)
      '13:60', // minute 60 is invalid (range is 00..59)
      '25:00', // hour 25 is invalid
      '9-30', // wrong separator
      '09.30', // wrong separator
      '09:30:00', // includes seconds (we only accept HH:mm)
      'am 09:30', // extra prefix
      '09:30 pm', // extra suffix
      '09:30 ', // trailing space
      ' 09:30', // leading space
      'aa:bb', // non-numeric
      '0a:00', // mixed
      '00:0a', // mixed
    ];
    for (const value of invalid) {
      it(`rejects ${JSON.stringify(value)}`, () => {
        expect(HHMM_REGEX.test(value)).toBe(false);
        expect(isValidHHMM(value)).toBe(false);
      });
    }
  });

  describe('handles nullish inputs', () => {
    it('isValidHHMM returns false for undefined', () => {
      expect(isValidHHMM(undefined)).toBe(false);
    });
    it('isValidHHMM returns false for null', () => {
      expect(isValidHHMM(null)).toBe(false);
    });
    // HHMM_REGEX itself is a string-only regex; calling .test on
    // non-strings throws. The wrapper is what callers should use.
  });
});
