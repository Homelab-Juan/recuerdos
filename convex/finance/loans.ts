import { getAuthUserId } from "@convex-dev/auth/server";
import { v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import { mutation, query } from "../_generated/server";
import { requireAuth } from "../authHelpers";
import {
  getScopedRows,
  requireGroupMembership,
  type ScopeArgs,
} from "./scope";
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

async function ensureTrackerByType(
  ctx: any,
  userId: Id<"users">,
  type: string,
  name: string,
): Promise<Doc<"userTrackers">> {
  const existing = await getTrackerByType(ctx, userId, type);
  if (existing) return existing;

  const now = Date.now();
  const trackerId = await ctx.db.insert("userTrackers", {
    userId,
    type,
    name,
    enabled: true,
    sortOrder: 0,
    config: { currency: "EUR" },
    lastEventAt: undefined,
    archivedAt: undefined,
  });
  const created = await ctx.db.get(trackerId);
  if (!created) {
    throw new Error("No se pudo crear el tracker financiero");
  }

  await ctx.db.patch(trackerId, {
    lastEventAt: created.lastEventAt,
    archivedAt: created.archivedAt,
    config: { ...created.config, initializedAt: now },
  });

  const patched = await ctx.db.get(trackerId);
  if (!patched) throw new Error("No se pudo inicializar el tracker financiero");
  return patched;
}

async function getTrackerByType(
  ctx: any,
  userId: Id<"users">,
  type: string,
): Promise<Doc<"userTrackers"> | null> {
  return await ctx.db
    .query("userTrackers")
    .withIndex("by_user_type", (q: any) => q.eq("userId", userId).eq("type", type))
    .unique();
}

async function getUserGroupIds(
  ctx: any,
  userId: Id<"users">,
): Promise<Id<"finance_groups">[]> {
  const [owned, membershipRows] = await Promise.all([
    ctx.db
      .query("finance_groups")
      .withIndex("by_owner", (q: any) => q.eq("ownerId", userId))
      .take(MAX_SCOPED_QUERY_ROWS),
    ctx.db
      .query("finance_group_members")
      .withIndex("by_user", (q: any) => q.eq("userId", userId))
      .take(MAX_SCOPED_QUERY_ROWS),
  ]);

  const ids = new Set<Id<"finance_groups">>();
  for (const g of owned) ids.add(g._id);
  for (const row of membershipRows) ids.add(row.groupId);
  return Array.from(ids);
}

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

async function listAllFinanceTransactions(
  ctx: any,
  userId: Id<"users">,
  userGroupIds: Id<"finance_groups">[],
  scopeArgs: ScopeArgs,
): Promise<(FinanceTransactionData & { _id: Id<"trackerEvents">; occurredAt: number; dayKey: string; groupId?: Id<"finance_groups"> })[]> {
  const now = new Date();
  const startYear = now.getUTCFullYear() - 5;
  const startMs = Date.UTC(startYear, 0, 1, 0, 0, 0, 0);
  const endMsExclusive = Date.UTC(now.getUTCFullYear() + 1, now.getUTCMonth(), now.getUTCDate() + 1, 0, 0, 0, 0);
  
  const tracker = await getTrackerByType(ctx, userId, FINANCE_TRACKER_TYPES.transaction);
  const docs = await getScopedRows(
    ctx,
    userId,
    userGroupIds,
    scopeArgs,
    () =>
      tracker
        ? ctx.db
            .query("trackerEvents")
            .withIndex("by_user_tracker_time", (q: any) =>
              q.eq("userId", userId).eq("trackerId", tracker._id).gte("occurredAt", startMs).lt("occurredAt", endMsExclusive),
            )
            .take(MAX_SCOPED_QUERY_ROWS)
        : Promise.resolve([] as Doc<"trackerEvents">[]),
    (groupId: Id<"finance_groups">) =>
      ctx.db
        .query("trackerEvents")
        .withIndex("by_group_tracker_time", (q: any) =>
          q
            .eq("groupId", groupId)
            .eq("trackerType", FINANCE_TRACKER_TYPES.transaction)
            .gte("occurredAt", startMs)
            .lt("occurredAt", endMsExclusive),
        )
        .take(MAX_SCOPED_QUERY_ROWS),
  );

  return (docs as any[])
    .map(coerceTransactionFromDoc)
    .filter((doc): doc is NonNullable<typeof doc> => doc !== null)
    .filter((doc) => !doc.deletedAt) as (FinanceTransactionData & { _id: Id<"trackerEvents">; occurredAt: number; dayKey: string; groupId?: Id<"finance_groups"> })[];
}

async function listScopedTrackerItems(
  ctx: any,
  userId: Id<"users">,
  userGroupIds: Id<"finance_groups">[],
  trackerType: string,
  scopeArgs: ScopeArgs,
): Promise<Doc<"trackerItems">[]> {
  const rows = await getScopedRows(
    ctx,
    userId,
    userGroupIds,
    scopeArgs,
    () =>
      ctx.db
        .query("trackerItems")
        .withIndex("by_user_tracker_type", (q: any) => q.eq("userId", userId).eq("trackerType", trackerType))
        .take(MAX_SCOPED_QUERY_ROWS)
        .then((items: Doc<"trackerItems">[]) => items.filter((row: Doc<"trackerItems">) => !row.groupId)),
    (groupId: Id<"finance_groups">) =>
      ctx.db
        .query("trackerItems")
        .withIndex("by_group_tracker_type", (q: any) => q.eq("groupId", groupId).eq("trackerType", trackerType))
        .take(MAX_SCOPED_QUERY_ROWS),
  );

  return rows as Doc<"trackerItems">[];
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

    const activeLoans = loans.filter((loan) => !loan.deletedAt);
    const scopedLoanIds = new Set<Id<"trackerItems">>(
      args.loanId ? [args.loanId] : activeLoans.map((loan) => loan._id),
    );

    const transactions = await listAllFinanceTransactions(ctx, userId, userGroupIds, scopeArgs);
    const paidByLoan = new Map<Id<"trackerItems">, number>();

    for (const tx of transactions) {
      if (tx.kind !== "loan_payment" || !tx.loanId) continue;
      if (!scopedLoanIds.has(tx.loanId)) continue;
      paidByLoan.set(tx.loanId, (paidByLoan.get(tx.loanId) ?? 0) + tx.amount);
    }

    const rows = activeLoans
      .filter((loan) => scopedLoanIds.has(loan._id))
      .map((loan) => {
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
