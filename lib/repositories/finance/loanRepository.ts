import { eq, and, desc, inArray, or } from 'drizzle-orm'
import { getDb } from '@/lib/db/driver'
import {
  financeLoans,
  financeLoanRatePeriods,
  financeLoanAmortizationEvents,
  financeLoanBalanceAdjustments,
  financeNotifications,
  financeRecurring,
  financeTransactions,
  syncIdMap,
} from '@/lib/db/schema'
import { getVisibleAccountIds } from './grantRepository'
import type { Loan, LoanRatePeriod, LoanAmortizationEvent, LoanNotification, Transaction, LoanBalanceAdjustment } from '@/lib/types/finance'
import type { LoanId, LoanRatePeriodId, LoanAmortizationEventId, AccountId, CategoryId, BudgetRuleId, RecurringId } from '@/lib/types/branded'
import type { WriteResult } from '@/lib/repositories/types'
import { generateId } from '@/lib/sync/idGenerator'
import { enqueueWrite } from '@/lib/sync/queue'
import { getSyncEngine } from '@/lib/sync/SyncEngine'
import { resolveFkField } from '@/lib/sync/syncIdMap'
import { recurringRepository } from '@/lib/repositories/finance/recurringRepository'
import { transactionRepository } from '@/lib/repositories/finance/transactionRepository'
import { loanNotificationRepository } from '@/lib/repositories/finance/loanNotificationRepository'
import { loanBalanceAdjustmentRepository } from '@/lib/repositories/finance/loanBalanceAdjustmentRepository'
import { resolveOrCreateBudgetRule } from '@/lib/repositories/finance/budgetRuleLinking'
import {
  resolveFirstInstallment,
  ceilToCents,
  nextPaymentDayKeyAfter,
  frenchInstallment,
  findActiveTranche,
  expectedPaymentsUpToNow,
  computeInterestBreakdown,
  applyAmortization,
  nthInstallmentDayKey,
  toDayKey,
} from './loanMath'

// ── Helpers ──────────────────────────────────────────────────────────────

function addMonthsToDayKey(dayKey: string, months: number): string {
  const [year, month, day] = dayKey.split("-").map((p) => Number.parseInt(p, 10));
  const target = new Date(Date.UTC(year, month - 1 + months, day));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  const finalDay = Math.min(day, lastDay);
  return `${target.getUTCFullYear()}-${String(target.getUTCMonth() + 1).padStart(2, "0")}-${String(finalDay).padStart(2, "0")}`;
}

function drizzleRowToLoan(row: typeof financeLoans.$inferSelect): Loan {
  return {
    userId: row.userId as Loan['userId'],
    name: row.name,
    startDate: row.startDate,
    termMonths: row.termMonths,
    paymentDay: row.paymentDay,
    rateType: row.rateType as Loan['rateType'],
    initialRate: row.initialRate,
    currentInstallment: row.currentInstallment,
    firstInstallment: row.firstInstallment,
    firstInstallmentDayKey: row.firstInstallmentDayKey,
    remainingPrincipal: row.remainingPrincipal,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    ...(row.accountId ? { accountId: row.accountId as Loan['accountId'] } : {}),
    ...(row.categoryId ? { categoryId: row.categoryId as Loan['categoryId'] } : {}),
    ...(row.originalPrincipal != null ? { originalPrincipal: row.originalPrincipal } : {}),
    ...(row.completedAt != null ? { completedAt: row.completedAt } : {}),
    ...(row.totalPaid != null ? { totalPaid: row.totalPaid } : {}),
    ...(row.isImport != null ? { isImport: row.isImport } : {}),
    ...(row.importedAsOfDayKey ? { importedAsOfDayKey: row.importedAsOfDayKey } : {}),
    ...(row.installmentsAlreadyPaid != null ? { installmentsAlreadyPaid: row.installmentsAlreadyPaid } : {}),
    ...(row.firstInstallmentOverride != null ? { firstInstallmentOverride: row.firstInstallmentOverride } : {}),
    ...(row.hasProrating != null ? { hasProrating: row.hasProrating } : {}),
    ...(row.firstInstallmentConsumedAt != null ? { firstInstallmentConsumedAt: row.firstInstallmentConsumedAt } : {}),
    ...(row.recurringId ? { recurringId: row.recurringId as Loan['recurringId'] } : {}),
    ...(row.counterpartyId ? { counterpartyId: row.counterpartyId as Loan['counterpartyId'] } : {}),
    ...(row.weekendRule ? { weekendRule: row.weekendRule as Loan['weekendRule'] } : {}),
    ...(row.mixedFixedMonths != null ? { mixedFixedMonths: row.mixedFixedMonths } : {}),
    ...(row.nextReviewDate ? { nextReviewDate: row.nextReviewDate } : {}),
    ...(row.lastReviewedAt ? { lastReviewedAt: row.lastReviewedAt } : {}),
  }
}

function drizzleRowToRatePeriod(row: typeof financeLoanRatePeriods.$inferSelect): LoanRatePeriod {
  return {
    userId: row.userId as LoanRatePeriod['userId'],
    loanId: row.loanId as LoanRatePeriod['loanId'],
    startDate: row.startDate,
    rate: row.rate,
    origin: row.origin as LoanRatePeriod['origin'],
    createdAt: row.createdAt,
  }
}

function drizzleRowToAmortizationEvent(row: typeof financeLoanAmortizationEvents.$inferSelect): LoanAmortizationEvent {
  return {
    userId: row.userId as LoanAmortizationEvent['userId'],
    loanId: row.loanId as LoanAmortizationEvent['loanId'],
    dayKey: row.dayKey,
    amount: row.amount,
    type: row.type as LoanAmortizationEvent['type'],
    strategy: row.strategy as LoanAmortizationEvent['strategy'],
    fee: row.fee as LoanAmortizationEvent['fee'],
    createdAt: row.createdAt,
    ...(row.principalTransactionId ? { principalTransactionId: row.principalTransactionId } : {}),
    ...(row.feeTransactionId ? { feeTransactionId: row.feeTransactionId } : {}),
  }
}

// ── Public API ───────────────────────────────────────────────────────────

export type CreateLoanData = {
  userId: string
  name: string
  accountId: string
  categoryId: string
  principal: number
  startDate: string
  termMonths: number
  paymentDay: number
  rateType: "fixed" | "variable" | "mixed"
  initialRate: number
  mixedFixedMonths?: number
  nextReviewDate?: string
  firstInstallmentOverride?: number
  hasProrating?: boolean
  weekendRule?: "none" | "next" | "previous"
  isImport?: boolean
  remainingPrincipalImport?: number
  installmentsAlreadyPaid?: number
  /** When true, the first cron-fired payment is deferred to the next month. */
  startsNextMonth?: boolean
}

async function list(userId: string): Promise<Loan[]> {
  const db = await getDb()
  const sharedIds = await getVisibleAccountIds(userId)

  const condition = sharedIds.length > 0
    ? or(eq(financeLoans.userId, userId), inArray(financeLoans.accountId, sharedIds))
    : eq(financeLoans.userId, userId)

  const rows = await db
    .select()
    .from(financeLoans)
    .where(condition)
    .orderBy(desc(financeLoans.createdAt))

  return rows.map(drizzleRowToLoan)
}

async function getById(id: string): Promise<Loan | null> {
  const db = await getDb()
  const row = await db
    .select()
    .from(financeLoans)
    .where(eq(financeLoans.convexId, id))
    .get()

  return row ? drizzleRowToLoan(row) : null
}

