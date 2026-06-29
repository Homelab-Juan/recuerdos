// ── Transaction enhancements — goalAllocations write path ──────────────────
//
// Public mutations that accept a `goalAllocations` array and enforce the
// 10 strict invariants defined in the plan. The new array is the
// canonical source for how a transaction affects each goal's realized;
// the legacy `savingId` is mirrored to the first positive allocation's
// goalId for backward compatibility with the dashboard.
//
// The mutations reuse the existing `createTransaction` / `updateTransaction`
// logic by inlining the necessary validation and document patch. We do
// NOT call the original mutations to avoid double-validation: each
// helper builds the transaction row directly.

import { v } from "convex/values";
import type { Id } from "../_generated/dataModel";
import { requireAuth } from "../authHelpers";
import { applyTransactionDiffToCycles, applyTransactionToCreditCardCycle } from "./cycleAccumulation";
import { mutation } from "./functions";
import {
    validateGoalAllocations,
    type GoalAllocation,
    type GoalSnapshot,
    type RuleSnapshot,
} from "./goalMath";
import {
    getUserGroupIds,
    normalizeScopeArgs,
    requireGroupMembership,
    type ScopeArgs,
} from "./scope";
import {
    assertSameScope,
    dayKeyToUtcMs,
    MAX_SCOPED_QUERY_ROWS,
    normalizeExternalRef,
    normalizeParticipants,
    requireAccessibleAccount,
    requireAccessibleCategory,
    requireAccessibleStore,
    requireOwnedLoan,
    sanitizeTags,
    TRANSACTION_KIND_SET,
    validateParticipants,
    type FinanceTransactionKind,
} from "./transactionHelpers";
import { goalAllocationsValidator, isValidHHMM } from "./validators";

// ── Helpers ────────────────────────────────────────────────────────────────

const MAX_SCOPED_QUERY_ROWS_2 = MAX_SCOPED_QUERY_ROWS;

async function loadRulesByIds(
  ctx: any,
  ruleIds: Id<"finance_budget_rules">[],
): Promise<Map<string, RuleSnapshot>> {
  const out = new Map<string, RuleSnapshot>();
  for (const id of ruleIds) {
    const r = await ctx.db.get(id);
    if (r) out.set(id, r as RuleSnapshot);
  }
  return out;
}

async function loadGoalsByIds(
  ctx: any,
  goalIds: Id<"finance_goals">[],
): Promise<Map<string, GoalSnapshot>> {
  const out = new Map<string, GoalSnapshot>();
  for (const id of goalIds) {
    const g = await ctx.db.get(id);
    if (g) out.set(id, g as GoalSnapshot);
  }
  return out;
}

async function realizedExcludingTransaction(
  ctx: any,
  ruleId: Id<"finance_budget_rules">,
  monthKey: string,
  excludeTxId?: Id<"finance_transactions">,
  userId?: Id<"users">,
): Promise<number> {
  const [y, m] = monthKey.split("-");
  if (!y || !m) return 0;
  const startKey = `${y}-${m}-01`;
  const nextMonth =
    m === "12" ? `${Number(y) + 1}-01-01` : `${y}-${String(Number(m) + 1).padStart(2, "0")}-01`;
  const all = await ctx.db
    .query("finance_transactions")
    .take(MAX_SCOPED_QUERY_ROWS_2);
  let total = 0;
  for (const tx of all) {
    if (tx.dayKey < startKey || tx.dayKey >= nextMonth) continue;
    if (tx.deletedAt) continue;
    if (excludeTxId && tx._id === excludeTxId) continue;
    if (userId && tx.userId !== userId) continue;
    if (!tx.goalAllocations) continue;
    for (const a of tx.goalAllocations) {
      if (a.ruleId === ruleId) total += a.amount;
    }
  }
  return total;
}

// ── Public mutations ───────────────────────────────────────────────────────

