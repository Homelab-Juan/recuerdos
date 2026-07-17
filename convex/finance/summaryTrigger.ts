import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { isDraftSplit } from "./transactionHelpers";
import { bumpWatermark } from "../sync/watermark";

function getMonthKey(dayKey: string): string {
  return dayKey.slice(0, 7);
}

/**
 * Compute the contribution of a single transaction to the monthly summary
 * aggregates. A deleted or non-contributing transaction returns 0 for all.
 */
function txContributions(
  tx: Doc<"finance_transactions"> | undefined,
  accountType: "checking" | "savings" | "investment" | "credit" | undefined,
): {
  income: number;
  expense: number;
  creditExpense: number;
  categoryId: Id<"finance_categories"> | undefined;
  categoryAmount: number;
  loanId: Id<"finance_loans"> | undefined;
  loanAmount: number;
  savingId: Id<"finance_savings"> | Id<"finance_goals"> | undefined;
  savingAmount: number;
  recurringId: Id<"finance_recurring"> | undefined;
  recurringAmount: number;
} {
  const zero = {
    income: 0,
    expense: 0,
    creditExpense: 0,
    categoryId: undefined as Id<"finance_categories"> | undefined,
    categoryAmount: 0,
    loanId: undefined as Id<"finance_loans"> | undefined,
    loanAmount: 0,
    savingId: undefined as Id<"finance_savings"> | Id<"finance_goals"> | undefined,
    savingAmount: 0,
    recurringId: undefined as Id<"finance_recurring"> | undefined,
    recurringAmount: 0,
  };

  if (!tx) return zero;
  if (tx.excludeFromBudget) return zero;
  if (tx.kind === "transfer" || tx.kind === "initial_balance") {
    return {
      ...zero,
      // Transfers/initial balance still contribute to account movement,
      // but we don't track per-month account movement in summaries.
      // Only income/expense/category contributions are zero.
    };
  }

  const isExpense = tx.kind === "expense";
  const isIncome = tx.kind === "income";
  const amount = tx.amount;

  return {
    income: isIncome ? amount : 0,
    expense: isExpense ? amount : 0,
    creditExpense: isExpense && accountType === "credit" ? amount : 0,
    categoryId: tx.categoryId,
    categoryAmount: tx.categoryId ? amount : 0,
    loanId: tx.loanId,
    loanAmount: isExpense && tx.loanId && !isDraftSplit(tx) ? amount : 0,
    savingId: tx.savingId,
    savingAmount:
      isExpense && tx.savingId && tx.isSplit !== true && !isDraftSplit(tx)
        ? amount
        : 0,
    recurringId: tx.recurringId,
    recurringAmount: tx.recurringId ? amount : 0,
  };
}

type SummaryDoc = Doc<"finance_monthly_summaries">;

function findEntry<T extends Record<string, unknown>>(
  arr: T[],
  key: keyof T,
  value: string,
): { index: number; entry: T } | undefined {
  const index = arr.findIndex((item) => String(item[key]) === value);
  if (index === -1) return undefined;
  return { index, entry: arr[index] };
}

function applyDeltaToArray<T extends { amount: number }>(
  arr: T[],
  index: number,
  delta: number,
): T[] {
  const newAmount = arr[index].amount + delta;
  if (Math.abs(newAmount) < 0.001) {
    return arr.filter((_, i) => i !== index);
  }
  const updated = [...arr];
  updated[index] = { ...updated[index], amount: newAmount };
  return updated;
}

type ArrayField = {
  name: string;
  idKey: string;
  id: string;
  delta: number;
};

