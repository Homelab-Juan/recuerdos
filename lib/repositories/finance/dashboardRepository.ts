import { eq, and, gte, lte, inArray, or, desc } from 'drizzle-orm'
import { getDb } from '@/lib/db/driver'
import {
  financeMonthlySummaries,
  financeCategories,
  financeAccounts,
  financeAccountBalances,
  financeLoans,
  financeSavings,
  financeRecurring,
  financeTransactions,
} from '@/lib/db/schema'
import type { Id } from '@/lib/convex/queries'
import { getVisibleAccountIds } from './grantRepository'
import { loanRepository } from '@/lib/repositories/finance/loanRepository'
import { measurePerformance, recordPerformanceEvent } from '@/lib/performance/diagnostics'

// ── Public types ──────────────────────────────────────────────────────────

export type DashboardCategoryRow = {
  categoryId: string
  parentIds?: string[]
  name: string
  total: number
  isLeaf: boolean
}

export type DashboardSummary = {
  monthKey: string
  income: number
  expense: number
  creditExpense: number
  netBalance: number
  categories: DashboardCategoryRow[]
  effectiveIncome: number
  effectiveExpense: number
  effectiveFijos: number
  effectiveNetBalance: number
}

export type DashboardAccountRow = {
  accountId: Id<'finance_accounts'>
  userId: Id<'users'>
  name: string
  type: string
  currency: string
  initialBalance: number
  movement: number
  balance: number
  parentAccountId?: Id<'finance_accounts'>
  creditLimit?: number
  paymentDay?: number
  resetDay?: number
  installmentMonths?: number
  interestRate?: number
  closingTime?: string
  timezone?: string
}

export type DashboardAccountsPayload = {
  currency: 'EUR'
  netWorth: number
  checkingBalance: number
  checkingMinusCreditBalance: number
  savingsBalance: number
  investmentBalance: number
  accounts: DashboardAccountRow[]
}

export type DashboardLoanRow = {
  loanId: string
  name: string
  principal: number
  interestRate: number
  termMonths: number
  startDate: string
  type: string
  totalPaid: number
  remainingPrincipal: number
  progress: number
}

export type DashboardLoansPayload = {
  currency: 'EUR'
  loans: DashboardLoanRow[]
}

export type DashboardSavingRow = {
  savingId: string
  name: string
  targetAmount: number
  targetDate?: string | null
  totalSaved: number
  remaining: number
  progress: number
}

export type DashboardLoansSummary = {
  totalRemaining: number
  totalMonthlyPayment: number
}

export type DashboardRecurringSummary = {
  budget: number
  actual: number
  effectiveCost: number
}

export type MonthlySummaryCategoryTotal = {
  categoryId: string
  name: string
  amount: number
}

export type MonthlySummaryRecurringTotal = {
  recurringId: string
  name: string
  amount: number
}

export type MonthlySummaryLoanPayment = {
  loanId: string
  name: string
  amount: number
}

export type MonthlySummarySavingContribution = {
  savingId: string
  name: string
  amount: number
}

export type MonthlySummaryAccountMovement = {
  accountId: string
  name: string
  movement: number
}

export type MonthlySummaryRecord = {
  monthKey: string
  income: number
  expense: number
  creditExpense: number
  netBalance: number
  categoryTotals: MonthlySummaryCategoryTotal[]
  recurringTransactions: MonthlySummaryRecurringTotal[]
  loanPayments: MonthlySummaryLoanPayment[]
  savingContributions: MonthlySummarySavingContribution[]
  accountMovements: MonthlySummaryAccountMovement[]
  updatedAt: number
}

export type FinanceDashboard = {
  dayKey?: string
  monthKey: string
  summary: DashboardSummary
  accounts: DashboardAccountsPayload
  loans: DashboardLoansPayload
  savings: DashboardSavingRow[]
  loansSummary: DashboardLoansSummary
  recurringSummary: DashboardRecurringSummary
  todayExpenses: number
  selectedDayExpenses: number
}

// ── Helpers ───────────────────────────────────────────────────────────────

function getMonthlyAmount(r: { frequency: string; amount: number; interval?: number }): number {
  switch (r.frequency) {
    case 'daily': return r.amount * 30.44
    case 'weekly': return r.amount * 4.33
    case 'semiMonthly': return r.amount * 2
    case 'monthly': return r.amount
    case 'intervalMonths': return r.amount / (r.interval ?? 1)
    case 'yearly': return r.amount / 12
    case 'intervalYears': return r.amount / ((r.interval ?? 1) * 12)
    default: return r.amount
  }
}

function isDraftSplit(tx: { splitGroupId?: string | null; splitStatus?: string | null }): boolean {
  return tx.splitStatus === 'draft'
}

function parseMonthKey(monthKey: string): { year: number; month: number } {
  const match = /^(\d{4})-(\d{2})$/.exec(monthKey)
  if (!match) throw new Error('monthKey invalido')
  const year = Number.parseInt(match[1], 10)
  const month = Number.parseInt(match[2], 10)
  if (month < 1 || month > 12) throw new Error('monthKey invalido')
  return { year, month }
}

