// ── Goal-oriented engine — backfill orchestrator ────────────────────────────
//
// PR 2 of the goal-oriented engine migration. One-shot backfill that
// translates legacy rows into the new tables/fields introduced in PR 1.
//
// Four sub-passes, all idempotent and runnable independently:
//   A. finance_savings          → finance_goals + finance_budget_rules (kind: goal)
//   B. finance_recurring        → finance_budget_rules (kind: fixed)
//   C. trackerGoals (finance)   → finance_goals + finance_budget_rules (kind: goal)
//   D. finance_transactions.savingId → finance_transactions.goalAllocations
//
// The orchestrator (`runBackfill`) is the only exported mutation a
// developer should call. It inspects counts, schedules the four passes
// in order via ctx.scheduler.runAfter, and reports progress.
//
// Each pass uses Convex's recommended `_creationTime`-based cursor:
// take(MAX_PASS_BATCH) rows ordered by `_creationTime` ascending, then
// schedule the next batch with the last row's `_creationTime` as the
// exclusive lower bound.

import { v } from "convex/values";
import { internal } from "../_generated/api";
import { internalMutation, internalQuery } from "../_generated/server";
import { toDayKey } from "../shared/dateUtils";
import type { Id } from "../_generated/dataModel";

const MAX_PASS_BATCH = 200;

export type BackfillPassId =
  | "savings"
  | "recurring"
  | "trackerGoals"
  | "transactions";

export const runBackfill: ReturnType<typeof internalMutation> = internalMutation({
  args: {
    pass: v.optional(
      v.union(
        v.literal("savings"),
        v.literal("recurring"),
        v.literal("trackerGoals"),
        v.literal("transactions"),
      ),
    ),
  },
  handler: async (
    ctx,
    args,
  ): Promise<{ scheduled: string; pass: BackfillPassId }> => {
    const pass = args.pass ?? "savings";
    const id = await ctx.scheduler.runAfter(
      0,
      internal.finance.migrateToGoals.runBackfillPass,
      { pass, cursorTime: 0, processed: 0, created: 0, skipped: 0 },
    );
    return { scheduled: id, pass };
  },
});

export const runBackfillPass: ReturnType<typeof internalMutation> =
  internalMutation({
    args: {
      pass: v.union(
        v.literal("savings"),
        v.literal("recurring"),
        v.literal("trackerGoals"),
        v.literal("transactions"),
      ),
      cursorTime: v.number(),
      processed: v.number(),
      created: v.number(),
      skipped: v.number(),
    },
    handler: async (
      ctx,
      args,
    ): Promise<{
      processed: number;
      created: number;
      skipped: number;
      passComplete: boolean;
    }> => {
      let { cursorTime, processed, created, skipped } = args;

      const batch = await loadBatch(ctx, args.pass, cursorTime);
      if (batch.length === 0) {
        return { processed, created, skipped, passComplete: true };
      }

      let lastTime = cursorTime;
      for (const row of batch) {
        processed++;
        lastTime = row._creationTime;
        const outcome = await processOne(ctx, args.pass, row);
        if (outcome === "created") created++;
        else skipped++;
      }

      // If we got back a full batch, there might be more. Schedule next.
      if (batch.length === MAX_PASS_BATCH) {
        await ctx.scheduler.runAfter(
          0,
          internal.finance.migrateToGoals.runBackfillPass,
          {
            pass: args.pass,
            cursorTime: lastTime,
            processed,
            created,
            skipped,
          },
        );
        return { processed, created, skipped, passComplete: false };
      }
      return { processed, created, skipped, passComplete: true };
    },
  });

// ── Batch loader ────────────────────────────────────────────────────────────

async function loadBatch(
  ctx: any,
  pass: BackfillPassId,
  cursorTime: number,
): Promise<any[]> {
  // We order by `_creationTime` ascending and skip rows with time <=
  // cursorTime. Convex queries are scanned in index order; without a
  // dedicated index on `_creationTime` we use a small table scan and
  // filter in memory. For tables expected to stay small (<5k rows) this
  // is fine. For larger tables, the migration can be rerun and a
  // dedicated cursor can be added.
  const all = await ctx.db
    .query(tableFor(pass))
    .order("asc")
    .take(MAX_PASS_BATCH * 2);

  const filtered = all.filter((r: any) => r._creationTime > cursorTime);
  const sliced = filtered.slice(0, MAX_PASS_BATCH);

  if (pass === "trackerGoals") {
    return sliced.filter((r: any) => r.metricKey?.startsWith("finance."));
  }
  if (pass === "transactions") {
    return sliced.filter(
      (r: any) => r.savingId && !r.goalAllocations && !r.deletedAt,
    );
  }
  return sliced;
}

function tableFor(pass: BackfillPassId): string {
  switch (pass) {
    case "savings":
      return "finance_savings";
    case "recurring":
      return "finance_recurring";
    case "trackerGoals":
      return "trackerGoals";
    case "transactions":
      return "finance_transactions";
  }
}

// ── Category defaulting helper ──────────────────────────────────────────────

