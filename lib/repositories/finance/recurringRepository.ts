import { eq, and, desc, gte, lte, lt, ne, isNotNull, inArray, or } from 'drizzle-orm'
import { getDb } from '@/lib/db/driver'
import { financeRecurring, financeTransactions, financeAccounts, financeGoals } from '@/lib/db/schema'
import { getVisibleAccountIds } from './grantRepository'
import { toDayKey, nextBusinessDay, previousBusinessDay } from '@/shared/utils/dateUtils'
import type { Recurring } from '@/lib/types/finance'
import type { RecurringId } from '@/lib/types/branded'
import type { WriteResult } from '@/lib/repositories/types'
import { generateId } from '@/lib/sync/idGenerator'
import { enqueueWrite } from '@/lib/sync/queue'
import { resolveFkField } from '@/lib/sync/syncIdMap'
import {
  resolveOrCreateBudgetRule,
  recomputeCategoryRuleAmount,
} from '@/lib/repositories/finance/budgetRuleLinking'
import { goalRepository } from '@/lib/repositories/finance/goalRepository'
import { expectedOccurrencesInMonth, enumerateMonths, monthDayKeyRange } from './budgetEngine'
import { validateRecurringSplit } from '@/lib/finance/installmentGroups'

function drizzleRowToRecurring(row: typeof financeRecurring.$inferSelect): Recurring & { id: string } {
  return {
    id: row.convexId ?? String(row.id),
    userId: row.userId as Recurring['userId'],
    accountId: row.accountId as Recurring['accountId'],
    categoryId: row.categoryId as Recurring['categoryId'],
    name: row.name,
    amount: row.amount,
    kind: row.kind as Recurring['kind'],
    frequency: row.frequency as Recurring['frequency'],
    dayOfMonth: row.dayOfMonth,
    dayOfWeek: row.dayOfWeek ?? undefined,
    daysOfMonth: (row.daysOfMonth ?? undefined) as number[] | undefined,
    interval: row.interval ?? undefined,
    monthOfYear: row.monthOfYear ?? undefined,
    weekendRule: (row.weekendRule as Recurring['weekendRule']) ?? undefined,
    hour: row.hour,
    activateFromDayKey: row.activateFromDayKey ?? undefined,
    isActive: row.isActive,
    cycleStatus: row.cycleStatus as Recurring['cycleStatus'],
    cycleStartDayKey: row.cycleStartDayKey ?? undefined,
    cycleEndDayKey: row.cycleEndDayKey ?? undefined,
    closingTime: row.closingTime ?? undefined,
    timezone: row.timezone ?? undefined,
    cycleLocale: row.cycleLocale as Recurring['cycleLocale'],
    creditAccountId: row.creditAccountId as Recurring['creditAccountId'],
    loanId: row.loanId as Recurring['loanId'],
    budgetRuleId: row.budgetRuleId as Recurring['budgetRuleId'],
    parentRecurringId: (row.parentRecurringId ?? undefined) as Recurring['parentRecurringId'],
    installmentPercent: row.installmentPercent ?? undefined,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

async function list(userId: string): Promise<Array<Recurring & { id: string }>> {
  const db = await getDb()
  const sharedIds = await getVisibleAccountIds(userId)

  const condition = sharedIds.length > 0
    ? or(eq(financeRecurring.userId, userId), inArray(financeRecurring.accountId, sharedIds))
    : eq(financeRecurring.userId, userId)

  const rows = await db
    .select()
    .from(financeRecurring)
    .where(and(condition, ne(financeRecurring.kind, 'billing_cycle')))
    .orderBy(desc(financeRecurring.createdAt))

  return rows.map(drizzleRowToRecurring)
}

async function getById(id: RecurringId): Promise<Recurring | null> {
  const db = await getDb()
  const row = await db
    .select()
    .from(financeRecurring)
    .where(eq(financeRecurring.convexId, id))
    .get()

  return row ? drizzleRowToRecurring(row) : null
}

async function create(
  data: Omit<Recurring, 'createdAt' | 'updatedAt'>,
  opts?: { deferPush?: boolean },
): Promise<WriteResult<Recurring> & { id: string }> {
  const db = await getDb()
  const now = Date.now()
  const recordId = generateId()

  if (data.parentRecurringId) {
    const parent = await db.select().from(financeRecurring)
      .where(eq(financeRecurring.convexId, data.parentRecurringId)).get()
    const siblings = await db.select().from(financeRecurring)
      .where(eq(financeRecurring.parentRecurringId, data.parentRecurringId)).all()
    if (!parent) throw new Error('parent_not_found')
    validateRecurringSplit(drizzleRowToRecurring(parent), [
      ...siblings.map(drizzleRowToRecurring),
      { ...data, id: recordId, createdAt: now, updatedAt: now } as Recurring & { id: string },
    ])
  }

  // Strategy 15-B — restore the legacy auto-budget-rule link lost in migration.
  // Legacy `createRecurring` (`824182a~1:335-370`) resolved `user.activeBudgetId`,
  // derived the pillar from kind, and linked/created a fixed rule for the
  // category, then inserted the recurring with `budgetRuleId` set. When the
  // caller already supplies a `budgetRuleId` (e.g. a loan's linked recurring or
  // a pre-linked rule) it is used as-is and no budget lookup happens.
  let budgetRuleId = data.budgetRuleId
  if (!budgetRuleId) {
    const link = await resolveOrCreateBudgetRule(
      data.userId,
      {
        categoryId: data.categoryId,
        pillar: data.kind === 'income' ? 'income' : 'expense',
        amount: data.amount,
        frequency: data.frequency,
        ...(data.monthOfYear !== undefined ? { monthOfYear: data.monthOfYear } : {}),
      },
      { deferPush: opts?.deferPush },
    )
    budgetRuleId = link?.ruleId as Recurring['budgetRuleId']
  }

  // Strategy 16-A: resolve parent FKs (account/category/loan/budget rule /
  // credit account) through sync_id_map at enqueue time. When a parent has
  // already round-tripped, the durable Convex `_id` is used in both the local
  // row and the enqueued payload, so a cross-batch recurring links correctly.
  // While a parent is still unsynced (same session), the client UUID is kept
  // and the per-batch insertIdMap resolves it server-side.
  const [accountId, categoryId, loanId, resolvedBudgetRuleId, creditAccountId, parentRecurringId] = await Promise.all([
    resolveFkField('finance_accounts', data.accountId),
    resolveFkField('finance_categories', data.categoryId),
    resolveFkField('finance_loans', data.loanId),
    resolveFkField('finance_budget_rules', budgetRuleId),
    resolveFkField('finance_accounts', data.creditAccountId),
    resolveFkField('finance_recurring', data.parentRecurringId),
  ])

  await db.insert(financeRecurring).values({
    userId: data.userId,
    accountId: accountId as string,
    categoryId: categoryId as string,
    name: data.name,
    amount: data.amount,
    kind: data.kind,
    frequency: data.frequency,
    dayOfMonth: data.dayOfMonth,
    dayOfWeek: data.dayOfWeek ?? null,
    daysOfMonth: data.daysOfMonth ?? null,
    interval: data.interval ?? null,
    monthOfYear: data.monthOfYear ?? null,
    weekendRule: (data.weekendRule as string | null) ?? null,
    hour: data.hour,
    activateFromDayKey: data.activateFromDayKey ?? null,
    isActive: data.isActive,
    cycleStatus: data.cycleStatus ?? null,
    cycleStartDayKey: data.cycleStartDayKey ?? null,
    cycleEndDayKey: data.cycleEndDayKey ?? null,
    closingTime: data.closingTime ?? null,
    timezone: data.timezone ?? null,
    cycleLocale: data.cycleLocale ?? null,
    creditAccountId: (creditAccountId ?? null) as string | null,
    loanId: (loanId ?? null) as string | null,
    budgetRuleId: (resolvedBudgetRuleId ?? null) as string | null,
    parentRecurringId: (parentRecurringId ?? null) as string | null,
    installmentPercent: data.installmentPercent ?? null,
    convexId: recordId,
    createdAt: now,
    updatedAt: now,
  })

  const recurring: Recurring = {
    ...data,
    accountId: accountId as Recurring['accountId'],
    categoryId: categoryId as Recurring['categoryId'],
    loanId: (loanId ?? undefined) as Recurring['loanId'],
    budgetRuleId: (resolvedBudgetRuleId ?? undefined) as Recurring['budgetRuleId'],
    creditAccountId: (creditAccountId ?? undefined) as Recurring['creditAccountId'],
    parentRecurringId: (parentRecurringId ?? undefined) as Recurring['parentRecurringId'],
    createdAt: now,
    updatedAt: now,
  }

  await enqueueWrite({
    operation: 'insert',
    tableName: 'finance_recurring',
    recordId,
    payload: {
      ...recurring,
      parentRecurringId: parentRecurringId ?? undefined,
    } as unknown as Record<string, unknown>,
    ...(opts?.deferPush ? { deferPush: true } : {}),
  })

  // Reconcile the linked budget rule to the category's scheduled monthly
  // recurrings now that this recurring is in the local DB. Fixes the
  // multi-recurring under-plan bug (a category with two+ loans kept only the
  // last loan's amount on the rule).
  if (data.categoryId) {
    await recomputeCategoryRuleAmount(
      data.userId,
      data.categoryId,
      data.kind === 'income' ? 'income' : 'expense',
      { deferPush: opts?.deferPush },
    )
  }

  return { data: recurring, id: recordId, queued: true }
}

async function update(
  id: RecurringId,
  patch: Partial<Omit<Recurring, 'createdAt' | 'updatedAt'>>,
  opts?: { deferPush?: boolean },
): Promise<WriteResult<Recurring>> {
  const db = await getDb()
  const now = Date.now()

  const existing = await db
    .select()
    .from(financeRecurring)
    .where(eq(financeRecurring.convexId, id))
    .get()

  if (!existing) {
    throw new Error(`Recurring not found: ${id}`)
  }

  const previous = drizzleRowToRecurring(existing)

  const candidate = { ...previous, ...patch, updatedAt: now }
  if (candidate.parentRecurringId || previous.parentRecurringId) {
    const parentId = candidate.parentRecurringId ?? previous.parentRecurringId
    const parentRow = await db.select().from(financeRecurring)
      .where(eq(financeRecurring.convexId, parentId!)).get()
    const children = await db.select().from(financeRecurring)
      .where(eq(financeRecurring.parentRecurringId, parentId!)).all()
    if (!parentRow) throw new Error('parent_not_found')
    const parent = String(parentRow.convexId) === String(id) ? candidate : drizzleRowToRecurring(parentRow)
    const nextChildren = children
      .filter((row) => row.convexId !== id)
      .map(drizzleRowToRecurring)
    if (String(id) !== String(parentId)) nextChildren.push(candidate as Recurring & { id: string })
    validateRecurringSplit(parent, nextChildren)
  } else {
    const children = await db.select().from(financeRecurring)
      .where(eq(financeRecurring.parentRecurringId, id)).all()
    if (children.length > 0) {
      validateRecurringSplit(candidate as Recurring & { id: string }, children.map(drizzleRowToRecurring))
    }
  }

  await db
    .update(financeRecurring)
    .set({
      ...patch,
      userId: patch.userId ?? existing.userId,
      accountId: patch.accountId ?? existing.accountId,
      categoryId: patch.categoryId ?? existing.categoryId,
      name: patch.name ?? existing.name,
      amount: patch.amount ?? existing.amount,
      kind: patch.kind ?? existing.kind,
      frequency: patch.frequency ?? existing.frequency,
      dayOfMonth: patch.dayOfMonth ?? existing.dayOfMonth,
      dayOfWeek: patch.dayOfWeek ?? existing.dayOfWeek,
      daysOfMonth: patch.daysOfMonth ?? existing.daysOfMonth,
      interval: patch.interval ?? existing.interval,
      monthOfYear: patch.monthOfYear ?? existing.monthOfYear,
      hour: patch.hour ?? existing.hour,
      activateFromDayKey: patch.activateFromDayKey ?? existing.activateFromDayKey,
      isActive: patch.isActive ?? existing.isActive,
      cycleStatus: patch.cycleStatus ?? existing.cycleStatus,
      cycleStartDayKey: patch.cycleStartDayKey ?? existing.cycleStartDayKey,
      cycleEndDayKey: patch.cycleEndDayKey ?? existing.cycleEndDayKey,
      closingTime: patch.closingTime ?? existing.closingTime,
      timezone: patch.timezone ?? existing.timezone,
      cycleLocale: patch.cycleLocale ?? existing.cycleLocale,
      creditAccountId: patch.creditAccountId ?? existing.creditAccountId,
      loanId: patch.loanId ?? existing.loanId,
      budgetRuleId: patch.budgetRuleId ?? existing.budgetRuleId,
      parentRecurringId: patch.parentRecurringId ?? existing.parentRecurringId,
      installmentPercent: patch.installmentPercent ?? existing.installmentPercent,
      updatedAt: now,
    })
    .where(eq(financeRecurring.convexId, id))

  const updated: Recurring = candidate

  // Strategy 16-A: resolve the FK-bearing payload fields so an update enqueued
  // in a separate batch from its freshly-created parent (e.g. the BudgetSwitcher
  // create-and-link flow, where `budgetRuleId` is a just-created rule UUID)
  // carries the real Convex `_id` instead of corrupting the server row.
  const [accountId, categoryId, loanId, budgetRuleId, creditAccountId, parentRecurringId] = await Promise.all([
    resolveFkField('finance_accounts', updated.accountId),
    resolveFkField('finance_categories', updated.categoryId),
    resolveFkField('finance_loans', updated.loanId),
    resolveFkField('finance_budget_rules', updated.budgetRuleId),
    resolveFkField('finance_accounts', updated.creditAccountId),
    resolveFkField('finance_recurring', updated.parentRecurringId),
  ])

  await enqueueWrite({
    operation: 'update',
    tableName: 'finance_recurring',
    recordId: existing.convexId ?? String(existing.id),
    payload: {
      ...updated,
      accountId,
      categoryId,
      ...(loanId ? { loanId } : {}),
      ...(budgetRuleId ? { budgetRuleId } : {}),
      ...(creditAccountId ? { creditAccountId } : {}),
      ...(parentRecurringId ? { parentRecurringId } : {}),
    } as unknown as Record<string, unknown>,
    ...(opts?.deferPush ? { deferPush: true } : {}),
  })

  // Reconcile the rule amount. If the recurring moved to a different category,
  // recompute both the old and the new category's rule so neither is stale.
  const updatedPillar = updated.kind === 'income' ? 'income' : 'expense'
  if (updated.categoryId) {
    await recomputeCategoryRuleAmount(updated.userId, updated.categoryId, updatedPillar, {
      deferPush: opts?.deferPush,
    })
  }
  if (previous.categoryId && previous.categoryId !== updated.categoryId) {
    await recomputeCategoryRuleAmount(
      updated.userId,
      previous.categoryId,
      previous.kind === 'income' ? 'income' : 'expense',
      { deferPush: opts?.deferPush },
    )
  }

  // Keep linked "Ahorro para gasto" goals in sync: a goal linked to this
  // recurring should track its amount and next due date.
  await syncLinkedGoals({ ...updated, id: existing.convexId ?? String(existing.id) }, opts?.deferPush)

  return { data: updated, queued: true }
}

async function deleteRecurring(
  id: RecurringId,
  opts?: { deferPush?: boolean },
): Promise<WriteResult<Recurring>> {
  const db = await getDb()

  const existing = await db
    .select()
    .from(financeRecurring)
    .where(eq(financeRecurring.convexId, id))
    .get()

  if (!existing) {
    throw new Error(`Recurring not found: ${id}`)
  }

  const previous = drizzleRowToRecurring(existing)

  await db
    .delete(financeRecurring)
    .where(eq(financeRecurring.convexId, id))

  await enqueueWrite({
    operation: 'delete',
    tableName: 'finance_recurring',
    recordId: existing.convexId ?? String(existing.id),
    payload: { id: existing.convexId ?? String(existing.id) },
    ...(opts?.deferPush ? { deferPush: true } : {}),
  })

  // Recompute the affected category's rule amount now that this recurring is
  // gone (so deleting a loan/recurring subtracts its amount from the plan).
  if (previous.categoryId) {
    await recomputeCategoryRuleAmount(
      previous.userId,
      previous.categoryId,
      previous.kind === 'income' ? 'income' : 'expense',
      { deferPush: opts?.deferPush },
    )
  }

  // A linked "Ahorro para gasto" goal tracks this recurring; delete it too.
  await deleteLinkedGoals(id)

  return { data: previous, queued: true }
}

async function nextDueForRecurring(userId: string, recurringId: string): Promise<string | undefined> {
  const upcoming = await listUpcoming(userId)
  return upcoming
    .filter((e) => e.recurringId === recurringId)
    .map((e) => e.nextDayKey)
    .sort()[0]
}

async function syncLinkedGoals(recurring: Recurring & { id: string }, deferPush?: boolean): Promise<void> {
  const db = await getDb()
  const linked = await db
    .select()
    .from(financeGoals)
    .where(eq(financeGoals.recurringId, recurring.id))
    .all()

  if (linked.length === 0) return

  const nextDue = await nextDueForRecurring(recurring.userId, recurring.id)
  for (const goal of linked) {
    await goalRepository.update((goal.convexId ?? goal.id) as never, {
      targetAmount: recurring.amount,
      ...(nextDue ? { estimatedGoalDayKey: nextDue } : {}),
    })
  }
}

async function deleteLinkedGoals(recurringId: string): Promise<void> {
  const db = await getDb()
  const linked = await db
    .select()
    .from(financeGoals)
    .where(eq(financeGoals.recurringId, recurringId))
    .all()

  for (const goal of linked) {
    await goalRepository.deleteGoal((goal.convexId ?? goal.id) as never)
  }
}

export type UpcomingRecurringEntry = {
  recurringId: string;
  name: string;
  amount: number;
  kind: string;
  frequency: string;
  dayOfMonth: number;
  daysOfMonth?: number[];
  dayOfWeek?: number;
  interval?: number;
  monthOfYear?: number;
  hour: number;
  accountId: string;
  categoryId: string;
  loanId?: string;
  nextDayKey: string;
};

export type ManualRecurringEntry = {
  recurringId: string;
  name: string;
  amount: number;
  kind: string;
  frequency: 'manual';
  accountId: string;
  categoryId: string;
  loanId?: string;
};

export function resolveDayOfMonth(dayOfMonth: number, year: number, month: number): number {
  const lastDay = new Date(year, month, 0).getDate();
  if (dayOfMonth === 0) return lastDay;
  return Math.min(dayOfMonth, lastDay);
}

export function getDueDatesInMonth(
  r: {
    frequency: string;
    dayOfMonth: number;
    daysOfMonth?: number[];
    dayOfWeek?: number;
    interval?: number;
    monthOfYear?: number;
    createdAt: number;
  },
  year: number,
  month: number,
): number[] {
  switch (r.frequency) {
    case 'daily': {
      const lastDay = new Date(year, month, 0).getDate();
      const dates: number[] = [];
      for (let d = 1; d <= lastDay; d++) dates.push(d);
      return dates;
    }
    case 'weekly': {
      if (r.dayOfWeek === undefined) return [];
      const lastDay = new Date(year, month, 0).getDate();
      const dates: number[] = [];
      for (let d = 1; d <= lastDay; d++) {
        if (new Date(year, month - 1, d).getDay() === r.dayOfWeek) dates.push(d);
      }
      return dates;
    }
    case 'semiMonthly': {
      if (!r.daysOfMonth || r.daysOfMonth.length === 0) return [];
      const dates = r.daysOfMonth.map((d) => resolveDayOfMonth(d, year, month));
      return [...new Set(dates)].sort((a, b) => a - b);
    }
    case 'monthly': {
      return [resolveDayOfMonth(r.dayOfMonth, year, month)];
    }
    case 'intervalMonths': {
      const interval = r.interval ?? 1;
      const anchorMonth = r.monthOfYear ?? new Date(r.createdAt).getMonth() + 1;
      const anchorIndex = new Date(r.createdAt).getFullYear() * 12 + (anchorMonth - 1);
      const currentMonth = year * 12 + (month - 1);
      if ((currentMonth - anchorIndex) % interval !== 0) return [];
      return [resolveDayOfMonth(r.dayOfMonth, year, month)];
    }
    case 'yearly': {
      if (r.monthOfYear !== month) return [];
      return [resolveDayOfMonth(r.dayOfMonth, year, month)];
    }
    case 'intervalYears': {
      if (r.monthOfYear !== month) return [];
      const interval = r.interval ?? 1;
      const created = new Date(r.createdAt);
      if ((year - created.getFullYear()) % interval !== 0) return [];
      return [resolveDayOfMonth(r.dayOfMonth, year, month)];
    }
    default:
      return [];
  }
}

function isDueOn(
  r: {
    frequency: string;
    dayOfMonth: number;
    daysOfMonth?: number[];
    dayOfWeek?: number;
    interval?: number;
    monthOfYear?: number;
    createdAt: number;
  },
  date: Date,
): boolean {
  const year = date.getFullYear();
  const month = date.getMonth() + 1;
  const day = date.getDate();
  const dow = date.getDay();

  switch (r.frequency) {
    case 'daily':
      return true;
    case 'weekly':
      return r.dayOfWeek === dow;
    case 'semiMonthly': {
      if (!r.daysOfMonth || r.daysOfMonth.length !== 2) return false;
      const d1 = resolveDayOfMonth(r.daysOfMonth[0], year, month);
      const d2 = resolveDayOfMonth(r.daysOfMonth[1], year, month);
      return day === d1 || day === d2;
    }
    case 'monthly': {
      const targetDay = resolveDayOfMonth(r.dayOfMonth, year, month);
      return day === targetDay;
    }
    case 'intervalMonths': {
      const targetDay = resolveDayOfMonth(r.dayOfMonth, year, month);
      if (day !== targetDay) return false;
      const interval = r.interval ?? 1;
      const anchorMonth = r.monthOfYear ?? new Date(r.createdAt).getMonth() + 1;
      const anchorIndex = new Date(r.createdAt).getFullYear() * 12 + (anchorMonth - 1);
      const currentMonth = year * 12 + (month - 1);
      return (currentMonth - anchorIndex) % interval === 0;
    }
    case 'yearly': {
      if (r.monthOfYear !== month) return false;
      const targetDay = resolveDayOfMonth(r.dayOfMonth, year, month);
      return day === targetDay;
    }
    case 'intervalYears': {
      if (r.monthOfYear !== month) return false;
      const targetDay = resolveDayOfMonth(r.dayOfMonth, year, month);
      if (day !== targetDay) return false;
      const interval = r.interval ?? 1;
      const created = new Date(r.createdAt);
      return (year - created.getFullYear()) % interval === 0;
    }
    default:
      return false;
  }
}

function findNextDueDates(
  r: {
    recurringId: string;
    frequency: string;
    dayOfMonth: number;
    daysOfMonth?: number[];
    dayOfWeek?: number;
    interval?: number;
    monthOfYear?: number;
    weekendRule?: string;
    createdAt: number;
  },
  today: Date,
  todayDayKey: string,
  existingKeys: Set<string>,
  coveredMonths: Set<string>,
  maxMonths: number,
): string[] {
  const recurringId = r.recurringId;

  if (r.frequency === 'manual') {
    // Manual recurring jobs have no calendar due dates; they are listed via listManual.
    return [];
  }

  if (r.frequency === 'daily') {
    const keys: string[] = [];
    for (let offset = 0; offset < 14; offset++) {
      const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() + offset);
      const dayKey = toDayKey(d);
      if (!existingKeys.has(`${recurringId}:${dayKey}`)) {
        keys.push(dayKey);
      }
    }
    return keys;
  }

  if (r.frequency === 'weekly') {
    const keys: string[] = [];
    for (let offset = 0; offset < 56; offset++) {
      const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() + offset);
      if (isDueOn(r, d)) {
        const dayKey = toDayKey(d);
        if (!existingKeys.has(`${recurringId}:${dayKey}`)) {
          keys.push(dayKey);
        }
      }
    }
    return keys;
  }

  const isMonthlyPlus =
    r.frequency === 'monthly' ||
    r.frequency === 'intervalMonths' ||
    r.frequency === 'yearly' ||
    r.frequency === 'intervalYears';
  const keys: string[] = [];

  for (let offset = 0; offset < maxMonths; offset++) {
    const targetYear = today.getFullYear() + Math.floor((today.getMonth() + offset) / 12);
    const targetMonth = ((today.getMonth() + offset) % 12) + 1;
    const monthKey = `${targetYear}-${String(targetMonth).padStart(2, '0')}`;

    if (isMonthlyPlus && coveredMonths.has(`${recurringId}:${monthKey}`)) {
      continue;
    }

    const dueDays = getDueDatesInMonth(r, targetYear, targetMonth);
    for (const day of dueDays) {
      const dueDate = new Date(targetYear, targetMonth - 1, day);
      const effective = r.weekendRule === 'next'
        ? nextBusinessDay(dueDate)
        : r.weekendRule === 'previous'
          ? previousBusinessDay(dueDate)
          : dueDate;
      const dayKey = toDayKey(effective);
      if (dayKey >= todayDayKey) {
        if (isMonthlyPlus) {
          keys.push(dayKey);
        } else if (!existingKeys.has(`${recurringId}:${dayKey}`)) {
          keys.push(dayKey);
        }
      }
    }

    if (keys.length > 0) {
      if (isMonthlyPlus) {
        return [keys[0]];
      }
      return keys;
    }
  }

  return [];
}

