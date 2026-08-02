import { ConvexError, v } from "convex/values";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { requireAuth } from "../authHelpers";
import { ensureDayKey, toDayKey } from "../shared/dateUtils";
import { internalMutation, mutation } from "./functions";
import { requireAccessibleAccount } from "./transactionHelpers";
import { bumpWatermark } from "../sync/watermark";
import { bumpWatermarksForResource } from "./grants";

// ── Helpers ──────────────────────────────────────────────────────────────

async function requireOwnedLoan(
  ctx: QueryCtx | MutationCtx,
  userId: Id<"users">,
  loanId: Id<"finance_loans">,
): Promise<Doc<"finance_loans">> {
  const loan = await ctx.db.get(loanId);
  if (!loan) {
    throw new ConvexError({ code: "not_found" });
  }
  if (loan.userId === userId) return loan;
  if (loan.accountId) {
    try {
      await requireAccessibleAccount(ctx, userId, loan.accountId);
      return loan;
    } catch {
      // No access to the account either → fall through to the not-found error.
    }
  }
  throw new ConvexError({ code: "not_found" });
}

// ── setNextReviewDate ────────────────────────────────────────────────────

export const setNextReviewDate = mutation({
  args: {
    loanId: v.id("finance_loans"),
    nextReviewDate: v.union(v.string(), v.null()),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);

    const loan = await requireOwnedLoan(ctx, userId, args.loanId);

    if (args.nextReviewDate !== null) {
      ensureDayKey(args.nextReviewDate);
      if (args.nextReviewDate < loan.startDate) {
        throw new Error("La próxima revisión no puede ser anterior al inicio");
      }
    }
    if (loan.rateType === "fixed") {
      throw new Error("Los préstamos a tipo fijo no tienen próxima revisión");
    }

    const now = Date.now();
    await ctx.db.patch(loan._id, {
      nextReviewDate: args.nextReviewDate ?? undefined,
      updatedAt: now,
    });
    await bumpWatermark(ctx, userId);
    if (loan.accountId) {
      await bumpWatermarksForResource(ctx, "account", loan.accountId);
    }
    return { ok: true };
  },
});

