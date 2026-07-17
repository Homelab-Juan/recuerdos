import { v } from "convex/values";
import type { Id } from "../_generated/dataModel";
import { requireAuth } from "../authHelpers";
import { bumpWatermark } from "../sync/watermark";
import { applyTransactionDiffToCycles, applyTransactionToCreditCardCycle } from "./cycleAccumulation";
import { mutation } from "./functions";
import {
    validateGoalAllocations,
    type GoalAllocation,
    type GoalSnapshot,
    type RuleSnapshot,
} from "./goalMath";
import {
    dayKeyToUtcMs,
    MAX_SCOPED_QUERY_ROWS,
    normalizeExternalRef,
    normalizeParticipants,
    requireAccessibleAccount,
    requireAccessibleCategory,
    requireAccessibleStore,
    requireOwnedLoan,
    requireOwnedSaving,
    sanitizeTags,
    TRANSACTION_KIND_SET,
    validateParticipants,
    type FinanceTransactionKind,
} from "./transactionHelpers";
import { goalAllocationsValidator, isValidHHMM } from "./validators";

async function loadRulesByIds(
  ctx: any,
  ruleIds: Id<"finance_budget_rules">[],
): Promise<Map<string, RuleSnapshot>> {
  const rows = new Map<string, RuleSnapshot>();
  for (const id of ruleIds) {
    const row = await ctx.db.get(id);
    if (row) rows.set(id, row as RuleSnapshot);
  }
  return rows;
}

async function loadGoalsByIds(
  ctx: any,
  goalIds: Id<"finance_goals">[],
): Promise<Map<string, GoalSnapshot>> {
  const rows = new Map<string, GoalSnapshot>();
  for (const id of goalIds) {
    const row = await ctx.db.get(id);
    if (row) rows.set(id, row as GoalSnapshot);
  }
  return rows;
}

async function realizedExcludingTransaction(
  ctx: any,
  ruleId: Id<"finance_budget_rules">,
  monthKey: string,
  excludeTxId?: Id<"finance_transactions">,
  userId?: Id<"users">,
): Promise<number> {
  const [year, month] = monthKey.split("-");
  if (!year || !month) return 0;
  const startKey = `${year}-${month}-01`;
  const nextMonth = month === "12" ? `${Number(year) + 1}-01-01` : `${year}-${String(Number(month) + 1).padStart(2, "0")}-01`;
  const rows = await ctx.db.query("finance_transactions").take(MAX_SCOPED_QUERY_ROWS);
  let total = 0;
  for (const tx of rows) {
    if (tx.dayKey < startKey || tx.dayKey >= nextMonth) continue;
    if (excludeTxId && tx._id === excludeTxId) continue;
    if (userId && tx.userId !== userId) continue;
    if (!tx.goalAllocations) continue;
    for (const allocation of tx.goalAllocations) {
      if (allocation.ruleId === ruleId) total += allocation.amount;
    }
  }
  return total;
}