async function create(data: CreateLoanData): Promise<WriteResult<Loan>> {
  const db = await getDb()
  const now = Date.now()
  const recordId = generateId()

  const resolved = resolveFirstInstallment({
    principal: data.principal,
    annualRate: data.initialRate,
    termMonths: data.termMonths,
    startDate: data.startDate,
    paymentDay: data.paymentDay,
    weekendRule: data.weekendRule,
    ...(data.firstInstallmentOverride !== undefined
      ? { override: data.firstInstallmentOverride }
      : {}),
    forceProrating: data.hasProrating === true,
  });

  // "El primer pago empieza el mes que viene" (startsNextMonth): shift the whole
  // schedule one month later so the loan's own amortization view and the linked
  // recurring's activation agree. Previously only activateFromDayKey advanced,
  // so a loan created in advance of its first payment was rendered as fully
  // paid (its firstInstallmentDayKey stayed on the start month, which the
  // detail view counted as already spent).
  let firstInstallmentDayKey = resolved.firstInstallmentDayKey;
  if (data.startsNextMonth === true) {
    firstInstallmentDayKey = addMonthsToDayKey(firstInstallmentDayKey, 1);
  }

  const regularInstallment = ceilToCents(resolved.regularInstallment);
  const firstInstallment =
    data.firstInstallmentOverride !== undefined
      ? resolved.amount
      : ceilToCents(resolved.amount);

  let nextReviewDate: string | undefined;
  if (data.rateType === "mixed" && data.mixedFixedMonths !== undefined) {
    nextReviewDate = addMonthsToDayKey(firstInstallmentDayKey, data.mixedFixedMonths);
  } else if (data.nextReviewDate !== undefined) {
    nextReviewDate = data.nextReviewDate;
  }

  // Strategy 16-A: resolve the parent account FK through sync_id_map so a loan
  // created after its account already round-tripped links to the real Convex
  // `_id` (the local row + payload agree on the same value).
  const accountId = (await resolveFkField('finance_accounts', data.accountId)) as string;

  // Legacy parity (git `9586728~1`): the prorated first-installment transaction
  // is written for NON-import prorated loans only, at the moment of creation.
  // Import-mode loans set `firstInstallmentConsumedAt` at insert so the server
  // cron never re-writes a first installment that already happened in reality.
  const isImport = data.isImport === true;
  const isProratedFirstPayment = !isImport && data.hasProrating === true;
  const importConsumedAt = isImport ? now : undefined;

  // ── Phase 1 — local inserts + one deferred push batch ─────────────────────
  // Ordering is load-bearing (Strategy 16-A same-batch FK resolution): the
  // loan INSERT is enqueued first so the rate period's loanId and the
  // recurring's loanId resolve server-side via insertIdMap; the budget-rule
  // INSERT (when a new rule is created) is enqueued before the recurring so the
  // recurring's budgetRuleId resolves; the recurring INSERT is enqueued before
  // the phase-2 transaction. The loan's own recurringId is deliberately NOT in
  // the loan INSERT payload: it points at a recurring created in the same call,
  // and the server's `finance_loans` INSERT remap can only resolve it when the
  // recurring has already been processed — so it is patched in phase 2, once
  // the recurring has round-tripped and `resolveFkField` can map it.

  // 1. Insert the loan locally (recurringId patched in a later step once the
  //    linked recurring exists).
  await db.insert(financeLoans).values({
    convexId: recordId,
    userId: data.userId,
    name: data.name,
    startDate: data.startDate,
    termMonths: Math.round(data.termMonths),
    paymentDay: data.paymentDay,
    rateType: data.rateType,
    ...(data.mixedFixedMonths !== undefined
      ? { mixedFixedMonths: Math.round(data.mixedFixedMonths) }
      : {}),
    initialRate: data.initialRate,
    ...(nextReviewDate ? { nextReviewDate } : {}),
    currentInstallment: regularInstallment,
    firstInstallment,
    firstInstallmentDayKey,
    remainingPrincipal: isImport ? data.remainingPrincipalImport! : data.principal,
    originalPrincipal: data.principal,
    ...(data.firstInstallmentOverride !== undefined
      ? { firstInstallmentOverride: data.firstInstallmentOverride }
      : {}),
    ...(data.hasProrating !== undefined
      ? { hasProrating: data.hasProrating }
      : {}),
    ...(data.categoryId ? { categoryId: data.categoryId } : {}),
    accountId,
    ...(data.weekendRule ? { weekendRule: data.weekendRule } : {}),
    ...(importConsumedAt ? { firstInstallmentConsumedAt: importConsumedAt } : {}),
    createdAt: now,
    updatedAt: now,
    ...(isImport
      ? {
          isImport: true,
          importedAsOfDayKey: new Date(now).toISOString().slice(0, 10),
          installmentsAlreadyPaid: data.installmentsAlreadyPaid ?? undefined,
        }
      : {}),
  })

  // 2. Seed the initial rate period (origin = "agreed"). Now enqueued in the
  //    same deferred batch — previously it was inserted locally but never
  //    pushed, so Convex never received the loan's initial rate period.
  const ratePeriodId = generateId()
  await db.insert(financeLoanRatePeriods).values({
    id: ratePeriodId,
    convexId: ratePeriodId,
    userId: data.userId,
    loanId: recordId,
    startDate: data.startDate,
    rate: data.initialRate,
    origin: "agreed",
    createdAt: now,
  })

  // 3. Link/create a budget rule for the loan's category (legacy step 7).
  //    Silent no-op when the user has no active budget (legacy "if set" guard).
  let budgetRuleId: string | undefined
  if (data.categoryId) {
    const link = await resolveOrCreateBudgetRule(
      data.userId,
      {
        categoryId: data.categoryId,
        pillar: 'expense',
        amount: regularInstallment,
        frequency: 'monthly',
      },
      { deferPush: true },
    )
    budgetRuleId = link?.ruleId
  }

  // 4. Enqueue the loan INSERT (deferred). No recurringId yet.
  const loan: Loan = {
    userId: data.userId as Loan['userId'],
    accountId: accountId as Loan['accountId'],
    ...(data.categoryId ? { categoryId: data.categoryId as Loan['categoryId'] } : {}),
    name: data.name,
    startDate: data.startDate,
    termMonths: data.termMonths,
    paymentDay: data.paymentDay,
    rateType: data.rateType,
    initialRate: data.initialRate,
    currentInstallment: regularInstallment,
    firstInstallment,
    firstInstallmentDayKey,
    remainingPrincipal: isImport ? data.remainingPrincipalImport! : data.principal,
    originalPrincipal: data.principal,
    createdAt: now,
    updatedAt: now,
    ...(data.mixedFixedMonths !== undefined ? { mixedFixedMonths: data.mixedFixedMonths } : {}),
    ...(nextReviewDate ? { nextReviewDate } : {}),
    ...(data.firstInstallmentOverride !== undefined ? { firstInstallmentOverride: data.firstInstallmentOverride } : {}),
    ...(data.hasProrating !== undefined ? { hasProrating: data.hasProrating } : {}),
    ...(isImport
      ? {
          isImport: true,
          importedAsOfDayKey: new Date(now).toISOString().slice(0, 10),
          installmentsAlreadyPaid: data.installmentsAlreadyPaid,
        }
      : {}),
    ...(importConsumedAt ? { firstInstallmentConsumedAt: importConsumedAt } : {}),
  }

  await enqueueWrite({
    operation: 'insert',
    tableName: 'finance_loans',
    recordId,
    payload: loan as unknown as Record<string, unknown>,
    deferPush: true,
  })

  // 5. Enqueue the rate period INSERT (deferred) — loan processed first.
  const ratePeriod: LoanRatePeriod = {
    userId: data.userId as LoanRatePeriod['userId'],
    loanId: recordId as LoanRatePeriod['loanId'],
    startDate: data.startDate,
    rate: data.initialRate,
    origin: "agreed",
    createdAt: now,
  }
  await enqueueWrite({
    operation: 'insert',
    tableName: 'finance_loan_rate_periods',
    recordId: ratePeriodId,
    payload: ratePeriod as unknown as Record<string, unknown>,
    deferPush: true,
  })

  // 6. Create the loan's linked recurring — monthly, on paymentDay, amount =
  //    the REGULAR installment (the cron writes the prorated first payment via
  //    `firstInstallmentConsumedAt`, then this amount for every later tick).
  //    `activateFromDayKey` defers the first cron tick when startsNextMonth.
  const activateFromDayKey = data.startsNextMonth === true
    ? firstInstallmentDayKey
    : undefined
  const recurringResult = await recurringRepository.create(
    {
      userId: data.userId as Loan['userId'],
      accountId: data.accountId as AccountId,
      categoryId: data.categoryId as CategoryId,
      loanId: recordId as LoanId,
      ...(budgetRuleId ? { budgetRuleId: budgetRuleId as BudgetRuleId } : {}),
      name: data.name,
      amount: regularInstallment,
      kind: 'expense',
      frequency: 'monthly',
      dayOfMonth: data.paymentDay,
      weekendRule: data.weekendRule,
      hour: 0,
      ...(activateFromDayKey ? { activateFromDayKey } : {}),
      isActive: true,
    },
    { deferPush: true },
  )
  const recurringRecordId = recurringResult.id

  // 7. Point the loan's local recurringId at the new recurring.
  await db
    .update(financeLoans)
    .set({ recurringId: recurringRecordId, updatedAt: now })
    .where(eq(financeLoans.convexId, recordId))

  // 8. Push phase 1 as one batch: [budget rule?, loan, rate period, recurring].
  await getSyncEngine()?.push()

  // ── Phase 2 — cross-batch resolution (Strategy 16-A) + follow-up writes ───
  // The loan + recurring have now round-tripped (their durable Convex `_id`s
  // are in sync_id_map). Resolve them so the follow-up writes carry real ids:
  //   • the loan recurringId patch (the server's `finance_loans` UPDATE does
  //     not remap, so the payload must already carry the real id),
  //   • the prorated first-installment transaction (the server's
  //     `finance_transactions` INSERT only remaps accountId/categoryId, so its
  //     loanId/recurringId must be the real ids at push time).
  const resolvedLoanId = ((await resolveFkField('finance_loans', recordId)) ?? recordId) as string
  const resolvedRecurringId = ((await resolveFkField('finance_recurring', recurringRecordId)) ?? recurringRecordId) as string

  // After push #1 the local loan row's convex_id has been rewritten to the real
  // Convex `_id` (SyncEngine write-back), so the follow-up UPDATE must target
  // the row by its resolved id, not the original client UUID.
  const loanRow = await db
    .select()
    .from(financeLoans)
    .where(eq(financeLoans.convexId, resolvedLoanId))
    .get()
  const loanConvexId = loanRow?.convexId ?? resolvedLoanId

  let firstInstallmentConsumedAt: number | undefined
  if (isProratedFirstPayment) {
    // Go through the transaction write path so local triggers fire
    // (balance, monthly summary, and credit-cycle accumulation).
    await transactionRepository.create(
      {
        userId: data.userId as Loan['userId'],
        accountId: accountId as AccountId,
        ...(data.categoryId ? { categoryId: data.categoryId as CategoryId } : {}),
        recurringId: resolvedRecurringId as Loan['recurringId'],
        loanId: resolvedLoanId as LoanId,
        name: data.name,
        amount: firstInstallment,
        kind: 'expense',
        dayKey: firstInstallmentDayKey,
        occurredAt: now,
        source: 'auto',
      },
      { deferPush: true },
    )
    firstInstallmentConsumedAt = now
  }

  await enqueueWrite({
    operation: 'update',
    tableName: 'finance_loans',
    recordId: loanConvexId,
    payload: {
      recurringId: resolvedRecurringId,
      ...(firstInstallmentConsumedAt !== undefined ? { firstInstallmentConsumedAt } : {}),
      updatedAt: now,
    },
    deferPush: true,
  })

  // Keep the local graph self-consistent with the now-resolved ids.
  await db
    .update(financeLoans)
    .set({
      recurringId: resolvedRecurringId,
      ...(firstInstallmentConsumedAt !== undefined ? { firstInstallmentConsumedAt } : {}),
      updatedAt: now,
    })
    .where(eq(financeLoans.convexId, resolvedLoanId))
  await db
    .update(financeRecurring)
    .set({ loanId: resolvedLoanId, updatedAt: now })
    .where(eq(financeRecurring.convexId, resolvedRecurringId))
  if (budgetRuleId) {
    const resolvedBudgetRuleId =
      ((await resolveFkField('finance_budget_rules', budgetRuleId)) ?? budgetRuleId) as string
    await db
      .update(financeRecurring)
      .set({ budgetRuleId: resolvedBudgetRuleId, updatedAt: now })
      .where(eq(financeRecurring.convexId, resolvedRecurringId))
  }

  // 9. Push phase 2 (first-installment transaction + loan recurringId patch).
  await getSyncEngine()?.push()

  const finalLoan: Loan = {
    ...loan,
    recurringId: resolvedRecurringId as Loan['recurringId'],
    ...(firstInstallmentConsumedAt !== undefined ? { firstInstallmentConsumedAt } : {}),
  }

  return { data: finalLoan, queued: true }
}

