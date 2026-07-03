// ── finance_loans: full CRUD + engine layer ─────────────────────────────────
//
// Owns the loan lifecycle: creation, rate reviews, amortization events,
// notification seeding, and the year-aware projection consumed by the
// dashboard and the Year Grid View. All math funnels through
// `convex/finance/loanMath.ts` — no French formula copy-pasted here.
//
// ── categoryId resolution principle ───────────────────────────────────────
//
// Every finance_transactions row stores its own `categoryId` at write
// time. The loan's `recurringId` (which links to a `finance_recurring`
// row that owns the `categoryId`) is resolved ONCE at write time
// (createLoan stores it on the recurring; recordAmortization looks
// it up at the top of the function and writes it into both the
// principal and fee transaction inserts). Read-side functions
// (getLoanDetail, getLoanStatus, getYearlyLoansProjection) NEVER
// re-derive the category — the transaction's stored `categoryId` is
// the source of truth from the moment the row is written. This
// matters because the recurring's category can change later (user
// reorganizes budget categories); a past amortization's transactions
// must NOT silently inherit whatever the recurring's category
// happens to be today.

import { ConvexError, v } from "convex/values";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { query } from "../_generated/server";
import { requireAuth } from "../authHelpers";
import { ensureDayKey, toDayKey } from "../shared/dateUtils";
import { internalMutation, mutation } from "./functions";
import {
    applyAmortization,
    ceilToCents,
    computeInterestBreakdown,
    expectedPaymentsUpToNow,
    findActiveTranche,
    frenchInstallment,
    mergeRealAndExpectedPayments,
    RECONCILIATION_TOLERANCE_CENTS,
    resolveFirstInstallment,
    type InterestBreakdown,
    type ReconciliationWarning,
    type Tranche,
} from "./loanMath";
import { monthKeyFromDate, monthsInYear } from "./monthKeys";
import {
    getUserGroupIds,
    normalizeScopeArgs,
    requireGroupMembership,
    type ScopeArgs,
} from "./scope";
import {
    collectSharedDocs,
    loadSharedFinanceSnapshots,
    type SharedFinanceSnapshot,
} from "./sharedVisibility";
import {
    requireAccessibleAccount,
    requireAccessibleCategory,
} from "./transactionHelpers";

const MAX_SCOPED_QUERY_ROWS = 300;

// ── Helpers ──────────────────────────────────────────────────────────────

async function requireOwnedLoan(
  ctx: QueryCtx | MutationCtx,
  userId: Id<"users">,
  userGroupIds: Id<"finance_groups">[],
  loanId: Id<"finance_loans">,
): Promise<Doc<"finance_loans">> {
  const loan = await ctx.db.get(loanId);
  if (!loan || loan.isDeleted) {
    throw new ConvexError({ code: "not_found" });
  }
  if (loan.userId === userId) return loan;
  if (loan.groupId && userGroupIds.includes(loan.groupId)) return loan;
  // Shared-account access: when the loan was created on an
  // account that the caller can see (the account is theirs, in
  // their group, or has been shared with them via a grant),
  // they can also view AND edit the loan. This mirrors the
  // LIST view's `by_accountId_isDeleted` lookup, so list and
  // detail agree (otherwise the list returns the loan to the
  // account owner but clicking into it throws
  // "Elemento no encontrado").
  if (loan.accountId) {
    try {
      await requireAccessibleAccount(ctx, userId, userGroupIds, loan.accountId);
      return loan;
    } catch {
      // No access to the account either → fall through to the
      // not-found error below.
    }
  }
  throw new ConvexError({ code: "not_found" });
}

/**
 * Add a whole number of months to a YYYY-MM-DD dayKey, clamping the
 * day-of-month to the last day of the target month (so Jan 31 + 1
 * month = Feb 28/29). Used for `nextReviewDate` on mixed loans
 * (see plan §3 — always paymentDay-aligned).
 */
function addMonthsToDayKey(dayKey: string, months: number): string {
  ensureDayKey(dayKey);
  const [year, month, day] = dayKey.split("-").map((p) => Number.parseInt(p, 10));
  const target = new Date(Date.UTC(year, month - 1 + months, day));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  const finalDay = Math.min(day, lastDay);
  return toDayKey(
    new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth(), finalDay)),
  );
}

function assertSameScope(
  entityLabel: string,
  expected: Id<"finance_groups"> | undefined,
  actual: Id<"finance_groups"> | undefined,
): void {
  if (expected === actual) return;
  throw new Error(`${entityLabel} debe pertenecer al mismo scope`);
}