export const createTransactionWithAllocations = mutation({
  args: {
    dayKey: v.string(),
    groupId: v.optional(v.id("finance_groups")),
    occurredAt: v.optional(v.number()),
    accountId: v.id("finance_accounts"),
    name: v.optional(v.string()),
    amount: v.number(),
    categoryId: v.optional(v.id("finance_categories")),
    kind: v.union(
      v.literal("income"),
      v.literal("expense"),
      v.literal("transfer"),
      v.literal("initial_balance"),
    ),
    toAccountId: v.optional(v.id("finance_accounts")),
    loanId: v.optional(v.id("finance_loans")),
    savingId: v.optional(v.id("finance_goals")),
    recurringId: v.optional(v.id("finance_recurring")),
    storeId: v.optional(v.id("finance_stores")),
    pillar: v.optional(
      v.union(
        v.literal("income"),
        v.literal("expense"),
        v.literal("savings"),
        v.literal("investment"),
      ),
    ),
    goalAllocations: v.optional(goalAllocationsValidator),
    participants: v.optional(v.array(v.object({ userId: v.id("users"), share: v.number() }))),
    externalRef: v.optional(v.string()),
    tags: v.optional(v.array(v.string())),
    receiptPath: v.optional(v.string()),
    source: v.optional(v.string()),
    // Wall-clock time-of-day (HH:mm in device tz). Informational
    // only; the billing-cycle accumulation hook keys off dayKey.
    transactionTime: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    const userGroupIds = await getUserGroupIds(ctx, userId);
    const scopeGroup = args.groupId
      ? await requireGroupMembership(ctx, userId, args.groupId, userGroupIds)
      : null;
    if (!TRANSACTION_KIND_SET.has(args.kind)) {
      throw new Error("Tipo de movimiento inválido");
    }
    if (!(args.amount > 0)) {
      throw new Error("El importe debe ser mayor que cero");
    }
    if (args.transactionTime !== undefined && !isValidHHMM(args.transactionTime)) {
      throw new Error("La hora debe tener el formato HH:mm (24h)");
    }
    const normalizedParticipants = normalizeParticipants(args.participants);
    await validateParticipants(ctx, normalizedParticipants, args.amount, scopeGroup);

    const accountAccess = await requireAccessibleAccount(
      ctx,
      userId,
      userGroupIds,
      args.accountId,
    );
    const account = accountAccess.account;
    const transactionUserId = accountAccess.isShared ? accountAccess.ownerId : userId;
    const transactionGroupId = account.groupId;
    assertSameScope("La cuenta", args.groupId, transactionGroupId);

    if (args.kind !== "initial_balance" && args.categoryId) {
      const categoryAccess = await requireAccessibleCategory(
        ctx,
        userId,
        userGroupIds,
        args.categoryId,
      );
      const category = categoryAccess.category;
      if (accountAccess.isShared) {
        if (category.userId !== userId && category.userId !== accountAccess.ownerId) {
          throw new Error("La categoría debe pertenecer al propietario de la cuenta o a ti");
        }
      }
      assertSameScope("La categoría", transactionGroupId, category.groupId);
    }

    if (args.kind === "transfer") {
      if (!args.toAccountId) throw new Error("Las transferencias requieren toAccountId");
      if (args.toAccountId === args.accountId) {
        throw new Error("Las transferencias deben mover saldo entre cuentas distintas");
      }
      const toAccountAccess = await requireAccessibleAccount(
        ctx,
        userId,
        userGroupIds,
        args.toAccountId,
      );
      assertSameScope("La cuenta destino", transactionGroupId, toAccountAccess.account.groupId);
    }

    if (args.loanId) {
      const loan = await requireOwnedLoan(ctx, transactionUserId, userGroupIds, args.loanId);
      assertSameScope("El préstamo", transactionGroupId, loan.groupId);
    }

    if (args.storeId) {
      const store = await requireAccessibleStore(ctx, userId, userGroupIds, args.storeId);
      assertSameScope("La tienda", transactionGroupId, store.groupId);
    }

    // Pillar inference: a transfer to a savings/investment account
    // implies that pillar. We allow an explicit override too.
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

    // Validate goalAllocations against the engine invariants.
    if (args.goalAllocations && args.goalAllocations.length > 0) {
      if (!pillar) {
        throw new Error(
          "Las asignaciones a reglas-meta requieren un pilar (transfer a cuenta de ahorro o inversión)",
        );
      }
      const ruleIds = Array.from(new Set(args.goalAllocations.map((a) => a.ruleId)));
      const rulesById = await loadRulesByIds(ctx, ruleIds);
      const goalIds = Array.from(
        new Set(
          Array.from(rulesById.values())
            .map((r) => r.goalId)
            .filter((g): g is Id<"finance_goals"> => Boolean(g)),
        ),
      );
      const goalsById = await loadGoalsByIds(ctx, goalIds);

      // Write delegation: grantees of a category can allocate to rules
      // on that category. The rule's own userId won't match the actor's
      // userId, so we re-check access here.
      for (const rule of rulesById.values()) {
        const ruleCategory = await ctx.db.get(rule.categoryId);
        if (!ruleCategory || ruleCategory.isDeleted) {
          throw new Error("Asignación a regla inaccesible");
        }
        if (
          rule.userId !== transactionUserId &&
          !(rule.groupId && userGroupIds.includes(rule.groupId))
        ) {
          try {
            const grant = await ctx.db
              .query("social_share_grants")
              .withIndex("by_grantee_entity", (q) =>
                q.eq("granteeId", userId)
                  .eq("root.domainId", "finance")
                  .eq("root.entityType", "category")
                  .eq("root.entityId", rule.categoryId),
              )
              .take(1);
            if (!(grant.length > 0 && grant[0].isActive && !grant[0].revokedAt)) {
              throw new Error("Asignación a regla inaccesible");
            }
          } catch (err) {
            if (err instanceof Error && err.message === "Asignación a regla inaccesible") throw err;
            throw new Error("Asignación a regla inaccesible");
          }
        }
      }

      // Compute current realized per rule for the month.
      const monthKey = args.dayKey.slice(0, 7);
      const realizedByRule = new Map<string, number>();
      for (const ruleId of ruleIds) {
        const r = await realizedExcludingTransaction(
          ctx,
          ruleId,
          monthKey,
          undefined,
          transactionUserId,
        );
        realizedByRule.set(ruleId, r);
      }

      const validation = validateGoalAllocations({
        allocations: args.goalAllocations as GoalAllocation[],
        transactionUserId,
        transactionPillar: pillar,
        transactionAmount: args.amount,
        rulesById: rulesById as Map<string, RuleSnapshot>,
        goalsById: goalsById as Map<string, GoalSnapshot>,
        realizedExcludingThisTx: realizedByRule,
        savingId: args.savingId as Id<"finance_goals"> | undefined,
      });
      if (!validation.ok) {
        throw new Error(validation.message);
      }
    }

    // Mirror savingId to the first positive allocation's goalId.
    let savingId = args.savingId;
    if (args.goalAllocations && args.goalAllocations.length > 0) {
      const firstPositive = args.goalAllocations.find((a) => a.amount > 0);
      if (firstPositive) {
        const rule = await ctx.db.get(firstPositive.ruleId);
        if (rule?.kind === "goal" && rule.goalId) {
          savingId = rule.goalId;
        }
      }
    }

    const now = Date.now();
    const occurredAt = args.occurredAt ?? dayKeyToUtcMs(args.dayKey);
    const eventId = await ctx.db.insert("finance_transactions", {
      userId: transactionUserId,
      groupId: transactionGroupId,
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
      ...(args.goalAllocations && args.goalAllocations.length > 0
        ? { goalAllocations: args.goalAllocations }
        : {}),
      ...(normalizedParticipants ? { participants: normalizedParticipants } : {}),
      ...(normalizeExternalRef(args.externalRef) ? { externalRef: normalizeExternalRef(args.externalRef) } : {}),
      ...(sanitizeTags(args.tags) ? { tags: sanitizeTags(args.tags) } : {}),
      ...(args.receiptPath?.trim() ? { receiptPath: args.receiptPath.trim() } : {}),
      ...(args.transactionTime ? { transactionTime: args.transactionTime } : {}),
      occurredAt,
      dayKey: args.dayKey,
      source: args.source?.trim() || "manual",
      deletedAt: undefined,
      createdAt: now,
      updatedAt: now,
    });

    // Credit-card billing cycle hook (goalAllocations variant). See
    // createTransaction.ts for the same hook in the legacy path.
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
        groupId: transactionGroupId,
      },
      +1,
    );

    if (args.kind === "transfer" && args.toAccountId) {
      // The existing createTransaction also patches the account.updatedAt
      // timestamp. We do the same for parity.
      await ctx.db.patch(account._id, { updatedAt: now });
      await ctx.db.patch(args.toAccountId, { updatedAt: now });
    } else {
      await ctx.db.patch(account._id, { updatedAt: now });
    }

    return { id: eventId };
  },
});