function todayKey(): string {
  const d = new Date()
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

function incrementDayKey(dayKey: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dayKey)
  if (!match) return dayKey
  const year = Number.parseInt(match[1], 10)
  const month = Number.parseInt(match[2], 10)
  const day = Number.parseInt(match[3], 10)
  const next = new Date(Date.UTC(year, month - 1, day + 1))
  const y = next.getUTCFullYear()
  const m = String(next.getUTCMonth() + 1).padStart(2, '0')
  const d = String(next.getUTCDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

function isMonthComplete(monthKey: string): boolean {
  const today = new Date()
  const currentMonth = `${today.getUTCFullYear()}-${String(today.getUTCMonth() + 1).padStart(2, '0')}`
  return monthKey < currentMonth
}

function isEndOfMonth(dayKey: string): boolean {
  const [year, month, day] = dayKey.split('-').map(Number)
  const lastDay = new Date(Date.UTC(year, month, 0, 0, 0, 0, 0)).getUTCDate()
  return day === lastDay
}

function getAccountId(a: { convexId?: string | null; id: number | string }): string {
  return a.convexId ?? String(a.id)
}

function groupTotalsByCategory(
  categories: { id: string; name: string; parentIds?: string[] | null }[],
  baseTotals: Map<string, number>,
): { rows: DashboardCategoryRow[] } {
  const categoryMap = new Map<string, { id: string; name: string; parentIds?: string[] | null }>()
  const childrenMap = new Map<string, string[]>()
  for (const c of categories) {
    categoryMap.set(c.id, c)
    for (const pid of c.parentIds ?? []) {
      const list = childrenMap.get(pid) ?? []
      list.push(c.id)
      childrenMap.set(pid, list)
    }
  }

  const totals = new Map<string, number>(baseTotals)
  const byDepth = [...categories].sort((a, b) => {
    const depthOf = (item: { id: string; parentIds?: string[] | null }, visited = new Set<string>()): number => {
      const pids = item.parentIds ?? []
      if (pids.length === 0) return 0
      if (visited.has(item.id)) return 0
      visited.add(item.id)
      let max = 0
      for (const pid of pids) {
        const p = categoryMap.get(pid)
        if (p) max = Math.max(max, depthOf(p, visited) + 1)
      }
      return max
    }
    return depthOf(b) - depthOf(a)
  })

  for (const node of byDepth) {
    for (const pid of node.parentIds ?? []) {
      totals.set(pid, (totals.get(pid) ?? 0) + (totals.get(node.id) ?? 0))
    }
  }

  const rows = categories.map((c) => ({
    categoryId: c.id,
    ...(c.parentIds?.length ? { parentIds: c.parentIds } : {}),
    name: c.name,
    total: totals.get(c.id) ?? 0,
    isLeaf: (childrenMap.get(c.id) ?? []).length === 0,
  }))

  rows.sort((a, b) => b.total - a.total)
  return { rows }
}

function buildAccountRows(
  accountDocs: { id: Id<'finance_accounts'>; userId: Id<'users'>; name: string; type: string; currency: string; initialBalance: number; parentAccountId?: Id<'finance_accounts'>; creditLimit?: number; paymentDay?: number; resetDay?: number; installmentMonths?: number; interestRate?: number; closingTime?: string; timezone?: string }[],
  movementByAccount: Map<Id<'finance_accounts'>, number>,
): DashboardAccountRow[] {
  return accountDocs.map((a) => {
    const movement = movementByAccount.get(a.id) ?? 0
    return {
      accountId: a.id,
      userId: a.userId,
      name: a.name,
      type: a.type,
      currency: a.currency,
      initialBalance: a.initialBalance,
      movement,
      balance: a.initialBalance + movement,
      parentAccountId: a.parentAccountId,
      creditLimit: a.creditLimit,
      paymentDay: a.paymentDay,
      resetDay: a.resetDay,
      installmentMonths: a.installmentMonths,
      interestRate: a.interestRate,
      closingTime: a.closingTime,
      timezone: a.timezone,
    }
  })
}

function buildAccountsPayload(rows: DashboardAccountRow[]): DashboardAccountsPayload {
  const netWorth = rows.reduce((s, r) => s + r.balance, 0)
  const checking = rows.filter((r) => r.type === 'checking').reduce((s, r) => s + r.balance, 0)
  const savings = rows.filter((r) => r.type === 'savings').reduce((s, r) => s + r.balance, 0)
  const investment = rows.filter((r) => r.type === 'investment').reduce((s, r) => s + r.balance, 0)
  const credit = rows.filter((r) => r.type === 'credit').reduce((s, r) => s + r.balance, 0)
  return { currency: 'EUR' as const, netWorth, checkingBalance: checking, checkingMinusCreditBalance: checking + credit, savingsBalance: savings, investmentBalance: investment, accounts: rows }
}

function buildLoansPayload(
  activeLoanDocs: {
    id: string; name: string; totalPaid?: number | null; remainingPrincipal: number;
    initialRate: number; termMonths: number; startDate: string; rateType: string;
    originalPrincipal?: number; progress?: number;
  }[],
): DashboardLoansPayload {
  return {
    currency: 'EUR' as const,
    loans: activeLoanDocs.map((loan) => {
      const totalPaid = loan.totalPaid ?? 0
      const original = loan.originalPrincipal ?? loan.remainingPrincipal + totalPaid
      return {
        loanId: loan.id, name: loan.name, principal: original,
        interestRate: loan.initialRate, termMonths: loan.termMonths,
        startDate: loan.startDate, type: loan.rateType, totalPaid,
        remainingPrincipal: loan.remainingPrincipal,
        progress: loan.progress ?? (original <= 0 ? 0 : Math.min(totalPaid / original, 1)),
      }
    }),
  }
}

function buildSavingsPayload(
  docs: { id: string; name: string; targetAmount: number; targetDate?: string | null; totalSaved?: number | null }[],
): DashboardSavingRow[] {
  return docs.map((s) => {
    const saved = s.totalSaved ?? 0
    return {
      savingId: s.id, name: s.name, targetAmount: s.targetAmount,
      targetDate: s.targetDate, totalSaved: saved,
      remaining: Math.max(s.targetAmount - saved, 0),
      progress: s.targetAmount > 0 ? Math.min(saved / s.targetAmount, 1) : 0,
    }
  })
}

function computeLoansSummary(
  docs: { id: string; remainingPrincipal: number; currentInstallment: number }[],
): DashboardLoansSummary {
  return {
    totalRemaining: docs.reduce((s, l) => s + Math.max(l.remainingPrincipal, 0), 0),
    totalMonthlyPayment: docs.reduce((s, l) => s + l.currentInstallment, 0),
  }
}

function computeRecurringSummary(input: {
  nonLoanRecurring: { id: string; amount: number; frequency: string; interval?: number }[]
  paidRecurringIds: Set<string>
  paidRecurringTotals: Map<string, number>
}): DashboardRecurringSummary {
  const { nonLoanRecurring, paidRecurringIds, paidRecurringTotals } = input
  const budget = nonLoanRecurring.reduce((s, r) => s + getMonthlyAmount(r), 0)
  let actual = 0
  let effectiveCost = 0
  for (const r of nonLoanRecurring) {
    if (paidRecurringIds.has(r.id)) actual += paidRecurringTotals.get(r.id) ?? 0
    const a = paidRecurringTotals.get(r.id)
    effectiveCost += a !== undefined ? a : getMonthlyAmount(r)
  }
  return { budget, actual, effectiveCost }
}

function computeEffective(
  totals: { income: number; expense: number },
  userId: string,
  recurringDocs: { id: string; userId: string; isActive: boolean; kind: string; loanId?: string | null; amount: number; frequency: string; interval?: number }[],
  activeLoans: { id: string; currentInstallment: number }[],
  paidRecurringIds: Set<string>,
  paidLoanIds: Set<string>,
  paidRecurringTotals: Map<string, number>,
) {
  const loansMonthly = activeLoans.reduce((s, l) => s + l.currentInstallment, 0)
  const nonLoanR = recurringDocs.filter(
    (r) => r.userId === userId && !r.loanId && r.isActive && r.kind !== 'income' && r.kind !== 'billing_cycle',
  )
  const rs = computeRecurringSummary({ nonLoanRecurring: nonLoanR, paidRecurringIds, paidRecurringTotals })
  const effectiveFijos = rs.effectiveCost + loansMonthly
  let effIncome = totals.income
  let effExpense = totals.expense
  for (const r of recurringDocs) {
    if (!r.isActive || r.loanId) continue
    if (paidRecurringIds.has(r.id)) continue
    const m = getMonthlyAmount(r)
    if (r.kind === 'income') effIncome += m
    if (r.kind === 'expense') effExpense += m
  }
  for (const l of activeLoans) {
    if (!paidLoanIds.has(l.id)) effExpense += l.currentInstallment
  }
  return { effectiveIncome: effIncome, effectiveExpense: effExpense, effectiveFijos, effectiveNetBalance: effIncome - effExpense, recurringSummary: rs }
}

function summarizeTransactions(
  txs: { kind: string; amount: number; accountId: string; categoryId?: string | null; recurringId?: string | null; loanId?: string | null; excludeFromBudget?: boolean | null; splitGroupId?: string | null; splitStatus?: string | null; savingId?: string | null; isSplit?: boolean | null }[],
  accountTypeMap: Map<string, string>,
) {
  let income = 0, expense = 0, creditExpense = 0
  const baseTotals = new Map<string, number>()
  const paidRecurringIds = new Set<string>()
  const paidLoanIds = new Set<string>()
  const paidRecurringTotals = new Map<string, number>()
  const recurringTxTotals = new Map<string, number>()

  for (const tx of txs) {
    if (tx.excludeFromBudget) continue
    if (tx.kind === 'transfer' || tx.kind === 'initial_balance') continue
    if (tx.kind === 'income') income += tx.amount
    if (tx.kind === 'expense') {
      if (accountTypeMap.get(tx.accountId) === 'credit') creditExpense += tx.amount
      else expense += tx.amount
    }
    if (tx.categoryId) baseTotals.set(tx.categoryId, (baseTotals.get(tx.categoryId) ?? 0) + tx.amount)
    if (tx.recurringId) recurringTxTotals.set(tx.recurringId, (recurringTxTotals.get(tx.recurringId) ?? 0) + tx.amount)
    if (tx.recurringId && !isDraftSplit(tx)) {
      paidRecurringIds.add(tx.recurringId)
      paidRecurringTotals.set(tx.recurringId, (paidRecurringTotals.get(tx.recurringId) ?? 0) + tx.amount)
    }
    if (tx.kind === 'expense' && tx.loanId && !isDraftSplit(tx)) paidLoanIds.add(tx.loanId)
  }
  return { income, expense, creditExpense, baseTotals, paidRecurringIds, paidLoanIds, paidRecurringTotals, recurringTxTotals }
}

function computeDayExpenses(
  txs: { kind: string; amount: number; dayKey: string; excludeFromBudget?: boolean | null }[],
  todayKeyVal: string,
  selectedDayKey: string,
): { todayExpenses: number; selectedDayExpenses: number } {
  let todayExpenses = 0
  let selectedDayExpenses = 0
  for (const tx of txs) {
    if (tx.kind !== 'expense' || tx.excludeFromBudget) continue
    if (tx.dayKey === todayKeyVal) todayExpenses += tx.amount
    if (tx.dayKey === selectedDayKey) selectedDayExpenses += tx.amount
  }
  return { todayExpenses, selectedDayExpenses }
}

// ── Repository methods ────────────────────────────────────────────────────

async function getMonthlySummary(
  userId: string,
  monthKey: string,
): Promise<{
  monthKey: string
  income: number
  expense: number
  creditExpense: number
  netBalance: number
  categories: DashboardCategoryRow[]
} | null> {
  parseMonthKey(monthKey)
  const db = await getDb()

  const [summary, categoryRows] = await Promise.all([
    db.select().from(financeMonthlySummaries)
      .where(and(eq(financeMonthlySummaries.userId, userId), eq(financeMonthlySummaries.monthKey, monthKey)))
      .get(),
    db.select().from(financeCategories),
  ])

  const baseTotals = new Map<string, number>()
  if (summary) {
    const ct = summary.categoryTotals as { categoryId: string; amount: number }[] | null
    if (Array.isArray(ct)) for (const c of ct) baseTotals.set(c.categoryId, c.amount)
  }

  return {
    monthKey,
    income: summary?.income ?? 0,
    expense: summary?.expense ?? 0,
    creditExpense: summary?.creditExpense ?? 0,
    netBalance: summary?.netBalance ?? 0,
    categories: groupTotalsByCategory(
      categoryRows.map((c) => ({ id: getAccountId(c), name: c.name, parentIds: c.parentIds as string[] | null | undefined })),
      baseTotals,
    ).rows,
  }
}

function toNameMap(rows: { convexId: string | null; id: number | string; name: string }[]): Map<string, string> {
  const map = new Map<string, string>()
  for (const row of rows) map.set(row.convexId ?? String(row.id), row.name)
  return map
}

function parseJsonArray<T>(value: unknown): T[] {
  if (Array.isArray(value)) return value as T[]
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value)
      return Array.isArray(parsed) ? (parsed as T[]) : []
    } catch {
      return []
    }
  }
  return []
}

