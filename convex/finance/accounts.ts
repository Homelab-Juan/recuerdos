import { ConvexError, v } from "convex/values";
import {
    isPaymentDayBeforeResetDay,
    PAYMENT_DAY_BEFORE_RESET_DAY_KEY,
} from "../../lib/finance/cycleValidation";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { query } from "../_generated/server";
import { requireAuth } from "../authHelpers";
import { bumpWatermark } from "../sync/watermark";
import { bumpWatermarksForResource } from "./grants";
import { openBillingCycle } from "./cycleOpen";
import { mutation } from "./functions";
import { normalizeScopeArgs, type ScopeArgs } from "./scope";
import { loadSharedFinanceSnapshots, type SharedFinanceSnapshot } from "./sharedAccess";
import {
    dayKeyToUtcMs,
    MAX_SCOPED_QUERY_ROWS,
    requireAccessibleAccount,
} from "./transactionHelpers";

function normalizeName(value: string): string {
  const name = value.trim();
  if (!name) {
    throw new ConvexError({ code: "finance_name_required" });
  }
  return name;
}

const CLOSING_TIME_REGEX = /^([01]\d|2[0-3]):[0-5]\d$/;

function validateClosingTime(value: string | undefined): void {
  if (value === undefined) return;
  if (!CLOSING_TIME_REGEX.test(value)) {
    throw new ConvexError({ code: "finance_time_format" });
  }
}

function validateTimezone(value: string | undefined): void {
  if (value === undefined) return;
  try {
    new Intl.DateTimeFormat(undefined, { timeZone: value });
  } catch {
    throw new ConvexError({ code: "finance_timezone_invalid" });
  }
}

async function createInitialTransaction(
  ctx: MutationCtx,
  userId: Id<"users">,
  accountId: Id<"finance_accounts">,
  amount: number,
): Promise<void> {
  const now = Date.now();
  const dayKey = new Date().toISOString().split("T")[0];
  const occurredAt = Math.max(dayKeyToUtcMs(dayKey), now);

  await ctx.db.insert("finance_transactions", {
    userId,
    accountId,
    amount,
    kind: "initial_balance",
    occurredAt,
    dayKey,
    source: "initial_balance",
    createdAt: now,
    updatedAt: now,
  });
}

export type FinanceAccountData = {
  name: string;
  type: "checking" | "savings" | "investment" | "credit";
  currency: string;
  initialBalance: number;
  currentBalance: number;
  parentAccountId?: Id<"finance_accounts">;
  creditLimit?: number;
  paymentDay?: number;
  resetDay?: number;
  installmentMonths?: number;
  interestRate?: number;
  closingTime?: string;
  timezone?: string;
};

const ACCOUNT_TYPES = ["checking", "savings", "investment", "credit"] as const;
const ACCOUNT_TYPE_SET = new Set<string>(ACCOUNT_TYPES);

function dedupeById(rows: Doc<"finance_accounts">[]): Doc<"finance_accounts">[] {
  const seen = new Set<string>();
  return rows.filter((row) => {
    if (seen.has(row._id)) return false;
    seen.add(row._id);
    return true;
  });
}


export function readAccountData(item: Doc<"finance_accounts">): FinanceAccountData {
  return {
    name: item.name,
    type: item.type,
    currency: item.currency,
    initialBalance: item.initialBalance,
    currentBalance: item.currentBalance,
    parentAccountId: item.parentAccountId,
    creditLimit: item.creditLimit,
    paymentDay: item.paymentDay,
    resetDay: item.resetDay,
    installmentMonths: item.installmentMonths,
    interestRate: item.interestRate,
    closingTime: item.closingTime,
    timezone: item.timezone,
  };
}

export async function getFinanceAccounts(
  ctx: QueryCtx | MutationCtx,
  userId: Id<"users">,
  scopeArgs: ScopeArgs,
  existingSharedSnapshots?: SharedFinanceSnapshot[],
  existingSharedAccountIds?: Id<"finance_accounts">[],
): Promise<Doc<"finance_accounts">[]> {
  const normalizedScope = normalizeScopeArgs(scopeArgs);

  if (existingSharedAccountIds && normalizedScope.scope !== "shared") {
    const sharedAccounts = await Promise.all(
      existingSharedAccountIds.map((id) => ctx.db.get(id)),
    );
    const ownedRows = await getOwnedAccounts(ctx, userId);
    return dedupeById([...ownedRows, ...sharedAccounts.filter((a): a is Doc<"finance_accounts"> => a !== null )]);
  }

  if (normalizedScope.scope === "shared") {
    const snapshots = existingSharedSnapshots ?? await loadSharedFinanceSnapshots(ctx, userId, normalizedScope);
    return snapshots.flatMap((s) => (s.account ? [s.account] : []));
  }

  const [sharedSnapshots, ownedRows] = await Promise.all([
    existingSharedSnapshots ?? loadSharedFinanceSnapshots(ctx, userId, normalizedScope),
    getOwnedAccounts(ctx, userId),
  ]);

  const sharedAccounts = sharedSnapshots.flatMap((s) => (s.account ? [s.account] : []));
  return dedupeById([...ownedRows, ...sharedAccounts]);
}

