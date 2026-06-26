import { v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { mutation, query } from "../_generated/server";
import { requireAuth } from "../authHelpers";
import { openBillingCycle } from "./cycleOpen";
import { getUserGroupIds, normalizeScopeArgs, requireGroupMembership, type ScopeArgs } from "./scope";
import { loadSharedFinanceSnapshots } from "./sharedVisibility";
import {
    dayKeyToUtcMs,
    MAX_SCOPED_QUERY_ROWS,
    requireAccessibleAccount,
} from "./transactionHelpers";
import {
  isPaymentDayBeforeResetDay,
  PAYMENT_DAY_BEFORE_RESET_DAY_KEY,
} from "../../lib/finance/cycleValidation";

function normalizeName(value: string): string {
  const name = value.trim();
  if (!name) {
    throw new Error("El nombre es obligatorio");
  }
  return name;
}

const CLOSING_TIME_REGEX = /^([01]\d|2[0-3]):[0-5]\d$/;

function validateClosingTime(value: string | undefined): void {
  if (value === undefined) return;
  if (!CLOSING_TIME_REGEX.test(value)) {
    throw new Error("La hora de cierre debe tener el formato HH:mm (24h)");
  }
}

function validateTimezone(value: string | undefined): void {
  if (value === undefined) return;
  try {
    new Intl.DateTimeFormat(undefined, { timeZone: value });
  } catch {
    throw new Error("Zona horaria no válida");
  }
}

async function createInitialTransaction(
  ctx: MutationCtx,
  userId: Id<"users">,
  groupId: Id<"finance_groups"> | undefined,
  accountId: Id<"finance_accounts">,
  amount: number,
): Promise<void> {
  const now = Date.now();
  const dayKey = new Date().toISOString().split("T")[0];
  const occurredAt = Math.max(dayKeyToUtcMs(dayKey), now);

  await ctx.db.insert("finance_transactions", {
    userId,
    groupId,
    accountId,
    amount,
    kind: "initial_balance",
    occurredAt,
    dayKey,
    source: "initial_balance",
    deletedAt: undefined,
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

function assertUserHasAccess(
  record: { userId: Id<"users">; groupId?: Id<"finance_groups"> },
  userId: Id<"users">,
  userGroupIds: Id<"finance_groups">[],
): void {
  if (record.userId === userId) return;
  if (record.groupId && userGroupIds.includes(record.groupId)) return;
  throw new Error("Elemento no encontrado");
}

async function requireOwnedAccount(
  ctx: QueryCtx | MutationCtx,
  userId: Id<"users">,
  userGroupIds: Id<"finance_groups">[],
  accountId: Id<"finance_accounts">,
): Promise<Doc<"finance_accounts">> {
  const account = await ctx.db.get(accountId);
  if (!account || account.isDeleted) {
    throw new Error("Elemento no encontrado");
  }
  assertUserHasAccess(account, userId, userGroupIds);
  return account;
}

async function loadUserAccountOrders(
  ctx: QueryCtx | MutationCtx,
  userId: Id<"users">,
): Promise<Map<Id<"finance_accounts">, number>> {
  const rows = await ctx.db
    .query("finance_account_orders")
    .withIndex("by_userId", (q) => q.eq("userId", userId))
    .take(MAX_SCOPED_QUERY_ROWS);
  const map = new Map<Id<"finance_accounts">, number>();
  for (const row of rows) {
    map.set(row.accountId, row.order);
  }
  return map;
}

export async function loadUserAccountOrdersFromVisibility(
  ctx: QueryCtx | MutationCtx,
  userId: Id<"users">,
): Promise<Map<Id<"finance_accounts">, number>> {
  return loadUserAccountOrders(ctx, userId);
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
  userGroupIds: Id<"finance_groups">[],
  scopeArgs: ScopeArgs,
): Promise<Doc<"finance_accounts">[]> {
  const normalizedScope = normalizeScopeArgs(scopeArgs);

  if (normalizedScope.scope === "shared") {
    const snapshots = await loadSharedFinanceSnapshots(ctx, userId, normalizedScope);
    return snapshots.flatMap((s) => (s.account ? [s.account] : []));
  }

  const [sharedSnapshots, ownedRows] = await Promise.all([
    loadSharedFinanceSnapshots(ctx, userId, normalizedScope),
    (async () => {
      if (normalizedScope.scope === "personal") {
        return await ctx.db
          .query("finance_accounts")
          .withIndex("by_userId_isDeleted", (q) => q.eq("userId", userId).eq("isDeleted", false))
          .take(MAX_SCOPED_QUERY_ROWS);
      }

      if (normalizedScope.scope === "group") {
        await requireGroupMembership(ctx, userId, normalizedScope.groupId!, userGroupIds);
        return await ctx.db
          .query("finance_accounts")
          .withIndex("by_groupId_isDeleted", (q) => q.eq("groupId", normalizedScope.groupId!).eq("isDeleted", false))
          .take(MAX_SCOPED_QUERY_ROWS);
      }

      const [personalRows, groupedRows] = await Promise.all([
        ctx.db
          .query("finance_accounts")
          .withIndex("by_userId_isDeleted", (q) => q.eq("userId", userId).eq("isDeleted", false))
          .take(MAX_SCOPED_QUERY_ROWS),
        Promise.all(
          userGroupIds.map((groupId) =>
            ctx.db
              .query("finance_accounts")
              .withIndex("by_groupId_isDeleted", (q) => q.eq("groupId", groupId).eq("isDeleted", false))
              .take(MAX_SCOPED_QUERY_ROWS),
          ),
        ),
      ]);

      return [...personalRows, ...groupedRows.flat()];
    })(),
  ]);

  const sharedAccounts = sharedSnapshots.flatMap((s) => (s.account ? [s.account] : []));
  const allAccounts = dedupeById([...ownedRows, ...sharedAccounts]);
  const userOrders = await loadUserAccountOrders(ctx, userId);
  return allAccounts.sort((a, b) => {
    const orderA = userOrders.get(a._id) ?? 999999;
    const orderB = userOrders.get(b._id) ?? 999999;
    return orderA - orderB;
  });
}

export const createAccount = mutation({
  args: {
    name: v.string(),
    type: v.union(v.literal("checking"), v.literal("savings"), v.literal("investment"), v.literal("credit")),
    currency: v.optional(v.string()),
    initialBalance: v.number(),
    groupId: v.optional(v.id("finance_groups")),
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
    const userGroupIds = await getUserGroupIds(ctx, userId);
    if (args.groupId) {
      await requireGroupMembership(ctx, userId, args.groupId, userGroupIds);
    }
    if (!ACCOUNT_TYPE_SET.has(args.type)) throw new Error("Tipo de cuenta invalido");

    if (args.type === "credit" && !args.parentAccountId) {
      throw new Error("Las cuentas de crédito requieren una cuenta principal");
    }

    if (args.paymentDay !== undefined && (args.paymentDay < 0 || args.paymentDay > 31)) {
      throw new Error("El día de pago debe ser entre 1 y 31, o 0 para último día");
    }

    if (args.resetDay !== undefined && (args.resetDay < 0 || args.resetDay > 31)) {
      throw new Error("El día de reset debe ser entre 1 y 31, o 0 para último día");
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
      throw new Error("Los meses de pago a plazos deben ser al menos 1");
    }

    if (args.interestRate !== undefined && args.interestRate < 0) {
      throw new Error("El tipo de interés no puede ser negativo");
    }

    validateClosingTime(args.closingTime);
    validateTimezone(args.timezone);

    const now = Date.now();
    const name = normalizeName(args.name);
    const requestedInitialBalance = args.initialBalance ?? 0;

    const existingAccountOrders = await ctx.db
      .query("finance_account_orders")
      .withIndex("by_userId", (q) => q.eq("userId", userId))
      .collect();
    const maxOrder = existingAccountOrders.reduce((max, a) => Math.max(max, a.order), -1);
    const order = maxOrder + 1;

    const id = await ctx.db.insert("finance_accounts", {
      userId,
      groupId: args.groupId,
      name,
      type: args.type,
      currency: args.currency?.trim() || "EUR",
      initialBalance: 0,
      currentBalance: 0,
      isDeleted: false,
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

    await ctx.db.insert("finance_account_orders", {
      userId,
      accountId: id,
      order,
    });

    if (requestedInitialBalance !== 0 && args.type !== "credit") {
      await createInitialTransaction(ctx, userId, args.groupId, id, Math.abs(requestedInitialBalance));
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

    return { id };
  },
});

export const updateAccount = mutation({
  args: {
    accountId: v.id("finance_accounts"),
    groupId: v.optional(v.id("finance_groups")),
    name: v.optional(v.string()),
    type: v.optional(v.union(v.literal("checking"), v.literal("savings"), v.literal("investment"), v.literal("credit"))),
    currency: v.optional(v.string()),
    archived: v.optional(v.boolean()),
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
    const userGroupIds = await getUserGroupIds(ctx, userId);
    const { account } = await requireAccessibleAccount(ctx, userId, userGroupIds, args.accountId);
    if (args.groupId !== undefined && args.groupId !== account.groupId) {
      throw new Error("No se permite mover cuentas entre scopes");
    }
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
      throw new Error("Las cuentas de crédito requieren una cuenta principal");
    }

    if (nextPaymentDay !== undefined && (nextPaymentDay < 0 || nextPaymentDay > 31)) {
      throw new Error("El día de pago debe ser entre 1 y 31, o 0 para último día");
    }

    if (nextResetDay !== undefined && (nextResetDay < 0 || nextResetDay > 31)) {
      throw new Error("El día de reset debe ser entre 1 y 31, o 0 para último día");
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
      throw new Error("Los meses de pago a plazos deben ser al menos 1");
    }

    if (nextInterestRate !== undefined && nextInterestRate < 0) {
      throw new Error("El tipo de interés no puede ser negativo");
    }

    validateClosingTime(nextClosingTime);
    validateTimezone(nextTimezone);

    await ctx.db.patch(account._id, {
      name: nextName,
      type: nextType,
      currency: nextCurrency,
      isDeleted: args.archived ?? false ? true : account.isDeleted,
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

    return { ok: true };
  },
});

export const deleteAccount = mutation({
  args: {
    accountId: v.id("finance_accounts"),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    const userGroupIds = await getUserGroupIds(ctx, userId);
    const { account } = await requireAccessibleAccount(ctx, userId, userGroupIds, args.accountId);

    const now = Date.now();

    await ctx.db.patch(account._id, {
      isDeleted: true,
      updatedAt: now,
    });

    const transactions = await ctx.db
      .query("finance_transactions")
      .withIndex("by_user_account_time", (q) => q.eq("userId", account.userId).eq("accountId", args.accountId))
      .collect();

    for (const tx of transactions) {
      if (!tx.deletedAt) {
        await ctx.db.patch(tx._id, { deletedAt: now, updatedAt: now });
      }
    }

    return { ok: true };
  },
});

export const listAccounts = query({
  args: {
    scope: v.union(v.literal("personal"), v.literal("group"), v.literal("all"), v.literal("shared")),
    groupId: v.optional(v.id("finance_groups")),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    if (!userId) return [];
    const userGroupIds = await getUserGroupIds(ctx, userId);
    const accounts = await getFinanceAccounts(ctx, userId, userGroupIds, {
      scope: args.scope,
      groupId: args.groupId,
    });

    return accounts
      .map((item) => ({
        id: item._id,
        groupId: item.groupId,
        ...readAccountData(item),
      }));
  },
});

export const reorderAccounts = mutation({
  args: {
    accounts: v.array(v.object({ id: v.id("finance_accounts"), order: v.number() })),
  },
  handler: async (ctx, { accounts }) => {
    const userId = await requireAuth(ctx);
    for (const { id, order } of accounts) {
      const existing = await ctx.db
        .query("finance_account_orders")
        .withIndex("by_userId_accountId", (q) => q.eq("userId", userId).eq("accountId", id))
        .unique();
      if (existing) {
        await ctx.db.patch(existing._id, { order });
      } else {
        await ctx.db.insert("finance_account_orders", {
          userId,
          accountId: id,
          order,
        });
      }
    }
  },
});