async function listMonthlySummaries(userId: string): Promise<MonthlySummaryRecord[]> {
  const db = await getDb()

  const [rows, categoryRows, accountRows, loanRows, recurringRows, savingRows] = await Promise.all([
    db.select().from(financeMonthlySummaries)
      .where(eq(financeMonthlySummaries.userId, userId))
      .orderBy(desc(financeMonthlySummaries.monthKey)),
    db.select().from(financeCategories),
    db.select().from(financeAccounts).where(eq(financeAccounts.userId, userId)),
    db.select().from(financeLoans).where(eq(financeLoans.userId, userId)),
    db.select().from(financeRecurring).where(eq(financeRecurring.userId, userId)),
    db.select().from(financeSavings).where(eq(financeSavings.userId, userId)),
  ])

  const categoryNames = toNameMap(categoryRows.map((r) => ({ convexId: r.convexId, id: r.id, name: r.name })))
  const accountNames = toNameMap(accountRows.map((r) => ({ convexId: r.convexId, id: r.id, name: r.name })))
  const loanNames = toNameMap(loanRows.map((r) => ({ convexId: r.convexId, id: r.id, name: r.name })))
  const recurringNames = toNameMap(recurringRows.map((r) => ({ convexId: r.convexId, id: r.id, name: r.name })))
  const savingNames = toNameMap(savingRows.map((r) => ({ convexId: r.convexId, id: r.id, name: r.name })))

  const name = (map: Map<string, string>, id: string) => map.get(id) ?? id

  return rows.map((row) => ({
    monthKey: row.monthKey,
    income: row.income,
    expense: row.expense,
    creditExpense: row.creditExpense,
    netBalance: row.netBalance,
    categoryTotals: parseJsonArray<{ categoryId: string; amount: number }>(row.categoryTotals).map((c) => ({
      categoryId: c.categoryId,
      name: name(categoryNames, c.categoryId),
      amount: c.amount,
    })),
    recurringTransactions: parseJsonArray<{ recurringId: string; amount: number }>(row.recurringTransactions).map((r) => ({
      recurringId: r.recurringId,
      name: name(recurringNames, r.recurringId),
      amount: r.amount,
    })),
    loanPayments: parseJsonArray<{ loanId: string; amount: number }>(row.loanPayments).map((l) => ({
      loanId: l.loanId,
      name: name(loanNames, l.loanId),
      amount: l.amount,
    })),
    savingContributions: parseJsonArray<{ savingId: string; amount: number }>(row.savingContributions).map((s) => ({
      savingId: s.savingId,
      name: name(savingNames, s.savingId),
      amount: s.amount,
    })),
    accountMovements: parseJsonArray<{ accountId: string; movement: number }>(row.accountMovements).map((a) => ({
      accountId: a.accountId,
      name: name(accountNames, a.accountId),
      movement: a.movement,
    })),
    updatedAt: row.updatedAt,
  }))
}

