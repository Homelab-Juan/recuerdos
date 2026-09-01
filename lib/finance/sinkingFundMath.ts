import type { SinkingFund, SinkingFundCoverageState, SinkingFundProgressState, SinkingFundQuotaMode } from '@/lib/types/finance'

export type QuotaMode = SinkingFundQuotaMode
export type Cadence = 'annual' | 'semi_annual'
export type ProgressState = SinkingFundProgressState
export type CoverageState = SinkingFundCoverageState
export type MonthKey = `${number}-${number}`

export interface SinkingFundMathInput { targetAmount: number; quotaMode: QuotaMode; dueDate?: string; today: string }
export interface MonthlyQuotaResult { quota: number; monthsRemaining: number; valid: boolean; pastDue: boolean }
export interface SinkingFundOccurrence { month: MonthKey; dueMonth: boolean; quota: number }
export interface SinkingFundTimelineEntry { month: MonthKey; required: number; funded: number; remaining: number; occurrences: number; pastDue: boolean }
export interface FundingRecord { fundId: string; month: MonthKey; amount: number }
export interface SelectedMonthFunding { month: MonthKey; required: number; funded: number; remaining: number; rollover: number; catchUp: number; pastDue: boolean }
export interface ProgressResult { required: number; funded: number; remaining: number; percentage: number; state: ProgressState }
export interface CoverageResult { required: number; available: number; covered: number; shortfall: number; state: CoverageState }
export interface SinkingFundRange { startMonth: string; endMonth: string }
export interface SelectedMonthOptions { today?: string; rollover?: number; catchUp?: number }

const MONTH = /^(\d{4})-(0[1-9]|1[0-2])$/
const DAY = /^(\d{4})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/
const positive = (n: number | undefined): number => Number.isFinite(n) && (n as number) > 0 ? n as number : 0
const isDate = (date: string | undefined): boolean => {
  if (typeof date !== 'string' || !DAY.test(date)) return false
  const year = Number(date.slice(0, 4)), month = Number(date.slice(5, 7)), day = Number(date.slice(8, 10))
  if (year === 0) return false
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
  return day <= days[month - 1]
}
const monthOf = (date: string | undefined): string | null => isDate(date) ? date!.slice(0, 7) : null
const validMonth = (value: string): value is MonthKey => typeof value === 'string' && MONTH.test(value) && value.slice(0, 4) !== '0000'
const index = (month: string): number => { const match = MONTH.exec(month); return match ? Number(match[1]) * 12 + Number(match[2]) - 1 : NaN }
const key = (value: number): MonthKey => `${Math.floor(value / 12).toString().padStart(4, '0')}-${String(value % 12 + 1).padStart(2, '0')}` as MonthKey
const cadenceOf = (fund: SinkingFund): Cadence => fund.cadence
const fundId = (fund: SinkingFund | null | undefined): string => String(fund?.id ?? '')
const isUsableFund = (fund: SinkingFund | null | undefined): fund is SinkingFund => Boolean(
  fund?.isActive && fundId(fund) && isDate(fund.dueDate) && positive(fund.amount) &&
  (fund.cadence === 'annual' || fund.cadence === 'semi_annual') &&
  (fund.quotaMode === 'fixed' || fund.quotaMode === 'due_date'),
)

/**
 * Calculates a fixed or due-date quota. Malformed records/keys, inactive or
 * archived funds when represented at this boundary, and non-finite or
 * non-positive amounts return a stable zero/invalid result without throwing.
 */
export function calculateMonthlyQuota(input: SinkingFundMathInput): MonthlyQuotaResult {
  const target = positive(input?.targetAmount)
  const today = monthOf(input?.today)
  const due = monthOf(input?.dueDate)
  if (!target || !today || !input || (input.quotaMode !== 'fixed' && input.quotaMode !== 'due_date')) return { quota: 0, monthsRemaining: 0, valid: false, pastDue: false }
  if (input.quotaMode === 'fixed') return { quota: target / 12, monthsRemaining: 12, valid: true, pastDue: false }
  if (!due) return { quota: 0, monthsRemaining: 0, valid: false, pastDue: false }
  const monthsRemaining = Math.max(0, index(due) - index(today) + 1)
  return { quota: monthsRemaining ? target / monthsRemaining : 0, monthsRemaining, valid: true, pastDue: monthsRemaining === 0 }
}

/**
 * Returns each valid active-fund occurrence in the inclusive range, once.
 * Malformed records or month keys, archived/inactive funds, and non-finite or
 * non-positive amounts return an empty array without throwing.
 */
export function getSinkingFundOccurrences(fund: SinkingFund, range: SinkingFundRange): SinkingFundOccurrence[] {
  if (!isUsableFund(fund) || !validMonth(range?.startMonth) || !validMonth(range?.endMonth) || index(range.endMonth) < index(range.startMonth)) return []
  const start = index(range.startMonth), end = index(range.endMonth), due = fund.dueDate.slice(0, 7)
  const step = cadenceOf(fund) === 'semi_annual' ? 6 : 12
  // Recurrence is anchored at the due month.  In particular, a range that
  // starts before the due month must not manufacture a prior occurrence.
  const first = index(due)
  const firstOccurrence = Math.max(first, start)
  const output: SinkingFundOccurrence[] = []
  for (let n = Math.ceil((firstOccurrence - first) / step); first + n * step <= end; n += 1) {
    const occurrence = first + n * step
    if (occurrence >= start) {
      const annualQuota = cadenceOf(fund) === 'semi_annual' ? positive(fund.amount) / 6 : positive(fund.amount) / 12
      const dueQuota = fund.quotaMode === 'due_date'
        ? calculateMonthlyQuota({ targetAmount: positive(fund.amount), quotaMode: 'due_date', dueDate: fund.dueDate, today: `${range.startMonth}-01` }).quota
        : annualQuota
    if (Number.isFinite(dueQuota) && dueQuota > 0) {
      const occurrenceMonth = key(occurrence)
      output.push({ month: occurrenceMonth, dueMonth: occurrenceMonth === due, quota: dueQuota })
    }
    }
  }
  return output
}

