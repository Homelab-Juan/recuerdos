import fs from "fs";
import path from "path";
import { describe, expect, it } from "vitest";

const HOOKS_DIR = path.resolve(__dirname);
const LOAN_FORM = path.join(HOOKS_DIR, "useLoanForm.ts");
const LOAN_DETAIL_SCREEN = path.resolve(
  __dirname,
  "../components/loan/LoanDetailScreen.tsx",
);
const PLANIFICACION = path.resolve(
  __dirname,
  "../components/presupuesto/PlanificacionTabContent.tsx",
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

  it("PlanificacionTabContent.openEditLoanModal does NOT pass loan.remainingPrincipal as the form's principal", () => {
    // The old buggy call was `principal: loan.remainingPrincipal`,
    // which silently corrupted the disbursement. The fix
    // passes `originalPrincipal: loan.originalPrincipal`.
    const content = fs.readFileSync(PLANIFICACION, "utf-8");
    expect(content).not.toMatch(/principal:\s*loan\.remainingPrincipal/);
    expect(content).toMatch(/originalPrincipal:\s*loan\.originalPrincipal/);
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