// ── Core data loaders (shared by getFullDashboard and getDashboardAsOf) ────

async function loadEntityRows(userId: string) {
  const db = await getDb()
  const sharedIds = await getVisibleAccountIds(userId)

  const accountCondition = sharedIds.length > 0
    ? or(eq(financeAccounts.userId, userId), inArray(financeAccounts.convexId, sharedIds))
    : eq(financeAccounts.userId, userId)

  const loanCondition = sharedIds.length > 0
    ? or(eq(financeLoans.userId, userId), inArray(financeLoans.accountId, sharedIds))
    : eq(financeLoans.userId, userId)

  const recurringCondition = sharedIds.length > 0
    ? or(eq(financeRecurring.userId, userId), inArray(financeRecurring.accountId, sharedIds))
    : eq(financeRecurring.userId, userId)

  const [accountRows, loanRows, savingRows, recurringRows, categoryRows, balanceRows] = await Promise.all([
    db.select().from(financeAccounts).where(accountCondition),
    db.select().from(financeLoans).where(loanCondition),
    db.select().from(financeSavings).where(eq(financeSavings.userId, userId)),
    db.select().from(financeRecurring).where(recurringCondition),
    db.select().from(financeCategories),
    db.select().from(financeAccountBalances),
  ])
  return { accountRows, loanRows, savingRows, recurringRows, categoryRows, balanceRows }
}