async function update(
  id: string,
  data: Partial<Omit<Loan, 'createdAt' | 'updatedAt'>>,
): Promise<WriteResult<Loan>> {
  const db = await getDb()
  const now = Date.now()

  const existing = await db
    .select()
    .from(financeLoans)
    .where(eq(financeLoans.convexId, id))
    .get()

  if (!existing) {
    throw new Error(`Loan not found: ${id}`)
  }

  const previous = drizzleRowToLoan(existing)
  const loanConvexId = existing.convexId ?? String(existing.id)

  // ── Engine-affecting guard (legacy `updateLoan`, git 9586728~1:812-819) ──
  // Exactly the legacy condition: only `principal` (locally `originalPrincipal`,
  // the form's "Cantidad prestada" refinance field), `startDate`, `termMonths`,
  // `initialRate`, `paymentDay`, `firstInstallmentOverride`, and `hasProrating`
  // trigger the engine recompute. `rateType` / `mixedFixedMonths` are
  // deliberately NOT in the guard: a metadata-only edit (name / account /
  // category) must never silently recompute the installment (Bug 4 contract).
  const engineAffectingChanged =
    data.originalPrincipal !== undefined ||
    data.startDate !== undefined ||
    data.termMonths !== undefined ||
    data.initialRate !== undefined ||
    data.paymentDay !== undefined ||
    data.firstInstallmentOverride !== undefined ||
    data.hasProrating !== undefined

  const nextStartDate = data.startDate ?? previous.startDate
  const nextTermMonths = data.termMonths ?? previous.termMonths
  const nextPaymentDay = data.paymentDay ?? previous.paymentDay
  const nextWeekendRule = data.weekendRule ?? previous.weekendRule
  const nextInitialRate = data.initialRate ?? previous.initialRate
  const nextRateType = data.rateType ?? previous.rateType
  const nextMixedFixedMonths =
    data.mixedFixedMonths !== undefined ? data.mixedFixedMonths : previous.mixedFixedMonths

  // Tri-state override (legacy): undefined → no change; null → clear the
  // stored override (fall back to the TIN/365 calculation); number → set it.
  const overrideValue = data.firstInstallmentOverride as number | null | undefined
  const overrideTouched = overrideValue !== undefined
  const nextFirstInstallmentOverride =
    overrideValue === null ? undefined : (overrideValue ?? previous.firstInstallmentOverride)

  const nextRemainingPrincipal =
    data.originalPrincipal !== undefined ? data.originalPrincipal : previous.remainingPrincipal

  // ── Engine recompute (only when an engine-affecting field changed) ───────
  // The stored engine outputs are left untouched otherwise, exactly like the
  // legacy guard (9586728~1:865-902).
  let regularInstallment = previous.currentInstallment
  let firstInstallment = previous.firstInstallment
  let firstInstallmentDayKey = previous.firstInstallmentDayKey
  if (engineAffectingChanged) {
    const resolved = resolveFirstInstallment({
      principal: nextRemainingPrincipal,
      annualRate: nextInitialRate,
      termMonths: nextTermMonths,
      startDate: nextStartDate,
      paymentDay: nextPaymentDay,
      weekendRule: nextWeekendRule,
      ...(nextFirstInstallmentOverride !== undefined
        ? { override: nextFirstInstallmentOverride }
        : {}),
      forceProrating:
        data.hasProrating !== undefined
          ? data.hasProrating
          : previous.hasProrating === true,
    })
    regularInstallment = ceilToCents(resolved.regularInstallment)
    firstInstallmentDayKey = resolved.firstInstallmentDayKey
    // Same rule as createLoan / legacy updateLoan: an explicit override is
    // stored as-is, the engine's TIN/365 value is ceiled to 2 decimals.
    firstInstallment =
      nextFirstInstallmentOverride !== undefined
        ? resolved.amount
        : ceilToCents(resolved.amount)
  }

  // ── nextReviewDate recompute for mixed loans (legacy 904-911) ────────────
  let nextReviewDate =
    data.nextReviewDate !== undefined ? data.nextReviewDate : previous.nextReviewDate
  if (engineAffectingChanged) {
    if (nextRateType === 'mixed' && nextMixedFixedMonths !== undefined) {
      nextReviewDate = addMonthsToDayKey(firstInstallmentDayKey, nextMixedFixedMonths)
    } else if (nextRateType !== 'mixed') {
      nextReviewDate = undefined
    }
  }

  const updated: Loan = {
    ...previous,
    ...data,
    ...(data.originalPrincipal !== undefined ? { originalPrincipal: data.originalPrincipal } : {}),
    remainingPrincipal: nextRemainingPrincipal,
    ...(engineAffectingChanged
      ? {
          currentInstallment: regularInstallment,
          firstInstallment,
          firstInstallmentDayKey,
        }
      : {}),
    ...(nextReviewDate ? { nextReviewDate } : { nextReviewDate: undefined }),
    ...(overrideTouched
      ? nextFirstInstallmentOverride !== undefined
        ? { firstInstallmentOverride: nextFirstInstallmentOverride }
        : { firstInstallmentOverride: undefined }
      : {}),
    updatedAt: now,
  }

  await db
    .update(financeLoans)
    .set({
      ...updated,
      ...(nextReviewDate ? { nextReviewDate } : { nextReviewDate: null }),
    } as unknown as typeof financeLoans.$inferInsert)
    .where(eq(financeLoans.convexId, id))

  await enqueueWrite({
    operation: 'update',
    tableName: 'finance_loans',
    recordId: loanConvexId,
    payload: updated as unknown as Record<string, unknown>,
    deferPush: true,
  })

  // ── Reconcile the eagerly-created prorated first-installment transaction ──
  // (legacy 953-1024). Mirrors the `by_recurringId_dayKey` lookup, patching the
  // amount, moving the dayKey, or inserting a replacement via the transaction
  // write path (so local triggers + credit-cycle accumulation fire). Only runs
  // when the engine recomputed AND the loan has a linked recurring — for loans
  // without one (pre-Fix-25 rows) this is skipped gracefully.
  if (engineAffectingChanged && previous.recurringId) {
    const oldDayKey = previous.firstInstallmentDayKey
    const newDayKey = firstInstallmentDayKey
    const newAmount = firstInstallment
    const today = toDayKey(new Date(now))

    const newHasProrating =
      data.hasProrating !== undefined
        ? data.hasProrating
        : previous.hasProrating === true
    const oldHasProrated =
      oldDayKey !== previous.startDate || previous.hasProrating === true
    const newHasProrated =
      newDayKey !== previous.startDate || newHasProrating
    const hasProrated = oldHasProrated || newHasProrated

    const recurringId = previous.recurringId

    if (!hasProrated) {
      // Neither the old nor the new loan has prorating — nothing to reconcile.
    } else if (oldDayKey === newDayKey) {
      const existingTx = await db
        .select()
        .from(financeTransactions)
        .where(and(
          eq(financeTransactions.recurringId, recurringId),
          eq(financeTransactions.dayKey, newDayKey),
        ))
        .get()
      if (existingTx && existingTx.amount !== newAmount) {
        await transactionRepository.update(
          existingTx.convexId ?? String(existingTx.id),
          { amount: newAmount },
          { deferPush: true },
        )
      }
    } else {
      const existingTx = await db
        .select()
        .from(financeTransactions)
        .where(and(
          eq(financeTransactions.recurringId, recurringId),
          eq(financeTransactions.dayKey, oldDayKey),
        ))
        .get()
      if (existingTx) {
        if (oldDayKey >= today) {
          await transactionRepository.update(
            existingTx.convexId ?? String(existingTx.id),
            { dayKey: newDayKey, amount: newAmount },
            { deferPush: true },
          )
        }
      } else if (newDayKey >= today) {
        const recurring = await db
          .select()
          .from(financeRecurring)
          .where(eq(financeRecurring.convexId, recurringId))
          .get()
        if (recurring) {
          await transactionRepository.create(
            {
              userId: previous.userId as Transaction['userId'],
              accountId: recurring.accountId as AccountId,
              ...(recurring.categoryId
                ? { categoryId: recurring.categoryId as CategoryId }
                : {}),
              recurringId: recurringId as Transaction['recurringId'],
              loanId: loanConvexId as LoanId,
              name: previous.name,
              amount: newAmount,
              kind: 'expense',
              dayKey: newDayKey,
              occurredAt: now,
              source: 'auto',
            },
            { deferPush: true },
          )
        }
      }
    }
  }

  // ── Propagate account/category changes to the linked recurring ───────────
  // (legacy 1026-1060). The recurring is the canonical owner of the category.
  if (previous.recurringId) {
    if (data.accountId !== undefined && data.accountId !== previous.accountId) {
      await recurringRepository.update(
        previous.recurringId,
        { accountId: data.accountId },
        { deferPush: true },
      )
    }
    if (data.categoryId !== undefined) {
      const recurring = await db
        .select()
        .from(financeRecurring)
        .where(eq(financeRecurring.convexId, previous.recurringId))
        .get()
      if (recurring && recurring.categoryId !== data.categoryId) {
        await recurringRepository.update(
          previous.recurringId,
          { categoryId: data.categoryId },
          { deferPush: true },
        )
      }
    }

    // ── Propagate weekendRule changes to the linked recurring ───────────────
    // Keep the loan's schedule view and the auto-charging cron in agreement.
    if (data.weekendRule !== undefined && data.weekendRule !== previous.weekendRule) {
      await recurringRepository.update(
        previous.recurringId,
        { weekendRule: data.weekendRule },
        { deferPush: true },
      )
    }

    // ── Patch the recurring's amount + dayOfMonth when the engine recomputed ──
    // (legacy 1066-1073). Metadata-only edits leave the recurring untouched.
    if (engineAffectingChanged) {
      await recurringRepository.update(
        previous.recurringId,
        { amount: regularInstallment, dayOfMonth: nextPaymentDay, weekendRule: nextWeekendRule },
        { deferPush: true },
      )
    }
  }

  // Flush every deferred enqueue from this call in a single push batch
  // (Fix 24/25 batching pattern).
  await getSyncEngine()?.push()

  return { data: updated, queued: true }
}

