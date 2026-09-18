import fs from "fs";
import path from "path";
import { describe, expect, it } from "vitest";

const LOANS_SCREEN = path.resolve(__dirname, "LoansScreen.tsx");
const NAV_ITEMS = path.resolve(__dirname, "../constants/navItems.ts");

describe("LoansScreen UI contract (rebuild finance 03-A: loans list)", () => {
  it("lists loans over useLoanList and deep-links each row to the detail route", () => {
    const content = fs.readFileSync(LOANS_SCREEN, "utf-8");
    expect(content).toContain("useLoanList()");
    expect(content).toContain("router.push(`/finance/loans/${loan.loanId}`)");
  });

  it("has a loading state and an empty state (finance.no_loans)", () => {
    const content = fs.readFileSync(LOANS_SCREEN, "utf-8");
    expect(content).toContain("common.loading");
    expect(content).toContain("finance.no_loans");
  });

  it("the finance sub-nav gains a loans entry", () => {
    const content = fs.readFileSync(NAV_ITEMS, "utf-8");
    expect(content).toContain("{ href: '/finance/loans', label: 'finance.loans' as const }");
  });
});
