import fs from "fs";
import path from "path";
import { describe, expect, it } from "vitest";

const HOOKS_DIR = path.resolve(__dirname);
const LOAN_FORM = path.join(HOOKS_DIR, "useLoanForm.ts");
const LOAN_DETAIL_SCREEN = path.resolve(
  __dirname,
  "../screens/LoanDetailScreen.tsx",
);
const PLANIFICACION = path.resolve(
  __dirname,
  "../components/budget/PlanningTabContent.tsx",
);

describe("useLoanForm pre-fill contract (Bug 3)", () => {
  it("the LoanFormLoan type uses originalPrincipal, not principal", () => {
    // The form's "Cantidad prestada" field is pre-filled from
    // the loan's ORIGINAL disbursement, not the current
    // outstanding balance. The type rename pins the contract:
    //   type LoanFormLoan = { ..., originalPrincipal: number, ... }
    // The old name `principal: number` is forbidden because it
    // allowed callers to pass `effectiveRemaining` /
    // `loan.remainingPrincipal` and silently corrupt the
    // disbursement on save.
    const content = fs.readFileSync(LOAN_FORM, "utf-8");
    // The LoanFormLoan type alias (or its inline equivalent)
    // declares originalPrincipal.
    expect(content).toMatch(/originalPrincipal:\s*number/);
    // The old `principal: number` field is gone from the
    // type (it remains in the form's runtime `principal: string`
    // state, which is the parsed user input — that's
    // intentional).
    expect(content).not.toMatch(/LoanFormLoan[\s\S]*?principal:\s*number/);
  });

  it("loadForEditing initializes the principal state from loan.originalPrincipal", () => {
    const content = fs.readFileSync(LOAN_FORM, "utf-8");
    // The function sets the form's principal state from the
    // input's `originalPrincipal` (not from any other field).
    expect(content).toContain("setPrincipal(String(loan.originalPrincipal))");
  });

  it("LoanDetailScreen.openEdit does NOT pass effectiveRemaining as the form's principal", () => {
    // The old buggy call was `principal: effectiveRemaining`,
    // which silently corrupted the disbursement. The fix
    // passes `originalPrincipal: detail.originalPrincipal`.
    const content = fs.readFileSync(LOAN_DETAIL_SCREEN, "utf-8");
    expect(content).not.toMatch(/principal:\s*effectiveRemaining/);
    expect(content).toMatch(/originalPrincipal:\s*detail\.originalPrincipal/);
  });

  it("PlanningTabContent.openEditLoanModal does NOT pass loan.remainingPrincipal as the form's principal", () => {
    // The old buggy call was `principal: loan.remainingPrincipal`,
    // which silently corrupted the disbursement. The fix
    // passes `originalPrincipal: loan.originalPrincipal`.
    const content = fs.readFileSync(PLANIFICACION, "utf-8");
    expect(content).not.toMatch(/principal:\s*loan\.remainingPrincipal/);
    expect(content).toMatch(/originalPrincipal:\s*loan\.originalPrincipal/);
  });
});

describe("useLoanForm startsNextMonth auto-default", () => {
  const MODAL = path.resolve(
    __dirname,
    "../components/forms/LoanFormModal.tsx",
  );

  it("has a useRef to track whether the user has manually touched the startsNextMonth switch", () => {
    const content = fs.readFileSync(LOAN_FORM, "utf-8");
    expect(content).toMatch(/hasTouchedStartsNextMonth\s*=\s*useRef\(false\)/);
  });

  it("auto-defaults startsNextMonth to true when startDate aligns with paymentDay (uses engine isSamePaymentDay)", () => {
    const content = fs.readFileSync(LOAN_FORM, "utf-8");
    // The effect gates on editingLoanId (create only), hasProrating,
    // and the manual-touch flag before comparing day === payDay.
    expect(content).toMatch(/editingLoanId\s*!==\s*null\s*\)\s*return/);
    expect(content).toMatch(/hasProrating\s*\)\s*return/);
    expect(content).toMatch(/hasTouchedStartsNextMonth\.current\s*\)\s*return/);
    expect(content).toMatch(/isSamePaymentDay\(startDate,\s*payDay(?:,\s*[^)]*)?\)/);
    expect(content).toMatch(/setStartsNextMonthRaw\(true\)/);
  });

  it("loadForEditing does NOT set startsNextMonth (edit mode unaffected)", () => {
    const content = fs.readFileSync(LOAN_FORM, "utf-8");
    // loadForEditing should not contain a call to setStartsNextMonth
    // or setStartsNextMonthRaw.
    const loadForEditingMatch = content.match(
      /const loadForEditing\s*=\s*useCallback\([\s\S]*?\},\s*\[\s*\]\s*\)/,
    );
    expect(loadForEditingMatch).not.toBeNull();
    expect(loadForEditingMatch![0]).not.toMatch(
      /setStartsNextMonth(Raw)?/,
    );
  });

  it("resetForm clears the manual-touch ref and resets startsNextMonth via the raw setter", () => {
    const content = fs.readFileSync(LOAN_FORM, "utf-8");
    expect(content).toMatch(/hasTouchedStartsNextMonth\.current\s*=\s*false/);
    expect(content).toMatch(/setStartsNextMonthRaw\(INITIAL\.startsNextMonth\)/);
  });

  it("the modal renders the new startsNextMonth caption with i18n keys", () => {
    const modal = fs.readFileSync(MODAL, "utf-8");
    expect(modal).toMatch(/loan_starts_next_month_on/);
    expect(modal).toMatch(/loan_starts_next_month_off/);
  });
});

