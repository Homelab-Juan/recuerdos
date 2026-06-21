// ── Month-key arithmetic ────────────────────────────────────────────────────
//
// Pure helpers for working with "YYYY-MM" strings. Used by:
//   - `archiveBudgetRuleFromMonth` (preserves past budgets).
//   - `getYearlyLoansProjection` (year-aware loan totals).
//   - The new `getBudgetTreeForYear` (12-month engine projection).
//
// UTC-consistent with the rest of the finance code: month math is
// done in UTC to avoid server-timezone drift. The "YYYY-MM" format
// is lexicographically sortable, which lets us use `<` / `>` to
// compare month keys without converting to a Date.

/**
 * Validates that `monthKey` is a "YYYY-MM" string with a valid
 * 1-12 month. Throws a clear error otherwise.
 */
export function validateMonthKeyShape(monthKey: string): void {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(monthKey)) {
    throw new Error(`monthKey inválido: ${monthKey}`);
  }
}

/**
 * Shifts a monthKey by `delta` months (positive = forward). Uses
 * UTC arithmetic so the result is stable across server timezones.
 */
export function shiftMonth(monthKey: string, delta: number): string {
  const [yStr, mStr] = monthKey.split("-");
  const y = Number(yStr);
  const m = Number(mStr);
  if (!y || !m) throw new Error(`monthKey inválido: ${monthKey}`);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

/**
 * Returns every monthKey in `[startInclusive, endExclusive)`.
 * `startInclusive < endExclusive` (lexicographic, "YYYY-MM").
 * Used for monthly rules where every month in the range
 * contributes to the planned amount.
 */
export function enumerateMonths(startInclusive: string, endExclusive: string): string[] {
  const out: string[] = [];
  let cur = startInclusive;
  while (cur < endExclusive) {
    out.push(cur);
    cur = shiftMonth(cur, 1);
  }
  return out;
}

/**
 * Like `enumerateMonths` but only includes months whose month
 * number matches `monthOfYear`. Used for yearly rules (e.g.
 * "100 in August each year") — the past preservation is the
 * matching months, not every month in the range.
 */
export function enumerateYearlyMonths(
  startInclusive: string,
  endExclusive: string,
  monthOfYear: number,
): string[] {
  const out: string[] = [];
  let cur = startInclusive;
  while (cur < endExclusive) {
    if (Number(cur.slice(5, 7)) === monthOfYear) {
      out.push(cur);
    }
    cur = shiftMonth(cur, 1);
  }
  return out;
}

/**
 * The 12 month keys of `year` in chronological order
 * ("YYYY-01" through "YYYY-12"). Used by the year grid view and
 * the yearly loan projection.
 */
export function monthsInYear(year: number): string[] {
  return enumerateMonths(`${year}-01`, `${year + 1}-01`);
}

/**
 * Counts the number of months in `[startInclusive, endExclusive)`.
 * Same arithmetic as `enumerateMonths.length` but without the
 * array allocation. Used by the yearly loan projection.
 */
export function countMonths(startInclusive: string, endExclusive: string): number {
  let count = 0;
  let cur = startInclusive;
  while (cur < endExclusive) {
    count += 1;
    cur = shiftMonth(cur, 1);
  }
  return count;
}

/**
 * Converts a "YYYY-MM-DD" day key (UTC) into the "YYYY-MM" month
 * key for the date. Used by the yearly loan projection to take
 * a loan's `startDate` and compute its active month range.
 */
export function monthKeyFromDate(date: string | Date): string {
  const d = typeof date === "string" ? new Date(`${date}T00:00:00Z`) : date;
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}