export const createTransactionWithAllocations = mutation({
  args: {
    dayKey: v.string(),
    occurredAt: v.optional(v.number()),
    accountId: v.id("finance_accounts"),
    name: v.optional(v.string()),
    amount: v.number(),
    categoryId: v.optional(v.id("finance_categories")),
    kind: v.union(v.literal("income"), v.literal("expense"), v.literal("transfer"), v.literal("initial_balance")),
    toAccountId: v.optional(v.id("finance_accounts")),
    loanId: v.optional(v.id("finance_loans")),
    savingId: v.optional(v.id("finance_savings")),
    recurringId: v.optional(v.id("finance_recurring")),
    storeId: v.optional(v.id("finance_stores")),
    pillar: v.optional(v.union(v.literal("income"), v.literal("expense"), v.literal("savings"), v.literal("investment"))),
    goalAllocations: v.optional(goalAllocationsValidator),
    participants: v.optional(v.array(v.object({ userId: v.id("users"), share: v.number() }))),
    externalRef: v.optional(v.string()),
    tags: v.optional(v.array(v.string())),
    receiptPath: v.optional(v.string()),
    source: v.optional(v.string()),
    transactionTime: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    if (!TRANSACTION_KIND_SET.has(args.kind)) throw new Error("Tipo de movimiento inválido");
    if (!(args.amount > 0)) throw new Error("El importe debe ser mayor que cero");
    if (args.transactionTime !== undefined && !isValidHHMM(args.transactionTime)) {
      throw new Error("La hora debe tener el formato HH:mm (24h)");
    }

    const normalizedParticipants = normalizeParticipants(args.participants);
    await validateParticipants(ctx, normalizedParticipants, args.amount);

    const accountAccess = await requireAccessibleAccount(ctx, userId, args.accountId);
    const transactionUserId = accountAccess.isShared ? accountAccess.ownerId : userId;

    if (args.kind !== "initial_balance" && args.categoryId) {
      const categoryAccess = await requireAccessibleCategory(ctx, userId, args.categoryId);
      if (accountAccess.isShared) {
        const category = categoryAccess.category;
        if (category.userId !== userId && category.userId !== accountAccess.ownerId) {
          throw new Error("La categoría debe pertenecer al propietario de la cuenta o a ti");
        }
      }
    }

    if (args.kind === "transfer") {
      if (!args.toAccountId) throw new Error("Las transferencias requieren toAccountId");
      if (args.toAccountId === args.accountId) throw new Error("Las transferencias deben mover saldo entre cuentas distintas");
      await requireAccessibleAccount(ctx, userId, args.toAccountId);
    }

    if (args.loanId) await requireOwnedLoan(ctx, transactionUserId, args.loanId);
    if (args.savingId) await requireOwnedSaving(ctx, transactionUserId, args.savingId);
    if (args.storeId) await requireAccessibleStore(ctx, userId, args.storeId);

    let pillar: "income" | "expense" | "savings" | "investment" | undefined = args.pillar;
    if (!pillar && args.toAccountId) {
      const toAccount = await ctx.db.get(args.toAccountId);
      if (toAccount && (toAccount.type === "savings" || toAccount.type === "investment")) {
        pillar = toAccount.type;
      }
    }
    if (!pillar) {
      if (args.kind === "income") pillar = "income";
      else if (args.kind === "expense") pillar = "expense";
    }

    if (args.goalAllocations && args.goalAllocations.length > 0) {
      if (!pillar) {
        throw new Error("Las asignaciones a reglas-meta requieren un pilar (transfer a cuenta de ahorro o inversión)");
      }
      const ruleIds = Array.from(new Set(args.goalAllocations.map((allocation) => allocation.ruleId)));
      const rulesById = await loadRulesByIds(ctx, ruleIds);
      const goalIds = Array.from(new Set(Array.from(rulesById.values()).map((rule) => rule.goalId).filter((goalId): goalId is Id<"finance_goals"> => Boolean(goalId))));
      const goalsById = await loadGoalsByIds(ctx, goalIds);
      const monthKey = args.dayKey.slice(0, 7);
      const realizedByRule = new Map<string, number>();
      for (const ruleId of ruleIds) {
        realizedByRule.set(ruleId, await realizedExcludingTransaction(ctx, ruleId, monthKey, undefined, transactionUserId));
      }
      const validation = validateGoalAllocations({
        allocations: args.goalAllocations as GoalAllocation[],
        transactionUserId,
        transactionPillar: pillar,
        transactionAmount: args.amount,
        rulesById: rulesById as Map<string, RuleSnapshot>,
        goalsById: goalsById as Map<string, GoalSnapshot>,
        realizedExcludingThisTx: realizedByRule,
        savingId: args.savingId as Id<"finance_savings"> | Id<"finance_goals"> | undefined,
      });
      if (!validation.ok) throw new Error(validation.message);
    }

    let savingId: Id<"finance_savings"> | Id<"finance_goals"> | undefined = args.savingId;
    if (args.goalAllocations && args.goalAllocations.length > 0) {
      const firstPositive = args.goalAllocations.find((allocation) => allocation.amount > 0);
      if (firstPositive) {
        const rule = await ctx.db.get(firstPositive.ruleId);
        if (rule?.kind === "goal" && rule.goalId) savingId = rule.goalId;
      }
    }

    const now = Date.now();
    const occurredAt = args.occurredAt ?? dayKeyToUtcMs(args.dayKey);
    const eventId = await ctx.db.insert("finance_transactions", {
      userId: transactionUserId,
      accountId: args.accountId,
      ...(args.name ? { name: args.name } : {}),
      amount: args.amount,
      ...(args.kind !== "initial_balance" && args.categoryId ? { categoryId: args.categoryId } : {}),
      kind: args.kind as FinanceTransactionKind,
      ...(args.toAccountId ? { toAccountId: args.toAccountId } : {}),
      ...(args.loanId ? { loanId: args.loanId } : {}),
      ...(savingId ? { savingId: savingId as unknown as Id<"finance_savings"> } : {}),
      ...(args.recurringId ? { recurringId: args.recurringId } : {}),
      ...(args.storeId ? { storeId: args.storeId } : {}),
      ...(pillar ? { pillar } : {}),
      ...(args.goalAllocations && args.goalAllocations.length > 0 ? { goalAllocations: args.goalAllocations } : {}),
      ...(normalizedParticipants ? { participants: normalizedParticipants } : {}),
      ...(normalizeExternalRef(args.externalRef) ? { externalRef: normalizeExternalRef(args.externalRef) } : {}),
      ...(sanitizeTags(args.tags) ? { tags: sanitizeTags(args.tags) } : {}),
      ...(args.receiptPath?.trim() ? { receiptPath: args.receiptPath.trim() } : {}),
      ...(args.transactionTime ? { transactionTime: args.transactionTime } : {}),
      occurredAt,
      dayKey: args.dayKey,
      source: args.source?.trim() || "manual",
      createdAt: now,
      updatedAt: now,
    });

    await applyTransactionToCreditCardCycle(
      ctx,
      {
        _id: eventId,
        accountId: args.accountId,
        amount: args.amount,
        kind: args.kind as FinanceTransactionKind,
        dayKey: args.dayKey,
        occurredAt,
        userId: transactionUserId,
      },
      +1,
    );

    await ctx.db.patch(accountAccess.account._id, { updatedAt: now });
    await bumpWatermark(ctx, transactionUserId);
    return { id: eventId };
  },
});