// Collect every id a child row may use to reference this loan. After the loan
// round-trips, its local convex_id is rewritten to the real Convex `_id`, but
// rows created before that round-trip (notably the seed `origin="agreed"`
// rate period in `create`) still hold the loan's original client UUID in
// their `loanId` column until the first pull corrects them. The durable
// client-UUID → `_id` mapping in `sync_id_map` (Strategy 16-A) lets us recover
// that original UUID, so the cascade matches children regardless of the FK's
// current value (real id, client UUID, or not-yet-pushed local row).
async function resolveLoanIdCandidates(db: any, loanId: string): Promise<string[]> {
  const candidates = [loanId]
  try {
    const mapRow = await db
      .select()
      .from(syncIdMap)
      .where(
        and(
          eq(syncIdMap.tableName, 'finance_loans'),
          eq(syncIdMap.convexId, loanId),
        ),
      )
      .get()
    if (mapRow?.clientUuid && mapRow.clientUuid !== loanId) {
      candidates.push(mapRow.clientUuid)
    }
  } catch {
    // Non-fatal: fall back to the current loan id only (the `by_loanId`
    // equivalent the legacy mutation used).
  }
  return candidates
}

// Full cascade port of the deleted legacy `deleteLoan`
// (git 9586728~1:1086-1140): rate periods, amortization events, and
// notifications are hard-deleted; `finance_transactions.loanId` is nullified
// (the transactions themselves survive as ordinary transactions); the linked
// recurring is deleted; then the loan. Every step goes through the local write
// paths so triggers fire, and every enqueue is deferred so the WHOLE cascade
// lands in one push batch (Fix 24/25/26 pattern) — children deleted before the
// parent so Thread 16's cross-batch FK ordering holds if the batch is
// interrupted. Each optional step (no recurring, no rate periods, no
// amortization events, no notifications, no linked transactions) no-ops
// gracefully.
async function deleteLoan(id: string): Promise<WriteResult<Loan>> {
  const db = await getDb()

  const existing = await db
    .select()
    .from(financeLoans)
    .where(eq(financeLoans.convexId, id))
    .get()

  if (!existing) {
    throw new Error(`Loan not found: ${id}`)
  }

  const previous = drizzleRowToLoan(existing)
  const loanId = existing.convexId ?? String(existing.id)
  const loanIdCandidates = await resolveLoanIdCandidates(db, loanId)

  // 1. Delete every rate period for the loan (legacy `by_loanId`).
  const ratePeriods = await db
    .select()
    .from(financeLoanRatePeriods)
    .where(inArray(financeLoanRatePeriods.loanId, loanIdCandidates))
    .all()
  for (const rp of ratePeriods) {
    await db
      .delete(financeLoanRatePeriods)
      .where(eq(financeLoanRatePeriods.convexId, rp.convexId ?? rp.id))
    await enqueueWrite({
      operation: 'delete',
      tableName: 'finance_loan_rate_periods',
      recordId: rp.convexId ?? rp.id,
      payload: { id: rp.convexId ?? rp.id },
      deferPush: true,
    })
  }

  // 2. Delete every amortization event for the loan (legacy `by_loanId`).
  const amortizationEvents = await db
    .select()
    .from(financeLoanAmortizationEvents)
    .where(inArray(financeLoanAmortizationEvents.loanId, loanIdCandidates))
    .all()
  for (const ae of amortizationEvents) {
    await db
      .delete(financeLoanAmortizationEvents)
      .where(eq(financeLoanAmortizationEvents.convexId, ae.convexId ?? ae.id))
    await enqueueWrite({
      operation: 'delete',
      tableName: 'finance_loan_amortization_events',
      recordId: ae.convexId ?? ae.id,
      payload: { id: ae.convexId ?? ae.id },
      deferPush: true,
    })
  }

  // 3. Delete every notification referencing the loan (legacy
  //    `by_userId_loanId_dayKey`), scoped to the loan's owner.
  const notifications = await db
    .select()
    .from(financeNotifications)
    .where(
      and(
        eq(financeNotifications.userId, previous.userId),
        inArray(financeNotifications.loanId, loanIdCandidates),
      ),
    )
    .all()
  for (const n of notifications) {
    await loanNotificationRepository.delete(n.convexId ?? n.id, { deferPush: true })
  }

  // 4. Nullify `loanId` on related transactions — the transactions themselves
  //    survive as ordinary transactions (legacy nullified, never deleted).
  //    Goes through the transaction write path so local triggers still fire for
  //    an UPDATE (amount/kind/account unchanged → balance and credit-cycle
  //    deltas are zero), never a delete.
  const loanTransactions = await db
    .select()
    .from(financeTransactions)
    .where(inArray(financeTransactions.loanId, loanIdCandidates))
    .all()
  for (const tx of loanTransactions) {
    await transactionRepository.update(
      tx.convexId ?? String(tx.id),
      { loanId: null } as unknown as Partial<Omit<Transaction, 'createdAt' | 'updatedAt'>>,
      { deferPush: true },
    )
  }

  // 5. Delete the linked recurring when the loan has one (legacy
  //    `if (loan.recurringId)`). Graceful no-op when the row is missing
  //    (pre-Fix-25 data whose recurringId points at an unsynced/absent row).
  if (previous.recurringId) {
    const recurring = await db
      .select()
      .from(financeRecurring)
      .where(eq(financeRecurring.convexId, previous.recurringId))
      .get()
    if (recurring) {
      await recurringRepository.deleteRecurring(
        previous.recurringId as RecurringId,
        { deferPush: true },
      )
    }
  }

  // 6. Delete the loan itself (existing behavior), deferred into the same batch.
  await db
    .delete(financeLoans)
    .where(eq(financeLoans.convexId, loanId))

  await enqueueWrite({
    operation: 'delete',
    tableName: 'finance_loans',
    recordId: loanId,
    payload: { id: loanId },
    deferPush: true,
  })

  // 7. Flush the whole cascade in one push batch.
  await getSyncEngine()?.push()

  return { data: previous, queued: true }
}