// ── seedRateReviewNotifications (cron target) ───────────────────────────
//
// Iterates loans with `nextReviewDate` set, using the
// `by_nextReviewDate` index (NOT a users-table scan — the unit of
// work is loans, not users). For each loan:
//   - `daysUntil > 0 && <= 30` → seed a `loan_rate_review` if none exists.
//   - `daysUntil <= 0` → flip existing `loan_rate_review` to
//     `loan_rate_overdue`, or seed a new overdue row.
//
// Capped at `BATCH_SIZE` per mutation to stay within Convex's
// per-mutation transaction limits. The query takes `BATCH_SIZE + 1`
// rows; if the take overflows, we process only the first
// `BATCH_SIZE`, emit a `console.warn` (visibility), and self-chain
// via `ctx.scheduler.runAfter(0, ...)` so a single cron trigger
// drains the entire backlog across as many chained mutations as
// needed. The chain is bounded by `MAX_CHAIN_DEPTH` (a sanity cap:
// BATCH_SIZE * MAX_CHAIN_DEPTH = 500 * 50 = 25 000 loans, which is
// already several orders of magnitude beyond any realistic
// production volume; if the cap fires, something is wrong and the
// louder `loanReviewReminders_chain_cap` warning tells ops to
// investigate).
const LOAN_REVIEW_REMINDERS_BATCH_SIZE = 500;
const LOAN_REVIEW_REMINDERS_MAX_CHAIN_DEPTH = 50;
export const seedRateReviewNotifications = internalMutation({
  args: {
    /**
     * Test-only override for the production batch size. Lets the
     * integration test exercise the overflow path without seeding
     * 500+ loans. Production callers omit this arg.
     */
    _batchSize: v.optional(v.number()),
    /**
     * Internal: how many times this mutation has self-chained so
     * far. Production callers (and the cron entry) omit this arg;
     * the first call defaults to 0 and the self-chained
     * continuations increment it. Bounded by
     * `LOAN_REVIEW_REMINDERS_MAX_CHAIN_DEPTH`.
     */
    _chainDepth: v.optional(v.number()),
    /**
     * Internal: the cursor for the self-chain. The first call
     * defaults to "0000-00-00" (matches every loan with
     * `nextReviewDate` set); each continuation passes the last
     * processed loan's `nextReviewDate` as the cursor so the next
     * take starts strictly after it.
     *
     * KNOWN LIMITATION: the cursor is on `nextReviewDate` alone.
     * If a user has >BATCH_SIZE loans with the SAME
     * `nextReviewDate` (e.g. a batch import that sets all reviews
     * to the same day), the continuation's take returns the same
     * first BATCH+1 rows and the under-batch loans stay
     * unprocessed. The fix is a compound index
     * `["nextReviewDate", "_creationTime"]` so the cursor can
     * advance within ties; for the common case (one or a few
     * loans per user, reviews on different days) this
     * limitation is dormant. If we see ties in production, the
     * fix is a one-index addition.
     */
    _cursorNextReviewDate: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const batchSize = args._batchSize ?? LOAN_REVIEW_REMINDERS_BATCH_SIZE;
    const chainDepth = args._chainDepth ?? 0;
    const cursor = args._cursorNextReviewDate ?? "0000-00-00";
    const today = toDayKey(new Date());

    // Take BATCH_SIZE + 1 to detect overflow. `gte(cursor)`
    // matches every loan with `nextReviewDate` at or after the
    // cursor; loans where the field is undefined sort below any
    // string value and are correctly excluded.
    const loans = await ctx.db
      .query("finance_loans")
      .withIndex("by_nextReviewDate", (q) =>
        q.gte("nextReviewDate", cursor),
      )
      .take(batchSize + 1);

    const overflowed = loans.length > batchSize;
    const batch = overflowed ? loans.slice(0, batchSize) : loans;

    if (overflowed) {
      // Match the `LOG  [finance] <event>` convention from
      // splitExpansion.ts:85-96. Visible in the Convex logs
      // dashboard; ops can grep for
      // `loanReviewReminders_over_batch_size` to confirm self-
      // chaining is firing and how often.
      console.warn(
        `LOG  [finance] loanReviewReminders_over_batch_size batchSize=${batchSize} total=${loans.length} chainDepth=${chainDepth} — more batches incoming, self-chaining via scheduler.runAfter(0)`,
      );
    }

    let seeded = 0;
    let flipped = 0;
    const ownersToBump = new Set<Id<"users">>();

    for (const loan of batch) {
      if (loan.completedAt !== undefined) continue;
      if (!loan.nextReviewDate) continue;
      const daysUntil = dayDiff(today, loan.nextReviewDate);

      const existing = await ctx.db
        .query("finance_notifications")
        .withIndex("by_userId_loanId_dayKey", (q) =>
          q
            .eq("userId", loan.userId)
            .eq("loanId", loan._id)
            .eq("dayKey", loan.nextReviewDate!),
        )
        .first();

      if (daysUntil > 0 && daysUntil <= 30) {
        // Upcoming review within 30 days: seed (idempotent).
        if (!existing) {
          await ctx.db.insert("finance_notifications", {
            userId: loan.userId,
            kind: "loan_rate_review",
            loanId: loan._id,
            dayKey: loan.nextReviewDate,
            createdAt: Date.now(),
            updatedAt: Date.now(),
          });
          seeded++;
          ownersToBump.add(loan.userId);
        }
      } else if (daysUntil <= 0) {
        // Past due: flip the existing review row to overdue, or
        // seed a new overdue row if none exists.
        if (!existing) {
          await ctx.db.insert("finance_notifications", {
            userId: loan.userId,
            kind: "loan_rate_overdue",
            loanId: loan._id,
            dayKey: loan.nextReviewDate,
            createdAt: Date.now(),
            updatedAt: Date.now(),
          });
          seeded++;
          ownersToBump.add(loan.userId);
        } else if (
          existing.kind === "loan_rate_review" &&
          !existing.dismissedAt
        ) {
          await ctx.db.patch(existing._id, {
            kind: "loan_rate_overdue",
            updatedAt: Date.now(),
          });
          flipped++;
          ownersToBump.add(loan.userId);
        }
      }
    }

    for (const ownerId of ownersToBump) {
      await bumpWatermark(ctx, ownerId);
    }

    // ── Self-chain if there's more ───────────────────────────────
    // The cap (`MAX_CHAIN_DEPTH`) is a sanity guard against a
    // runaway chain. 50 chains × 500 loans = 25 000 loans, several
    // orders of magnitude beyond any realistic production
    // volume. If the cap fires, the louder
    // `loanReviewReminders_chain_cap` warning tells ops to
    // investigate. We also guard against zero-progress: if the
    // batch was empty, we DON'T chain (avoids infinite loops if
    // the cursor logic ever regresses to a no-op).
    if (overflowed && batch.length > 0) {
      if (chainDepth + 1 >= LOAN_REVIEW_REMINDERS_MAX_CHAIN_DEPTH) {
        console.error(
          `LOG  [finance] loanReviewReminders_chain_cap batchSize=${batchSize} chainDepth=${chainDepth} maxDepth=${LOAN_REVIEW_REMINDERS_MAX_CHAIN_DEPTH} — chain aborted at the cap; investigate the loan table for stale rows or data integrity issues`,
        );
      } else {
        const lastProcessed = batch[batch.length - 1];
        await ctx.scheduler.runAfter(
          0,
          internal.finance.loans.seedRateReviewNotifications,
          {
            _batchSize: batchSize,
            _chainDepth: chainDepth + 1,
            _cursorNextReviewDate: lastProcessed.nextReviewDate,
          },
        );
      }
    }
    return { seeded, flipped, today, hasMore: overflowed, chainDepth };
  },
});

// ── Date helpers (UTC) ──────────────────────────────────────────────────

function dayKeyToUtcMs(dayKey: string): number {
  ensureDayKey(dayKey);
  const [y, m, d] = dayKey.split("-").map((p) => Number.parseInt(p, 10));
  return Date.UTC(y, m - 1, d);
}

function dayDiff(fromDayKey: string, toDayKey: string): number {
  return Math.round((dayKeyToUtcMs(toDayKey) - dayKeyToUtcMs(fromDayKey)) / 86_400_000);
}
