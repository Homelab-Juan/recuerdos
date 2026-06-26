/**
 * Derives the set of active months (1-12) for a recurring's cadence.
 *
 * This is a pure, unit-testable function that answers: "in which months
 * of a given year does this recurring fire?" — independent of today's
 * date, independent of whether a transaction has been materialized.
 *
 * This is the canonical source of truth for deriving the `activeMonths`
 * array that will be stored on a `finance_budget_rules` row when a
 * recurring is promoted to a budget rule.
 *
 * Frequency semantics (from `getDueDatesInMonth` + `isDueToday`):
 *
 * | Frequency        | Semantics                                                      | Active months              |
 * |------------------|----------------------------------------------------------------|----------------------------|
 * | `daily`          | Fires every calendar day                                        | All 12 months              |
 * | `weekly`         | Fires on a specific day-of-week each week                       | All 12 months              |
 * | `semiMonthly`    | Fires on two specific days of each month                        | All 12 months              |
 * | `monthly`        | Fires once per month on `dayOfMonth`                            | All 12 months              |
 * | `intervalMonths` | Fires every N months on `dayOfMonth` (N >= 2)                   | Subset of 12 months        |
 * | `yearly`         | Fires once per year on `monthOfYear`/`dayOfMonth`               | 1 month (monthOfYear)      |
 * | `intervalYears`  | Fires every N years on `monthOfYear`/`dayOfMonth` (N >= 2)      | 1 month (monthOfYear)      |
 */

export type RecurringFrequency =
  | "daily"
  | "weekly"
  | "semiMonthly"
  | "monthly"
  | "intervalMonths"
  | "yearly"
  | "intervalYears";

export interface RecurringCadence {
  frequency: RecurringFrequency;
  /** 1-12, required for yearly/intervalYears. Ignored for others. */
  monthOfYear?: number;
  /** >= 2, required for intervalMonths/intervalYears. Ignored for others. */
  interval?: number;
  /** Creation timestamp (ms). Required for intervalMonths to compute offset. */
  createdAt?: number;
}

/**
 * Returns a sorted array of active month numbers (1-12) for a recurring's
 * cadence. For frequencies that fire every month (daily, weekly, semiMonthly,
 * monthly), returns [1,2,...,12]. For yearly/intervalYears, returns the
 * single `monthOfYear`. For intervalMonths, returns the months that align
 * with the interval from `createdAt`.
 */
export function deriveActiveMonths(cadence: RecurringCadence): number[] {
  const { frequency, monthOfYear, interval, createdAt } = cadence;

  switch (frequency) {
    case "daily":
    case "weekly":
    case "semiMonthly":
    case "monthly":
      // These fire every month of every year.
      return [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];

    case "intervalMonths": {
      // Fires every N months starting from createdAt.
      // Compute which months within a year align with the interval.
      const intervalValue = interval ?? 1;
      if (!createdAt) return [];

      const created = new Date(createdAt);
      const createdMonthIndex = created.getUTCMonth(); // 0-based

      const active: number[] = [];
      for (let m = 0; m < 12; m++) {
        const offset = m - createdMonthIndex;
        if (offset >= 0 && offset % intervalValue === 0) {
          active.push(m + 1); // convert to 1-based
        }
      }
      return active;
    }

    case "yearly":
    case "intervalYears": {
      // Fires once per cycle on a specific month.
      // The active months are just monthOfYear (single element).
      if (monthOfYear && monthOfYear >= 1 && monthOfYear <= 12) {
        return [monthOfYear];
      }
      return [];
    }

    default:
      return [];
  }
}