// ── computeLoanMetricsForLoan (shared helper) ─────────────────────────────
//
// THE single entry point for turning a `Doc<"finance_loans">` into
// loan metrics (totalPaid, remainingPrincipal, etc.). Used by BOTH
// `getLoanStatus` (list view) and `getLoanDetail` (detail view), so
// they can never disagree by construction — the helper has exactly
// one implementation, not two.
//
// Contract (v2.5 math — see the JSDoc on `computeInterestBreakdown`):
//   • Real `finance_transactions` linked to the loan's recurringId
//     are the source of truth for any month they cover.
//   • The formula's `expectedPaymentsUpToNow` fills the months
//     where no real entry has been written yet.
//   • When a real entry's amount diverges from the formula by more
//     than `RECONCILIATION_TOLERANCE_CENTS` (2 cents), the helper
//     emits a `reconciliationWarnings` row for that dayKey. The
//     formula is a fallback — NEVER an override of reality.
//
// `withBreakdown: false` runs the full walker but discards the
// year-by-year breakdown (used by the list view, which only needs
// the totals). `withBreakdown: true` returns the full
// `InterestBreakdown` (used by the detail view, which renders the
// "Intereses por año" chart).
async function computeLoanMetricsForLoan(
  ctx: QueryCtx,
  loan: Doc<"finance_loans">,
  opts: { today: string; withBreakdown: boolean; withWarnings: boolean },
): Promise<{
  totalPaid: number;
  totalInterest: number;
  totalPrincipal: number;
  effectiveRemainingPrincipal: number;
  /**
   * Number of installments still to pay until the loan is fully
   * amortized. Counts the prorated first installment (if any)
   * plus the regular French installments remaining after
   * today. The detail view surfaces this as "Cuotas restantes"
   * so the user can see at a glance how much of the schedule
   * is left.
   */
  installmentsRemaining: number;
  progress: number;
  originalPrincipal: number;
  byYear?: InterestBreakdown["byYear"];
  feeTotal?: number;
  reconciliationWarnings?: ReconciliationWarning[];
}> {
  // Original principal. New loans store it on the doc; pre-existing
  // loans (created before the field was added) fall back to
  // `Math.max(remainingPrincipal, 0)`, which is the original for
  // the v2 cron-driven flow when no amortizations have been
  // recorded yet.
  const originalPrincipal =
    loan.originalPrincipal !== undefined
      ? loan.originalPrincipal
      : Math.max(loan.remainingPrincipal, 0);

  // Real transactions (linked to the loan's recurringId) are the
  // source of truth. The formula's expected schedule fills the
  // months where no real entry has been written yet. The merge
  // function does NOT silently override reality — the real dayKey +
  // amount always win, and the formula's prediction for the same
  // YYYY-MM is consumed for warning emission only.
  const realPayments = loan.recurringId
    ? (
        await ctx.db
          .query("finance_transactions")
          .withIndex("by_recurringId", (q) =>
            q.eq("recurringId", loan.recurringId!),
          )
          .take(MAX_SCOPED_QUERY_ROWS)
      )
        .filter((tx) => {
          if (tx.deletedAt || tx.kind !== "expense") return false;
          const isProratedFirst = tx.dayKey === loan.firstInstallmentDayKey && loan.firstInstallmentDayKey !== loan.startDate;
          if (isProratedFirst && tx.dayKey > opts.today) return false;
          return true;
        })
        .map((tx) => ({ dayKey: tx.dayKey, amount: tx.amount }))
    : [];
  let expectedPayments = expectedPaymentsUpToNow({
    firstInstallmentDayKey: loan.firstInstallmentDayKey,
    startDate: loan.startDate,
    paymentDay: loan.paymentDay,
    termMonths: loan.termMonths,
    firstInstallment: loan.firstInstallment,
    currentInstallment: loan.currentInstallment,
    today: opts.today,
  });
  // For imported loans, strip expected payments that fall on or
  // before the import date — those months were never recorded in the
  // app and must not generate phantom formula entries.
  if (loan.isImport && loan.importedAsOfDayKey) {
    expectedPayments = expectedPayments.filter(
      (p) => p.dayKey > loan.importedAsOfDayKey!,
    );
  }
  // For loans created with `startsNextMonth: true`, the recurring's
  // `activateFromDayKey` is the first valid dayKey the cron can fire
  // on. The formula's `expectedPaymentsUpToNow` is unaware of that
  // deferral — it builds the schedule purely from the loan's
  // firstInstallmentDayKey / paymentDay — so when the undeferred
  // firstInstallmentDayKey has already passed by `today`, it would
  // emit a phantom payment for it and inflate totalPaid. Filter
  // any expected entry that falls BEFORE the recurring's activation
  // date (use `>=` since activateFromDayKey IS the first valid day).
  // Same shape as the `isImport` filter above; the two coexist
  // harmlessly when both fields happen to be set (a loan is in
  // practice either imported or created fresh, never both).
  if (loan.recurringId) {
    const recurring = await ctx.db.get(loan.recurringId);
    if (recurring?.activateFromDayKey) {
      expectedPayments = expectedPayments.filter(
        (p) => p.dayKey >= recurring.activateFromDayKey!,
      );
    }
  }
  const merged = mergeRealAndExpectedPayments({
    realPayments,
    expectedPayments,
    tolerance: RECONCILIATION_TOLERANCE_CENTS,
  });

  // `totalPaid` is the sum of the merged (real + simulated
  // fallback) payment stream. The walker's `remainingPrincipal` is
  // authoritative — we deliberately do NOT derive it as
  // `originalPrincipal − totalPaid` (that mixes interest in).
  const totalPaid = merged.payments.reduce(
    (sum, p) => sum + p.amount,
    0,
  );

  // Fetch the loan's tranches and amortization events. The
  // walker requires at least one tranche to compute interest
  // (entries with no active tranche are skipped, which would
  // leave `remainingPrincipal` at the starting value — exactly
  // the bug that produced the 18 000 € symptom in the Bug 1
  // contract test). So we ALWAYS load these, regardless of
  // `opts.withBreakdown`. The `withBreakdown` flag only controls
  // whether we keep the year-by-year cells in the response.
  const [trancheRows, amortRows] = await Promise.all([
    ctx.db
      .query("finance_loan_rate_periods")
      .withIndex("by_loanId", (q) => q.eq("loanId", loan._id))
      .take(MAX_SCOPED_QUERY_ROWS),
    ctx.db
      .query("finance_loan_amortization_events")
      .withIndex("by_loanId", (q) => q.eq("loanId", loan._id))
      .take(MAX_SCOPED_QUERY_ROWS),
  ]);
  const tranches: Tranche[] = trancheRows
    .map((t) => ({ startDate: t.startDate, rate: t.rate }))
    .sort((a, b) => a.startDate.localeCompare(b.startDate));
  const amortizationEvents: { dayKey: string; amount: number; type: "partial" | "full" }[] = amortRows
    .map((a) => ({ dayKey: a.dayKey, amount: a.amount, type: a.type }))
    .sort((a, b) => a.dayKey.localeCompare(b.dayKey));

  // For imported loans, the walker starts from the current outstanding
  // (remainingPrincipal) instead of the original disbursed amount.
  // This avoids simulating unrecorded past payments — with an empty
  // merged stream the walker returns remainingPrincipal unchanged and
  // totalPaid = totalInterest = 0.
  const walkerStartingPrincipal = loan.isImport
    ? loan.remainingPrincipal
    : originalPrincipal;

  // The v2.5 walker is the engine's source of truth for the
  // interest split and the running balance. Even when the caller
  // doesn't need the by-year breakdown, we still run the walker
  // (and discard `byYear`) because the walker's
  // `remainingPrincipal` is the value we expose.
  const interestBreakdown = computeInterestBreakdown({
    loan: {
      id: loan._id,
      principal: walkerStartingPrincipal,
      startDate: loan.startDate,
      paymentDay: loan.paymentDay,
      termMonths: loan.termMonths,
      firstInstallmentDayKey: loan.firstInstallmentDayKey,
    },
    tranches,
    amortizationEvents,
    executedPayments: merged.payments,
  });

  // Fee total: sum of fee-amount transactions linked to the loan's
  // amortization events. Each fee leg is a separate
  // finance_transactions row with loanId UNSET, so we load them by
  // id from the amortization event's feeTransactionId. Only
  // computed when the breakdown is needed (the list view doesn't
  // surface fees).
  let feeTotal: number | undefined;
  if (opts.withBreakdown) {
    const amortRowsForFees = await ctx.db
      .query("finance_loan_amortization_events")
      .withIndex("by_loanId", (q) => q.eq("loanId", loan._id))
      .take(MAX_SCOPED_QUERY_ROWS);
    const feeLegDocs = await Promise.all(
      amortRowsForFees
        .map((a) => a.feeTransactionId)
        .filter((id): id is Id<"finance_transactions"> => Boolean(id))
        .map((id) => ctx.db.get(id)),
    );
    feeTotal = feeLegDocs.reduce(
      (sum, tx) => (tx && !tx.deletedAt ? sum + tx.amount : sum),
      0,
    );
  }

  // The progress is the share of the original that has been paid
  // back; a zero original yields 0, never NaN. For imported loans,
  // progress is derived directly from the two user-provided numbers
  // (originalPrincipal and remainingPrincipal) without simulating
  // any unrecorded past payments.
  const progress =
    loan.isImport && originalPrincipal > 0
      ? Math.min(1, Math.max(0, 1 - loan.remainingPrincipal / originalPrincipal))
      : originalPrincipal > 0
        ? Math.min(1, totalPaid / originalPrincipal)
        : 0;

  // Installments remaining: start with the total schedule count,
  // subtract what the merged stream already covers (app-recorded
  // payments), and also subtract the display-only
  // installmentsAlreadyPaid count for imported loans (those were
  // paid in the real world before the app started tracking).
  const hasProrated =
    loan.firstInstallmentDayKey !== loan.startDate || loan.hasProrating === true;
  const totalInstallments =
    loan.termMonths + (hasProrated ? 1 : 0);
  const paidCount = loan.isImport ? (loan.installmentsAlreadyPaid ?? 0) : 0;
  const installmentsRemaining = Math.max(
    0,
    totalInstallments - merged.payments.length - paidCount,
  );

  return {
    totalPaid,
    totalInterest: interestBreakdown.totalInterest,
    totalPrincipal: interestBreakdown.totalPrincipal,
    effectiveRemainingPrincipal: interestBreakdown.remainingPrincipal,
    installmentsRemaining,
    progress,
    originalPrincipal,
    ...(opts.withBreakdown
      ? { byYear: interestBreakdown.byYear, feeTotal }
      : {}),
    ...(opts.withWarnings
      ? { reconciliationWarnings: merged.warnings }
      : {}),
  };
}

// ── getFinanceLoans (scope-aware loader) ──────────────────────────────────
//
// Loads loans in the same shape as the v1 helper, but reads the new
// `finance_loans` schema. Returns the raw `Doc<"finance_loans">[]`
// for downstream consumers (Stage 4+).
export async function getFinanceLoans(
  ctx: QueryCtx | MutationCtx,
  userId: Id<"users">,
  userGroupIds: Id<"finance_groups">[],
  scopeArgs: ScopeArgs,
  existingSharedSnapshots?: SharedFinanceSnapshot[],
): Promise<Doc<"finance_loans">[]> {
  const normalizedScope = normalizeScopeArgs(scopeArgs);

  if (normalizedScope.scope === "shared") {
    const snapshots = existingSharedSnapshots ?? await loadSharedFinanceSnapshots(ctx, userId, normalizedScope);
    return collectSharedDocs(snapshots, (snapshot) => snapshot.loans);
  }

  const [sharedSnapshots, ownedRows, loansByAccount] = await Promise.all([
    existingSharedSnapshots ?? loadSharedFinanceSnapshots(ctx, userId, normalizedScope),
    (async () => {
      if (normalizedScope.scope === "personal") {
        return await ctx.db
          .query("finance_loans")
          .withIndex("by_userId_isDeleted", (q) =>
            q.eq("userId", userId).eq("isDeleted", false),
          )
          .take(MAX_SCOPED_QUERY_ROWS);
      }
      if (normalizedScope.scope === "group") {
        await requireGroupMembership(ctx, userId, normalizedScope.groupId!, userGroupIds);
        return await ctx.db
          .query("finance_loans")
          .withIndex("by_groupId_isDeleted", (q) =>
            q.eq("groupId", normalizedScope.groupId!).eq("isDeleted", false),
          )
          .take(MAX_SCOPED_QUERY_ROWS);
      }
      const [personalRows, groupedRows] = await Promise.all([
        ctx.db
          .query("finance_loans")
          .withIndex("by_userId_isDeleted", (q) =>
            q.eq("userId", userId).eq("isDeleted", false),
          )
          .take(MAX_SCOPED_QUERY_ROWS),
        Promise.all(
          userGroupIds.map((groupId) =>
            ctx.db
              .query("finance_loans")
              .withIndex("by_groupId_isDeleted", (q) =>
                q.eq("groupId", groupId).eq("isDeleted", false),
              )
              .take(MAX_SCOPED_QUERY_ROWS),
          ),
        ),
      ]);
      return [...personalRows, ...groupedRows.flat()];
    })(),
    (async () => {
      const userAccounts = await ctx.db
        .query("finance_accounts")
        .withIndex("by_userId_isDeleted", (q) =>
          q.eq("userId", userId).eq("isDeleted", false),
        )
        .take(MAX_SCOPED_QUERY_ROWS);
      const loansByAccount = await Promise.all(
        userAccounts.map((account) =>
          ctx.db
            .query("finance_loans")
            .withIndex("by_accountId_isDeleted", (q) =>
              q.eq("accountId", account._id).eq("isDeleted", false),
            )
            .take(MAX_SCOPED_QUERY_ROWS),
        ),
      );
      return loansByAccount.flat();
    })(),
  ]);

  const sharedLoans = collectSharedDocs(sharedSnapshots, (snapshot) => snapshot.loans);
  const allLoans = [...ownedRows, ...sharedLoans, ...loansByAccount];
  const seen = new Set<string>();
  return allLoans.filter((row) => {
    if (seen.has(row._id)) return false;
  seen.add(row._id);
  return true;
});
}