export const updateTransactionWithAllocations = mutation({
  args: {
    transactionId: v.id("finance_transactions"),
    amount: v.optional(v.number()),
    pillar: v.optional(v.union(v.literal("income"), v.literal("expense"), v.literal("savings"), v.literal("investment"))),
    goalAllocations: v.optional(goalAllocationsValidator),
    savingId: v.optional(v.id("finance_savings")),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    const tx = await ctx.db.get(args.transactionId);
    if (!tx) throw new Error("Transacción no encontrada");
    if (tx.userId !== userId) throw new Error("No tienes acceso a esta transacción");

    const nextAmount = args.amount ?? tx.amount;
    const nextPillar = args.pillar ?? tx.pillar;
    const nextAllocations = args.goalAllocations ?? tx.goalAllocations;

    if (nextAllocations && nextAllocations.length > 0) {
      if (!nextPillar) throw new Error("Asignaciones requieren pillar");
      const ruleIds = Array.from(new Set(nextAllocations.map((allocation) => allocation.ruleId)));
      const rulesById = await loadRulesByIds(ctx, ruleIds);
      const goalIds = Array.from(new Set(Array.from(rulesById.values()).map((rule) => rule.goalId).filter((goalId): goalId is Id<"finance_goals"> => Boolean(goalId))));
      const goalsById = await loadGoalsByIds(ctx, goalIds);
      const monthKey = tx.dayKey.slice(0, 7);
      const realizedByRule = new Map<string, number>();
      for (const ruleId of ruleIds) {
        realizedByRule.set(ruleId, await realizedExcludingTransaction(ctx, ruleId, monthKey, args.transactionId, tx.userId));
      }
      const validation = validateGoalAllocations({
        allocations: nextAllocations as GoalAllocation[],
        transactionUserId: userId,
        transactionPillar: nextPillar,
        transactionAmount: nextAmount,
        rulesById: rulesById as Map<string, RuleSnapshot>,
        goalsById: goalsById as Map<string, GoalSnapshot>,
        realizedExcludingThisTx: realizedByRule,
        savingId: (args.savingId ?? tx.savingId) as Id<"finance_savings"> | Id<"finance_goals"> | undefined,
      });
      if (!validation.ok) throw new Error(validation.message);
    }

    let savingId: Id<"finance_savings"> | Id<"finance_goals"> | undefined = args.savingId ?? tx.savingId;
    if (nextAllocations && nextAllocations.length > 0) {
      const firstPositive = nextAllocations.find((allocation) => allocation.amount > 0);
      if (firstPositive) {
        const rule = await ctx.db.get(firstPositive.ruleId);
        if (rule?.kind === "goal" && rule.goalId) savingId = rule.goalId;
      }
    }

    const patch: Record<string, unknown> = { updatedAt: Date.now() };
    if (args.amount !== undefined) patch.amount = args.amount;
    if (args.pillar !== undefined) patch.pillar = args.pillar;
    if (args.goalAllocations !== undefined) patch.goalAllocations = args.goalAllocations.length > 0 ? args.goalAllocations : undefined;
    if (args.savingId !== undefined) patch.savingId = savingId;
    else if (savingId !== tx.savingId) patch.savingId = savingId;
    await ctx.db.patch(args.transactionId, patch);

    if (args.amount !== undefined && args.amount !== tx.amount) {
      await applyTransactionDiffToCycles(
        ctx,
        {
          _id: tx._id,
          accountId: tx.accountId,
          amount: tx.amount,
          kind: tx.kind as FinanceTransactionKind,
          dayKey: tx.dayKey,
          occurredAt: tx.occurredAt,
          userId: tx.userId,
          cycleAttributionStatus: tx.cycleAttributionStatus,
        },
        {
          _id: tx._id,
          accountId: tx.accountId,
          amount: nextAmount,
          kind: tx.kind as FinanceTransactionKind,
          dayKey: tx.dayKey,
          occurredAt: tx.occurredAt,
          userId: tx.userId,
          cycleAttributionStatus: tx.cycleAttributionStatus,
        },
      );
    }

    await bumpWatermark(ctx, tx.userId);
    return { ok: true };
  },
});
