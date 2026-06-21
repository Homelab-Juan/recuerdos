/// <reference types="vite/client" />

import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";

import { api } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import schema from "../schema";
import { monthKeyFromDate, monthsInYear } from "../finance/monthKeys";

const modules = import.meta.glob([
  "../**/*.ts",
  "!../**/*.test.ts",
  "!../tests/**/*.ts",
]);

async function setup(
  t: ReturnType<typeof convexTest>,
): Promise<{
  userId: Id<"users">;
}> {
  const userId = await t.run(async (ctx) => ctx.db.insert("users", {}));
  return { userId };
}

async function insertLoan(
  t: ReturnType<typeof convexTest>,
  args: {
    userId: Id<"users">;
    name: string;
    principal: number;
    interestRate: number;
    termMonths: number;
    startDate: string;
    monthlyPayment: number;
    isDeleted?: boolean;
  },
): Promise<Id<"finance_loans">> {
  return t.run(async (ctx) =>
    ctx.db.insert("finance_loans", {
      userId: args.userId,
      name: args.name,
      principal: args.principal,
      interestRate: args.interestRate,
      termMonths: args.termMonths,
      startDate: args.startDate,
      monthlyPayment: args.monthlyPayment,
      type: "external",
      isDeleted: args.isDeleted ?? false,
      createdAt: 0,
      updatedAt: 0,
    }),
  );
}

describe("getYearlyLoansProjection", () => {
  it("returns all-zero months when there are no loans", async () => {
    const t = convexTest({ schema, modules });
    const { userId } = await setup(t);

    const result = await t
      .withIdentity({ subject: userId })
      .query(api.finance.loans.getYearlyLoansProjection, {
        year: 2026,
        scope: "personal",
      });

    expect(result.yearTotal).toBe(0);
    for (const m of Object.keys(result.byMonth)) {
      expect(result.byMonth[m]).toBe(0);
    }
  });

  it("counts a loan that spans the full year (12 × monthlyPayment)", async () => {
    const t = convexTest({ schema, modules });
    const { userId } = await setup(t);

    // Loan started Jan 2024, termMonths 60 → active through Dec 2028.
    // In 2026 it covers all 12 months.
    await insertLoan(t, {
      userId,
      name: "Hipoteca",
      principal: 100_000,
      interestRate: 2,
      termMonths: 60,
      startDate: "2024-01-15",
      monthlyPayment: 800,
    });

    const result = await t
      .withIdentity({ subject: userId })
      .query(api.finance.loans.getYearlyLoansProjection, {
        year: 2026,
        scope: "personal",
      });

    expect(result.yearTotal).toBe(800 * 12);
    for (const m of monthsInYear(2026)) {
      expect(result.byMonth[m]).toBe(800);
    }
  });

  it("counts a loan that starts mid-year only in its covered months", async () => {
    const t = convexTest({ schema, modules });
    const { userId } = await setup(t);

    // Loan started June 2026, termMonths 6 → active Jun-Nov 2026.
    await insertLoan(t, {
      userId,
      name: "Préstamo coche",
      principal: 6_000,
      interestRate: 0,
      termMonths: 6,
      startDate: "2026-06-15",
      monthlyPayment: 1000,
    });

    const result = await t
      .withIdentity({ subject: userId })
      .query(api.finance.loans.getYearlyLoansProjection, {
        year: 2026,
        scope: "personal",
      });

    expect(result.yearTotal).toBe(1000 * 6);
    const expectedActive = [
      "2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11",
    ];
    for (const m of monthsInYear(2026)) {
      const expected = expectedActive.includes(m) ? 1000 : 0;
      expect(result.byMonth[m]).toBe(expected);
    }
  });

  it("returns 0 for a loan that ended before the year started", async () => {
    const t = convexTest({ schema, modules });
    const { userId } = await setup(t);

    // Loan started Jan 2024, termMonths 12 → ended Dec 2024.
    // 2026 is past the end.
    await insertLoan(t, {
      userId,
      name: "Préstamo pasado",
      principal: 1_000,
      interestRate: 0,
      termMonths: 12,
      startDate: "2024-01-15",
      monthlyPayment: 100,
    });

    const result = await t
      .withIdentity({ subject: userId })
      .query(api.finance.loans.getYearlyLoansProjection, {
        year: 2026,
        scope: "personal",
      });

    expect(result.yearTotal).toBe(0);
    for (const m of monthsInYear(2026)) {
      expect(result.byMonth[m]).toBe(0);
    }
  });

  it("excludes loans that are soft-deleted", async () => {
    const t = convexTest({ schema, modules });
    const { userId } = await setup(t);

    await insertLoan(t, {
      userId,
      name: "Activo",
      principal: 1000,
      interestRate: 0,
      termMonths: 60,
      startDate: "2024-01-15",
      monthlyPayment: 50,
    });
    await insertLoan(t, {
      userId,
      name: "Archivado",
      principal: 1000,
      interestRate: 0,
      termMonths: 60,
      startDate: "2024-01-15",
      monthlyPayment: 200,
      isDeleted: true,
    });

    const result = await t
      .withIdentity({ subject: userId })
      .query(api.finance.loans.getYearlyLoansProjection, {
        year: 2026,
        scope: "personal",
      });

    expect(result.yearTotal).toBe(50 * 12);
  });

  it("sums multiple loans covering the same month", async () => {
    const t = convexTest({ schema, modules });
    const { userId } = await setup(t);

    await insertLoan(t, {
      userId,
      name: "Loan A",
      principal: 10_000,
      interestRate: 0,
      termMonths: 60,
      startDate: "2024-01-15",
      monthlyPayment: 100,
    });
    await insertLoan(t, {
      userId,
      name: "Loan B",
      principal: 5_000,
      interestRate: 0,
      termMonths: 36,
      startDate: "2024-01-15",
      monthlyPayment: 200,
    });

    const result = await t
      .withIdentity({ subject: userId })
      .query(api.finance.loans.getYearlyLoansProjection, {
        year: 2026,
        scope: "personal",
      });

    // Both loans are active the entire year.
    expect(result.yearTotal).toBe((100 + 200) * 12);
    for (const m of monthsInYear(2026)) {
      expect(result.byMonth[m]).toBe(300);
    }
  });
});

describe("monthKeyFromDate (used by getYearlyLoansProjection)", () => {
  it("converts a YYYY-MM-DD string to YYYY-MM", () => {
    expect(monthKeyFromDate("2024-01-15")).toBe("2024-01");
    expect(monthKeyFromDate("2026-12-31")).toBe("2026-12");
    expect(monthKeyFromDate("2026-06-01")).toBe("2026-06");
  });
});