export const updateTransactionWithAllocations = mutation({
  args: {
    transactionId: v.id("finance_transactions"),
    amount: v.optional(v.number()),
    pillar: v.optional(
      v.union(
        v.literal("income"),
        v.literal("expense"),
        v.literal("savings"),
        v.literal("investment"),
      ),
    ),
    goalAllocations: v.optional(goalAllocationsValidator),
    savingId: v.optional(v.id("finance_goals")),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    const userGroupIds = await getUserGroupIds(ctx, userId);
    const tx = await ctx.db.get(args.transactionId);
    if (!tx || tx.deletedAt) {
      throw new Error("Transacción no encontrada");
    }
    if (tx.userId !== userId) {
      throw new Error("No tienes acceso a esta transacción");
    }

    const nextAmount = args.amount ?? tx.amount;
    const nextPillar = args.pillar ?? tx.pillar;
    const nextAllocations = args.goalAllocations ?? tx.goalAllocations;

    if (nextAllocations && nextAllocations.length > 0) {
      if (!nextPillar) {
        throw new Error("Asignaciones requieren pillar");
      }
      const ruleIds = Array.from(new Set(nextAllocations.map((a) => a.ruleId)));
      const rulesById = await loadRulesByIds(ctx, ruleIds);
      const goalIds = Array.from(
        new Set(
          Array.from(rulesById.values())
            .map((r) => r.goalId)
            .filter((g): g is Id<"finance_goals"> => Boolean(g)),
        ),
      );
      const goalsById = await loadGoalsByIds(ctx, goalIds);

      // Write delegation: the original author of the transaction may
      // also be a grantee of the rule's category. Re-check that the
      // current actor can write to each rule.
      for (const rule of rulesById.values()) {
        const ruleCategory = await ctx.db.get(rule.categoryId);
        if (!ruleCategory || ruleCategory.isDeleted) {
          throw new Error("Asignación a regla inaccesible");
        }
        if (
          rule.userId !== userId &&
          !(rule.groupId && userGroupIds.includes(rule.groupId))
        ) {
          const grant = await ctx.db
            .query("social_share_grants")
            .withIndex("by_grantee_entity", (q) =>
              q.eq("granteeId", userId)
                .eq("root.domainId", "finance")
                .eq("root.entityType", "category")
                .eq("root.entityId", rule.categoryId),
            )
            .take(1);
          if (!(grant.length > 0 && grant[0].isActive && !grant[0].revokedAt)) {
            throw new Error("Asignación a regla inaccesible");
          }
        }
      }
      const monthKey = tx.dayKey.slice(0, 7);
      const realizedByRule = new Map<string, number>();
      for (const ruleId of ruleIds) {
        const r = await realizedExcludingTransaction(
          ctx,
          ruleId,
          monthKey,
          args.transactionId,
          tx.userId,
        );
        realizedByRule.set(ruleId, r);
      }
      const validation = validateGoalAllocations({
        allocations: nextAllocations as GoalAllocation[],
        transactionUserId: userId,
        transactionPillar: nextPillar,
        transactionAmount: nextAmount,
        rulesById: rulesById as Map<string, RuleSnapshot>,
        goalsById: goalsById as Map<string, GoalSnapshot>,
        realizedExcludingThisTx: realizedByRule,
        savingId: (args.savingId ?? tx.savingId) as Id<"finance_goals"> | undefined,
      });
      if (!validation.ok) {
        throw new Error(validation.message);
      }
    }

    let savingId = args.savingId ?? tx.savingId;
    if (nextAllocations && nextAllocations.length > 0) {
      const firstPositive = nextAllocations.find((a) => a.amount > 0);
      if (firstPositive) {
        const rule = await ctx.db.get(firstPositive.ruleId);
        if (rule?.kind === "goal" && rule.goalId) {
          savingId = rule.goalId;
        }
      }
    }

    const patch: Record<string, unknown> = { updatedAt: Date.now() };
    if (args.amount !== undefined) patch.amount = args.amount;
    if (args.pillar !== undefined) patch.pillar = args.pillar;
    if (args.goalAllocations !== undefined) {
      patch.goalAllocations =
        args.goalAllocations.length > 0 ? args.goalAllocations : undefined;
    }
    if (args.savingId !== undefined) {
      patch.savingId = savingId;
    } else if (savingId !== tx.savingId) {
      patch.savingId = savingId;
    }
    await ctx.db.patch(args.transactionId, patch);

    // Credit-card billing cycle hook. This variant only allows
    // changing amount/pillar/goalAllocations/savingId, so
    // accountId/kind/dayKey/occurredAt are unchanged — the cycle
    // membership is invariant. If the amount changed, reverse the
    // old amount and apply the new one on the same cycle. No-op for
    // non-credit accounts and unchanged amounts.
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
          groupId: tx.groupId,
          cycleAttributionStatus: tx.cycleAttributionStatus,
        },
        {
          _id: tx._id,
          accountId: tx.accountId,
          amount: args.amount,
          kind: tx.kind as FinanceTransactionKind,
          dayKey: tx.dayKey,
          occurredAt: tx.occurredAt,
          userId: tx.userId,
          groupId: tx.groupId,
          cycleAttributionStatus: tx.cycleAttributionStatus,
        },
      );
    }
    return { ok: true };
  },
});

// ── Reserved for future expansion ──────────────────────────────────────────
void normalizeScopeArgs;
void ({} as ScopeArgs);