describe("startsNextMonth end-of-month edge cases (isSamePaymentDay regression guard)", () => {
  it("paymentDay=31 with startDate in a 30-day month is treated as aligned", async () => {
    const { isSamePaymentDay } = await import("@/convex/finance/loanMath");
    // April has 30 days; paymentDay=31 clamps to 30 at engine level.
    expect(isSamePaymentDay("2026-04-30", 31)).toBe(true);
  });

  it("paymentDay=31 in a 31-day month on the 31st is aligned", async () => {
    const { isSamePaymentDay } = await import("@/convex/finance/loanMath");
    expect(isSamePaymentDay("2026-01-31", 31)).toBe(true);
  });

  it("paymentDay=31 with startDate on the 15th is NOT aligned (genuine proration)", async () => {
    const { isSamePaymentDay } = await import("@/convex/finance/loanMath");
    expect(isSamePaymentDay("2026-04-15", 31)).toBe(false);
  });

  it("paymentDay=0 sentinel (last day of month) aligns with month-end dates", async () => {
    const { isSamePaymentDay } = await import("@/convex/finance/loanMath");
    expect(isSamePaymentDay("2026-01-31", 0)).toBe(true);
    expect(isSamePaymentDay("2026-02-28", 0)).toBe(true);
    expect(isSamePaymentDay("2026-04-15", 0)).toBe(false);
  });
});

describe("LoanFormModal initialInstallment wiring (previewTouched)", () => {
  it("the modal accepts an initialInstallment prop", () => {
    const modal = fs.readFileSync(
      path.resolve(__dirname, "../components/forms/LoanFormModal.tsx"),
      "utf-8",
    );
    expect(modal).toMatch(/initialInstallment\?:\s*number/);
  });

  it("the modal renders the stored installment on edit, BEFORE the user types", () => {
    // The preview block shows `initialInstallment` (the stored
    // `currentInstallment`, what the user pays today) when
    // `form.isEditing && !previewTouched`. Once the user types
    // in any engine-affecting field, `previewTouched` flips to
    // true and the preview switches to live-recompute. This
    // mirrors the server-side `engineAffectingChanged` check.
    const modal = fs.readFileSync(
      path.resolve(__dirname, "../components/forms/LoanFormModal.tsx"),
      "utf-8",
    );
    expect(modal).toMatch(/form\.isEditing\s*&&\s*!previewTouched/);
    expect(modal).toMatch(/setPreviewTouched\(true\)/);
  });
});

describe("LoanFormModal payment-day and import UX", () => {
  it("does not render the legacy import flow", () => {
    const modal = fs.readFileSync(
      path.resolve(__dirname, "../components/forms/LoanFormModal.tsx"),
      "utf-8",
    );
    expect(modal).not.toContain("loan_import_toggle");
    expect(modal).not.toContain("remainingPrincipalImport");
    expect(modal).not.toContain("installmentsAlreadyPaid");
  });

  it("uses the payment-day picker with the last-day sentinel", () => {
    const modal = fs.readFileSync(
      path.resolve(__dirname, "../components/forms/LoanFormModal.tsx"),
      "utf-8",
    );
    expect(modal).toContain("<DayOfMonthPicker");
    expect(modal).toContain("String(value)");
    expect(modal).toContain("payment_day_last");
  });
});