// ── createLoan ────────────────────────────────────────────────────────────

export const createLoan = mutation({
  args: {
    name: v.string(),
    principal: v.number(),
    accountId: v.id("finance_accounts"),
    categoryId: v.id("finance_categories"),
    startDate: v.string(),
    termMonths: v.number(),
    paymentDay: v.number(),
    rateType: v.union(
      v.literal("fixed"),
      v.literal("variable"),
      v.literal("mixed"),
    ),
    initialRate: v.number(),
    mixedFixedMonths: v.optional(v.number()),
    nextReviewDate: v.optional(v.string()),
    groupId: v.optional(v.id("finance_groups")),
    // Optional manual override of the prorated first installment. When
    // present (and positive), the engine writes this amount as the
    // first transaction instead of the TIN/365 × days calculation.
    // Useful when the bank applies a value-date lag or other
    // nuances that don't match the simple-interest formula.
    firstInstallmentOverride: v.optional(v.number()),
    // When true, forces the prorated interest-only first payment
    // even when startDate aligns with paymentDay (bank adds an
    // extra initial payment). e.g. 96-month loan → 97 payments.
    hasProrating: v.optional(v.boolean()),
    // Import-mode: register an existing real-world loan without creating
    // past transactions. Requires the current outstanding principal.
    // installmentsAlreadyPaid is optional display-only for the
    // installmentsRemaining counter.
    isImport: v.optional(v.boolean()),
    remainingPrincipalImport: v.optional(v.number()),
    installmentsAlreadyPaid: v.optional(v.number()),
    // When true, the first cron-fired payment is deferred to the next
    // month rather than the current month. Only meaningful for new
    // loans (not imports), and mutually exclusive with hasProrating.
    startsNextMonth: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    const userGroupIds = await getUserGroupIds(ctx, userId);
    if (args.groupId) {
      await requireGroupMembership(ctx, userId, args.groupId, userGroupIds);
    }
    const name = args.name.trim();
    if (!name) throw new Error("El nombre es obligatorio");
    if (!Number.isFinite(args.principal) || args.principal <= 0) {
      throw new Error("Principal inválido");
    }
    ensureDayKey(args.startDate);
    if (args.paymentDay < 0 || args.paymentDay > 31) {
      throw new Error("Día de pago inválido");
    }
    if (!Number.isFinite(args.termMonths) || args.termMonths <= 0) {
      throw new Error("Plazo inválido");
    }
    if (!Number.isFinite(args.initialRate) || args.initialRate < 0) {
      throw new Error("Tipo de interés inválido");
    }
    if (args.rateType === "mixed") {
      if (
        args.mixedFixedMonths === undefined ||
        !Number.isFinite(args.mixedFixedMonths) ||
        args.mixedFixedMonths <= 0 ||
        args.mixedFixedMonths >= args.termMonths
      ) {
        throw new Error("mixedFixedMonths debe ser positivo y menor que termMonths");
      }
    } else if (args.mixedFixedMonths !== undefined) {
      throw new Error("mixedFixedMonths solo se permite para rateType=mixed");
    }

    // ── Import-mode validation ─────────────────────────────────────
    if (args.isImport) {
      if (
        args.remainingPrincipalImport === undefined ||
        !Number.isFinite(args.remainingPrincipalImport) ||
        args.remainingPrincipalImport <= 0
      ) {
        throw new Error("El saldo pendiente actual es obligatorio para préstamos importados");
      }
      if (args.remainingPrincipalImport > args.principal) {
        throw new Error("El saldo pendiente no puede superar el capital original");
      }
      if (args.installmentsAlreadyPaid !== undefined) {
        if (
          !Number.isFinite(args.installmentsAlreadyPaid) ||
          args.installmentsAlreadyPaid < 0
        ) {
          throw new Error("installmentsAlreadyPaid debe ser un número no negativo");
        }
        if (args.installmentsAlreadyPaid >= args.termMonths) {
          throw new Error(
            "installmentsAlreadyPaid no puede igualar o superar termMonths",
          );
        }
      }
    }

    // ── Starts-next-month validation ──────────────────────────────
    if (args.startsNextMonth && args.hasProrating) {
      throw new Error(
        "No se puede diferir al mes siguiente si el primer pago es solo intereses",
      );
    }

    // Verify the account + category are accessible.
    // Verify the account + category are accessible. Per design, an
    // account/category that has been shared with this user is writable
    // (e.g. a partner-shared checking account). We use the
    // shared-aware helpers from transactionHelpers; the resulting
    // `isShared` flag drives whether the scope match is enforced
    // (shared resources may live in a different group, by definition).
    // This mirrors createTransaction's account/category pairing.
    const accountAccess = await requireAccessibleAccount(
      ctx,
      userId,
      userGroupIds,
      args.accountId,
    );
    const account = accountAccess.account;
    if (!accountAccess.isShared) {
      assertSameScope("La cuenta", args.groupId, account.groupId);
    }

    const categoryAccess = await requireAccessibleCategory(
      ctx,
      userId,
      userGroupIds,
      args.categoryId,
    );
    const category = categoryAccess.category;
    if (accountAccess.isShared) {
      // The category must belong to either the caller or the owner
      // of the shared account; a third-party category on a shared
      // account would be a triple-ownership mix-up.
      if (category.userId !== userId && category.userId !== accountAccess.ownerId) {
        throw new Error("La categoría debe pertenecer al propietario de la cuenta o a ti");
      }
    }
    assertSameScope("La categoría", account.groupId, category.groupId);

    // Compute the engine outputs. The override (if any) replaces the
    // calculated prorated amount; the dayKey and regular installment
    // are still engine-computed. Validation of the override lives in
    // `resolveFirstInstallment`.
    //
    // The stored `currentInstallment` and `firstInstallment` are
    // CEILED to 2 decimal digits so the next cron transaction
    // matches the bank-statement amount to the cent (Spanish
    // banks round the cuota UP, never down).
    const { amount: rawFirstInstallment, firstInstallmentDayKey, regularInstallment: rawRegularInstallment } =
      resolveFirstInstallment({
        principal: args.principal,
        annualRate: args.initialRate,
        termMonths: args.termMonths,
        startDate: args.startDate,
        paymentDay: args.paymentDay,
        ...(args.firstInstallmentOverride !== undefined
          ? { override: args.firstInstallmentOverride }
          : {}),
        forceProrating: args.hasProrating === true,
      });
    const regularInstallment = ceilToCents(rawRegularInstallment);
    // The override, if set, is the exact bank amount — don't ceil
    // it (the user explicitly typed it). Otherwise ceil the engine's
    // TIN/365 result to the cent.
    const firstInstallment =
      args.firstInstallmentOverride !== undefined
        ? rawFirstInstallment
        : ceilToCents(rawFirstInstallment);

    // For mixed loans, the next review date is firstInstallmentDayKey
    // + mixedFixedMonths months (paymentDay-aligned, see plan §3).
    // For variable loans, the caller may optionally pass an explicit
    // nextReviewDate (e.g. set at creation time, before any reviews).
    let nextReviewDate: string | undefined;
    if (args.rateType === "mixed" && args.mixedFixedMonths !== undefined) {
      nextReviewDate = addMonthsToDayKey(firstInstallmentDayKey, args.mixedFixedMonths);
    } else if (args.nextReviewDate !== undefined) {
      ensureDayKey(args.nextReviewDate);
      nextReviewDate = args.nextReviewDate;
    }

    const now = Date.now();
    const loanId = await ctx.db.insert("finance_loans", {
      userId,
      groupId: args.groupId,
      accountId: args.accountId,
      name,
      startDate: args.startDate,
      termMonths: Math.round(args.termMonths),
      paymentDay: args.paymentDay,
      rateType: args.rateType,
      ...(args.mixedFixedMonths !== undefined
        ? { mixedFixedMonths: Math.round(args.mixedFixedMonths) }
        : {}),
      initialRate: args.initialRate,
      ...(nextReviewDate ? { nextReviewDate } : {}),
      currentInstallment: regularInstallment,
      firstInstallment,
      firstInstallmentDayKey,
      // Import mode uses the user-provided current outstanding;
      // normal mode starts with the full principal.
      remainingPrincipal: args.isImport ? args.remainingPrincipalImport! : args.principal,
      // Always the original disbursed amount, regardless of mode.
      originalPrincipal: args.principal,
      // Persist the override so the auto-recurring cron (and any
      // future edit) sees the user-defined amount. The cron's first
      // tick reads `loan.firstInstallment` (line 128-129) which is
      // already the override-resolved value.
      ...(args.firstInstallmentOverride !== undefined
        ? { firstInstallmentOverride: args.firstInstallmentOverride }
        : {}),
      ...(args.hasProrating !== undefined
        ? { hasProrating: args.hasProrating }
        : {}),
      // Import mode fields (additive, undefined for normal loans).
      ...(args.isImport
        ? {
            isImport: true,
            importedAsOfDayKey: toDayKey(new Date(now)),
            firstInstallmentConsumedAt: now,
            ...(args.installmentsAlreadyPaid !== undefined
              ? { installmentsAlreadyPaid: args.installmentsAlreadyPaid }
              : {}),
          }
        : {}),
      // firstInstallmentConsumedAt is UNSET on normal creation — the
      // cron sets it on the first tick (see autoRecurring.ts). For
      // imports it's already set above.
      recurringId: undefined,
      counterpartyId: undefined,
      isDeleted: false,
      createdAt: now,
      updatedAt: now,
    });

    // Seed the initial rate period (origin="agreed").
    await ctx.db.insert("finance_loan_rate_periods", {
      userId,
      loanId,
      startDate: args.startDate,
      rate: args.initialRate,
      origin: "agreed",
      createdAt: now,
    });

    // Compute the defer-activation day key when startsNextMonth is
    // true: the first cron-fired payment is one month after the
    // firstInstallmentDayKey (skipping the current month entirely).
    const activateFromDayKey = args.startsNextMonth
      ? addMonthsToDayKey(firstInstallmentDayKey, 1)
      : undefined;

    // Create the loan's recurring — monthly, on paymentDay, with the
    // REGULAR installment (the cron writes the prorated amount for
    // the first tick via the firstInstallmentConsumedAt flag, then
    // this amount for every subsequent tick).
    const recurringId = await ctx.db.insert("finance_recurring", {
      userId,
      groupId: args.groupId,
      accountId: args.accountId,
      categoryId: args.categoryId,
      loanId,
      name,
      amount: regularInstallment,
      kind: "expense",
      frequency: "monthly",
      dayOfMonth: args.paymentDay,
      hour: 0,
      ...(activateFromDayKey ? { activateFromDayKey } : {}),
      isActive: true,
      isDeleted: false,
      createdAt: now,
      updatedAt: now,
    });
    await ctx.db.patch(loanId, { recurringId, updatedAt: now });

    // Create a linked budget rule so the loan's installment
    // contributes to the budget's planned amount for the category.
    const loanUser = await ctx.db.get(userId);
    const activeBudgetId = loanUser?.activeBudgetId;
    let loanBudgetRuleId: Id<"finance_budget_rules"> | undefined;
    if (activeBudgetId) {
      const existingRule = await ctx.db
        .query("finance_budget_rules")
        .withIndex("by_user_category", (q) =>
          q.eq("userId", userId).eq("categoryId", args.categoryId),
        )
        .first();
      if (existingRule && existingRule.isActive && !existingRule.isDeleted) {
        loanBudgetRuleId = existingRule._id;
        if (existingRule.budgetId !== activeBudgetId || existingRule.amount !== regularInstallment) {
          await ctx.db.patch(existingRule._id, {
            budgetId: activeBudgetId,
            amount: regularInstallment,
            updatedAt: now,
          });
        }
      } else {
        const ruleId = await ctx.db.insert("finance_budget_rules", {
          userId,
          groupId: args.groupId,
          categoryId: args.categoryId,
          budgetId: activeBudgetId,
          pillar: "expense",
          kind: "fixed",
          amount: regularInstallment,
          frequency: "monthly",
          isActive: true,
          isDeleted: false,
          createdAt: now,
          updatedAt: now,
        });
        loanBudgetRuleId = ruleId;
      }
    }
    if (loanBudgetRuleId) {
      await ctx.db.patch(recurringId, { budgetRuleId: loanBudgetRuleId, updatedAt: now });
    }

    if (!args.isImport && args.hasProrating) {
      await ctx.db.insert("finance_transactions", {
        userId,
        groupId: args.groupId,
        accountId: args.accountId,
        categoryId: args.categoryId,
        recurringId,
        loanId,
        name,
        amount: firstInstallment,
        kind: "expense",
        dayKey: firstInstallmentDayKey,
        occurredAt: now,
        source: "auto",
        deletedAt: undefined,
        createdAt: now,
        updatedAt: now,
      });
      await ctx.db.patch(loanId, {
        firstInstallmentConsumedAt: now,
        updatedAt: now,
      });
    }

    return { id: loanId, recurringId };
  },
});

