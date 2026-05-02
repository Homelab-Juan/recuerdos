import { getAuthUserId } from "@convex-dev/auth/server";
import { v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import { mutation, query } from "../_generated/server";
import { requireAuth } from "../authHelpers";
import { getTrackerByType, ensureTrackerByType } from "../shared/trackerUtils";
import {
  getScopedRows,
  getUserGroupIds,
  requireGroupMembership,
  listScopedTrackerItems,
  type ScopeArgs,
} from "./scope";
import { listAllFinanceTransactions } from "./transactions";
import { ensureDayKey } from "../shared/dateUtils";

const FINANCE_TRACKER_TYPES = {
  loan: "finance_loan",
  transaction: "finance_transaction",
} as const;

const LOAN_TYPES = ["external", "internal"] as const;
const LOAN_TYPE_SET = new Set<string>(LOAN_TYPES);
const MAX_SCOPED_QUERY_ROWS = 300;

export type FinanceLoanData = {
  name: string;
  principal: number;
  interestRate: number;
  termMonths: number;
  startDate: string;
  type: (typeof LOAN_TYPES)[number];
};

type FinanceTransactionData = {
  accountId: Id<"trackerItems">;
  amount: number;
  categoryId: Id<"trackerItems">;
  kind: string;
  toAccountId?: Id<"trackerItems">;
  loanId?: Id<"trackerItems">;
  savingId?: Id<"trackerItems">;
  splitGroupId?: string;
  splitStatus?: string;
  externalRef?: string;
  participants?: {
    userId: Id<"users">;
    share: number;
  }[];
  tags?: string[];
  receiptPath?: string;
};

export function readLoanData(item: Doc<"trackerItems">): FinanceLoanData {
  return item.attributes as FinanceLoanData;
}

function coerceTransactionFromDoc(doc: Doc<"trackerEvents">): (FinanceTransactionData & {
  _id: Id<"trackerEvents">;
  dayKey: string;
  occurredAt: number;
  groupId?: Id<"finance_groups">;
  deletedAt?: number;
}) | null {
  if (doc.trackerType !== FINANCE_TRACKER_TYPES.transaction) return null;
  if (!doc.accountId || !doc.categoryId || !doc.transactionKind || typeof doc.amount !== "number") return null;

  const amount = doc.amount;
  if (!(amount > 0)) return null;

  return {
    _id: doc._id,
    dayKey: doc.dayKey,
    occurredAt: doc.occurredAt,
    ...(doc.groupId ? { groupId: doc.groupId } : {}),
    deletedAt: doc.deletedAt,
    accountId: doc.accountId,
    amount,
    categoryId: doc.categoryId,
    kind: doc.transactionKind,
    ...(doc.toAccountId ? { toAccountId: doc.toAccountId } : {}),
    ...(doc.loanId ? { loanId: doc.loanId } : {}),
    ...(doc.savingId ? { savingId: doc.savingId } : {}),
    ...(doc.splitGroupId ? { splitGroupId: doc.splitGroupId } : {}),
    ...(doc.splitStatus ? { splitStatus: doc.splitStatus } : {}),
    ...(typeof doc.externalRef === "string" ? { externalRef: doc.externalRef } : {}),
    ...(doc.tags ? { tags: doc.tags } : {}),
  };
}

export const createLoan = mutation({
  args: {
    name: v.string(),
    groupId: v.optional(v.id("finance_groups")),
    principal: v.number(),
    interestRate: v.number(),
    termMonths: v.number(),
    startDate: v.string(),
    type: v.union(v.literal("external"), v.literal("internal")),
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
    ensureDayKey(args.startDate);

    const tracker = await ensureTrackerByType(ctx, userId, FINANCE_TRACKER_TYPES.loan, "Finance Loans");
    const data: FinanceLoanData = {
      name: args.name.trim(),
      principal: args.principal,
      interestRate: args.interestRate,
      termMonths: Math.round(args.termMonths),
      startDate: args.startDate,
      type: args.type,
    };

    const now = Date.now();
    const id = await ctx.db.insert("trackerItems", {
      userId,
      groupId: args.groupId,
      trackerId: tracker._id,
      trackerType: FINANCE_TRACKER_TYPES.loan,
      parentId: undefined,
      name: data.name,
      status: "active",
      attributes: data,
      tags: undefined,
      archivedAt: undefined,
      deletedAt: undefined,
      createdAt: now,
      updatedAt: now,
    });

    return { id };
  },
});

export const getLoanStatus = query({
  args: {
    scope: v.union(v.literal("personal"), v.literal("group"), v.literal("all")),
    groupId: v.optional(v.id("finance_groups")),
    loanId: v.optional(v.id("trackerItems")),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) {
      return {
        currency: "EUR",
        loans: [],
      };
    }
    const userGroupIds = await getUserGroupIds(ctx, userId);
    const scopeArgs = { scope: args.scope as any, groupId: args.groupId };

    const loans = await listScopedTrackerItems(ctx, userId, userGroupIds, FINANCE_TRACKER_TYPES.loan, scopeArgs);

    const activeLoans = loans.filter((loan: any) => !loan.deletedAt);
    const scopedLoanIds: Set<Id<"trackerItems">> = new Set();
    const loanIds = args.loanId ? [args.loanId] : activeLoans.map((loan: any) => loan._id);
    for (const id of loanIds) scopedLoanIds.add(id);

    const transactions = await listAllFinanceTransactions(ctx, userId, userGroupIds, scopeArgs);
    const paidByLoan = new Map<Id<"trackerItems">, number>();

    for (const tx of transactions) {
      if (tx.kind !== "loan_payment" || !tx.loanId) continue;
      if (!scopedLoanIds.has(tx.loanId)) continue;
      paidByLoan.set(tx.loanId, (paidByLoan.get(tx.loanId) ?? 0) + tx.amount);
    }

    const rows = activeLoans
      .filter((loan: any) => scopedLoanIds.has(loan._id))
      .map((loan: any) => {
        const data = readLoanData(loan);
        const totalPaid = paidByLoan.get(loan._id) ?? 0;
        const remainingPrincipal = Math.max(data.principal - totalPaid, 0);
        const progress = data.principal <= 0 ? 0 : Math.min(totalPaid / data.principal, 1);

        return {
          loanId: loan._id,
          name: data.name,
          principal: data.principal,
          interestRate: data.interestRate,
          termMonths: data.termMonths,
          startDate: data.startDate,
          type: data.type,
          totalPaid,
          remainingPrincipal,
          progress,
        };
      });

    return {
      currency: "EUR",
      loans: rows,
    };
  },
});