function toAccountDoc(a: typeof financeAccounts.$inferSelect) {
  return {
    id: getAccountId(a) as Id<'finance_accounts'>, userId: a.userId as Id<'users'>, name: a.name, type: a.type,
    currency: a.currency, initialBalance: a.initialBalance,
    parentAccountId: a.parentAccountId ? (a.parentAccountId as Id<'finance_accounts'>) : undefined, creditLimit: a.creditLimit ?? undefined,
    paymentDay: a.paymentDay ?? undefined, resetDay: a.resetDay ?? undefined,
    installmentMonths: a.installmentMonths ?? undefined, interestRate: a.interestRate ?? undefined,
    closingTime: a.closingTime ?? undefined, timezone: a.timezone ?? undefined,
  }
}

function toLoanDoc(l: typeof financeLoans.$inferSelect) {
  return {
    id: getAccountId(l), name: l.name, totalPaid: l.totalPaid,
    remainingPrincipal: l.remainingPrincipal, initialRate: l.initialRate,
    termMonths: l.termMonths, startDate: l.startDate, rateType: l.rateType,
    currentInstallment: l.currentInstallment,
  }
}

async function withEffectiveLoanBalances(
  loanDocs: ReturnType<typeof toLoanDoc>[],
  userId: string,
): Promise<(ReturnType<typeof toLoanDoc> & { originalPrincipal?: number; progress?: number })[]> {
  const effective = await loanRepository.listEffectiveBalances(userId)
  return loanDocs.map((doc) => {
    const eff = effective.get(doc.id)
    if (!eff) return doc
    return {
      ...doc,
      remainingPrincipal: eff.remainingPrincipal,
      totalPaid: eff.totalPaid,
      originalPrincipal: eff.originalPrincipal,
      progress: eff.percentPaid,
    }
  })
}

