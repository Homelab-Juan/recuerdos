// Tests for the cycle day-of-month validation helper
// (lib/finance/cycleValidation.ts). The helper is the single
// source of truth for the paymentDay >= resetDay contract that
// the cycle math requires for the payment to fire AFTER the
// cycle's range ends. Both the form (useAccountForm) and the
// server (createAccount/updateAccount) call it.

import { describe, expect, it } from "vitest";
import {
  isPaymentDayBeforeResetDay,
  PAYMENT_DAY_BEFORE_RESET_DAY_KEY,
} from "./cycleValidation";

describe("isPaymentDayBeforeResetDay", () => {
  describe("valid configurations", () => {
    it("paymentDay=0, resetDay=0: both clamp to last day of month, always equal", () => {
      expect(isPaymentDayBeforeResetDay(0, 0)).toBe(false);
    });

    it("paymentDay=0, resetDay=10: payment is always >= reset (last day >= 10)", () => {
      expect(isPaymentDayBeforeResetDay(0, 10)).toBe(false);
    });

    it("paymentDay=0, resetDay=30: both clamp to 28 in Feb, 30 in Apr, 31 in May", () => {
      // In Feb non-leap: 28 = 28 (equal, valid).
      // In all other months: paymentDay clamps to monthLength, which
      // is >= 30 in every month. Valid.
      expect(isPaymentDayBeforeResetDay(0, 30)).toBe(false);
    });

    it("paymentDay=10, resetDay=10: equal, valid in all months", () => {
      expect(isPaymentDayBeforeResetDay(10, 10)).toBe(false);
    });

    it("paymentDay=20, resetDay=15: valid in all months", () => {
      expect(isPaymentDayBeforeResetDay(20, 15)).toBe(false);
    });

    it("paymentDay=31, resetDay=30: Feb non-leap clamps both to 28 (equal); other months 31 >= 30", () => {
      // In Feb non-leap: 28 = 28. In Feb leap: 28 < 29? No, 28 < 29
      // is true, but our MONTH_DAYS is [31, 28, ...] (conservative
      // non-leap). 28 = 28. Valid.
      // In 30-day months: 30 < 30? No. Valid.
      // In 31-day months: 31 >= 30. Valid.
      expect(isPaymentDayBeforeResetDay(31, 30)).toBe(false);
    });

    it("paymentDay=1, resetDay=1: equal, valid", () => {
      expect(isPaymentDayBeforeResetDay(1, 1)).toBe(false);
    });

    it("paymentDay=15, resetDay=1: 15 > 1, valid in all months", () => {
      expect(isPaymentDayBeforeResetDay(15, 1)).toBe(false);
    });

    it("paymentDay=10, resetDay=0: 10 < Feb 28 → invalid (see invalid tests)", () => {
      // Sanity: this case is invalid and is asserted in the
      // invalid-configurations block below.
      expect(isPaymentDayBeforeResetDay(10, 0)).toBe(true);
    });
  });

  describe("invalid configurations (paymentAtMs would fire before cycle range ends in some month)", () => {
    it("paymentDay=10, resetDay=0: resetDay=0 → 28 in Feb; 10 < 28 → invalid", () => {
      expect(isPaymentDayBeforeResetDay(10, 0)).toBe(true);
    });

    it("paymentDay=5, resetDay=20: 5 < 20 in every month → invalid", () => {
      expect(isPaymentDayBeforeResetDay(5, 20)).toBe(true);
    });

    it("paymentDay=10, resetDay=20: 10 < 20 → invalid", () => {
      expect(isPaymentDayBeforeResetDay(10, 20)).toBe(true);
    });

    it("paymentDay=15, resetDay=20: 15 < 20 in every month → invalid", () => {
      expect(isPaymentDayBeforeResetDay(15, 20)).toBe(true);
    });

    it("paymentDay=29, resetDay=30: in Feb non-leap, both clamp to 28 (equal, valid) — but in 31-day months, 29 < 30 → invalid", () => {
      // Wait: in Feb non-leap, paymentDay=29 clamps to 28, resetDay=30
      // also clamps to 28. 28 = 28. Valid in Feb.
      // In 30-day months: 29 < 30? No, 29 < 30 is true. Invalid in
      // 30-day months.
      // The helper iterates all 12 months; if ANY is invalid, the
      // result is invalid. So this is invalid overall.
      expect(isPaymentDayBeforeResetDay(29, 30)).toBe(true);
    });
  });

  describe("edge cases", () => {
    it("paymentDay=30, resetDay=30: equal in every month → valid", () => {
      expect(isPaymentDayBeforeResetDay(30, 30)).toBe(false);
    });

    it("paymentDay=31, resetDay=31: equal in every month → valid", () => {
      expect(isPaymentDayBeforeResetDay(31, 31)).toBe(false);
    });

    it("paymentDay=1, resetDay=31: 1 < 28 in Feb non-leap → invalid", () => {
      expect(isPaymentDayBeforeResetDay(1, 31)).toBe(true);
    });
  });
});

describe("PAYMENT_DAY_BEFORE_RESET_DAY_KEY", () => {
  it("is the stable i18n key both form and server throw", () => {
    // The contract: any client that uses this helper throws an
    // Error whose .message is this key. The frontend's
    // getErrorMessage helper maps it to a localized string.
    expect(PAYMENT_DAY_BEFORE_RESET_DAY_KEY).toBe("payment_day_before_reset_day");
  });
});