// ── updateLoan ────────────────────────────────────────────────────────────

export const updateLoan = mutation({
  args: {
    loanId: v.id("finance_loans"),
    // The form's "Cantidad prestada" field. Sourced from the
    // loan's original disbursement (v2 schema: set at creation,
    // never mutated by edits). When the user explicitly edits
    // this field, the engine recomputes the installment from
    // the new value (the refinance path). When the user doesn't
    // touch the field, it's omitted from the args and the stored
    // value is left alone.
    principal: v.optional(v.number()),
    name: v.optional(v.string()),
    accountId: v.optional(v.id("finance_accounts")),
    categoryId: v.optional(v.id("finance_categories")),
    startDate: v.optional(v.string()),
    termMonths: v.optional(v.number()),
    paymentDay: v.optional(v.number()),
    rateType: v.optional(
      v.union(v.literal("fixed"), v.literal("variable"), v.literal("mixed")),
    ),
    initialRate: v.optional(v.number()),
    mixedFixedMonths: v.optional(v.number()),
    // Tri-state override for the prorated first installment:
    //   undefined → leave the field alone (no change).
    //   null      → clear the override, fall back to the calculated
    //               TIN/365 × days value.
    //   number    → set the override to this positive amount.
    firstInstallmentOverride: v.optional(v.union(v.number(), v.null())),
    // When true, the first payment is interest-only even when
    // startDate aligns with paymentDay (extra initial payment).
    // Optional — omit to leave the stored value unchanged.
    hasProrating: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    const userGroupIds = await getUserGroupIds(ctx, userId);
    const loan = await requireOwnedLoan(ctx, userId, userGroupIds, args.loanId);

    const nextName = args.name !== undefined ? args.name.trim() : loan.name;
    if (!nextName) throw new Error("El nombre es obligatorio");

    // Determine which engine-affecting fields the caller touched.
    // The engine recompute (and the corresponding patch to
    // `currentInstallment`, `firstInstallment`,
    // `firstInstallmentDayKey`) only runs when at least one of
    // these is present. Editing only the account, category, or
    // name must NOT change the stored installment — that would
    // be a silent recompute on open, exactly the Bug 4 symptom.
    const engineAffectingChanged =
      args.principal !== undefined ||
      args.startDate !== undefined ||
      args.termMonths !== undefined ||
      args.initialRate !== undefined ||
      args.paymentDay !== undefined ||
      args.firstInstallmentOverride !== undefined ||
      args.hasProrating !== undefined;

    const nextStartDate = args.startDate ?? loan.startDate;
    ensureDayKey(nextStartDate);
    const nextTermMonths = args.termMonths ?? loan.termMonths;
    const nextPaymentDay = args.paymentDay ?? loan.paymentDay;
    if (nextPaymentDay < 0 || nextPaymentDay > 31) {
      throw new Error("Día de pago inválido");
    }
    const nextInitialRate = args.initialRate ?? loan.initialRate;
    if (nextInitialRate < 0) throw new Error("Tipo de interés inválido");
    const nextRateType = args.rateType ?? loan.rateType;
    const nextMixedFixedMonths =
      args.mixedFixedMonths !== undefined ? args.mixedFixedMonths : loan.mixedFixedMonths;
    if (nextRateType === "mixed") {
      if (
        nextMixedFixedMonths === undefined ||
        nextMixedFixedMonths <= 0 ||
        nextMixedFixedMonths >= nextTermMonths
      ) {
        throw new Error("mixedFixedMonths debe ser positivo y menor que termMonths");
      }
    }
    if (args.principal !== undefined) {
      if (!Number.isFinite(args.principal) || args.principal < 0) {
        throw new Error("Principal inválido");
      }
    }
    const nextRemainingPrincipal =
      args.principal !== undefined ? args.principal : loan.remainingPrincipal;

    // Resolve the override tri-state:
    //   args.firstInstallmentOverride === undefined  → no change.
    //   args.firstInstallmentOverride === null       → clear the
    //                                                   stored override.
    //   number                                       → set the override.
    const overrideTouched = args.firstInstallmentOverride !== undefined;
    const nextFirstInstallmentOverride =
      args.firstInstallmentOverride === null
        ? undefined
        : args.firstInstallmentOverride ?? loan.firstInstallmentOverride;

    // Engine recompute. The result is only patched when at least
    // one engine-affecting field changed. Otherwise the stored
    // `currentInstallment` / `firstInstallment` /
    // `firstInstallmentDayKey` are left untouched.
    let regularInstallment = loan.currentInstallment;
    let firstInstallment = loan.firstInstallment;
    let firstInstallmentDayKey = loan.firstInstallmentDayKey;
    if (engineAffectingChanged) {
      // Recompute the engine outputs from the new state. The
      // override (if any) replaces the calculated prorated
      // amount; the dayKey and regular installment are always
      // engine-computed. Both stored amounts are CEILED to 2
      // decimal digits so the cron's next transaction matches
      // the bank-statement amount.
      const {
        amount: rawFirstInstallment,
        firstInstallmentDayKey: rawFirstInstallmentDayKey,
        regularInstallment: rawRegularInstallment,
      } = resolveFirstInstallment({
        principal: nextRemainingPrincipal,
        annualRate: nextInitialRate,
        termMonths: nextTermMonths,
        startDate: nextStartDate,
        paymentDay: nextPaymentDay,
        ...(nextFirstInstallmentOverride !== undefined
          ? { override: nextFirstInstallmentOverride }
          : {}),
        forceProrating:
          args.hasProrating !== undefined
            ? args.hasProrating
            : loan.hasProrating === true,
      });
      regularInstallment = ceilToCents(rawRegularInstallment);
      firstInstallmentDayKey = rawFirstInstallmentDayKey;
      // Same rule as createLoan: the override (explicit user
      // value) is stored as-is, the engine's TIN/365
      // calculation is ceiled.
      firstInstallment =
        nextFirstInstallmentOverride !== undefined
          ? rawFirstInstallment
          : ceilToCents(rawFirstInstallment);
    }

    let nextReviewDate: string | undefined = loan.nextReviewDate;
    if (engineAffectingChanged) {
      if (nextRateType === "mixed" && nextMixedFixedMonths !== undefined) {
        nextReviewDate = addMonthsToDayKey(firstInstallmentDayKey, nextMixedFixedMonths);
      } else if (nextRateType !== "mixed") {
        nextReviewDate = undefined;
      }
    }

    const now = Date.now();
    await ctx.db.patch(loan._id, {
      name: nextName,
      startDate: nextStartDate,
      termMonths: Math.round(nextTermMonths),
      paymentDay: nextPaymentDay,
      rateType: nextRateType,
      ...(nextMixedFixedMonths !== undefined
        ? { mixedFixedMonths: Math.round(nextMixedFixedMonths) }
        : {}),
      initialRate: nextInitialRate,
      ...(nextReviewDate ? { nextReviewDate } : { nextReviewDate: undefined }),
      remainingPrincipal: nextRemainingPrincipal,
      // Engine outputs are only patched when an engine-affecting
      // field changed. Editing only the account / category / name
      // (or just saving without changes) leaves the stored
      // installment untouched.
      ...(engineAffectingChanged
        ? {
            currentInstallment: regularInstallment,
            firstInstallment,
            firstInstallmentDayKey,
          }
        : {}),
      // Persist the override exactly when the caller touched it.
      // The explicit-null branch removes the field, the number
      // branch sets it, and the undefined branch leaves the doc
      // alone.
      ...(overrideTouched
        ? nextFirstInstallmentOverride !== undefined
          ? { firstInstallmentOverride: nextFirstInstallmentOverride }
          : { firstInstallmentOverride: undefined }
        : {}),
      // Persist the hasProrating flag when the caller touched it.
      ...(args.hasProrating !== undefined
        ? { hasProrating: args.hasProrating }
        : {}),
      updatedAt: now,
    });

    // ── Reconcile the eagerly-created prorated first-installment transaction ──
    if (engineAffectingChanged && loan.recurringId) {
      const oldDayKey = loan.firstInstallmentDayKey;
      const newDayKey = firstInstallmentDayKey;
      const newAmount = firstInstallment;
      const today = toDayKey(new Date(now));

      const newHasPratingValue = args.hasProrating !== undefined
        ? args.hasProrating
        : loan.hasProrating === true;
      const oldHasProrated = oldDayKey !== loan.startDate || loan.hasProrating === true;
      const newHasProrated = newDayKey !== loan.startDate || newHasPratingValue;
      const hasProrated = oldHasProrated || newHasProrated;

      if (!hasProrated) {
        // Neither old nor new loan has prorating — nothing to reconcile.
      } else if (oldDayKey === newDayKey) {
        const existing = await ctx.db
          .query("finance_transactions")
          .withIndex("by_recurringId_dayKey", (q) =>
            q.eq("recurringId", loan.recurringId!).eq("dayKey", newDayKey),
          )
          .first();
        if (existing && existing.amount !== newAmount) {
          await ctx.db.patch(existing._id, { amount: newAmount, updatedAt: now });
        }
      } else {
        const existing = await ctx.db
          .query("finance_transactions")
          .withIndex("by_recurringId_dayKey", (q) =>
            q.eq("recurringId", loan.recurringId!).eq("dayKey", oldDayKey),
          )
          .first();
        if (existing) {
          if (oldDayKey >= today) {
            await ctx.db.patch(existing._id, {
              dayKey: newDayKey,
              amount: newAmount,
              updatedAt: now,
            });
          }
        } else if (newDayKey >= today) {
          const recurring = await ctx.db.get(loan.recurringId!);
          if (recurring) {
            await ctx.db.insert("finance_transactions", {
              userId,
              groupId: loan.groupId,
              accountId: recurring.accountId,
              categoryId: recurring.categoryId,
              recurringId: loan.recurringId!,
              loanId: loan._id,
              name: loan.name,
              amount: newAmount,
              kind: "expense",
              dayKey: newDayKey,
              occurredAt: now,
              source: "auto",
              deletedAt: undefined,
              createdAt: now,
              updatedAt: now,
            });
          }
        }
      }
    }

    // If a new account was given, validate + propagate. Shared
    // accounts are writable per design (e.g. a partner-shared
    // checking account); the scope match is only enforced for
    // accounts the user actually owns or shares a group with.
    if (args.accountId !== undefined && args.accountId !== loan.accountId) {
      const accountAccess = await requireAccessibleAccount(
        ctx,
        userId,
        userGroupIds,
        args.accountId,
      );
      const account = accountAccess.account;
      if (!accountAccess.isShared) {
        assertSameScope("La cuenta", loan.groupId, account.groupId);
      }
      await ctx.db.patch(loan._id, { accountId: args.accountId, updatedAt: now });
      if (loan.recurringId) {
        await ctx.db.patch(loan.recurringId, { accountId: args.accountId, updatedAt: now });
      }
    }
    // If a new category was given, patch the recurring (which is the
    // canonical owner of the category for this loan). Same shared-
    // account rule as above applies.
    if (args.categoryId !== undefined && loan.recurringId) {
      const recurring = await ctx.db.get(loan.recurringId);
      if (recurring && recurring.categoryId !== args.categoryId) {
        const categoryAccess = await requireAccessibleCategory(
          ctx,
          userId,
          userGroupIds,
          args.categoryId,
        );
        const category = categoryAccess.category;
        if (!categoryAccess.isShared) {
          assertSameScope("La categoría", loan.groupId, category.groupId);
        }
        await ctx.db.patch(loan.recurringId, {
          categoryId: args.categoryId,
          updatedAt: now,
        });
      }
    }

    // Patch the recurring's amount + dayOfMonth. The amount
    // change only takes effect when the engine recomputed; if
    // the caller only edited the category / account / name, the
    // recurring's amount is left untouched.
    if (loan.recurringId) {
      await ctx.db.patch(loan.recurringId, {
        ...(engineAffectingChanged
          ? { amount: regularInstallment, dayOfMonth: nextPaymentDay }
          : {}),
        updatedAt: now,
      });
    }

    return { ok: true };
  },
});