// ── Rate Periods ─────────────────────────────────────────────────────────

async function listRatePeriods(loanId: string): Promise<LoanRatePeriod[]> {
  const db = await getDb()
  const rows = await db
    .select()
    .from(financeLoanRatePeriods)
    .where(eq(financeLoanRatePeriods.loanId, loanId))
    .orderBy(desc(financeLoanRatePeriods.createdAt))

  return rows.map(drizzleRowToRatePeriod)
}

async function addRatePeriod(
  loanId: string,
  data: { userId: string; startDate: string; rate: number; origin: "agreed" | "review" },
): Promise<WriteResult<LoanRatePeriod>> {
  const db = await getDb()
  const now = Date.now()
  const recordId = generateId()

  // Strategy 16-A: resolve the parent loan FK so a rate period added after the
  // loan round-tripped links to the real Convex `_id` in both the local row
  // and the payload.
  const resolvedLoanId = (await resolveFkField('finance_loans', loanId)) as string;

  await db.insert(financeLoanRatePeriods).values({
    id: recordId,
    convexId: recordId,
    userId: data.userId,
    loanId: resolvedLoanId,
    startDate: data.startDate,
    rate: data.rate,
    origin: data.origin,
    createdAt: now,
  })

  const ratePeriod: LoanRatePeriod = {
    userId: data.userId as LoanRatePeriod['userId'],
    loanId: resolvedLoanId as LoanRatePeriod['loanId'],
    startDate: data.startDate,
    rate: data.rate,
    origin: data.origin,
    createdAt: now,
  }

  await enqueueWrite({
    operation: 'insert',
    tableName: 'finance_loan_rate_periods',
    recordId,
    payload: ratePeriod as unknown as Record<string, unknown>,
  })

  return { data: ratePeriod, queued: true }
}

// ── Rate Review ─────────────────────────────────────────────────────────

// Full lifecycle port of the deleted legacy `applyRateReview`
// (git 9586728~1:1473-1556): inserts the `origin: "review"` rate period,
// recomputes the installment via the same `frenchInstallment` engine
// function, patches the loan's `currentInstallment` / `lastReviewedAt` /
// `nextReviewDate`, patches the linked recurring's `amount` so future cron
// payments use the new installment, and dismisses open `loan_rate_review`
// notifications. Everything lands in one deferred push batch.
async function applyRateReview(
  loanId: string,
  data: {
    userId: string
    reviewDayKey: string
    newRate: number
    newNextReviewDate?: string
  },
): Promise<WriteResult<LoanRatePeriod>> {
  const db = await getDb()
  const now = Date.now()

  const loanRow = await db
    .select()
    .from(financeLoans)
    .where(eq(financeLoans.convexId, loanId))
    .get()

  if (!loanRow) {
    throw new Error(`Loan not found: ${loanId}`)
  }

  const loan = drizzleRowToLoan(loanRow)

  // Legacy validations.
  if (data.reviewDayKey < loan.startDate) {
    throw new Error("La fecha de revisión no puede ser anterior al inicio del préstamo")
  }
  if (!Number.isFinite(data.newRate) || data.newRate < 0) {
    throw new Error("Tipo de interés inválido")
  }
  if (loan.rateType === 'mixed') {
    if (loan.mixedFixedMonths === undefined) {
      throw new Error("Préstamo mixto sin mixedFixedMonths configurado")
    }
    const switchDayKey = addMonthsToDayKey(loan.firstInstallmentDayKey, loan.mixedFixedMonths)
    if (data.reviewDayKey < switchDayKey) {
      throw new Error("Las revisiones solo se aplican a la fase variable del préstamo mixto")
    }
  }

  const newInstallment = ceilToCents(
    frenchInstallment(loan.remainingPrincipal, data.newRate, loan.termMonths),
  )

  // Strategy 16-A: resolve the parent loan FK so the rate period links to the
  // real Convex `_id` in both the local row and the payload.
  const resolvedLoanId = ((await resolveFkField('finance_loans', loanId)) ?? loanId) as string
  const ratePeriodId = generateId()

  await db.insert(financeLoanRatePeriods).values({
    id: ratePeriodId,
    convexId: ratePeriodId,
    userId: data.userId,
    loanId: resolvedLoanId,
    startDate: data.reviewDayKey,
    rate: data.newRate,
    origin: 'review',
    createdAt: now,
  })

  const ratePeriod: LoanRatePeriod = {
    userId: data.userId as LoanRatePeriod['userId'],
    loanId: resolvedLoanId as LoanRatePeriod['loanId'],
    startDate: data.reviewDayKey,
    rate: data.newRate,
    origin: 'review',
    createdAt: now,
  }

  await enqueueWrite({
    operation: 'insert',
    tableName: 'finance_loan_rate_periods',
    recordId: ratePeriodId,
    payload: ratePeriod as unknown as Record<string, unknown>,
    deferPush: true,
  })

  // Patch the loan's installment + review bookkeeping.
  const updatedLoan: Loan = {
    ...loan,
    currentInstallment: newInstallment,
    lastReviewedAt: data.reviewDayKey,
    ...(data.newNextReviewDate !== undefined
      ? { nextReviewDate: data.newNextReviewDate }
      : {}),
    updatedAt: now,
  }
  await db
    .update(financeLoans)
    .set({
      currentInstallment: newInstallment,
      lastReviewedAt: data.reviewDayKey,
      ...(data.newNextReviewDate !== undefined
        ? { nextReviewDate: data.newNextReviewDate }
        : {}),
      updatedAt: now,
    } as unknown as typeof financeLoans.$inferInsert)
    .where(eq(financeLoans.convexId, resolvedLoanId))

  await enqueueWrite({
    operation: 'update',
    tableName: 'finance_loans',
    recordId: resolvedLoanId,
    payload: updatedLoan as unknown as Record<string, unknown>,
    deferPush: true,
  })

  // Patch the linked recurring's amount so future cron ticks use the new
  // installment. Graceful skip for loans without a linked recurring
  // (pre-Fix-25 rows) — the loan + rate period still update.
  if (loan.recurringId) {
    await recurringRepository.update(
      loan.recurringId,
      { amount: newInstallment },
      { deferPush: true },
    )
  }

  // Dismiss open `loan_rate_review` notifications for this loan.
  const openNotifications = await db
    .select()
    .from(financeNotifications)
    .where(and(
      eq(financeNotifications.loanId, resolvedLoanId),
      eq(financeNotifications.userId, data.userId),
    ))
    .all()
  for (const n of openNotifications) {
    if (n.kind === 'loan_rate_review' && !n.dismissedAt) {
      await loanNotificationRepository.dismiss(
        n.convexId ?? n.id,
        { deferPush: true },
      )
    }
  }

  // Flush the whole review in one deferred push batch.
  await getSyncEngine()?.push()

  return { data: ratePeriod, queued: true }
}

// ── Amortization Events ──────────────────────────────────────────────────

async function listAmortizationEvents(loanId: string): Promise<LoanAmortizationEvent[]> {
  const db = await getDb()
  const rows = await db
    .select()
    .from(financeLoanAmortizationEvents)
    .where(eq(financeLoanAmortizationEvents.loanId, loanId))
    .orderBy(desc(financeLoanAmortizationEvents.createdAt))

  return rows.map(drizzleRowToAmortizationEvent)
}

async function createAmortizationEvent(
  data: Omit<LoanAmortizationEvent, 'createdAt'>,
): Promise<WriteResult<LoanAmortizationEvent>> {
  const db = await getDb()
  const now = Date.now()
  const recordId = generateId()

  // Strategy 16-A: resolve the parent loan + transaction FKs so amortization
  // events created after their parents round-tripped link to real Convex ids.
  const [loanId, principalTransactionId, feeTransactionId] = await Promise.all([
    resolveFkField('finance_loans', data.loanId),
    resolveFkField('finance_transactions', data.principalTransactionId),
    resolveFkField('finance_transactions', data.feeTransactionId),
  ])

  await db.insert(financeLoanAmortizationEvents).values({
    id: recordId,
    convexId: recordId,
    userId: data.userId,
    loanId: loanId as string,
    dayKey: data.dayKey,
    amount: data.amount,
    type: data.type,
    strategy: data.strategy,
    fee: data.fee,
    ...(principalTransactionId ? { principalTransactionId } : {}),
    ...(feeTransactionId ? { feeTransactionId } : {}),
    createdAt: now,
  })

  const event: LoanAmortizationEvent = {
    ...data,
    loanId: loanId as LoanAmortizationEvent['loanId'],
    ...(principalTransactionId ? { principalTransactionId } : {}),
    ...(feeTransactionId ? { feeTransactionId } : {}),
    createdAt: now,
  }

  await enqueueWrite({
    operation: 'insert',
    tableName: 'finance_loan_amortization_events',
    recordId,
    payload: event as unknown as Record<string, unknown>,
  })

  return { data: event, queued: true }
}