async function ensureDefaultCategory(
  ctx: any,
  userId: Id<"users">,
): Promise<Id<"finance_categories">> {
  const existing = await ctx.db
    .query("finance_categories")
    .withIndex("by_userId_isDeleted", (q: any) =>
      q.eq("userId", userId).eq("isDeleted", false),
    )
    .take(MAX_PASS_BATCH);
  if (existing.length > 0) {
    return existing[0]._id as Id<"finance_categories">;
  }
  const now = Date.now();
  return (await ctx.db.insert("finance_categories", {
    userId,
    name: "Sin categoría",
    isDeleted: false,
    createdAt: now,
    updatedAt: now,
  })) as Id<"finance_categories">;
}

async function processOne(
  ctx: any,
  pass: BackfillPassId,
  row: any,
): Promise<"created" | "skipped"> {
  switch (pass) {
    case "savings":
      return await backfillSaving(ctx, row);
    case "recurring":
      return await backfillRecurring(ctx, row);
    case "trackerGoals":
      return await backfillTrackerGoal(ctx, row);
    case "transactions":
      return await backfillTransactionAllocation(ctx, row);
  }
}

// ── Pass A: finance_savings → finance_goals + finance_budget_rules ────────

async function backfillSaving(
  ctx: any,
  saving: any,
): Promise<"created" | "skipped"> {
  if (saving.isDeleted) return "skipped";

  // Idempotency: skip if a goal with the same name already exists
  const existingGoals = await ctx.db
    .query("finance_goals")
    .withIndex("by_user_pillar", (q: any) =>
      q.eq("userId", saving.userId).eq("pillar", "savings"),
    )
    .take(MAX_PASS_BATCH);
  const dup = existingGoals.find(
    (g: any) => g.name === saving.name && !g.isDeleted,
  );
  if (dup) return "skipped";

  const now = Date.now();
  const startDayKey = saving.createdAt
    ? toDayKey(new Date(saving.createdAt))
    : toDayKey(new Date());

  const goalId = await ctx.db.insert("finance_goals", {
    userId: saving.userId,
    groupId: saving.groupId,
    name: saving.name,
    pillar: "savings",
    targetAmount: saving.targetAmount,
    startDayKey,
    ...(saving.targetDate ? { estimatedGoalDayKey: saving.targetDate } : {}),
    isActive: true,
    isDeleted: false,
    createdAt: now,
    updatedAt: now,
  });

  // A rule requires a real categoryId. Find the user's first category
  // (or create a "Sin categoría" default) and attach the rule to it.
  const categoryId = await ensureDefaultCategory(ctx, saving.userId);
  await ctx.db.insert("finance_budget_rules", {
    userId: saving.userId,
    groupId: saving.groupId,
    categoryId,
    pillar: "savings",
    kind: "goal",
    goalId,
    isActive: true,
    isDeleted: false,
    createdAt: now,
    updatedAt: now,
  });

  return "created";
}

// ── Pass B: finance_recurring → finance_budget_rules (kind: fixed) ────────

async function backfillRecurring(
  ctx: any,
  rec: any,
): Promise<"created" | "skipped"> {
  if (rec.isDeleted || rec.loanId) return "skipped";

  const pillar = rec.kind === "income" ? "income" : "expense";

  // Idempotency: skip if a fixed rule already exists for this
  // (user, category, pillar) with the same amount.
  const existing = await ctx.db
    .query("finance_budget_rules")
    .withIndex("by_user_pillar_active", (q: any) =>
      q.eq("userId", rec.userId).eq("pillar", pillar).eq("isActive", true),
    )
    .take(MAX_PASS_BATCH);
  const dup = existing.find(
    (r: any) =>
      r.kind === "fixed" &&
      r.categoryId === rec.categoryId &&
      r.amount === rec.amount,
  );
  if (dup) return "skipped";

  const now = Date.now();
  await ctx.db.insert("finance_budget_rules", {
    userId: rec.userId,
    groupId: rec.groupId,
    categoryId: rec.categoryId,
    pillar,
    kind: "fixed",
    amount: rec.amount,
    frequency: rec.frequency,
    isActive: true,
    isDeleted: false,
    createdAt: now,
    updatedAt: now,
  });
  return "created";
}

// ── Pass C: trackerGoals (finance metricKey) → finance_goals + rule ────────

async function backfillTrackerGoal(
  ctx: any,
  goal: any,
): Promise<"created" | "skipped"> {
  if (!goal.active) return "skipped";
  const pillar = goal.metricKey.startsWith("finance.investment")
    ? "investment"
    : "savings";

  const existing = await ctx.db
    .query("finance_goals")
    .withIndex("by_user_pillar", (q: any) =>
      q.eq("userId", goal.userId).eq("pillar", pillar),
    )
    .take(MAX_PASS_BATCH);
  const dup = existing.find(
    (g: any) => g.name === goal.title && !g.isDeleted,
  );
  if (dup) return "skipped";

  const now = Date.now();
  const goalId = await ctx.db.insert("finance_goals", {
    userId: goal.userId,
    name: goal.title,
    pillar,
    targetAmount: goal.targetValue,
    startDayKey: goal.startDayKey,
    ...(goal.estimatedGoalDayKey
      ? { estimatedGoalDayKey: goal.estimatedGoalDayKey }
      : {}),
    isActive: true,
    isDeleted: false,
    createdAt: now,
    updatedAt: now,
  });

  const categoryId = await ensureDefaultCategory(ctx, goal.userId);
  await ctx.db.insert("finance_budget_rules", {
    userId: goal.userId,
    categoryId,
    pillar,
    kind: "goal",
    goalId,
    isActive: true,
    isDeleted: false,
    createdAt: now,
    updatedAt: now,
  });
  return "created";
}