async function applyToSummary(
  ctx: MutationCtx,
  userId: Id<"users">,
  monthKey: string,
  contrib: ReturnType<typeof txContributions>,
  sign: 1 | -1,
): Promise<void> {
  const existing = await ctx.db
    .query("finance_monthly_summaries")
    .withIndex("by_userId_monthKey", (q) =>
      q.eq("userId", userId).eq("monthKey", monthKey),
    )
    .unique();

  const income = (existing?.income ?? 0) + contrib.income * sign;
  const expense = (existing?.expense ?? 0) + contrib.expense * sign;
  const creditExpense =
    (existing?.creditExpense ?? 0) + contrib.creditExpense * sign;
  const netBalance = income - expense;

  // Build base doc fields
  const patch: Record<string, unknown> = {
    income,
    expense,
    creditExpense,
    netBalance,
    updatedAt: Date.now(),
  };

  // ── categoryTotals ─────────────────────────────────────────────
  if (contrib.categoryId) {
    const catArr = existing?.categoryTotals ?? [];
    const found = findEntry(catArr, "categoryId" as any, contrib.categoryId);
    const catDelta = contrib.categoryAmount * sign;
    if (found) {
      patch.categoryTotals = applyDeltaToArray(catArr, found.index, catDelta);
    } else if (Math.abs(catDelta) >= 0.001) {
      patch.categoryTotals = [
        ...catArr,
        { categoryId: contrib.categoryId, amount: catDelta },
      ];
    }
  }

  // ── loanPayments ───────────────────────────────────────────────
  if (contrib.loanId && Math.abs(contrib.loanAmount) >= 0.001) {
    const loanArr = existing?.loanPayments ?? [];
    const found = findEntry(loanArr, "loanId" as any, contrib.loanId);
    const loanDelta = contrib.loanAmount * sign;
    if (found) {
      patch.loanPayments = applyDeltaToArray(loanArr, found.index, loanDelta);
    } else {
      patch.loanPayments = [
        ...loanArr,
        { loanId: contrib.loanId, amount: loanDelta },
      ];
    }
  }

  // ── savingContributions ────────────────────────────────────────
  if (contrib.savingId && Math.abs(contrib.savingAmount) >= 0.001) {
    const savArr = existing?.savingContributions ?? [];
    const found = findEntry(savArr, "savingId" as any, contrib.savingId);
    const savDelta = contrib.savingAmount * sign;
    if (found) {
      patch.savingContributions = applyDeltaToArray(
        savArr,
        found.index,
        savDelta,
      );
    } else {
      patch.savingContributions = [
        ...savArr,
        { savingId: contrib.savingId, amount: savDelta },
      ];
    }
  }

  // ── recurringTransactions ──────────────────────────────────────
  if (contrib.recurringId && Math.abs(contrib.recurringAmount) >= 0.001) {
    const recArr = existing?.recurringTransactions ?? [];
    const found = findEntry(recArr, "recurringId" as any, contrib.recurringId);
    const recDelta = contrib.recurringAmount * sign;
    if (found) {
      patch.recurringTransactions = applyDeltaToArray(
        recArr,
        found.index,
        recDelta,
      );
    } else {
      patch.recurringTransactions = [
        ...recArr,
        { recurringId: contrib.recurringId, amount: recDelta },
      ];
    }
  }

  if (existing) {
    await ctx.db.patch(existing._id, patch);
  } else {
    await ctx.db.insert("finance_monthly_summaries", {
      userId,
      monthKey,
      income,
      expense,
      creditExpense,
      netBalance,
      categoryTotals: (patch.categoryTotals as any[]) ?? [],
      accountMovements: [],
      loanPayments: (patch.loanPayments as any[]) ?? [],
      savingContributions: (patch.savingContributions as any[]) ?? [],
      recurringTransactions: (patch.recurringTransactions as any[]) ?? [],
      updatedAt: Date.now(),
    });
  }
}

