# Design: Sinking-Fund Math, Timeline, and Coverage

status: done
summary: Define a pure, deterministic TypeScript contract for monthly quotas,
recurrence occurrences, timeline aggregation, selected-month funding,
rollover/catch-up, progress, and gross/net reservation coverage.
adr: none

## Scope and architecture

This artifact specifies only value objects and pure functions for the Wealth
domain. The implementation belongs in `lib/finance/sinkingFundMath.ts`, with
tests in `lib/finance/sinkingFundMath.test.ts` and any small shared value types
in `lib/types/finance.ts`. It must not import SQLite, Convex, repositories,
hooks, UI, dates parsed as local timestamps, or network code. Persistence and
presentation remain outside this boundary.

The public API should use ISO calendar month keys (`YYYY-MM`) and ISO calendar
dates (`YYYY-MM-DD`) as strings. Month arithmetic is integer year/month
arithmetic, never `new Date("...")`; malformed values are rejected at the
boundary and produce stable empty/zero results rather than exceptions.

## Interfaces

The exact property names may follow existing finance type conventions, but the
following shapes and meanings are required:

```ts
type MonthKey = `${number}-${number}`; // runtime validated as YYYY-MM
type QuotaMode = "fixed_annual" | "due_date";
type Cadence = "annual" | "semi_annual";
type ProgressState = "unfunded" | "partial" | "funded" | "overfunded";
type CoverageState = "covered" | "partial" | "uncovered" | "not_required";

interface SinkingFundMathInput {
  targetAmount: number;
  quotaMode: QuotaMode;
  dueDate?: string;             // YYYY-MM-DD
  today: string;                // YYYY-MM-DD
}

interface MonthlyQuotaResult {
  quota: number;
  monthsRemaining: number;
  valid: boolean;
  pastDue: boolean;
}

interface SinkingFundOccurrence {
  month: MonthKey;
  dueMonth: boolean;
  quota: number;
}

interface SinkingFundTimelineEntry {
  month: MonthKey;
  required: number;
  funded: number;
  remaining: number;
  occurrences: number;
  pastDue: boolean;
}

interface FundingRecord { fundId: string; month: MonthKey; amount: number; }

interface SelectedMonthFunding {
  month: MonthKey;
  required: number;
  funded: number;
  remaining: number;
  rollover: number;
  catchUp: number;
  pastDue: boolean;
}

interface CoverageResult {
  required: number;
  available: number;
  covered: number;
  shortfall: number;
  state: CoverageState;
}
```

Required pure functions are:

- `calculateMonthlyQuota(input): MonthlyQuotaResult`
- `getSinkingFundOccurrences(fund, range): SinkingFundOccurrence[]`
- `buildSinkingFundTimeline(funds, year, today, funding): SinkingFundTimelineEntry[]`
- `calculateSelectedMonthFunding(fund, month, funding, options?): SelectedMonthFunding`
- `calculateSinkingFundProgress(required, funded): { required, funded, remaining, percentage, state }`
- `calculateCoverage(required, available): CoverageResult`
- `calculateAggregateCoverage(reservations, savingsBalance): CoverageResult`

`funding` accepts duplicate records. The math layer groups by fund and month
and sums finite non-negative amounts; invalid records, inactive/archived funds,
and records with invalid keys are ignored. Callers can pass either records or a
pre-grouped map, but aggregation must have one canonical implementation.

## Deterministic semantics and invariants

1. Amounts must be finite. Target amounts, quotas, funding, balances, required,
   and reservations are clamped to zero when non-positive or invalid. No
   function throws for bad user data.
2. A fixed annual quota is `targetAmount / 12`; a due-date quota is
   `targetAmount / inclusiveMonths(todayMonth, dueMonth)`. Inclusive months are
   one for the current due month. A due date before the current month is
   `monthsRemaining: 0`, `pastDue: true`, and quota zero until catch-up is
   explicitly requested.
3. Annual recurrence emits the due month once per calendar year. Semi-annual
   recurrence emits due month and the month six calendar months later, including
   the latter occurrence when it crosses a year boundary. Range expansion uses
   a set of month keys, so overlapping inputs never double-count an occurrence.
4. Timeline output is sorted ascending by month and covers January through the
   requested year’s due month (not months after the due month). Each occurrence
   contributes its quota exactly once. Duplicate funds/occurrences are merged.
5. `required` is the sum of occurrence quotas for the month. `funded` is the
   sum of all matching valid funding records, including overfunding. `remaining`
   is `max(required - funded, 0)`. Overfunding does not roll automatically.
6. Rollover is explicitly opt-in: prior positive surplus may be supplied as an
   option and is included in funded capacity for the selected month, without
   rewriting historical funding. Catch-up is also explicit: for a past-due
   target, the caller supplies the amount/month range to catch up; ordinary
   quota calculation never silently creates it. The result reports rollover
   and catch-up separately and never counts either twice.
7. Progress percentage is zero for zero required, otherwise
   `min(funded / required, 1) * 100`. State is `unfunded` at zero, `partial`
   below required, `funded` at required, and `overfunded` above required.
8. Coverage compares savings capacity against gross reservations or against a
   caller-provided net available balance. Gross required reservations are never
   subtracted twice. Required zero is `not_required`; otherwise available >=
   required is `covered`, available > 0 is `partial`, and zero is `uncovered`.
   Aggregate coverage sums valid reservations before applying the same rule.

## Boundary examples

- `targetAmount=1200`, fixed annual => `100` every month.
- Today `2026-01-15`, due `2026-04-01` => inclusive months `4`, quota is
  `targetAmount / 4`; today `2026-05-01` is past due and has zero ordinary quota.
- Annual due month `2026-11` emits `2026-11`; the next annual occurrence is
  `2027-11`, never `2026-12`.
- Semi-annual due month `2026-11` emits `2026-11` and `2027-05`; a requested
  range containing both years emits each once.
- Required `100`, duplicate funding `40` and `35` => funded `75`, remaining
  `25`, progress `partial`; adding `25` makes it `funded`.
- Required `100`, available `0`, `40`, and `100` produce `uncovered`,
  `partial`, and `covered`; required `0` produces `not_required`.

## Edge decisions and compatibility

- Archived funds remain readable to callers but contribute no new timeline
  occurrences or aggregate requirements. Historical funding is not deleted by
  this math layer.
- Invalid dates/month keys, missing due dates for due-date mode, negative
  amounts, and non-finite numbers have non-throwing zero/empty behavior. The
  implementation must document this at exported boundaries and keep valid
  records from being inflated by invalid data.
- Month and date validation is strict (zero-padded Gregorian month/day ranges),
  while calendar arithmetic is timezone-independent. The API should return
  fresh arrays/objects and must not mutate caller input.
- If an existing finance type already names a progress or coverage state, use
  that canonical union rather than introducing a duplicate. Add only the
  value objects needed by these pure functions; do not add persistence models.

## Validation

Builder tests must cover fixed annual, due-date inclusive months, current and
past due dates, zero/invalid inputs, month boundaries, annual and cross-year
semi-annual occurrences, duplicate timeline inputs, archived funds, duplicate
funding, rollover, explicit catch-up, progress states, and individual plus
aggregate gross/net coverage. Confirm imports are pure and run the task’s
focused suite, typecheck, lint, domain checks, and `git diff --check` during
the BUILD/REVIEW phases.