// ── deleteLoan ────────────────────────────────────────────────────────────

export const deleteLoan = mutation({
  args: { loanId: v.id("finance_loans") },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    const userGroupIds = await getUserGroupIds(ctx, userId);
    const loan = await requireOwnedLoan(ctx, userId, userGroupIds, args.loanId);

    const now = Date.now();
    await ctx.db.patch(loan._id, { isDeleted: true, updatedAt: now });
    if (loan.recurringId) {
      await ctx.db.patch(loan.recurringId, { isDeleted: true, updatedAt: now });
    }
    // Dismiss any open rate-review notifications for this loan.
    const openNotifications = await ctx.db
      .query("finance_notifications")
      .withIndex("by_userId_loanId_dayKey", (q) =>
        q.eq("userId", userId).eq("loanId", loan._id),
      )
      .take(MAX_SCOPED_QUERY_ROWS);
    for (const n of openNotifications) {
      if (!n.dismissedAt) {
        await ctx.db.patch(n._id, { dismissedAt: now });
      }
    }

    return { ok: true };
  },
});

// ── getLoanStatus ────────────────────────────────────────────────────────

export const getLoanStatus = query({
  args: {
    scope: v.union(v.literal("personal"), v.literal("group"), v.literal("all"), v.literal("shared")),
    groupId: v.optional(v.id("finance_groups")),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    const userGroupIds = await getUserGroupIds(ctx, userId);
    const scopeArgs: ScopeArgs = { scope: args.scope, groupId: args.groupId };
    const loans = await getFinanceLoans(ctx, userId, userGroupIds, scopeArgs);

    const seen = new Set<string>();
    const rows: Array<{
      loanId: Id<"finance_loans">;
      userId: Id<"users">;
      accountId: Id<"finance_accounts"> | undefined;
      recurringId: Id<"finance_recurring"> | undefined;
      name: string;
      rateType: "fixed" | "variable" | "mixed";
      initialRate: number;
      termMonths: number;
      startDate: string;
      paymentDay: number;
      firstInstallment: number;
      firstInstallmentDayKey: string;
      currentInstallment: number;
      remainingPrincipal: number;
      originalPrincipal: number;
      totalPaid: number;
      progress: number;
      // Resolved from the loan's recurring so the list-row edit
      // affordance can pre-select the saved category and pass it
      // to the form. undefined if the loan has no recurring, the
      // recurring is soft-deleted, or the recurring has no category.
      categoryId: Id<"finance_categories"> | undefined;
      // Manual override of the prorated first installment (see
      // loanMath.resolveFirstInstallment). When present, the list
      // row's edit pre-fills the override field so the user doesn't
      // have to retype it.
      firstInstallmentOverride: number | undefined;
      nextReviewDate: string | undefined;
      lastReviewedAt: string | undefined;
      completedAt: number | undefined;
      isDeleted: boolean;
    }> = [];

    for (const loan of loans) {
      if (seen.has(loan._id)) continue;
      seen.add(loan._id);
      // Single shared entry point — list and detail MUST use the
      // same helper so they can never disagree. The list view asks
      // for `withBreakdown: false` (we don't need the by-year
      // chart data here, just the totals) and `withWarnings: false`
      // (the detail screen owns the warnings UI). The walker's
      // `remainingPrincipal` is still authoritative.
      const metrics = await computeLoanMetricsForLoan(ctx, loan, {
        today: toDayKey(new Date()),
        withBreakdown: false,
        withWarnings: false,
      });
      // The loan's category lives on its recurring. We look it up
      // here so list rows can pre-select the category in the edit
      // modal without an extra round-trip. Soft-deleted recurring
      // → no category (the picker shows the empty state).
      const recurring = loan.recurringId
        ? await ctx.db.get(loan.recurringId)
        : null;
      const categoryId =
        recurring && !recurring.isDeleted ? recurring.categoryId : undefined;
      rows.push({
        loanId: loan._id,
        userId: loan.userId,
        accountId: loan.accountId,
        recurringId: loan.recurringId,
        name: loan.name,
        rateType: loan.rateType,
        initialRate: loan.initialRate,
        termMonths: loan.termMonths,
        startDate: loan.startDate,
        paymentDay: loan.paymentDay,
        firstInstallment: loan.firstInstallment,
        firstInstallmentDayKey: loan.firstInstallmentDayKey,
        currentInstallment: loan.currentInstallment,
        // Effective remaining principal (walker's output) — same
        // value the detail screen will show. NOT the denormalized
        // counter on the doc, which is only updated on explicit
        // amortization events.
        remainingPrincipal: metrics.effectiveRemainingPrincipal,
        totalPaid: metrics.totalPaid,
        progress: metrics.progress,
        originalPrincipal: metrics.originalPrincipal,
        categoryId,
        firstInstallmentOverride: loan.firstInstallmentOverride,
        nextReviewDate: loan.nextReviewDate,
        lastReviewedAt: loan.lastReviewedAt,
        completedAt: loan.completedAt,
        isDeleted: loan.isDeleted,
      });
    }

    return { currency: "EUR", loans: rows };
  },
});