/** Extracted helper: loads only the user's own accounts (no shared snapshots). */
async function getOwnedAccounts(
  ctx: QueryCtx | MutationCtx,
  userId: Id<"users">,
): Promise<Doc<"finance_accounts">[]> {
  return await ctx.db
    .query("finance_accounts")
    .withIndex("by_userId", (q) => q.eq("userId", userId))
    .take(MAX_SCOPED_QUERY_ROWS);
}


export const createAccount = mutation({
  args: {
    name: v.string(),
    type: v.union(v.literal("checking"), v.literal("savings"), v.literal("investment"), v.literal("credit")),
    currency: v.optional(v.string()),
    initialBalance: v.number(),
    parentAccountId: v.optional(v.id("finance_accounts")),
    creditLimit: v.optional(v.number()),
    paymentDay: v.optional(v.number()),
    resetDay: v.optional(v.number()),
    installmentMonths: v.optional(v.number()),
    interestRate: v.optional(v.number()),
    closingTime: v.optional(v.string()),
    timezone: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    if (!ACCOUNT_TYPE_SET.has(args.type)) throw new ConvexError({ code: "finance_account_type_invalid" });

    if (args.type === "credit" && !args.parentAccountId) {
      throw new ConvexError({ code: "finance_credit_needs_parent" });
    }

    if (args.paymentDay !== undefined && (args.paymentDay < 0 || args.paymentDay > 31)) {
      throw new ConvexError({ code: "finance_payment_day_range" });
    }

    if (args.resetDay !== undefined && (args.resetDay < 0 || args.resetDay > 31)) {
      throw new ConvexError({ code: "finance_reset_day_range" });
    }

    // Phase E: paymentDay must be >= resetDay (in the cycle's end
    // month) for the payment to fire AFTER the cycle's range ends.
    // The helper iterates all 12 months to handle the
    // paymentDay=0/resetDay=0 "last day of month" semantics, which
    // always resolve to >= any other day but may still produce
    // invalid configs in some months (e.g. paymentDay=10, resetDay=0:
    // resetDay=0 → 28 in Feb non-leap, 10 < 28).
    if (
      args.paymentDay !== undefined
      && args.resetDay !== undefined
      && isPaymentDayBeforeResetDay(args.paymentDay, args.resetDay)
    ) {
      throw new Error(PAYMENT_DAY_BEFORE_RESET_DAY_KEY);
    }

    if (args.installmentMonths !== undefined && args.installmentMonths < 1) {
      throw new ConvexError({ code: "finance_installment_months_min" });
    }

    if (args.interestRate !== undefined && args.interestRate < 0) {
      throw new ConvexError({ code: "finance_interest_negative" });
    }

    validateClosingTime(args.closingTime);
    validateTimezone(args.timezone);

    const now = Date.now();
    const name = normalizeName(args.name);
    const requestedInitialBalance = args.initialBalance ?? 0;

    const id = await ctx.db.insert("finance_accounts", {
      userId,
      name,
      type: args.type,
      currency: args.currency?.trim() || "EUR",
      initialBalance: 0,
      currentBalance: 0,
      createdAt: now,
      updatedAt: now,
      parentAccountId: args.parentAccountId,
      creditLimit: args.creditLimit,
      paymentDay: args.paymentDay,
      resetDay: args.resetDay,
      installmentMonths: args.installmentMonths,
      interestRate: args.interestRate,
      closingTime: args.closingTime,
      timezone: args.timezone,
    });

    if (requestedInitialBalance !== 0 && args.type !== "credit") {
      await createInitialTransaction(ctx, userId, id, Math.abs(requestedInitialBalance));
    }

    // If this is a credit account with the cycle config set, open
    // the first billing cycle. Phase 4 wires this from createAccount;
    // Phase 5 will pass the device locale through (currently defaults
    // to "es" — the project's default locale).
    if (
      args.type === "credit"
      && args.resetDay !== undefined
      && args.paymentDay !== undefined
      && args.closingTime !== undefined
      && args.timezone !== undefined
    ) {
      // Static import at top of file (see the import for
      // openBillingCycle). Convex's V8 isolate does not support
      // dynamic `await import(...)` — the previous lazy-import
      // version of this line threw 'dynamic module import
      // unsupported' at runtime. The dependency graph is acyclic
      // (cycleOpen.ts only depends on billingCycles, scope, and
      // transactionHelpers — none of which import accounts), so
      // a top-level import is safe.
      const inserted = await ctx.db.get("finance_accounts", id);
      if (inserted) {
        await openBillingCycle(ctx, inserted, { locale: "es" });
      }
    }

    await bumpWatermark(ctx, userId);
    return { id };
  },
});