function toSavingDoc(s: typeof financeSavings.$inferSelect) {
  return {
    id: getAccountId(s), name: s.name, targetAmount: s.targetAmount,
    targetDate: s.targetDate, totalSaved: s.totalSaved,
  }
}

function toRecurringDoc(r: typeof financeRecurring.$inferSelect) {
  return {
    id: getAccountId(r), userId: r.userId,
    isActive: r.isActive, kind: r.kind, loanId: r.loanId, amount: r.amount,
    frequency: r.frequency, interval: r.interval ?? undefined,
  }
}

function toCategoryDoc(c: typeof financeCategories.$inferSelect) {
  return { id: getAccountId(c), name: c.name, parentIds: c.parentIds as string[] | null | undefined }
}

async function getFullDashboard(
  userId: string,
  monthKey: string,
): Promise<FinanceDashboard> {
  parseMonthKey(monthKey)

  const { accountRows, loanRows, savingRows, recurringRows, categoryRows, balanceRows } = await loadEntityRows(userId)

  const summaryRow = await getDb().then((db) =>
    db.select().from(financeMonthlySummaries)
      .where(and(eq(financeMonthlySummaries.userId, userId), eq(financeMonthlySummaries.monthKey, monthKey)))
      .get(),
  )

  const movementByAccount = new Map<Id<'finance_accounts'>, number>(balanceRows.map((r) => [r.accountId as Id<'finance_accounts'>, r.movement]))

  const baseTotals = new Map<string, number>()
  if (summaryRow) {
    const ct = summaryRow.categoryTotals as { categoryId: string; amount: number }[] | null
    if (Array.isArray(ct)) for (const c of ct) baseTotals.set(c.categoryId, c.amount)
  }

  const categoryHierarchy = groupTotalsByCategory(categoryRows.map(toCategoryDoc), baseTotals).rows
  const summaryBase = { income: summaryRow?.income ?? 0, expense: summaryRow?.expense ?? 0, creditExpense: summaryRow?.creditExpense ?? 0, netBalance: summaryRow?.netBalance ?? 0 }

  const paidRecurringIds = new Set<string>()
  const paidLoanIds = new Set<string>()
  const paidRecurringTotals = new Map<string, number>()
  if (summaryRow) {
    const rt = summaryRow.recurringTransactions as { recurringId: string; amount: number }[] | null
    if (Array.isArray(rt)) for (const r of rt) { paidRecurringIds.add(r.recurringId); paidRecurringTotals.set(r.recurringId, r.amount) }
    const lp = summaryRow.loanPayments as { loanId: string }[] | null
    if (Array.isArray(lp)) for (const p of lp) paidLoanIds.add(p.loanId)
  }

  const accountDocs = accountRows.map(toAccountDoc)
  const loanDocs = await withEffectiveLoanBalances(loanRows.map(toLoanDoc), userId)
  const savingDocs = savingRows.map(toSavingDoc)
  const recurringDocs = recurringRows.map(toRecurringDoc)

  const accountRowsComputed = buildAccountRows(accountDocs, movementByAccount)
  const accountsPayload = buildAccountsPayload(accountRowsComputed)
  const loansPayload = buildLoansPayload(loanDocs)
  const savingsPayload = buildSavingsPayload(savingDocs)
  const loansSummary = computeLoansSummary(loanDocs)

  const effective = computeEffective(summaryBase, userId, recurringDocs, loanDocs, paidRecurringIds, paidLoanIds, paidRecurringTotals)

  const summary: DashboardSummary = {
    monthKey, ...summaryBase, categories: categoryHierarchy,
    effectiveIncome: effective.effectiveIncome, effectiveExpense: effective.effectiveExpense,
    effectiveFijos: effective.effectiveFijos, effectiveNetBalance: effective.effectiveNetBalance,
  }

  return { monthKey, summary, accounts: accountsPayload, loans: loansPayload, savings: savingsPayload, loansSummary, recurringSummary: effective.recurringSummary, todayExpenses: 0, selectedDayExpenses: 0 }
}