// ── getYearlyLoansProjection ──────────────────────────────────────────────

export const getYearlyLoansProjection = query({
  args: {
    year: v.number(),
    scope: v.union(
      v.literal("personal"),
      v.literal("group"),
      v.literal("all"),
      v.literal("shared"),
    ),
    groupId: v.optional(v.id("finance_groups")),
  },
  handler: async (ctx, args): Promise<{
    byMonth: Record<string, number>;
    yearTotal: number;
  }> => {
    const userId = await requireAuth(ctx);
    const months = monthsInYear(args.year);
    const emptyByMonth = Object.fromEntries(months.map((m) => [m, 0]));

    const userGroupIds = await getUserGroupIds(ctx, userId);
    const scope: ScopeArgs = { scope: args.scope, groupId: args.groupId };
    const loans = await getFinanceLoans(ctx, userId, userGroupIds, scope);

    const byMonth: Record<string, number> = { ...emptyByMonth };
    let yearTotal = 0;

    for (const loan of loans) {
      if (loan.isDeleted) continue;
      if (!Number.isFinite(loan.termMonths) || loan.termMonths <= 0) continue;

      const [tranches, amorts] = await Promise.all([
        ctx.db
          .query("finance_loan_rate_periods")
          .withIndex("by_loanId", (q) => q.eq("loanId", loan._id))
          .take(MAX_SCOPED_QUERY_ROWS),
        ctx.db
          .query("finance_loan_amortization_events")
          .withIndex("by_loanId", (q) => q.eq("loanId", loan._id))
          .take(MAX_SCOPED_QUERY_ROWS),
      ]);
      const sortedTranches: Tranche[] = tranches
        .map((t) => ({ startDate: t.startDate, rate: t.rate }))
        .sort((a, b) => a.startDate.localeCompare(b.startDate));
      const sortedAmorts = [...amorts].sort((a, b) =>
        a.dayKey.localeCompare(b.dayKey),
      );

      // The installment for this month is the one paid on this
      // month's payment day, given the cumulative state at that
      // day. We use the payment day (not the month start) so that
      // a mid-month amort on the SAME day as the payment reflects
      // the post-amort state (the user pays the amort, then the
      // bank debits the post-amort installment on the same day).
      const startMonth = monthKeyFromDate(loan.startDate);
      // For imported loans, don't project months before the import
      // date — those payments were never recorded in the app. The
      // end of the loan (startMonth + termMonths) stays the same.
      const effectiveStartMonth =
        loan.isImport && loan.importedAsOfDayKey
          ? monthKeyFromDate(loan.importedAsOfDayKey)
          : startMonth;
      const endMonthExclusive = shiftMonth(startMonth, loan.termMonths);

      for (const monthKey of months) {
        if (monthKey < effectiveStartMonth || monthKey >= endMonthExclusive) continue;
        const [yStr, mStr] = monthKey.split("-");
        const y = Number(yStr);
        const m = Number(mStr);
        // Resolve the actual payment day for this month (clamped to
        // the last day of the month for paymentDay=0 or 31).
        const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
        const paymentDayResolved =
          loan.paymentDay === 0
            ? lastDay
            : Math.min(loan.paymentDay, lastDay);
        const paymentDayKey = `${monthKey}-${String(paymentDayResolved).padStart(2, "0")}`;
        // The month "starts" no earlier than the loan's startDate,
        // so the first month uses loan.startDate as the lower bound
        // for the active-tranche lookup.
        const effectiveDayKey =
          paymentDayKey < loan.startDate ? loan.startDate : paymentDayKey;
        const tranche = findActiveTranche(sortedTranches, effectiveDayKey);
        if (!tranche) continue;
        const rate = tranche.rate;

        // Reconstruct the principal at payment time: loan.remainingPrincipal
        // is the CURRENT (post-everything) value. Add back the sum of
        // all amortizations that happen AFTER this month's payment
        // day to get the principal as it stood at payment time.
        const cumulativeAmortAfter = sortedAmorts
          .filter((a) => a.dayKey > paymentDayKey)
          .reduce((sum, a) => sum + a.amount, 0);
        const principal = Math.max(
          loan.remainingPrincipal + cumulativeAmortAfter,
          0,
        );

        // For Stage 3, we only honor `reduce_installment` for the
        // projection (term stays the loan's original termMonths).
        // `reduce_term` adjustments can be added in a follow-up by
        // walking through the amort events and applying
        // `applyAmortization` to track the term.
        // Ceil to 2 decimal digits so the yearly projection matches
        // the bank-statement amount stored on the loan.
        const installment = ceilToCents(
          frenchInstallment(principal, rate, loan.termMonths),
        );
        if (!Number.isFinite(installment) || installment <= 0) continue;

        byMonth[monthKey] = (byMonth[monthKey] ?? 0) + installment;
        yearTotal += installment;
      }
    }

    return { byMonth, yearTotal };
  },
});