function fundingTotal(funding: FundingRecord[] | Record<string, FundingRecord[]> | undefined, id: string, month: string): number {
  const records = Array.isArray(funding) ? funding : Object.values(funding ?? {}).flat()
  return records.filter(record => String(record?.fundId) === id && record?.month === month && validMonth(record.month) && Number.isFinite(record.amount)).reduce((sum, record) => {
    const next = sum + positive(record.amount)
    return Number.isFinite(next) ? next : sum
  }, 0)
}

/**
 * Builds sorted January-through-due-month entries from valid active funds.
 * Malformed funds/funding, invalid keys, archived funds, and non-finite or
 * non-positive values are ignored; this function never throws or mutates input.
 */
export function buildSinkingFundTimeline(funds: SinkingFund[], year: number, today: string, funding: FundingRecord[] = []): SinkingFundTimelineEntry[] {
  if (!Array.isArray(funds) || !Number.isInteger(year) || year < 1 || year > 9999 || !isDate(today)) return []
  const unique = new Map<string, SinkingFund>()
  for (const fund of funds ?? []) if (isUsableFund(fund) && !unique.has(fundId(fund))) unique.set(fundId(fund), fund)
  const dueMonth = Math.max(0, ...Array.from(unique.values()).map(fund => Number(fund.dueDate.slice(5, 7))))
  const entries = new Map<string, SinkingFundTimelineEntry>()
  for (let month = 1; month <= dueMonth; month += 1) {
    const monthKey = `${year}-${String(month).padStart(2, '0')}` as MonthKey
    entries.set(monthKey, { month: monthKey, required: 0, funded: 0, remaining: 0, occurrences: 0, pastDue: index(monthKey) < index(today.slice(0, 7)) })
  }
  for (const fund of unique.values()) for (const occurrence of getSinkingFundOccurrences(fund, { startMonth: `${year}-01`, endMonth: `${year}-${String(dueMonth).padStart(2, '0')}` })) {
    const entry = entries.get(occurrence.month)
    if (!entry) continue
    entry.required += occurrence.quota
    entry.funded += fundingTotal(funding, fundId(fund), occurrence.month)
    entry.occurrences += 1
    entry.remaining = Math.max(entry.required - entry.funded, 0)
  }
  return Array.from(entries.values())
}

/**
 * Calculates recorded funding plus explicitly supplied rollover and catch-up.
 * Malformed records/keys, inactive or archived funds, and non-finite or
 * non-positive amounts become zero; malformed options are ignored. Inputs are
 * never mutated and this boundary never throws.
 */
export function calculateSelectedMonthFunding(fund: SinkingFund, month: MonthKey, funding: FundingRecord[] = [], options: SelectedMonthOptions = {}): SelectedMonthFunding {
  const safeOptions = options !== null && typeof options === 'object' ? options : {}
  const today = monthOf(safeOptions.today) ?? month
  const occurrence = validMonth(month) && isUsableFund(fund) ? getSinkingFundOccurrences(fund, { startMonth: month, endMonth: month })[0] : undefined
  const required = occurrence?.quota ?? 0
  const rollover = positive(safeOptions.rollover), catchUp = positive(safeOptions.catchUp)
  const funded = fundingTotal(funding, fundId(fund), month) + rollover + catchUp
  return { month, required, funded, remaining: Math.max(required - funded, 0), rollover, catchUp, pastDue: validMonth(month) && index(month) < index(today) }
}

/**
 * Normalizes malformed, non-finite, and non-positive required/funded values
 * to zero and returns a deterministic result without throwing.
 */
export function calculateSinkingFundProgress(required: number, funded: number): ProgressResult {
  const safeRequired = positive(required), safeFunded = positive(funded)
  const state: ProgressState = safeRequired === 0 ? 'unfunded' : safeFunded === 0 ? 'unfunded' : safeFunded < safeRequired ? 'partial' : safeFunded === safeRequired ? 'funded' : 'overfunded'
  return { required: safeRequired, funded: safeFunded, remaining: Math.max(safeRequired - safeFunded, 0), percentage: safeRequired ? Math.min(safeFunded / safeRequired, 1) * 100 : 0, state }
}

/**
 * Compares normalized gross required capacity with availability. Malformed,
 * non-finite, and non-positive amounts or balances normalize to zero; this
 * boundary never throws.
 */
export function calculateCoverage(required: number, available: number): CoverageResult {
  const safeRequired = positive(required), safeAvailable = positive(available), covered = Math.min(safeRequired, safeAvailable)
  return { required: safeRequired, available: safeAvailable, covered, shortfall: Math.max(safeRequired - safeAvailable, 0), state: safeRequired === 0 ? 'not_required' : safeAvailable >= safeRequired ? 'covered' : safeAvailable > 0 ? 'partial' : 'uncovered' }
}

/**
 * Sums valid reservation amounts once. Malformed records, inactive/archived
 * records where supplied, and non-finite or non-positive amounts/balances are
 * ignored or normalized to zero; malformed input never throws.
 */
export function calculateAggregateCoverage(reservations: (number | { required: number })[], savingsBalance: number): CoverageResult {
  const required = (Array.isArray(reservations) ? reservations : []).reduce<number>((sum, item) => {
    const amount: number = typeof item === 'number' ? item : (item?.required ?? 0)
    return sum + positive(amount)
  }, 0)
  return calculateCoverage(required, savingsBalance)
}