async function listUpcoming(userId: string, maxMonths: number = 12): Promise<UpcomingRecurringEntry[]> {
  const db = await getDb();
  const today = new Date();
  const todayDayKey = toDayKey(today);
  const sharedIds = await getVisibleAccountIds(userId);

  const startWindow = new Date(today.getFullYear() - 1, today.getMonth(), 1);
  const endWindow = new Date(today.getFullYear() + 1, today.getMonth() + 1, 0);
  const startDayKey = toDayKey(startWindow);
  const endDayKey = toDayKey(endWindow);

  const recurringCondition = sharedIds.length > 0
    ? or(eq(financeRecurring.userId, userId), inArray(financeRecurring.accountId, sharedIds))
    : eq(financeRecurring.userId, userId)

  const txCondition = sharedIds.length > 0
    ? or(eq(financeTransactions.userId, userId), inArray(financeTransactions.accountId, sharedIds))
    : eq(financeTransactions.userId, userId)

  const [recurringRows, txRows] = await Promise.all([
    db.select().from(financeRecurring).where(recurringCondition),
    db
      .select({ recurringId: financeTransactions.recurringId, dayKey: financeTransactions.dayKey })
      .from(financeTransactions)
      .where(
        and(
          txCondition,
          isNotNull(financeTransactions.recurringId),
          gte(financeTransactions.dayKey, startDayKey),
          lte(financeTransactions.dayKey, endDayKey),
        ),
      ),
  ]);

  const existingKeys = new Set<string>();
  const coveredMonths = new Set<string>();
  for (const tx of txRows) {
    if (!tx.recurringId || !tx.dayKey) continue;
    existingKeys.add(`${tx.recurringId}:${tx.dayKey}`);
    coveredMonths.add(`${tx.recurringId}:${tx.dayKey.slice(0, 7)}`);
  }

  const active = recurringRows.filter((r) => r.isActive && r.kind !== 'billing_cycle');
  const entries: UpcomingRecurringEntry[] = [];

  for (const r of active) {
    const data = drizzleRowToRecurring(r);
    const dueKeys = findNextDueDates(
      {
        recurringId: data.id,
        frequency: data.frequency,
        dayOfMonth: data.dayOfMonth,
        daysOfMonth: data.daysOfMonth,
        dayOfWeek: data.dayOfWeek,
        interval: data.interval,
        monthOfYear: data.monthOfYear,
        createdAt: data.createdAt,
      },
      today,
      todayDayKey,
      existingKeys,
      coveredMonths,
      maxMonths,
    );

    for (const dayKey of dueKeys) {
      entries.push({
        recurringId: data.id,
        name: data.name,
        amount: data.amount,
        kind: data.kind,
        frequency: data.frequency,
        dayOfMonth: data.dayOfMonth,
        ...(data.daysOfMonth ? { daysOfMonth: data.daysOfMonth } : {}),
        ...(data.dayOfWeek !== undefined ? { dayOfWeek: data.dayOfWeek } : {}),
        ...(data.interval !== undefined ? { interval: data.interval } : {}),
        ...(data.monthOfYear !== undefined ? { monthOfYear: data.monthOfYear } : {}),
        hour: data.hour,
        accountId: data.accountId as string,
        categoryId: data.categoryId as string,
        ...(data.loanId ? { loanId: data.loanId as string } : {}),
        nextDayKey: dayKey,
      });
    }
  }

  entries.sort((a, b) => a.nextDayKey.localeCompare(b.nextDayKey));
  return entries.slice(0, 50);
}