export async function applyTransactionToSummaries(
  ctx: MutationCtx,
  oldDoc: Doc<"finance_transactions"> | undefined,
  newDoc: Doc<"finance_transactions"> | undefined,
  accountTypeMap: Map<Id<"finance_accounts">, "checking" | "savings" | "investment" | "credit">,
): Promise<void> {
  const oldMonthKey = oldDoc ? getMonthKey(oldDoc.dayKey) : undefined;
  const newMonthKey = newDoc ? getMonthKey(newDoc.dayKey) : undefined;
  const userId = (oldDoc ?? newDoc)!.userId;

  const oldContrib = txContributions(
    oldDoc,
    oldDoc ? accountTypeMap.get(oldDoc.accountId) : undefined,
  );
  const newContrib = txContributions(
    newDoc,
    newDoc ? accountTypeMap.get(newDoc.accountId) : undefined,
  );

  // Compute net delta per aggregate by comparing old vs new
  const net = {
    income: newContrib.income - oldContrib.income,
    expense: newContrib.expense - oldContrib.expense,
    creditExpense: newContrib.creditExpense - oldContrib.creditExpense,
    categoryId: newContrib.categoryId ?? oldContrib.categoryId,
    categoryAmount: newContrib.categoryAmount - oldContrib.categoryAmount,
    loanId: newContrib.loanId ?? oldContrib.loanId,
    loanAmount: newContrib.loanAmount - oldContrib.loanAmount,
    savingId: newContrib.savingId ?? oldContrib.savingId,
    savingAmount: newContrib.savingAmount - oldContrib.savingAmount,
    recurringId: newContrib.recurringId ?? oldContrib.recurringId,
    recurringAmount: newContrib.recurringAmount - oldContrib.recurringAmount,
  };

  // If monthKey changed, update both old (subtract) and new (add)
  const monthsToUpdate = new Set<string>();
  if (oldMonthKey) monthsToUpdate.add(oldMonthKey);
  if (newMonthKey) monthsToUpdate.add(newMonthKey);

  for (const monthKey of monthsToUpdate) {
    // For this monthKey, determine the effective delta
    let monthIncome = 0;
    let monthExpense = 0;
    let monthCreditExpense = 0;
    let monthCatId: Id<"finance_categories"> | undefined;
    let monthCatAmount = 0;
    let monthLoanId: Id<"finance_loans"> | undefined;
    let monthLoanAmount = 0;
    let monthSavingId: Id<"finance_savings"> | Id<"finance_goals"> | undefined;
    let monthSavingAmount = 0;
    let monthRecurringId: Id<"finance_recurring"> | undefined;
    let monthRecurringAmount = 0;

    if (oldMonthKey === monthKey) {
      monthIncome -= oldContrib.income;
      monthExpense -= oldContrib.expense;
      monthCreditExpense -= oldContrib.creditExpense;
      monthCatId = oldContrib.categoryId;
      monthCatAmount -= oldContrib.categoryAmount;
      monthLoanId = oldContrib.loanId;
      monthLoanAmount -= oldContrib.loanAmount;
      monthSavingId = oldContrib.savingId;
      monthSavingAmount -= oldContrib.savingAmount;
      monthRecurringId = oldContrib.recurringId;
      monthRecurringAmount -= oldContrib.recurringAmount;
    }
    if (newMonthKey === monthKey) {
      monthIncome += newContrib.income;
      monthExpense += newContrib.expense;
      monthCreditExpense += newContrib.creditExpense;
      monthCatId = newContrib.categoryId ?? monthCatId;
      monthCatAmount += newContrib.categoryAmount;
      monthLoanId = newContrib.loanId ?? monthLoanId;
      monthLoanAmount += newContrib.loanAmount;
      monthSavingId = newContrib.savingId ?? monthSavingId;
      monthSavingAmount += newContrib.savingAmount;
      monthRecurringId = newContrib.recurringId ?? monthRecurringId;
      monthRecurringAmount += newContrib.recurringAmount;
    }

    const monthContrib = {
      income: monthIncome,
      expense: monthExpense,
      creditExpense: monthCreditExpense,
      categoryId: monthCatId,
      categoryAmount: monthCatAmount,
      loanId: monthLoanId,
      loanAmount: monthLoanAmount,
      savingId: monthSavingId,
      savingAmount: monthSavingAmount,
      recurringId: monthRecurringId,
      recurringAmount: monthRecurringAmount,
    };

    await applyToSummary(ctx, userId, monthKey, monthContrib, 1);
  }

  // ── Update loan.totalPaid ─────────────────────────────────────
  if (net.loanId && Math.abs(net.loanAmount) >= 0.001) {
    const loan = await ctx.db.get(net.loanId as Id<"finance_loans">);
    if (loan) {
      const current = loan.totalPaid ?? 0;
      await ctx.db.patch(loan._id, {
        totalPaid: Math.max(0, current + net.loanAmount),
        updatedAt: Date.now(),
      });
    }
  }

  // ── Update saving.totalSaved ──────────────────────────────────
  if (net.savingId && Math.abs(net.savingAmount) >= 0.001) {
    const saving = await ctx.db.get(net.savingId as Id<"finance_savings">);
    if (saving) {
      const current = saving.totalSaved ?? 0;
      await ctx.db.patch(saving._id, {
        totalSaved: Math.max(0, current + net.savingAmount),
        updatedAt: Date.now(),
      });
    }
  }

  await bumpWatermark(ctx, userId);
}
