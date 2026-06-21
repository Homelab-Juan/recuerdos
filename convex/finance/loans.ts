import { v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { mutation, query } from "../_generated/server";
import { requireAuth } from "../authHelpers";
import { ensureDayKey } from "../shared/dateUtils";
import { type RecurringFrequency } from "./recurring";
import { getUserGroupIds, normalizeScopeArgs, requireGroupMembership, type ScopeArgs } from "./scope";
import { collectSharedDocs, loadSharedFinanceSnapshots } from "./sharedVisibility";
import { listAllFinanceTransactions } from "./transactions";
import {
  monthKeyFromDate,
  monthsInYear,
  shiftMonth,
} from "./monthKeys";

const LOAN_TYPES = ["external", "internal"] as const;
const LOAN_TYPE_SET = new Set<string>(LOAN_TYPES);
const MAX_SCOPED_QUERY_ROWS = 300;

const FREQUENCY_VALIDATORS = v.union(
  v.literal("daily"),
  v.literal("weekly"),
  v.literal("semiMonthly"),
  v.literal("monthly"),
  v.literal("intervalMonths"),
  v.literal("yearly"),
  v.literal("intervalYears"),
);

export type FinanceLoanData = {
  name: string;
  principal: number;
  interestRate: number;
  termMonths: number;
  startDate: string;
  type: (typeof LOAN_TYPES)[number];
  monthlyPayment: number;
  recurringId?: Id<"finance_recurring">;
  accountId?: Id<"finance_accounts">;
  groupId?: Id<"finance_groups">;
};

function calculateMonthlyPayment(principal: number, interestRate: number, termMonths: number): number {
  if (!(principal > 0) || !(termMonths > 0)) return 0;
  if (!(interestRate > 0)) return principal / termMonths;
  const monthlyRate = interestRate / 100 / 12;
  const factor = Math.pow(1 + monthlyRate, termMonths);
  return (principal * monthlyRate * factor) / (factor - 1);
}

async function requireOwnedLoan(
  ctx: QueryCtx | MutationCtx,
  userId: Id<"users">,
  userGroupIds: Id<"finance_groups">[],
  loanId: Id<"finance_loans">,
): Promise<Doc<"finance_loans">> {
  const loan = await ctx.db.get(loanId);
  if (!loan || loan.isDeleted) {
    throw new Error("Elemento no encontrado");
  }
  if (loan.userId === userId) return loan;
  if (loan.groupId && userGroupIds.includes(loan.groupId)) return loan;
  if (loan.accountId) {
    const account = await ctx.db.get(loan.accountId);
    if (account && account.userId === userId) return loan;
    if (account && account.groupId && userGroupIds.includes(account.groupId)) return loan;
  }
  throw new Error("Elemento no encontrado");
}

function readLoanData(item: Doc<"finance_loans">): FinanceLoanData {
  return {
    name: item.name,
    principal: item.principal,
    interestRate: item.interestRate,
    termMonths: item.termMonths,
    startDate: item.startDate,
    type: item.type,
    monthlyPayment: item.monthlyPayment,
    ...(item.recurringId ? { recurringId: item.recurringId } : {}),
    ...(item.accountId ? { accountId: item.accountId } : {}),
    ...(item.groupId ? { groupId: item.groupId } : {}),
  };
}

export async function getFinanceLoans(
  ctx: QueryCtx | MutationCtx,
  userId: Id<"users">,
  userGroupIds: Id<"finance_groups">[],
  scopeArgs: ScopeArgs,
): Promise<Doc<"finance_loans">[]> {
  const normalizedScope = normalizeScopeArgs(scopeArgs);

  if (normalizedScope.scope === "shared") {
    const snapshots = await loadSharedFinanceSnapshots(ctx, userId, normalizedScope);
    return collectSharedDocs(snapshots, (snapshot) => snapshot.loans);
  }

  const [sharedSnapshots, ownedRows, loansByAccount] = await Promise.all([
    loadSharedFinanceSnapshots(ctx, userId, normalizedScope),
    (async () => {
      if (normalizedScope.scope === "personal") {
        return await ctx.db
          .query("finance_loans")
          .withIndex("by_userId_isDeleted", (q) => q.eq("userId", userId).eq("isDeleted", false))
          .take(MAX_SCOPED_QUERY_ROWS);
      }

      if (normalizedScope.scope === "group") {
        await requireGroupMembership(ctx, userId, normalizedScope.groupId!, userGroupIds);
        return await ctx.db
          .query("finance_loans")
          .withIndex("by_groupId_isDeleted", (q) => q.eq("groupId", normalizedScope.groupId!).eq("isDeleted", false))
          .take(MAX_SCOPED_QUERY_ROWS);
      }

      const [personalRows, groupedRows] = await Promise.all([
        ctx.db
          .query("finance_loans")
          .withIndex("by_userId_isDeleted", (q) => q.eq("userId", userId).eq("isDeleted", false))
          .take(MAX_SCOPED_QUERY_ROWS),
        Promise.all(
          userGroupIds.map((groupId) =>
            ctx.db
              .query("finance_loans")
              .withIndex("by_groupId_isDeleted", (q) => q.eq("groupId", groupId).eq("isDeleted", false))
              .take(MAX_SCOPED_QUERY_ROWS),
          ),
        ),
      ]);

      return [...personalRows, ...groupedRows.flat()];
    })(),
    (async () => {
      const userAccounts = await ctx.db
        .query("finance_accounts")
        .withIndex("by_userId_isDeleted", (q) => q.eq("userId", userId).eq("isDeleted", false))
        .take(MAX_SCOPED_QUERY_ROWS);

      const loansByAccount = await Promise.all(
        userAccounts.map((account) =>
          ctx.db
            .query("finance_loans")
            .withIndex("by_accountId_isDeleted", (q) => q.eq("accountId", account._id).eq("isDeleted", false))
            .take(MAX_SCOPED_QUERY_ROWS)
        )
      );

      return loansByAccount.flat();
    })(),
  ]);

  const sharedLoans = collectSharedDocs(sharedSnapshots, (snapshot) => snapshot.loans);
  const allLoans = [...ownedRows, ...sharedLoans, ...loansByAccount];

  const seen = new Set<string>();
  return allLoans.filter((row) => {
    if (seen.has(row._id)) return false;
    seen.add(row._id);
    return true;
  });
}

// ── Year-aware loan projection ─────────────────────────────────────────────
//
// The existing `getFinanceDashboard` returns
// `loansSummary.totalMonthlyPayment` as a flat sum of all
// active loans' `monthlyPayment` — a single number that does
// not account for the loan's actual coverage in a given year.
// A 6-month loan starting January contributes 6 × monthlyPayment
// to a 12-month projection, not 12 ×. The new
// `getYearlyLoansProjection` is the year-aware variant
// consumed by the Year Budget Grid View's "Préstamos extra"
// summary row.

/**
 * Returns the per-month and year-total loan payment for `year`.
 * For each active loan, only the months inside
 * `[startDate, startDate + termMonths)` are counted. A loan
 * ending in mid-year contributes 0 from its ending month
 * onward; a loan starting mid-year contributes 0 before its
 * start month.
 *
 * The shape is `{ byMonth, yearTotal }` where `byMonth[m]` is
 * the sum of `monthlyPayment` for every loan active in `m`.
 * `yearTotal === Σ byMonth[m]`.
 */
export const getYearlyLoansProjection = query({
  args: {
    year: v.number(),
    scope: v.union(
      v.literal("personal"),
      v.literal("group"),
      v.literal("all"),
      v.literal("shared"),
    ),
    groupId: v.optional(v.id("finance_groups")),
  },
  handler: async (ctx, args): Promise<{
    byMonth: Record<string, number>;
    yearTotal: number;
  }> => {
    const userId = await requireAuth(ctx);
    const months = monthsInYear(args.year);
    const emptyByMonth = Object.fromEntries(months.map((m) => [m, 0]));

    const userGroupIds = await getUserGroupIds(ctx, userId);
    const scope: ScopeArgs = { scope: args.scope, groupId: args.groupId };
    const loans = await getFinanceLoans(ctx, userId, userGroupIds, scope);

    const byMonth: Record<string, number> = { ...emptyByMonth };
    let yearTotal = 0;

    for (const loan of loans) {
      if (loan.isDeleted) continue;
      if (!Number.isFinite(loan.termMonths) || loan.termMonths <= 0) continue;
      if (!Number.isFinite(loan.monthlyPayment) || loan.monthlyPayment <= 0) continue;

      // Active month range for the loan: [startMonth, startMonth + termMonths).
      const startMonth = monthKeyFromDate(loan.startDate);
      // shiftMonth throws on invalid monthKey; monthKeyFromDate
      // already produces a strict YYYY-MM from the loan's
      // startDate. termMonths is user-supplied but filtered
      // above (non-positive values are skipped).
      const endMonthExclusive = shiftMonth(startMonth, loan.termMonths);

      for (const monthKey of months) {
        if (monthKey >= startMonth && monthKey < endMonthExclusive) {
          byMonth[monthKey] = (byMonth[monthKey] ?? 0) + loan.monthlyPayment;
          yearTotal += loan.monthlyPayment;
        }
      }
    }

    return { byMonth, yearTotal };
  },
});

export const createLoan = mutation({
  args: {
    name: v.string(),
    groupId: v.optional(v.id("finance_groups")),
    accountId: v.optional(v.id("finance_accounts")),
    principal: v.number(),
    interestRate: v.number(),
    termMonths: v.number(),
    startDate: v.string(),
    type: v.union(v.literal("external"), v.literal("internal")),
    dayOfMonth: v.number(),
    categoryId: v.id("finance_categories"),
    frequency: v.optional(FREQUENCY_VALIDATORS),
    dayOfWeek: v.optional(v.number()),
    daysOfMonth: v.optional(v.array(v.number())),
    interval: v.optional(v.number()),
    monthOfYear: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    const userGroupIds = await getUserGroupIds(ctx, userId);
    if (args.groupId) {
      await requireGroupMembership(ctx, userId, args.groupId, userGroupIds);
    }
    if (!(args.principal > 0)) throw new Error("Principal invalido");
    if (!(args.termMonths > 0)) throw new Error("Plazo invalido");
    if (!LOAN_TYPE_SET.has(args.type)) throw new Error("Tipo de prestamo invalido");
    if (args.dayOfMonth < 0 || args.dayOfMonth > 31) throw new Error("Dia del mes invalido");
    ensureDayKey(args.startDate);

    const loanFrequency: RecurringFrequency = args.frequency ?? "monthly";

    const now = Date.now();
    const monthlyPayment = calculateMonthlyPayment(args.principal, args.interestRate, Math.round(args.termMonths));
    const loanId = await ctx.db.insert("finance_loans", {
      userId,
      groupId: args.groupId,
      accountId: args.accountId,
      name: args.name.trim(),
      principal: args.principal,
      interestRate: args.interestRate,
      termMonths: Math.round(args.termMonths),
      startDate: args.startDate,
      monthlyPayment,
      type: args.type,
      isDeleted: false,
      createdAt: now,
      updatedAt: now,
    });

    const recurringId = await ctx.db.insert("finance_recurring", {
      userId,
      groupId: args.groupId,
      accountId: args.accountId!,
      categoryId: args.categoryId,
      loanId,
      name: args.name.trim(),
      amount: monthlyPayment,
      kind: "expense",
      frequency: loanFrequency,
      dayOfMonth: args.dayOfMonth,
      dayOfWeek: args.dayOfWeek,
      daysOfMonth: args.daysOfMonth,
      interval: args.interval,
      monthOfYear: args.monthOfYear,
      hour: 0,
      isActive: true,
      isDeleted: false,
      createdAt: now,
      updatedAt: now,
    });

    await ctx.db.patch(loanId, { recurringId });

    return { id: loanId, recurringId };
  },
});

export const updateLoan = mutation({
  args: {
    loanId: v.id("finance_loans"),
    groupId: v.optional(v.id("finance_groups")),
    accountId: v.optional(v.id("finance_accounts")),
    name: v.optional(v.string()),
    principal: v.optional(v.number()),
    interestRate: v.optional(v.number()),
    termMonths: v.optional(v.number()),
    startDate: v.optional(v.string()),
    type: v.optional(v.union(v.literal("external"), v.literal("internal"))),
    dayOfMonth: v.optional(v.number()),
    categoryId: v.optional(v.id("finance_categories")),
    frequency: v.optional(FREQUENCY_VALIDATORS),
    dayOfWeek: v.optional(v.number()),
    daysOfMonth: v.optional(v.array(v.number())),
    interval: v.optional(v.number()),
    monthOfYear: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    const userGroupIds = await getUserGroupIds(ctx, userId);
    const loan = await requireOwnedLoan(ctx, userId, userGroupIds, args.loanId);

    if (args.groupId !== undefined && args.groupId !== loan.groupId) {
      throw new Error("No se permite mover prestamos entre scopes");
    }

    const nextName = args.name !== undefined ? args.name.trim() : loan.name;
    const nextPrincipal = args.principal ?? loan.principal;
    const nextInterestRate = args.interestRate ?? loan.interestRate;
    const nextTermMonths = args.termMonths ?? loan.termMonths;
    const nextStartDate = args.startDate ?? loan.startDate;
    const nextType = args.type ?? loan.type;
    const nextAccountId = args.accountId ?? loan.accountId;

    if (!(nextPrincipal > 0)) throw new Error("Principal invalido");
    if (!(nextTermMonths > 0)) throw new Error("Plazo invalido");
    if (!LOAN_TYPE_SET.has(nextType)) throw new Error("Tipo de prestamo invalido");
    if (nextStartDate) ensureDayKey(nextStartDate);

    const monthlyPayment = calculateMonthlyPayment(nextPrincipal, nextInterestRate, Math.round(nextTermMonths));

    await ctx.db.patch(loan._id, {
      groupId: args.groupId ?? loan.groupId,
      accountId: nextAccountId,
      name: nextName,
      principal: nextPrincipal,
      interestRate: nextInterestRate,
      termMonths: Math.round(nextTermMonths),
      startDate: nextStartDate,
      monthlyPayment,
      type: nextType,
      updatedAt: Date.now(),
    });

    const now = Date.now();

    if (loan.recurringId) {
      const oldRecurring = await ctx.db.get(loan.recurringId);
      const oldCategoryId = oldRecurring?.categoryId;
      const finalCategoryId = args.categoryId ?? oldCategoryId;

      const nextFrequency: RecurringFrequency = args.frequency ?? (oldRecurring?.frequency as RecurringFrequency) ?? "monthly";
      const nextInterval = args.interval ?? oldRecurring?.interval;

      const patches: Record<string, unknown> = {
        name: nextName,
        amount: monthlyPayment,
        accountId: nextAccountId,
        updatedAt: now,
      };
      if (args.dayOfMonth !== undefined) patches.dayOfMonth = args.dayOfMonth;
      if (args.categoryId !== undefined) patches.categoryId = args.categoryId;
      if (args.frequency !== undefined) patches.frequency = args.frequency;
      if (args.dayOfWeek !== undefined) patches.dayOfWeek = args.dayOfWeek;
      if (args.daysOfMonth !== undefined) patches.daysOfMonth = args.daysOfMonth;
      if (args.interval !== undefined) patches.interval = args.interval;
      if (args.monthOfYear !== undefined) patches.monthOfYear = args.monthOfYear;
      await ctx.db.patch(loan.recurringId, patches);
    } else if (args.dayOfMonth !== undefined && args.categoryId !== undefined) {
      const loanFrequency: RecurringFrequency = args.frequency ?? "monthly";
      const recurringId = await ctx.db.insert("finance_recurring", {
        userId,
        groupId: loan.groupId,
        accountId: nextAccountId!,
        categoryId: args.categoryId,
        loanId: loan._id,
        name: nextName,
        amount: monthlyPayment,
        kind: "expense",
        frequency: loanFrequency,
        dayOfMonth: args.dayOfMonth,
        dayOfWeek: args.dayOfWeek,
        daysOfMonth: args.daysOfMonth,
        interval: args.interval,
        monthOfYear: args.monthOfYear,
        hour: 0,
        isActive: true,
        isDeleted: false,
        createdAt: now,
        updatedAt: now,
      });
      await ctx.db.patch(loan._id, { recurringId });
    }

    return { ok: true };
  },
});

export const deleteLoan = mutation({
  args: {
    loanId: v.id("finance_loans"),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    const userGroupIds = await getUserGroupIds(ctx, userId);
    const loan = await requireOwnedLoan(ctx, userId, userGroupIds, args.loanId);

    const now = Date.now();
    await ctx.db.patch(loan._id, {
      isDeleted: true,
      updatedAt: now,
    });

    if (loan.recurringId) {
      await ctx.db.patch(loan.recurringId, {
        isDeleted: true,
        updatedAt: now,
      });
    }

    return { ok: true };
  },
});

export const getLoanStatus = query({
  args: {
    scope: v.union(v.literal("personal"), v.literal("group"), v.literal("all"), v.literal("shared")),
    groupId: v.optional(v.id("finance_groups")),
    loanId: v.optional(v.id("finance_loans")),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    const userGroupIds = await getUserGroupIds(ctx, userId);
    const scopeArgs = { scope: args.scope, groupId: args.groupId };

    const [loans, archivedLoans] = await Promise.all([
      getFinanceLoans(ctx, userId, userGroupIds, scopeArgs),
      ctx.db
        .query("finance_loans")
        .withIndex("by_userId_isDeleted", (q) => q.eq("userId", userId).eq("isDeleted", true))
        .take(MAX_SCOPED_QUERY_ROWS),
    ]);

    const allLoans = [...loans, ...archivedLoans];

    const scopedLoanIds: Set<Id<"finance_loans">> = new Set();
    const loanIds = args.loanId ? [args.loanId] : allLoans.map((loan) => loan._id);
    for (const id of loanIds) scopedLoanIds.add(id);

    const transactions = await listAllFinanceTransactions(ctx, userId, userGroupIds, scopeArgs);
    const paidByLoan = new Map<Id<"finance_loans">, number>();

    for (const tx of transactions) {
      if (!(tx.kind === "expense" && tx.loanId)) continue;
      if (!scopedLoanIds.has(tx.loanId)) continue;
      paidByLoan.set(tx.loanId, (paidByLoan.get(tx.loanId) ?? 0) + tx.amount);
    }

    const seenIds = new Set<string>();
    const rows = allLoans
      .filter((loan) => {
        if (seenIds.has(loan._id)) return false;
        seenIds.add(loan._id);
        if (!scopedLoanIds.has(loan._id) && loan.userId !== userId) return false;
        return true;
      })
      .map((loan) => {
        const data = readLoanData(loan);
        const totalPaid = paidByLoan.get(loan._id) ?? 0;
        const remainingPrincipal = Math.max(data.principal - totalPaid, 0);
        const progress = data.principal <= 0 ? 0 : Math.min(totalPaid / data.principal, 1);

        return {
          loanId: loan._id,
          userId: loan.userId,
          accountId: loan.accountId,
          recurringId: data.recurringId,
          name: data.name,
          principal: data.principal,
          interestRate: data.interestRate,
          termMonths: data.termMonths,
          startDate: data.startDate,
          type: data.type,
          monthlyPayment: data.monthlyPayment,
          totalPaid,
          remainingPrincipal,
          progress,
          isDeleted: loan.isDeleted,
        };
      });

    return {
      currency: "EUR",
      loans: rows,
    };
  },
});