async function getDashboardAsOf(
  userId: string,
  dayKey: string,
): Promise<FinanceDashboard> {
  const monthKey = dayKey.slice(0, 7)
  parseMonthKey(monthKey)

  const { accountRows, loanRows, savingRows, recurringRows, categoryRows, balanceRows } = await loadEntityRows(userId)

  const accountTypeMap = new Map(accountRows.map((a) => [getAccountId(a), a.type]))
  const movementByAccount = new Map<Id<'finance_accounts'>, number>(balanceRows.map((r) => [r.accountId as Id<'finance_accounts'>, r.movement]))
  const activeAccountIds = accountRows.map(getAccountId) as Id<'finance_accounts'>[]

  const accountDocs = accountRows.map(toAccountDoc)
  const loanDocs = await withEffectiveLoanBalances(loanRows.map(toLoanDoc), userId)
  const savingDocs = savingRows.map(toSavingDoc)
  const recurringDocs = recurringRows.map(toRecurringDoc)
  const categoryDocs = categoryRows.map(toCategoryDoc)

  const sharedIds = await getVisibleAccountIds(userId)
  const txCondition = sharedIds.length > 0
    ? or(eq(financeTransactions.userId, userId), inArray(financeTransactions.accountId, sharedIds))
    : eq(financeTransactions.userId, userId)

  const monthComplete = isMonthComplete(monthKey)
  const atEndOfMonth = isEndOfMonth(dayKey)

  if (monthComplete || atEndOfMonth) {
    const db = await getDb()
    const summaryRow = await db.select().from(financeMonthlySummaries)
      .where(and(eq(financeMonthlySummaries.userId, userId), eq(financeMonthlySummaries.monthKey, monthKey)))
      .get()

    const baseTotals = new Map<string, number>()
    if (summaryRow) {
      const ct = summaryRow.categoryTotals as { categoryId: string; amount: number }[] | null
      if (Array.isArray(ct)) for (const c of ct) baseTotals.set(c.categoryId, c.amount)
    }

    const summaryBase = { income: summaryRow?.income ?? 0, expense: summaryRow?.expense ?? 0, creditExpense: summaryRow?.creditExpense ?? 0, netBalance: summaryRow?.netBalance ?? 0 }
    const categoryHierarchy = groupTotalsByCategory(categoryDocs, baseTotals).rows

    const paidRecurringIds = new Set<string>()
    const paidLoanIds = new Set<string>()
    const paidRecurringTotals = new Map<string, number>()
    if (summaryRow) {
      const rt = summaryRow.recurringTransactions as { recurringId: string; amount: number }[] | null
      if (Array.isArray(rt)) for (const r of rt) { paidRecurringIds.add(r.recurringId); paidRecurringTotals.set(r.recurringId, r.amount) }
      const lp = summaryRow.loanPayments as { loanId: string }[] | null
      if (Array.isArray(lp)) for (const p of lp) paidLoanIds.add(p.loanId)
    }

    const effective = computeEffective(summaryBase, userId, recurringDocs, loanDocs, paidRecurringIds, paidLoanIds, paidRecurringTotals)

    const summary: DashboardSummary = {
      monthKey, ...summaryBase, categories: categoryHierarchy,
      effectiveIncome: effective.effectiveIncome, effectiveExpense: effective.effectiveExpense,
      effectiveFijos: effective.effectiveFijos, effectiveNetBalance: effective.effectiveNetBalance,
    }

    const accountRowsComputed = buildAccountRows(accountDocs, movementByAccount)
    const accountsPayload = buildAccountsPayload(accountRowsComputed)
    const loansPayload = buildLoansPayload(loanDocs)
    const savingsPayload = buildSavingsPayload(savingDocs)
    const loansSummary = computeLoansSummary(loanDocs)

    const db2 = await getDb()
    const monthTxs = await db2.select().from(financeTransactions)
      .where(txCondition)

    const filteredTxs = monthTxs.filter((tx) => tx.dayKey >= `${monthKey}-01` && tx.dayKey <= `${monthKey}-31`)

    const dayExpenses = computeDayExpenses(
      filteredTxs.map((tx) => ({ kind: tx.kind, amount: tx.amount, dayKey: tx.dayKey, excludeFromBudget: tx.excludeFromBudget })),
      todayKey(), dayKey,
    )

    return { dayKey, monthKey, summary, accounts: accountsPayload, loans: loansPayload, savings: savingsPayload, loansSummary, recurringSummary: effective.recurringSummary, todayExpenses: dayExpenses.todayExpenses, selectedDayExpenses: dayExpenses.selectedDayExpenses }
  }

  // ── Case 2: Current month, mid-month ────────────────────────────────
  const db = await getDb()
  const allMonthTxs = await db.select().from(financeTransactions)
    .where(txCondition)

  const filteredTxs = allMonthTxs.filter((tx) => tx.dayKey >= `${monthKey}-01` && tx.dayKey <= `${monthKey}-31` && !tx.excludeFromBudget && tx.kind !== 'transfer' && tx.kind !== 'initial_balance' && !isDraftSplit(tx))

  const preDayKeyTxs = filteredTxs.filter((tx) => tx.dayKey <= dayKey)
  const txSummary = summarizeTransactions(
    preDayKeyTxs.map((tx) => ({
      kind: tx.kind, amount: tx.amount, accountId: tx.accountId,
      categoryId: tx.categoryId, recurringId: tx.recurringId, loanId: tx.loanId,
      excludeFromBudget: tx.excludeFromBudget, splitGroupId: tx.splitGroupId,
      splitStatus: tx.splitStatus, savingId: tx.savingId, isSplit: tx.isSplit,
    })),
    accountTypeMap,
  )

  const preNetBalance = txSummary.income - txSummary.expense

  const postDayKey = incrementDayKey(dayKey)
  const postDayTxs = filteredTxs.filter((tx) => tx.dayKey >= postDayKey)

  const postDayMovements = new Map<Id<'finance_accounts'>, number>()
  for (const accountId of activeAccountIds) {
    let sum = 0
    const acctType = accountTypeMap.get(accountId)
    for (const tx of postDayTxs) {
      if (tx.kind === 'transfer') {
        if (tx.accountId === accountId) sum -= tx.amount
        if (tx.toAccountId === accountId) sum += tx.amount
      } else if (tx.kind === 'initial_balance') {
        if (tx.accountId === accountId) sum += (acctType === 'credit' ? -tx.amount : tx.amount)
      } else if (tx.kind === 'income') {
        if (tx.accountId === accountId) sum += tx.amount
      } else {
        if (tx.accountId === accountId) sum -= tx.amount
      }
    }
    if (sum !== 0) postDayMovements.set(accountId, sum)
  }

  const adjustedMovementByAccount = new Map<Id<'finance_accounts'>, number>()
  for (const accountId of activeAccountIds) {
    adjustedMovementByAccount.set(accountId, (movementByAccount.get(accountId) ?? 0) - (postDayMovements.get(accountId) ?? 0))
  }

  const postDayLoanPayments = new Map<string, number>()
  for (const tx of postDayTxs) {
    if (tx.kind === 'expense' && tx.loanId && !isDraftSplit(tx)) {
      postDayLoanPayments.set(tx.loanId, (postDayLoanPayments.get(tx.loanId) ?? 0) + tx.amount)
    }
  }
  const adjustedLoanDocs = loanDocs.map((l) => {
    const post = postDayLoanPayments.get(l.id) ?? 0
    if (post > 0) return { ...l, totalPaid: Math.max(0, (l.totalPaid ?? 0) - post) }
    return l
  })

  const postDaySavingContribs = new Map<string, number>()
  for (const tx of postDayTxs) {
    if (tx.kind === 'expense' && tx.savingId && tx.isSplit !== true && !isDraftSplit(tx)) {
      postDaySavingContribs.set(tx.savingId, (postDaySavingContribs.get(tx.savingId) ?? 0) + tx.amount)
    }
  }
  const adjustedSavingDocs = savingDocs.map((s) => {
    const post = postDaySavingContribs.get(s.id) ?? 0
    if (post > 0) return { ...s, totalSaved: Math.max(0, (s.totalSaved ?? 0) - post) }
    return s
  })

  const effective = computeEffective(
    { income: txSummary.income, expense: txSummary.expense }, userId, recurringDocs,
    adjustedLoanDocs, txSummary.paidRecurringIds, txSummary.paidLoanIds, txSummary.paidRecurringTotals,
  )

  const summary: DashboardSummary = {
    monthKey, income: txSummary.income, expense: txSummary.expense,
    creditExpense: txSummary.creditExpense, netBalance: preNetBalance,
    categories: groupTotalsByCategory(categoryDocs, txSummary.baseTotals).rows,
    effectiveIncome: effective.effectiveIncome, effectiveExpense: effective.effectiveExpense,
    effectiveFijos: effective.effectiveFijos, effectiveNetBalance: effective.effectiveNetBalance,
  }

  const accountRowsComputed = buildAccountRows(accountDocs, adjustedMovementByAccount)
  const accountsPayload = buildAccountsPayload(accountRowsComputed)
  const loansPayload = buildLoansPayload(adjustedLoanDocs)
  const savingsPayload = buildSavingsPayload(adjustedSavingDocs)
  const loansSummary = computeLoansSummary(adjustedLoanDocs)

  const dayExpenses = computeDayExpenses(
    filteredTxs.map((tx) => ({ kind: tx.kind, amount: tx.amount, dayKey: tx.dayKey, excludeFromBudget: tx.excludeFromBudget })),
    todayKey(), dayKey,
  )

  return { dayKey, monthKey, summary, accounts: accountsPayload, loans: loansPayload, savings: savingsPayload, loansSummary, recurringSummary: effective.recurringSummary, todayExpenses: dayExpenses.todayExpenses, selectedDayExpenses: dayExpenses.selectedDayExpenses }
}

const measuredRead = <T>(name: string, operation: () => Promise<T>) =>
  measurePerformance(name, operation).then((result) => {
    recordPerformanceEvent({ name: `${name}.result`, data: { result: Array.isArray(result) ? 'array' : 'object' } })
    return result
  })
export const dashboardRepository = {
  getMonthlySummary: (userId: string, monthKey: string) => measuredRead('finance.repository.dashboard-month', () => getMonthlySummary(userId, monthKey)),
  listMonthlySummaries: (userId: string) => measuredRead('finance.repository.dashboard-months', () => listMonthlySummaries(userId)),
  getFullDashboard: (userId: string, monthKey: string) => measuredRead('finance.repository.dashboard-full', () => getFullDashboard(userId, monthKey)),
  getDashboardAsOf: (userId: string, dayKey: string) => measuredRead('finance.repository.dashboard-as-of', () => getDashboardAsOf(userId, dayKey)),
}