// ── Month Helpers ─────────────────────────────────────────────────────────

function monthKeyFromDate(date: string | Date): string {
  const d = typeof date === "string" ? new Date(date) : date;
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

function shiftMonth(monthKey: string, delta: number): string {
  const [y, m] = monthKey.split("-").map(Number);
  const totalMonths = (y * 12 + (m - 1)) + delta;
  const resultYear = Math.floor(totalMonths / 12);
  const resultMonth = totalMonths % 12 + 1;
  return `${resultYear}-${String(resultMonth).padStart(2, "0")}`;
}

function monthsInYear(year: number): string[] {
  const months: string[] = [];
  for (let m = 1; m <= 12; m++) {
    months.push(`${year}-${String(m).padStart(2, "0")}`);
  }
  return months;
}

// ── Detail ────────────────────────────────────────────────────────────────

type LoanDetailResult = {
  loan: Loan | null;
  categoryId: string | undefined;
  tranches: { startDate: string; rate: number }[];
  amortizationEvents: LoanAmortizationEvent[];
  interestBreakdown: ReturnType<typeof computeInterestBreakdown> | null;
  currentTranche: { startDate: string; rate: number } | null;
  feeTotal: number;
  totalPaid: number;
  originalPrincipal: number;
  effectiveRemainingPrincipal: number;
  installmentsRemaining: number;
  reconciliationWarnings: { dayKey: string; expected: number; actual: number }[];
  notifications: LoanNotification[];
  balanceAdjustments: import('@/lib/types/finance').LoanBalanceAdjustment[];
};

// Number of installments a loan still owes, computed from the amortization
// schedule with amortization events applied in date order. REDUCIR PLAZO
// events shrink the effective term (via `applyAmortization`); a full payoff
// zeroes it. REDUCIR CUOTA events leave the term alone (the installment gets
// smaller, the count stays). The prorated first cuota is position 1 of
// `termMonths` in the schedule generator, so no +1 is added here.
function computeInstallmentsRemaining(args: {
  loan: Loan;
  tranches: readonly { startDate: string; rate: number }[];
  amortizationEvents: readonly LoanAmortizationEvent[];
  walkerStartingPrincipal: number;
  filteredExpectedLength: number;
}): number {
  const { loan, tranches, amortizationEvents, walkerStartingPrincipal, filteredExpectedLength } =
    args;

  let effPrincipal = walkerStartingPrincipal;
  let effTerm = loan.termMonths;
  const sorted = [...amortizationEvents].sort((a, b) => a.dayKey.localeCompare(b.dayKey));
  for (const ev of sorted) {
    if (ev.type === 'full') {
      effTerm = 0;
      break;
    }
    const rate = findActiveTranche(tranches, ev.dayKey)?.rate ?? loan.initialRate;
    if (ev.strategy === 'reduce_term') {
      const r = applyAmortization({
        principal: effPrincipal,
        annualRate: rate,
        termMonths: Math.max(1, Math.ceil(effTerm)),
        amortizationAmount: ev.amount,
        strategy: 'reduce_term',
      });
      effPrincipal = r.newPrincipal;
      effTerm = r.newTermMonths;
    } else {
      effPrincipal = Math.max(0, effPrincipal - ev.amount);
    }
  }

  const paidCount = loan.isImport ? (loan.installmentsAlreadyPaid ?? 0) : 0;
  return Math.ceil(effTerm - filteredExpectedLength - paidCount);
}

async function getDetail(loanId: string): Promise<LoanDetailResult> {
  const db = await getDb()

  const loanRow = await db
    .select()
    .from(financeLoans)
    .where(eq(financeLoans.convexId, loanId))
    .get()

  if (!loanRow) {
    return {
      loan: null,
      categoryId: undefined,
      tranches: [],
      amortizationEvents: [],
      interestBreakdown: null,
      currentTranche: null,
      feeTotal: 0,
      totalPaid: 0,
      originalPrincipal: 0,
      effectiveRemainingPrincipal: 0,
      installmentsRemaining: 0,
      reconciliationWarnings: [],
      notifications: [],
      balanceAdjustments: [],
    }
  }

  const loan = drizzleRowToLoan(loanRow)

  const [trancheRows, amortRows, notifRows, recurringRow, balanceAdjustments] = await Promise.all([
    db
      .select()
      .from(financeLoanRatePeriods)
      .where(eq(financeLoanRatePeriods.loanId, loanId))
      .all(),
    db
      .select()
      .from(financeLoanAmortizationEvents)
      .where(eq(financeLoanAmortizationEvents.loanId, loanId))
      .all(),
    db
      .select()
      .from(financeNotifications)
      .where(
        and(
          eq(financeNotifications.loanId, loanId),
          eq(financeNotifications.userId, loan.userId),
        ),
      )
      .all(),
    loan.recurringId
      ? db
          .select()
          .from(financeRecurring)
          .where(
            or(
              eq(financeRecurring.convexId, loan.recurringId),
              eq(financeRecurring.loanId, loanId),
            ),
          )
          .get()
      : db
          .select()
          .from(financeRecurring)
          .where(eq(financeRecurring.loanId, loanId))
          .get(),
    loanBalanceAdjustmentRepository.listForLoan(loanId as LoanId),
  ])

  const tranches = trancheRows
    .map((t) => ({ startDate: t.startDate, rate: t.rate }))
    .sort((a, b) => a.startDate.localeCompare(b.startDate))

  const amortizationEvents = amortRows
    .map((a) => ({
      userId: a.userId as LoanAmortizationEvent['userId'],
      loanId: a.loanId as LoanAmortizationEvent['loanId'],
      dayKey: a.dayKey,
      amount: a.amount,
      type: a.type as LoanAmortizationEvent['type'],
      strategy: a.strategy as LoanAmortizationEvent['strategy'],
      fee: a.fee as LoanAmortizationEvent['fee'],
      createdAt: a.createdAt,
    }))
    .sort((a, b) => a.dayKey.localeCompare(b.dayKey))

  const today = new Date().toISOString().slice(0, 10)

  const originalPrincipal =
    loan.originalPrincipal !== undefined
      ? loan.originalPrincipal
      : Math.max(loan.remainingPrincipal, 0)

  const expectedPayments = expectedPaymentsUpToNow({
    firstInstallmentDayKey: loan.firstInstallmentDayKey,
    startDate: loan.startDate,
    paymentDay: loan.paymentDay,
    termMonths: loan.termMonths,
    firstInstallment: loan.firstInstallment,
    currentInstallment: loan.currentInstallment,
    weekendRule: loan.weekendRule,
    today,
  })

  const filteredExpected = loan.isImport && loan.importedAsOfDayKey
    ? expectedPayments.filter((p) => p.dayKey > loan.importedAsOfDayKey!)
    : expectedPayments

  const walkerStartingPrincipal = loan.isImport
    ? loan.remainingPrincipal
    : originalPrincipal

  const interestBreakdown = computeInterestBreakdown({
    loan: {
      id: loanId,
      principal: walkerStartingPrincipal,
      startDate: loan.startDate,
      paymentDay: loan.paymentDay,
      termMonths: loan.termMonths,
      firstInstallmentDayKey: loan.firstInstallmentDayKey,
    },
    tranches,
    amortizationEvents: amortizationEvents.map((a) => ({
      dayKey: a.dayKey,
      amount: a.amount,
      type: a.type,
    })),
    executedPayments: filteredExpected,
  })

  const latestBalanceAdjustment = balanceAdjustments[0]
  const adjustedInterestBreakdown = latestBalanceAdjustment
    ? computeInterestBreakdown({
        loan: {
          id: loanId,
          principal: latestBalanceAdjustment.bankBalance,
          startDate: latestBalanceAdjustment.dayKey,
          paymentDay: loan.paymentDay,
          termMonths: loan.termMonths,
          // Treat the adjustment as the new opening balance. This prevents
          // the first payment after reconciliation from being treated as a
          // second prorated installment.
          firstInstallmentDayKey: latestBalanceAdjustment.dayKey,
        },
        startingPrincipal: latestBalanceAdjustment.bankBalance,
        tranches,
        amortizationEvents: [],
        executedPayments: filteredExpected.filter(
          (payment) => payment.dayKey > latestBalanceAdjustment.dayKey,
        ),
      })
    : null

  const feeTotal = amortizationEvents.reduce((sum, a) => {
    if (a.fee && typeof a.fee === 'object' && 'value' in a.fee) {
      return sum + (typeof a.fee.value === 'number' ? a.fee.value : 0)
    }
    return sum
  }, 0)

  const totalPaid =
    interestBreakdown.totalPrincipal + interestBreakdown.totalInterest + feeTotal

  const progress =
    loan.isImport && originalPrincipal > 0
      ? Math.min(1, Math.max(0, 1 - loan.remainingPrincipal / originalPrincipal))
      : originalPrincipal > 0
        ? Math.min(1, totalPaid / originalPrincipal)
        : 0

  const installmentsRemaining = Math.max(
    0,
    computeInstallmentsRemaining({
      loan,
      tranches,
      amortizationEvents,
      walkerStartingPrincipal,
      filteredExpectedLength: filteredExpected.length,
    }),
  )

  const currentTranche = findActiveTranche(tranches, today)

  return {
    loan,
    // Categories are owned by the linked recurring row on the server. Keep
    // the local loan field as a fallback for rows created before that link
    // existed, but prefer the recurring relationship on reload.
    categoryId: recurringRow?.categoryId ?? loan.categoryId,
    tranches,
    amortizationEvents,
    interestBreakdown: {
      byYear: interestBreakdown.byYear,
      totalInterest: interestBreakdown.totalInterest,
      totalPrincipal: interestBreakdown.totalPrincipal,
      remainingPrincipal: interestBreakdown.remainingPrincipal,
    },
    currentTranche: currentTranche ?? null,
    feeTotal,
    totalPaid,
    originalPrincipal,
     effectiveRemainingPrincipal:
       adjustedInterestBreakdown?.remainingPrincipal ?? interestBreakdown.remainingPrincipal,
    installmentsRemaining,
    reconciliationWarnings: [],
    notifications: notifRows.map((r) => ({
      id: r.id as LoanNotification['id'],
      userId: r.userId as LoanNotification['userId'],
      kind: r.kind as LoanNotification['kind'],
      loanId: r.loanId as LoanNotification['loanId'],
      dayKey: r.dayKey,
      createdAt: r.createdAt,
      ...(r.readAt != null ? { readAt: r.readAt } : {}),
      ...(r.dismissedAt != null ? { dismissedAt: r.dismissedAt } : {}),
    })),
    balanceAdjustments,
  }
}

// ── Status List ──────────────────────────────────────────────────────────

export type LoanStatusRow = {
  loanId: string;
  userId: string;
  accountId: string;
  recurringId: string | undefined;
  name: string;
  rateType: 'fixed' | 'variable' | 'mixed';
  initialRate: number;
  termMonths: number;
  startDate: string;
  paymentDay: number;
  firstInstallment: number;
  firstInstallmentDayKey: string;
  currentInstallment: number;
  remainingPrincipal: number;
  totalPaid: number;
  progress: number;
  originalPrincipal: number;
  categoryId: string | undefined;
  firstInstallmentOverride: number | undefined;
  nextReviewDate: string | undefined;
  lastReviewedAt: string | undefined;
  completedAt: number | undefined;
}

async function getStatusList(userId: string): Promise<LoanStatusRow[]> {
  const db = await getDb()
  const sharedIds = await getVisibleAccountIds(userId)
  const [rows, recurringRows] = await Promise.all([
    db
      .select()
      .from(financeLoans)
      .where(
        sharedIds.length > 0
          ? or(eq(financeLoans.userId, userId), inArray(financeLoans.accountId, sharedIds))
          : eq(financeLoans.userId, userId),
      )
      .orderBy(desc(financeLoans.createdAt)),
    db
      .select()
      .from(financeRecurring)
      .where(
        sharedIds.length > 0
          ? or(eq(financeRecurring.userId, userId), inArray(financeRecurring.accountId, sharedIds))
          : eq(financeRecurring.userId, userId),
      ),
  ])

  const recurringById = new Map(recurringRows.map((r) => [r.convexId ?? String(r.id), r]))

  // Batch-load amortization events so "total paid" can fold in principal-only
  // amortizations + fees, mirroring the loan detail view (otherwise a
  // REDUCIR PLAZO payment would be invisible in the list's "Pagado" column).
  const loanIds = rows.map((r) => r.convexId ?? String(r.id))
  const amortEvents = loanIds.length > 0
    ? await db
        .select()
        .from(financeLoanAmortizationEvents)
        .where(inArray(financeLoanAmortizationEvents.loanId, loanIds))
        .all()
    : []
  const amortByLoan = new Map<string, NonNullable<typeof amortEvents>>()
  for (const ev of amortEvents) {
    const list = amortByLoan.get(ev.loanId) ?? []
    list.push(ev)
    amortByLoan.set(ev.loanId, list)
  }

  const results: LoanStatusRow[] = []

  for (const row of rows) {
    const loan = drizzleRowToLoan(row)
    const today = new Date().toISOString().slice(0, 10)

    const originalPrincipal =
      loan.originalPrincipal !== undefined
        ? loan.originalPrincipal
        : Math.max(loan.remainingPrincipal, 0)

    const expectedPayments = expectedPaymentsUpToNow({
      firstInstallmentDayKey: loan.firstInstallmentDayKey,
      startDate: loan.startDate,
      paymentDay: loan.paymentDay,
      termMonths: loan.termMonths,
    firstInstallment: loan.firstInstallment,
    currentInstallment: loan.currentInstallment,
    weekendRule: loan.weekendRule,
    today,
  })

    const filteredExpected = loan.isImport && loan.importedAsOfDayKey
      ? expectedPayments.filter((p) => p.dayKey > loan.importedAsOfDayKey!)
      : expectedPayments

    // "Total pagado" = scheduled cuotas paid + principal-only amortizations +
    // fees (same semantics as the loan detail view). For a 0% TAE loan this
    // equals the amortized capital; with interest it adds the interest paid.
    const loanAmortEvents = amortByLoan.get(row.convexId ?? String(row.id)) ?? []
    const amortPrincipal = loanAmortEvents.reduce((s, a) => s + a.amount, 0)
    const feeTotal = loanAmortEvents.reduce((s, a) => {
      if (a.fee && typeof a.fee === 'object' && 'value' in a.fee) {
        return s + (typeof a.fee.value === 'number' ? a.fee.value : 0)
      }
      return s
    }, 0)
    const totalPaid =
      filteredExpected.reduce((s, p) => s + p.amount, 0) + amortPrincipal + feeTotal

    const progress =
      loan.isImport && originalPrincipal > 0
        ? Math.min(1, Math.max(0, 1 - loan.remainingPrincipal / originalPrincipal))
        : originalPrincipal > 0
          ? Math.min(1, totalPaid / originalPrincipal)
          : 0

    const recurringRow = loan.recurringId ? recurringById.get(loan.recurringId) : undefined
    const categoryId = recurringRow?.categoryId ?? undefined

    results.push({
      loanId: row.convexId ?? String(row.id),
      userId: row.userId,
      accountId: row.accountId ?? '',
      recurringId: loan.recurringId,
      name: row.name,
      rateType: row.rateType as Loan['rateType'],
      initialRate: row.initialRate,
      termMonths: row.termMonths,
      startDate: row.startDate,
      paymentDay: row.paymentDay,
      firstInstallment: row.firstInstallment,
      firstInstallmentDayKey: row.firstInstallmentDayKey,
      currentInstallment: row.currentInstallment,
      remainingPrincipal: loan.remainingPrincipal,
      totalPaid,
      progress,
      originalPrincipal,
      categoryId,
      firstInstallmentOverride: row.firstInstallmentOverride ?? undefined,
      nextReviewDate: row.nextReviewDate ?? undefined,
      lastReviewedAt: row.lastReviewedAt ?? undefined,
      completedAt: row.completedAt ?? undefined,
    })
  }

  return results
}

// ── Effective balances (walker-derived, for portfolio / debt views) ──────
// The stored `finance_loans.remaining_principal` is a seeding anchor that is
// NOT decremented by recurring installments, so long-running loans display a
// frozen "full principal" debt. These helpers derive the true outstanding
// balance through the same amortization walker the detail view uses, so the
// dashboard debt total and per-loan cards agree with `LoanDetail`.

export type LoanEffectiveBalance = {
  loanId: string
  originalPrincipal: number
  totalPaid: number
  remainingPrincipal: number
  percentPaid: number
}

function computeLoanEffectiveBalance(args: {
  loan: Loan
  loanId: string
  tranches: readonly { startDate: string; rate: number }[]
  amortizationEvents: readonly LoanAmortizationEvent[]
  balanceAdjustments: readonly LoanBalanceAdjustment[]
}): Omit<LoanEffectiveBalance, 'loanId'> {
  const { loan, loanId, tranches, amortizationEvents, balanceAdjustments } = args
  const today = new Date().toISOString().slice(0, 10)

  const originalPrincipal =
    loan.originalPrincipal !== undefined
      ? loan.originalPrincipal
      : Math.max(loan.remainingPrincipal, 0)

  const expectedPayments = expectedPaymentsUpToNow({
    firstInstallmentDayKey: loan.firstInstallmentDayKey,
    startDate: loan.startDate,
    paymentDay: loan.paymentDay,
    termMonths: loan.termMonths,
    firstInstallment: loan.firstInstallment,
    currentInstallment: loan.currentInstallment,
    weekendRule: loan.weekendRule,
    today,
  })

  const filteredExpected =
    loan.isImport && loan.importedAsOfDayKey
      ? expectedPayments.filter((p) => p.dayKey > loan.importedAsOfDayKey!)
      : expectedPayments

  const walkerStartingPrincipal = loan.isImport ? loan.remainingPrincipal : originalPrincipal

  const interestBreakdown = computeInterestBreakdown({
    loan: {
      id: loanId,
      principal: walkerStartingPrincipal,
      startDate: loan.startDate,
      paymentDay: loan.paymentDay,
      termMonths: loan.termMonths,
      firstInstallmentDayKey: loan.firstInstallmentDayKey,
    },
    tranches,
    amortizationEvents: amortizationEvents.map((a) => ({
      dayKey: a.dayKey,
      amount: a.amount,
      type: a.type as 'partial' | 'full',
    })),
    executedPayments: filteredExpected,
  })

  const latestBalanceAdjustment = balanceAdjustments[0]
  const adjustedInterestBreakdown = latestBalanceAdjustment
    ? computeInterestBreakdown({
        loan: {
          id: loanId,
          principal: latestBalanceAdjustment.bankBalance,
          startDate: latestBalanceAdjustment.dayKey,
          paymentDay: loan.paymentDay,
          termMonths: loan.termMonths,
          firstInstallmentDayKey: latestBalanceAdjustment.dayKey,
        },
        startingPrincipal: latestBalanceAdjustment.bankBalance,
        tranches,
        amortizationEvents: [],
        executedPayments: filteredExpected.filter(
          (payment) => payment.dayKey > latestBalanceAdjustment.dayKey,
        ),
      })
    : null

  const feeTotal = amortizationEvents.reduce((sum, a) => {
    if (a.fee && typeof a.fee === 'object' && 'value' in a.fee) {
      return sum + (typeof a.fee.value === 'number' ? a.fee.value : 0)
    }
    return sum
  }, 0)

  const totalPaid =
    interestBreakdown.totalPrincipal + interestBreakdown.totalInterest + feeTotal

  const remainingPrincipal =
    adjustedInterestBreakdown?.remainingPrincipal ?? interestBreakdown.remainingPrincipal

  const percentPaid =
    loan.isImport && originalPrincipal > 0
      ? Math.min(1, Math.max(0, 1 - loan.remainingPrincipal / originalPrincipal))
      : originalPrincipal > 0
        ? Math.min(1, totalPaid / originalPrincipal)
        : 0

  return { originalPrincipal, totalPaid, remainingPrincipal, percentPaid }
}

async function getListEffectiveBalances(
  userId: string,
): Promise<Map<string, LoanEffectiveBalance>> {
  const db = await getDb()
  const sharedIds = await getVisibleAccountIds(userId)
  const rows = await db
    .select()
    .from(financeLoans)
    .where(
      sharedIds.length > 0
        ? or(eq(financeLoans.userId, userId), inArray(financeLoans.accountId, sharedIds))
        : eq(financeLoans.userId, userId),
    )
    .all()

  const result = new Map<string, LoanEffectiveBalance>()
  const loanIds = rows.map((r) => r.convexId ?? String(r.id))
  if (loanIds.length === 0) return result

  const [trancheRows, amortRows, adjRows] = await Promise.all([
    db
      .select()
      .from(financeLoanRatePeriods)
      .where(inArray(financeLoanRatePeriods.loanId, loanIds))
      .all(),
    db
      .select()
      .from(financeLoanAmortizationEvents)
      .where(inArray(financeLoanAmortizationEvents.loanId, loanIds))
      .all(),
    db
      .select()
      .from(financeLoanBalanceAdjustments)
      .where(inArray(financeLoanBalanceAdjustments.loanId, loanIds))
      .orderBy(desc(financeLoanBalanceAdjustments.dayKey), desc(financeLoanBalanceAdjustments.createdAt))
      .all(),
  ])

  const groupByLoanId = <T>(items: T[], key: (item: T) => string): Map<string, T[]> => {
    const map = new Map<string, T[]>()
    for (const item of items) {
      const list = map.get(key(item)) ?? []
      list.push(item)
      map.set(key(item), list)
    }
    return map
  }

  const tranchesByLoan = groupByLoanId(trancheRows, (t) => t.loanId)
  const amortByLoan = groupByLoanId(amortRows, (a) => a.loanId)
  const adjByLoan = groupByLoanId(adjRows, (a) => a.loanId)

  for (const row of rows) {
    const loan = drizzleRowToLoan(row)
    const loanId = row.convexId ?? String(row.id)
    const tranches = (tranchesByLoan.get(loanId) ?? [])
      .map((t) => ({ startDate: t.startDate, rate: t.rate }))
      .sort((a, b) => a.startDate.localeCompare(b.startDate))
    const amortizationEvents = (amortByLoan.get(loanId) ?? []).map(drizzleRowToAmortizationEvent)
    const balanceAdjustments: LoanBalanceAdjustment[] = (adjByLoan.get(loanId) ?? []).map((a) => ({
      id: a.id as LoanBalanceAdjustment['id'],
      userId: a.userId as LoanBalanceAdjustment['userId'],
      loanId: a.loanId as LoanBalanceAdjustment['loanId'],
      dayKey: a.dayKey,
      bankBalance: a.bankBalance,
      ...(a.reason ? { reason: a.reason } : {}),
      createdAt: a.createdAt,
      updatedAt: a.updatedAt,
    }))

    const balance = computeLoanEffectiveBalance({
      loan,
      loanId,
      tranches,
      amortizationEvents,
      balanceAdjustments,
    })
    result.set(loanId, { loanId, ...balance })
  }

  return result
}

// ── Year Projection ──────────────────────────────────────────────────────

type YearProjectionResult = {
  byMonth: Record<string, number>;
  yearTotal: number;
};

async function getYearProjection(userId: string, year: number): Promise<YearProjectionResult> {
  const db = await getDb()
  const sharedIds = await getVisibleAccountIds(userId)
  const rows = await db
    .select()
    .from(financeLoans)
    .where(
      sharedIds.length > 0
        ? or(eq(financeLoans.userId, userId), inArray(financeLoans.accountId, sharedIds))
        : eq(financeLoans.userId, userId),
    )
    .all()

  const months = monthsInYear(year)
  const byMonth: Record<string, number> = Object.fromEntries(months.map((m) => [m, 0]))
  let yearTotal = 0

  for (const row of rows) {
    const loan = drizzleRowToLoan(row)
    if (!Number.isFinite(loan.termMonths) || loan.termMonths <= 0) continue

    const trancheRows = await db
      .select()
      .from(financeLoanRatePeriods)
      .where(eq(financeLoanRatePeriods.loanId, row.convexId ?? String(row.id)))
      .all()

    const sortedTranches = trancheRows
      .map((t) => ({ startDate: t.startDate, rate: t.rate }))
      .sort((a, b) => a.startDate.localeCompare(b.startDate))

    const startMonth = monthKeyFromDate(loan.startDate)
    const effectiveStartMonth =
      loan.isImport && loan.importedAsOfDayKey
        ? monthKeyFromDate(loan.importedAsOfDayKey)
        : startMonth
    const endMonthExclusive = shiftMonth(startMonth, loan.termMonths)

    for (const monthKey of months) {
      if (monthKey < effectiveStartMonth || monthKey >= endMonthExclusive) continue

      const [yStr, mStr] = monthKey.split("-")
      const y = Number(yStr)
      const m = Number(mStr)
      const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate()
      const paymentDayResolved =
        loan.paymentDay === 0
          ? lastDay
          : Math.min(loan.paymentDay, lastDay)
      const paymentDayKey = `${monthKey}-${String(paymentDayResolved).padStart(2, "0")}`

      const effectiveDayKey =
        paymentDayKey < loan.startDate ? loan.startDate : paymentDayKey
      const tranche = findActiveTranche(sortedTranches, effectiveDayKey)
      if (!tranche) continue

      const installment = ceilToCents(
        frenchInstallment(loan.remainingPrincipal, tranche.rate, loan.termMonths),
      )
      if (!Number.isFinite(installment) || installment <= 0) continue

      byMonth[monthKey] = (byMonth[monthKey] ?? 0) + installment
      yearTotal += installment
    }
  }

  return { byMonth, yearTotal }
}

export const loanRepository = {
  list,
  getById,
  create,
  update,
  deleteLoan,
  listRatePeriods,
  addRatePeriod,
  applyRateReview,
  listAmortizationEvents,
  createAmortizationEvent,
  getDetail,
  getStatusList,
  getYearProjection,
  listEffectiveBalances: getListEffectiveBalances,
}