// ── getLoanDetail ────────────────────────────────────────────────────────

export const getLoanDetail = query({
  args: { loanId: v.id("finance_loans") },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    const userGroupIds = await getUserGroupIds(ctx, userId);
    const loan = await requireOwnedLoan(ctx, userId, userGroupIds, args.loanId);

    const notifRows = await ctx.db
      .query("finance_notifications")
      .withIndex("by_userId_loanId_dayKey", (q) =>
        q.eq("userId", userId).eq("loanId", loan._id),
      )
      .take(MAX_SCOPED_QUERY_ROWS);

    // Single shared entry point — the list view and the detail
    // view call the same `computeLoanMetricsForLoan` helper, so
    // they cannot disagree by construction. The detail view asks
    // for the full breakdown (by-year + fee total) and the
    // reconciliation warnings.
    const today = toDayKey(new Date());
    const metrics = await computeLoanMetricsForLoan(ctx, loan, {
      today,
      withBreakdown: true,
      withWarnings: true,
    });

    // The recurring's categoryId is the source of truth for the
    // loan's category (createLoan stores it on the recurring; the
    // loan doc has no categoryId field). We surface it here so
    // the edit modal can pre-select the saved category without an
    // extra round-trip.
    const recurring = loan.recurringId
      ? await ctx.db.get(loan.recurringId)
      : null;
    const categoryId =
      recurring && !recurring.isDeleted ? recurring.categoryId : undefined;

    // The detail view also needs the raw tranche and amortization
    // event rows (for the rate-periods and amortization-events
    // lists). The shared helper already loaded them; we refetch
    // here so we can return the full doc shape (the helper
    // returns only the trimmed shape the walker needs).
    const [trancheRows, amortRows] = await Promise.all([
      ctx.db
        .query("finance_loan_rate_periods")
        .withIndex("by_loanId", (q) => q.eq("loanId", loan._id))
        .take(MAX_SCOPED_QUERY_ROWS),
      ctx.db
        .query("finance_loan_amortization_events")
        .withIndex("by_loanId", (q) => q.eq("loanId", loan._id))
        .take(MAX_SCOPED_QUERY_ROWS),
    ]);
    const tranches: Tranche[] = trancheRows
      .map((t) => ({ startDate: t.startDate, rate: t.rate }))
      .sort((a, b) => a.startDate.localeCompare(b.startDate));

    const currentTranche = findActiveTranche(tranches, today);

    const interestBreakdown: InterestBreakdown = {
      byYear: metrics.byYear ?? {},
      totalInterest: metrics.totalInterest,
      totalPrincipal: metrics.totalPrincipal,
      remainingPrincipal: metrics.effectiveRemainingPrincipal,
    };

    return {
      loan,
      // The loan's category lives on its recurring. We surface it
      // as a top-level field so consumers don't have to fetch the
      // recurring separately to render the picker.
      categoryId,
      tranches,
      amortizationEvents: amortRows,
      interestBreakdown,
      currentTranche: currentTranche ?? null,
      feeTotal: metrics.feeTotal ?? 0,
      totalPaid: metrics.totalPaid,
      originalPrincipal: metrics.originalPrincipal,
      // Walker's authoritative output. The walker uses the v2.5
      // math model (per-step ceiling on interest and
      // principalPortion, sum-based running balance) and gives the
      // same value the bank reports to the cent for the canonical
      // 18 000 € / 5,49 % / 96-month loan.
      effectiveRemainingPrincipal: metrics.effectiveRemainingPrincipal,
      // Installments left in the schedule (prorated + regulars
      // minus what the merged stream already covers). Used by
      // the detail view's "Cuotas restantes" stat card.
      installmentsRemaining: metrics.installmentsRemaining,
      // Real transactions diverge from the formula's prediction
      // (e.g. bank-side rounding, value-date lag, manual edits).
      // Each entry flags the divergence so the UI can surface it
      // explicitly instead of silently showing one number. The
      // formula is a fallback for months with no real transaction
      // — never an override of reality.
      reconciliationWarnings: metrics.reconciliationWarnings ?? [],
      notifications: notifRows,
    };
  },
});

// ── applyRateReview ──────────────────────────────────────────────────────

export const applyRateReview = mutation({
  args: {
    loanId: v.id("finance_loans"),
    newRate: v.number(),
    reviewDayKey: v.string(),
    newNextReviewDate: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    const userGroupIds = await getUserGroupIds(ctx, userId);
    const loan = await requireOwnedLoan(ctx, userId, userGroupIds, args.loanId);
    ensureDayKey(args.reviewDayKey);
    if (args.reviewDayKey < loan.startDate) {
      throw new Error("La fecha de revisión no puede ser anterior al inicio del préstamo");
    }
    if (!Number.isFinite(args.newRate) || args.newRate < 0) {
      throw new Error("Tipo de interés inválido");
    }
    // Mixed loans: the review applies to the VARIABLE phase only.
    if (loan.rateType === "mixed") {
      if (loan.mixedFixedMonths === undefined) {
        throw new Error("Préstamo mixto sin mixedFixedMonths configurado");
      }
      const switchDayKey = addMonthsToDayKey(
        loan.firstInstallmentDayKey,
        loan.mixedFixedMonths,
      );
      if (args.reviewDayKey < switchDayKey) {
        throw new Error(
          "Las revisiones solo se aplican a la fase variable del préstamo mixto",
        );
      }
    }

    const newInstallment = ceilToCents(
      frenchInstallment(loan.remainingPrincipal, args.newRate, loan.termMonths),
    );

    const now = Date.now();
    await ctx.db.insert("finance_loan_rate_periods", {
      userId,
      loanId: loan._id,
      startDate: args.reviewDayKey,
      rate: args.newRate,
      origin: "review",
      createdAt: now,
    });
    await ctx.db.patch(loan._id, {
      currentInstallment: newInstallment,
      lastReviewedAt: args.reviewDayKey,
      ...(args.newNextReviewDate !== undefined
        ? { nextReviewDate: args.newNextReviewDate }
        : {}),
      updatedAt: now,
    });
    // Patch the recurring's amount so future ticks use the new
    // installment.
    if (loan.recurringId) {
      await ctx.db.patch(loan.recurringId, {
        amount: newInstallment,
        updatedAt: now,
      });
    }
    // Dismiss any pending loan_rate_review notifications for this loan.
    const openNotifs = await ctx.db
      .query("finance_notifications")
      .withIndex("by_userId_loanId_dayKey", (q) =>
        q.eq("userId", userId).eq("loanId", loan._id),
      )
      .take(MAX_SCOPED_QUERY_ROWS);
    for (const n of openNotifs) {
      if (n.kind === "loan_rate_review" && !n.dismissedAt) {
        await ctx.db.patch(n._id, { dismissedAt: now });
      }
    }

    return { ok: true, newInstallment };
  },
});