export const updateAccount = mutation({
  args: {
    accountId: v.id("finance_accounts"),
    name: v.optional(v.string()),
    type: v.optional(v.union(v.literal("checking"), v.literal("savings"), v.literal("investment"), v.literal("credit"))),
    currency: v.optional(v.string()),
    parentAccountId: v.optional(v.id("finance_accounts")),
    creditLimit: v.optional(v.number()),
    paymentDay: v.optional(v.number()),
    resetDay: v.optional(v.number()),
    installmentMonths: v.optional(v.number()),
    interestRate: v.optional(v.number()),
    closingTime: v.optional(v.string()),
    timezone: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    const { account } = await requireAccessibleAccount(ctx, userId, args.accountId);
    const nextName = args.name !== undefined ? normalizeName(args.name) : account.name;
    const nextType = args.type ?? account.type;
    const nextCurrency = args.currency !== undefined ? args.currency.trim() || "EUR" : account.currency;
    const nextParentAccountId = args.parentAccountId ?? account.parentAccountId;
    const nextCreditLimit = args.creditLimit ?? account.creditLimit;
    const nextPaymentDay = args.paymentDay ?? account.paymentDay;
    const nextResetDay = args.resetDay ?? account.resetDay;
    const nextInstallmentMonths = args.installmentMonths ?? account.installmentMonths;
    const nextInterestRate = args.interestRate ?? account.interestRate;
    const nextClosingTime = args.closingTime ?? account.closingTime;
    const nextTimezone = args.timezone ?? account.timezone;

    if (nextType === "credit" && !nextParentAccountId) {
      throw new ConvexError({ code: "finance_credit_needs_parent" });
    }

    if (nextPaymentDay !== undefined && (nextPaymentDay < 0 || nextPaymentDay > 31)) {
      throw new ConvexError({ code: "finance_payment_day_range" });
    }

    if (nextResetDay !== undefined && (nextResetDay < 0 || nextResetDay > 31)) {
      throw new ConvexError({ code: "finance_reset_day_range" });
    }

    // Phase E: see the matching block in createAccount above.
    // Same shared helper, same i18n key.
    if (
      nextPaymentDay !== undefined
      && nextResetDay !== undefined
      && isPaymentDayBeforeResetDay(nextPaymentDay, nextResetDay)
    ) {
      throw new Error(PAYMENT_DAY_BEFORE_RESET_DAY_KEY);
    }

    if (nextInstallmentMonths !== undefined && nextInstallmentMonths < 1) {
      throw new ConvexError({ code: "finance_installment_months_min" });
    }

    if (nextInterestRate !== undefined && nextInterestRate < 0) {
      throw new ConvexError({ code: "finance_interest_negative" });
    }

    validateClosingTime(nextClosingTime);
    validateTimezone(nextTimezone);

    await ctx.db.patch(account._id, {
      name: nextName,
      type: nextType,
      currency: nextCurrency,
      updatedAt: Date.now(),
      parentAccountId: nextParentAccountId,
      creditLimit: nextCreditLimit,
      paymentDay: nextPaymentDay,
      resetDay: nextResetDay,
      installmentMonths: nextInstallmentMonths,
      interestRate: nextInterestRate,
      closingTime: nextClosingTime,
      timezone: nextTimezone,
    });

    await bumpWatermark(ctx, account.userId);
    await bumpWatermarksForResource(ctx, "account", account._id);
    return { ok: true };
  },
});

export const deleteAccount = mutation({
  args: {
    accountId: v.id("finance_accounts"),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    const { account } = await requireAccessibleAccount(ctx, userId, args.accountId);

    // Only the owner can delete an account.
    if (account.userId !== userId) {
      throw new ConvexError({ code: "not_found" });
    }

    // Cascade delete: balance ledger entries, then transactions (with
    // their split items), then the account itself.
    const balanceLedger = await ctx.db
      .query("finance_account_balances")
      .withIndex("by_account", (q) => q.eq("accountId", args.accountId))
      .unique();
    if (balanceLedger) {
      await ctx.db.delete(balanceLedger._id);
    }

    const transactions = await ctx.db
      .query("finance_transactions")
      .withIndex("by_user_account_time", (q) => q.eq("userId", account.userId).eq("accountId", args.accountId))
      .collect();

    for (const tx of transactions) {
      // Hard-delete split items first.
      const splitItems = await ctx.db
        .query("finance_split_items")
        .withIndex("by_transaction_order", (q) => q.eq("transactionId", tx._id))
        .collect();
      for (const item of splitItems) {
        await ctx.db.delete(item._id);
      }
      await ctx.db.delete(tx._id);
    }

    await ctx.db.delete(account._id);
    await bumpWatermark(ctx, account.userId);
    await bumpWatermarksForResource(ctx, "account", account._id);

    return { ok: true };
  },
});

export const listAccounts = query({
  args: {
    scope: v.union(v.literal("personal"), v.literal("group"), v.literal("all"), v.literal("shared")),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    if (!userId) return [];
    const accounts = await getFinanceAccounts(ctx, userId, { scope: args.scope });

    return accounts
      .map((item) => ({
        id: item._id,
        ...readAccountData(item),
      }));
  },
});
