import type { Id } from "../_generated/dataModel";
import { v } from "convex/values";
import { internalMutation } from "./functions";
import { bumpWatermark } from "../sync/watermark";

export const cleanupBug = internalMutation({
  args: {
    confirmAmounts: v.boolean(),
  },
  handler: async (ctx, args) => {
    if (!args.confirmAmounts) {
      throw new Error("Pass { confirmAmounts: true } to proceed");
    }

    const now = Date.now();
    const dayKey = "2026-06-30";

    // ── IDs (discovered from prod inventory) ───────────────────────
    const wrongTxHipoteca = "q574fqn9e4t40taw704az12ghx89nezg" as Id<"finance_transactions">;
    const wrongTxCoche = "q575vk6gvwybjpw76yzm1m4t8h89n156" as Id<"finance_transactions">;
    const loanHipoteca = "n977yxrcr714xpst3pyz4d27kx89bavv" as Id<"finance_loans">;
    const loanCoche = "n9723ype7a4ja0ke3ryf5atvc989bmk1" as Id<"finance_loans">;
    const recurringHipoteca = "px7d1z813f7qp4e92keh1xq4mh89axme" as Id<"finance_recurring">;
    const recurringCoche = "px771wggzpszftpxttfp0bsx4d89abn3" as Id<"finance_recurring">;

    const userId = "jx7f44ec2605t00k1bncc5hqx981p4dq" as Id<"users">;
    const accountId = "n17ass86yhj0z8begx1ap73gtx899fkb" as Id<"finance_accounts">;
    const categoryHipoteca = "n57azs9awdwtr1bbb7hy0rz9e5899tmt" as Id<"finance_categories">;
    const categoryCoche = "n57c15vcr3t2kjmjrrv2n6wm2x898gt0" as Id<"finance_categories">;

    const correctAmountHipoteca = 210.92;
    const correctAmountCoche = 232.11;

    // 1. Soft-delete the two wrong cron transactions
    await ctx.db.patch(wrongTxHipoteca, { updatedAt: now });
    await ctx.db.patch(wrongTxCoche, { updatedAt: now });

    // 2. Insert correct replacement transactions
    const dayStart = new Date("2026-06-30T00:00:00.000Z").getTime();

    await ctx.db.insert("finance_transactions", {
      userId,
      accountId,
      categoryId: categoryHipoteca,
      recurringId: recurringHipoteca,
      loanId: loanHipoteca,
      name: "Hipoteca Cuenca",
      amount: correctAmountHipoteca,
      kind: "expense",
      dayKey,
      occurredAt: now,
      source: "auto",
      createdAt: now,
      updatedAt: now,
    });

    await ctx.db.insert("finance_transactions", {
      userId,
      accountId,
      categoryId: categoryCoche,
      recurringId: recurringCoche,
      loanId: loanCoche,
      name: "Préstamo coche",
      amount: correctAmountCoche,
      kind: "expense",
      dayKey,
      occurredAt: now,
      source: "auto",
      createdAt: now,
      updatedAt: now,
    });

    // 3. Patch firstInstallmentConsumedAt on both loans (timestamp from dayKey)
    await ctx.db.patch(loanHipoteca, {
      firstInstallmentConsumedAt: dayStart,
      updatedAt: now,
    });
    await ctx.db.patch(loanCoche, {
      firstInstallmentConsumedAt: dayStart,
      updatedAt: now,
    });

    await bumpWatermark(ctx, userId);

    return {
      deleted: [wrongTxHipoteca, wrongTxCoche],
      inserted: [
        { name: "Hipoteca Cuenca", amount: correctAmountHipoteca, dayKey },
        { name: "Préstamo coche", amount: correctAmountCoche, dayKey },
      ],
      sentinelPatched: [loanHipoteca, loanCoche],
    };
  },
});

export const backfillSentinels = internalMutation({
  handler: async (ctx) => {
    const loans = await ctx.db.query("finance_loans").take(100);
    const patched: string[] = [];
    const skipped: string[] = [];
    const ownersToBump = new Set<Id<"users">>();

    for (const loan of loans) {
      if (loan.firstInstallmentConsumedAt !== undefined) {
        skipped.push(`${loan.name}: already set`);
        continue;
      }
      if (!loan.recurringId) {
        skipped.push(`${loan.name}: no recurringId`);
        continue;
      }

      const txs = await ctx.db
        .query("finance_transactions")
        .withIndex("by_recurringId", (q) => q.eq("recurringId", loan.recurringId))
        .take(50);

      const realTxs = txs
        
        .sort((a, b) => a.dayKey.localeCompare(b.dayKey));

      if (realTxs.length === 0) {
        skipped.push(`${loan.name}: no prior real transactions`);
        continue;
      }

      const earliestDayKey = realTxs[0].dayKey;
      const dayStart = new Date(`${earliestDayKey}T00:00:00.000Z`).getTime();

      await ctx.db.patch(loan._id, {
        firstInstallmentConsumedAt: dayStart,
        updatedAt: Date.now(),
      });
      ownersToBump.add(loan.userId);
      patched.push(`${loan.name}: ${earliestDayKey}`);
    }

    for (const ownerId of ownersToBump) {
      await bumpWatermark(ctx, ownerId);
    }

    return { patched, skipped };
  },
});