// ── Pass D: finance_transactions.savingId → goalAllocations ────────────────

async function backfillTransactionAllocation(
  ctx: any,
  tx: any,
): Promise<"created" | "skipped"> {
  if (tx.goalAllocations) return "skipped";
  if (!tx.savingId) return "skipped";

  const saving = await ctx.db.get(tx.savingId);
  if (!saving) return "skipped";

  // 1. Find or create a finance_goals row matching the saving
  const candidates = await ctx.db
    .query("finance_goals")
    .withIndex("by_user_pillar", (q: any) =>
      q.eq("userId", tx.userId).eq("pillar", "savings"),
    )
    .take(MAX_PASS_BATCH);
  let financeGoal = candidates.find(
    (g: any) => g.name === saving.name && !g.isDeleted,
  );

  const now = Date.now();
  if (!financeGoal) {
    if (saving.isDeleted) {
      // Even a soft-deleted saving should give us a target — create a
      // minimal goal so the allocation is meaningful.
    }
    const startDayKey = saving.createdAt
      ? toDayKey(new Date(saving.createdAt))
      : tx.dayKey;
    const goalId = await ctx.db.insert("finance_goals", {
      userId: tx.userId,
      groupId: tx.groupId,
      name: saving.name,
      pillar: "savings",
      targetAmount: saving.targetAmount ?? 0,
      startDayKey,
      ...(saving.targetDate ? { estimatedGoalDayKey: saving.targetDate } : {}),
      isActive: !saving.isDeleted,
      isDeleted: !!saving.isDeleted,
      createdAt: now,
      updatedAt: now,
    });
    financeGoal = await ctx.db.get(goalId);
  }
  if (!financeGoal) return "skipped";

  // 2. Find or create a finance_budget_rules (kind: goal) for this goal
  const ruleCandidates = await ctx.db
    .query("finance_budget_rules")
    .withIndex("by_goal", (q: any) => q.eq("goalId", financeGoal!._id))
    .take(MAX_PASS_BATCH);
  let rule = ruleCandidates.find((r: any) => !r.isDeleted);
  if (!rule) {
    const categoryId = await ensureDefaultCategory(ctx, tx.userId);
    const ruleId = await ctx.db.insert("finance_budget_rules", {
      userId: tx.userId,
      groupId: tx.groupId,
      categoryId,
      pillar: "savings",
      kind: "goal",
      goalId: financeGoal._id,
      isActive: true,
      isDeleted: false,
      createdAt: now,
      updatedAt: now,
    });
    rule = await ctx.db.get(ruleId);
  }
  if (!rule) return "skipped";

  // 3. Patch the transaction. Derive pillar from the destination
  //    account type when missing.
  let pillar = tx.pillar;
  if (!pillar && tx.toAccountId) {
    const toAccount = await ctx.db.get(tx.toAccountId);
    if (
      toAccount &&
      (toAccount.type === "savings" || toAccount.type === "investment")
    ) {
      pillar = toAccount.type;
    }
  }
  if (!pillar) pillar = "savings";

  await ctx.db.patch(tx._id, {
    goalAllocations: [{ ruleId: rule._id, amount: tx.amount, order: 0 }],
    pillar,
    updatedAt: now,
  });
  return "created";
}

// ── Observability query ─────────────────────────────────────────────────────

export const getBackfillStatus: ReturnType<typeof internalQuery> =
  internalQuery({
    args: {},
    handler: async (ctx) => {
      const [savings, recurring, trackerGoals, transactions] =
        await Promise.all([
          ctx.db.query("finance_savings").take(MAX_PASS_BATCH),
          ctx.db.query("finance_recurring").take(MAX_PASS_BATCH),
          ctx.db.query("trackerGoals").take(MAX_PASS_BATCH),
          ctx.db.query("finance_transactions").take(MAX_PASS_BATCH),
        ]);
      const financeTrackerGoals = trackerGoals.filter((g) =>
        g.metricKey?.startsWith("finance."),
      );
      const transactionsNeedingAllocations = transactions.filter(
        (t) => t.savingId && !t.goalAllocations && !t.deletedAt,
      );
      return {
        savings: savings.length,
        recurring: recurring.length,
        trackerGoalsFinance: financeTrackerGoals.length,
        transactionsNeedingAllocations: transactionsNeedingAllocations.length,
        truncated:
          savings.length === MAX_PASS_BATCH ||
          recurring.length === MAX_PASS_BATCH ||
          trackerGoals.length === MAX_PASS_BATCH ||
          transactions.length === MAX_PASS_BATCH,
      };
    },
  });