// ── recordAmortization ───────────────────────────────────────────────────
//
// categoryId is resolved ONCE at the top of this function (from
// loan.recurringId → recurring.categoryId) and stored on BOTH the
// principal and fee transaction inserts. There is no override path
// and no read-side re-derivation. See the file-top "categoryId
// resolution principle" comment for the rationale.
export const recordAmortization = mutation({
  args: {
    loanId: v.id("finance_loans"),
    dayKey: v.string(),
    amount: v.number(),
    type: v.union(v.literal("partial"), v.literal("full")),
    strategy: v.union(
      v.literal("reduce_installment"),
      v.literal("reduce_term"),
    ),
    feeType: v.union(v.literal("fixed"), v.literal("percentage")),
    feeValue: v.number(),
    accountId: v.optional(v.id("finance_accounts")),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    const userGroupIds = await getUserGroupIds(ctx, userId);
    const loan = await requireOwnedLoan(ctx, userId, userGroupIds, args.loanId);
    ensureDayKey(args.dayKey);
    if (args.dayKey < loan.startDate) {
      throw new Error("La fecha de amortización no puede ser anterior al inicio del préstamo");
    }
    if (!Number.isFinite(args.amount) || args.amount <= 0) {
      throw new Error("Importe de amortización inválido");
    }
    if (args.amount > loan.remainingPrincipal) {
      throw new Error("La amortización no puede superar el capital pendiente");
    }
    if (!Number.isFinite(args.feeValue) || args.feeValue < 0) {
      throw new Error("Comisión inválida");
    }

    const feeAmount =
      args.feeType === "percentage"
        ? (args.amount * args.feeValue) / 100
        : args.feeValue;

    // Find the active tranche at args.dayKey (for the engine).
    const trancheRows = await ctx.db
      .query("finance_loan_rate_periods")
      .withIndex("by_loanId", (q) => q.eq("loanId", loan._id))
      .take(MAX_SCOPED_QUERY_ROWS);
    const activeTranche = findActiveTranche(
      trancheRows.map((t) => ({ startDate: t.startDate, rate: t.rate })),
      args.dayKey,
    );
    if (!activeTranche) {
      throw new Error("No hay un tramo de tipo activo en la fecha indicada");
    }

    // Apply the amortization to compute the new installment / term.
    const newPrincipal = loan.remainingPrincipal - args.amount;
    const amortResult = applyAmortization({
      principal: loan.remainingPrincipal,
      annualRate: activeTranche.rate,
      termMonths: loan.termMonths,
      amortizationAmount: args.amount,
      strategy: args.strategy,
    });

    // Resolve the account (precedence: explicit arg > loan.accountId).
    const accountId = args.accountId ?? loan.accountId;
    if (!accountId) throw new Error("Falta accountId para registrar la amortización");
    const accountAccess = await requireAccessibleAccount(ctx, userId, userGroupIds, accountId);
    const account = accountAccess.account;
    if (!accountAccess.isShared) {
      assertSameScope("La cuenta", loan.groupId, account.groupId);
    }

    // ── categoryId: resolved ONCE here, then stored on both inserts.
    // The loan has no categoryId of its own; the canonical source is
    // the loan's recurring (which createLoan populated with the
    // caller's categoryId). After this mutation, both transactions
    // own their own categoryId and the recurring's category is no
    // longer consulted for historical reporting.
    if (!loan.recurringId) {
      throw new Error(
        "El préstamo no tiene un recurrente asociado (no se puede resolver la categoría)",
      );
    }
    const recurring = await ctx.db.get(loan.recurringId);
    if (!recurring || recurring.isDeleted) {
      throw new Error("El recurrente del préstamo no está disponible");
    }
    const categoryId = recurring.categoryId;
    const categoryAccess = await requireAccessibleCategory(ctx, userId, userGroupIds, categoryId);
    const category = categoryAccess.category;
    if (!categoryAccess.isShared) {
      assertSameScope("La categoría", loan.groupId, category.groupId);
    }

    const now = Date.now();
    const occurredAt = dayKeyToUtcMs(args.dayKey);

    // Insert the amortization event (without transaction ids yet).
    const eventId = await ctx.db.insert("finance_loan_amortization_events", {
      userId,
      loanId: loan._id,
      dayKey: args.dayKey,
      amount: args.amount,
      type: args.type,
      strategy: args.strategy,
      fee: { type: args.feeType, value: args.feeValue },
      principalTransactionId: undefined,
      feeTransactionId: undefined,
      createdAt: now,
    });

    // ── Principal leg ──────────────────────────────────────────────
    // Has loanId SET (this is the leg the interest breakdown consumes).
    const principalTxId = await ctx.db.insert("finance_transactions", {
      userId,
      groupId: loan.groupId,
      accountId,
      categoryId,
      loanId: loan._id,
      loanAmortizationEventId: eventId,
      name: `${loan.name} · amortización`,
      amount: args.amount,
      kind: "expense",
      dayKey: args.dayKey,
      occurredAt,
      source: "loan_amortization",
      createdAt: now,
      updatedAt: now,
    });

    // ── Fee leg ────────────────────────────────────────────────────
    // Has loanId UNSET (NOT part of the loan installment stream; the
    // interest breakdown never sees it) but shares the event id so
    // the detail screen can group fee + principal.
    let feeTxId: Id<"finance_transactions"> | undefined;
    if (feeAmount > 0) {
      feeTxId = await ctx.db.insert("finance_transactions", {
        userId,
        groupId: loan.groupId,
        accountId,
        categoryId,
        loanAmortizationEventId: eventId,
        name: `${loan.name} · comisión amortización`,
        amount: feeAmount,
        kind: "expense",
        dayKey: args.dayKey,
        occurredAt,
        source: "loan_amortization_fee",
        createdAt: now,
        updatedAt: now,
      });
    }

    // Backpatch the event with the two transaction ids.
    await ctx.db.patch(eventId, {
      principalTransactionId: principalTxId,
      ...(feeTxId ? { feeTransactionId: feeTxId } : {}),
    });

    // Patch the loan: new remainingPrincipal, new installment.
    await ctx.db.patch(loan._id, {
      remainingPrincipal: amortResult.newPrincipal,
      currentInstallment: amortResult.newInstallment,
      ...(args.type === "full" ? { completedAt: now } : {}),
      // firstInstallmentConsumedAt is intentionally NOT touched.
      updatedAt: now,
    });

    // Patch the recurring's amount so future ticks use the new
    // installment.
    if (loan.recurringId) {
      await ctx.db.patch(loan.recurringId, {
        amount: amortResult.newInstallment,
        updatedAt: now,
      });
    }

    return {
      eventId,
      principalTransactionId: principalTxId,
      feeTransactionId: feeTxId,
      newInstallment: amortResult.newInstallment,
      newRemainingPrincipal: amortResult.newPrincipal,
    };
  },
});

// ── setNextReviewDate ────────────────────────────────────────────────────

export const setNextReviewDate = mutation({
  args: {
    loanId: v.id("finance_loans"),
    nextReviewDate: v.union(v.string(), v.null()),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    const userGroupIds = await getUserGroupIds(ctx, userId);
    const loan = await requireOwnedLoan(ctx, userId, userGroupIds, args.loanId);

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
    return { ok: true };
  },
});

// ── listLoanNotifications ────────────────────────────────────────────────

export const listLoanNotifications = query({
  args: {
    includeDismissed: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    const all = await ctx.db
      .query("finance_notifications")
      .withIndex("by_userId_kind", (q) => q.eq("userId", userId))
      .take(MAX_SCOPED_QUERY_ROWS);
    const filtered = args.includeDismissed
      ? all
      : all.filter((n) => !n.dismissedAt);
    return { notifications: filtered };
  },
});

// ── dismissLoanNotification ──────────────────────────────────────────────

export const dismissLoanNotification = mutation({
  args: { notificationId: v.id("finance_notifications") },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);
    const n = await ctx.db.get(args.notificationId);
    if (!n) throw new Error("Notificación no encontrada");
    if (n.userId !== userId) throw new ConvexError({ code: "not_found" });
    await ctx.db.patch(n._id, { dismissedAt: Date.now() });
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

    for (const loan of batch) {
      if (loan.isDeleted) continue;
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
          });
          seeded++;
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
          });
          seeded++;
        } else if (
          existing.kind === "loan_rate_review" &&
          !existing.dismissedAt
        ) {
          await ctx.db.patch(existing._id, { kind: "loan_rate_overdue" });
          flipped++;
        }
      }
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

function shiftMonth(monthKey: string, delta: number): string {
  const [yStr, mStr] = monthKey.split("-");
  const y = Number(yStr);
  const m = Number(mStr);
  if (!y || !m) throw new Error(`monthKey inválido: ${monthKey}`);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}