async function listManual(userId: string): Promise<ManualRecurringEntry[]> {
  const db = await getDb();
  const sharedIds = await getVisibleAccountIds(userId);

  const recurringCondition = sharedIds.length > 0
    ? or(eq(financeRecurring.userId, userId), inArray(financeRecurring.accountId, sharedIds))
    : eq(financeRecurring.userId, userId);

  const recurringRows = await db
    .select()
    .from(financeRecurring)
    .where(recurringCondition);

  const activeManual = recurringRows.filter(
    (r) => r.isActive && r.kind !== 'billing_cycle' && r.frequency === 'manual',
  );

  return activeManual
    .map((r) => {
      const data = drizzleRowToRecurring(r);
      return {
        recurringId: data.id,
        name: data.name,
        amount: data.amount,
        kind: data.kind,
        frequency: 'manual' as const,
        accountId: data.accountId as string,
        categoryId: data.categoryId as string,
        ...(data.loanId ? { loanId: data.loanId as string } : {}),
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

export type ProvisioningObligation = {
  parent: Recurring & { id: string }
  children: Array<Recurring & { id: string }>
}

async function listProvisioningObligations(userId: string): Promise<ProvisioningObligation[]> {
  const rows = await list(userId)
  const childrenByParent = new Map<string, Array<Recurring & { id: string }>>()
  for (const row of rows) {
    if (!row.parentRecurringId) continue
    const children = childrenByParent.get(String(row.parentRecurringId)) ?? []
    children.push(row)
    childrenByParent.set(String(row.parentRecurringId), children)
  }
  const isIrregular = (row: Recurring): boolean =>
    row.frequency === 'yearly' || row.frequency === 'intervalYears' ||
    (row.frequency === 'intervalMonths' && (row.interval ?? 1) > 1)
  return rows
    .filter((row) => !row.parentRecurringId && (childrenByParent.has(String(row.id)) || isIrregular(row)))
    .map((parent) => ({ parent, children: childrenByParent.get(String(parent.id)) ?? [parent] }))
}

async function getYearProjection(
  userId: string,
  year: number,
): Promise<{
  byCategoryMonth: Record<string, Record<string, number>>
  yearTotalByCategory: Record<string, number>
}> {
  const all = await list(userId)
  const today = new Date()
  const months = enumerateMonths(`${year}-01`, `${year + 1}-01`)

  const byCategoryMonth: Record<string, Record<string, number>> = {}
  const yearTotalByCategory: Record<string, number> = {}

  for (const r of all) {
    if (!r.isActive) continue
    if (r.loanId) continue
    for (const monthKey of months) {
      const occurrences = expectedOccurrencesInMonth(r, monthKey, today)
      if (occurrences === 0) continue
      const amount = r.amount * occurrences
      if (!byCategoryMonth[r.categoryId]) {
        byCategoryMonth[r.categoryId] = {}
      }
      byCategoryMonth[r.categoryId][monthKey] =
        (byCategoryMonth[r.categoryId][monthKey] ?? 0) + amount
      yearTotalByCategory[r.categoryId] =
        (yearTotalByCategory[r.categoryId] ?? 0) + amount
    }
  }

  return { byCategoryMonth, yearTotalByCategory }
}

// ── Recurring status (local replacement for Convex listRecurring) ──────────
//
// Returns the same shape as the Convex `listRecurring` query:
// `{ recurring: [...] }` where each row has `recurringId`, `name`, `amount`,
// `kind`, `frequency`, `dayOfMonth`, `accountId`, `categoryId`, and
// optionally `actualAmount` (when `monthKey` is provided).
//
// `actualAmount` is the sum of transaction amounts linked to each recurring
// in the given month — used by `filteredRealized.ts` and `TransactionsSheet`
// to determine whether a recurring has already been materialized.
//
// Loads own recurring + recurring on shared accounts (same logic as
// `budgetEngineRepository.loadRecurring`).

export type RecurringStatusRow = {
  recurringId: string
  userId: string
  name: string
  amount: number
  kind: string
  frequency: string
  dayOfMonth: number
  dayOfWeek?: number
  daysOfMonth?: number[]
  interval?: number
  monthOfYear?: number
  hour: number | undefined
  accountId: string
  categoryId: string
  loanId?: string
  actualAmount?: number
}

async function listRecurringStatus(
  userId: string,
  monthKey?: string,
): Promise<{ recurring: RecurringStatusRow[] }> {
  const db = await getDb()

  // Load own active recurring
  const ownRows = await db
    .select()
    .from(financeRecurring)
    .where(eq(financeRecurring.userId, userId))

  // Load recurring on shared accounts
  const sharedIds = await getVisibleAccountIds(userId)
  const accounts = sharedIds.length > 0
    ? await db.select().from(financeAccounts).where(inArray(financeAccounts.convexId, sharedIds))
    : []
  const accountIds = new Set(accounts.map((a) => a.convexId ?? String(a.id)))
  const allRecurringRows = await db.select().from(financeRecurring)
  const sharedAccountRecurring = allRecurringRows.filter(
    (r) => r.userId !== userId && accountIds.has(r.accountId),
  )

  // Merge + dedup by local id
  const seen = new Set<number>()
  const merged = [...ownRows, ...sharedAccountRecurring].filter((r) => {
    if (seen.has(r.id)) return false
    seen.add(r.id)
    return true
  })

  // Filter active + non billing_cycle (matches Convex listRecurring)
  const active = merged.filter((r) => r.isActive && r.kind !== 'billing_cycle')

  // Compute actualAmount if monthKey is provided
  let actualAmountById: Map<string, number> | undefined
  if (monthKey) {
    const { startDayKey, endDayKeyExclusive } = monthDayKeyRange(monthKey)
    // Load all transactions in the month range that have a recurringId.
    // No userId filter — local SQLite has all synced transactions, and
    // recurring IDs are globally unique (Convex IDs), so transactions
    // from other users' recurrings won't affect the per-recurring sum.
    const txRows = await db
      .select({
        recurringId: financeTransactions.recurringId,
        amount: financeTransactions.amount,
      })
      .from(financeTransactions)
      .where(
        and(
          isNotNull(financeTransactions.recurringId),
          gte(financeTransactions.dayKey, startDayKey),
          lt(financeTransactions.dayKey, endDayKeyExclusive),
        ),
      )
    actualAmountById = new Map<string, number>()
    for (const tx of txRows) {
      if (!tx.recurringId) continue
      actualAmountById.set(
        tx.recurringId,
        (actualAmountById.get(tx.recurringId) ?? 0) + tx.amount,
      )
    }
  }

  const rows: RecurringStatusRow[] = active.map((r) => {
    const data = drizzleRowToRecurring(r)
    const actualAmount = actualAmountById?.get(data.id)
    return {
      recurringId: data.id,
      userId: data.userId as string,
      name: data.name,
      amount: data.amount,
      kind: data.kind,
      frequency: data.frequency,
      dayOfMonth: data.dayOfMonth,
      ...(data.dayOfWeek !== undefined ? { dayOfWeek: data.dayOfWeek } : {}),
      ...(data.daysOfMonth ? { daysOfMonth: data.daysOfMonth } : {}),
      ...(data.interval !== undefined ? { interval: data.interval } : {}),
      ...(data.monthOfYear !== undefined ? { monthOfYear: data.monthOfYear } : {}),
      hour: data.hour,
      accountId: data.accountId as string,
      categoryId: data.categoryId as string,
      ...(data.loanId ? { loanId: data.loanId as string } : {}),
      ...(actualAmount !== undefined ? { actualAmount } : {}),
    }
  })

  return { recurring: rows }
}

export const recurringRepository = { list, getById, create, update,  deleteRecurring,
  listUpcoming, listManual, listProvisioningObligations, getYearProjection, listRecurringStatus, getDueDatesInMonth }
