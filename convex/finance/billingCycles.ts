// ── Billing cycle math + timezone helpers ─────────────────────────────────
//
// Pure functions; no Convex deps. Lives outside the persistence layer so
// the math can be unit-tested in milliseconds and reused by both the
// production cycle-open/close flow and the tests.
//
// The credit-card cycle is defined as the half-open range
//   [resetDay of month M-1, resetDay of month M)
// in the credit account's timezone. `resetDay = 0` means "last day of
// the month" and is resolved to the actual last day (28/29/30/31) per
// month.
//
// The cycle has TWO event instants, computed from the same
// configuration but at different days of the cycle's end month:
//
//   resetAtMs   = 00:00 local on `cycleEndDayKey` in the account's
//                 timezone. The cycle stops accepting new
//                 accumulation; the next cycle opens and starts
//                 accumulating. The cycle transitions to
//                 `pending_payment`.
//
//   paymentAtMs = `paymentDay` of the cycle's end month at
//                 `closingTime` in the account's timezone. The
//                 auto-generated payment transaction is created in
//                 the parent checking account. The cycle transitions
//                 to `closed`.
//
// `paymentAtMs` is the rename of the prior `closeAtMs`. In the prior
// model the two events were conflated and the cycle kept
// accumulating through `paymentAtMs` — see the Phase A design notes
// for the rationale.
//
// ── Why hand-rolled timezone math ──────────────────────────────────────
//
// The project has no timezone-aware date library (date-fns-tz, luxon,
// dayjs+tz, moment-timezone). Verified against package.json and
// node_modules in PR-prep. Convex's runtime is Node-based, so we use
// the native Intl.DateTimeFormat with `timeZoneName: "longOffset"` to
// read the UTC offset of a timezone at a given instant — a single
// formatted string ("GMT+02:00" / "GMT-05:00" / "GMT") that is
// runtime-stable across Node versions, more so than reformatting
// individual time parts. Avoids the historical "hour === 24" midnight
// quirk in older Intl implementations.

const CLOSING_TIME_REGEX = /^([01]\d|2[0-3]):[0-5]\d$/;

export type CycleConfig = {
  resetDay: number; // 1..31 or 0 (last day of month)
  paymentDay: number; // 1..31 or 0 (last day of month)
  closingTime: string; // "HH:mm"
  timezone: string; // IANA, e.g. "Europe/Madrid"
};

export type Cycle = {
  cycleStartDayKey: string; // YYYY-MM-DD inclusive
  cycleEndDayKey: string; // YYYY-MM-DD exclusive
  /**
   * Epoch ms of the reset event. The cycle stops accepting new
   * accumulation; the next cycle opens. Computed as 00:00 local on
   * `cycleEndDayKey` in the account's timezone. Re-derivable from
   * `(cycleEndDayKey, timezone)`, not stored on the row.
   */
  resetAtMs: number;
  /**
   * Epoch ms of the payment event. The auto-generated payment
   * transaction is created in the parent checking account. Computed
   * as `paymentDay` of the cycle's end month at `closingTime` in
   * the account's timezone. Re-derivable from `(cycleEndDayKey,
   * paymentDay, closingTime, timezone)`, not stored on the row.
   * Renamed from the prior `closeAtMs`.
   */
  paymentAtMs: number;
  openAtMs: number; // epoch ms of cycle start (00:00 local on start day)
};

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

function formatYMD(year: number, month: number, day: number): string {
  return `${year}-${pad(month)}-${pad(day)}`;
}

function getLastDayOfMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function resolveDayOfMonth(dayOfMonth: number, year: number, month: number): number {
  if (dayOfMonth === 0) return getLastDayOfMonth(year, month);
  return Math.min(dayOfMonth, getLastDayOfMonth(year, month));
}

function validateConfig(config: CycleConfig): void {
  if (!(config.resetDay >= 0 && config.resetDay <= 31)) {
    throw new Error("resetDay must be 0..31");
  }
  if (!(config.paymentDay >= 0 && config.paymentDay <= 31)) {
    throw new Error("paymentDay must be 0..31");
  }
  if (!CLOSING_TIME_REGEX.test(config.closingTime)) {
    throw new Error("closingTime must match HH:mm");
  }
  try {
    new Intl.DateTimeFormat(undefined, { timeZone: config.timezone });
  } catch {
    throw new Error("Invalid timezone");
  }
}

// ── Timezone helpers (exported for tests + production `paymentAtMs`) ─────

function getTimezoneOffsetMs(utcMs: number, timezone: string): number {
  const dtf = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    timeZoneName: "longOffset",
  });
  const parts = dtf.formatToParts(new Date(utcMs));
  const offsetPart = parts.find((p) => p.type === "timeZoneName")?.value ?? "GMT";
  const match = offsetPart.match(/^GMT(?:([+-])(\d{2}):(\d{2}))?$/);
  if (!match || match[1] === undefined) return 0;
  const sign = match[1] === "+" ? 1 : -1;
  const hours = Number(match[2]);
  const minutes = Number(match[3]);
  return sign * (hours * 60 + minutes) * 60_000;
}

// Exported for the test suite (regression guard on the longOffset parser).
export { getTimezoneOffsetMs };

/**
 * Returns the UTC epoch ms for a specific local time in the given IANA
 * timezone. E.g. the user's bank close at 00:13 Madrid on 2024-02-29:
 *   localTimeToUtcMs(2024, 2, 29, 0, 13, "Europe/Madrid")
 *     → ms of 2024-02-28 23:13 UTC (winter time, Madrid UTC+1)
 */
export function localTimeToUtcMs(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timezone: string,
): number {
  const utcGuess = Date.UTC(year, month - 1, day, hour, minute, 0);
  const offsetMs = getTimezoneOffsetMs(utcGuess, timezone);
  return utcGuess - offsetMs;
}

/**
 * Converts a YYYY-MM-DD day key, interpreted as 00:00 local in the
 * given timezone, to the corresponding UTC epoch ms.
 */
export function dayKeyToUtcMsInTz(dayKey: string, timezone: string): number {
  const match = dayKey.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) {
    throw new Error(`Invalid dayKey: ${dayKey}`);
  }
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  if (!Number.isFinite(y) || !Number.isFinite(m) || !Number.isFinite(d)) {
    throw new Error(`Invalid dayKey: ${dayKey}`);
  }
  const utcGuess = Date.UTC(y, m - 1, d, 0, 0, 0);
  const offsetMs = getTimezoneOffsetMs(utcGuess, timezone);
  return utcGuess - offsetMs;
}

/**
 * Returns the YYYY-MM-DD day key for a UTC instant, interpreted in the
 * given timezone. Uses the en-CA locale which formats dates as
 * YYYY-MM-DD (verified stable across Node versions and browsers).
 */
export function dayKeyFromUtcMs(utcMs: number, timezone: string): string {
  const dtf = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  return dtf.format(new Date(utcMs));
}

// ── Cycle math ─────────────────────────────────────────────────────────

/**
 * Computes the cycle whose half-open range [start, end) contains the
 * given instant (interpreted in the credit account's timezone). The
 * range is determined by `resetDay`; the two event instants are:
 *
 *   - `resetAtMs`   = 00:00 local on `cycleEndDayKey` in tz. The
 *                     cycle stops accumulating; the next cycle opens.
 *   - `paymentAtMs` = `paymentDay` of the end month at
 *                     `closingTime` in tz. The auto-generated
 *                     payment is created.
 *
 * `paymentDay` may resolve to a different day than `resetDay` (e.g.
 * resetDay=26, paymentDay=0 → range ends on the 26th, payment on the
 * last day of the month). The two values are decoupled.
 */
export function getCycleForDate(config: CycleConfig, dateMs: number): Cycle {
  validateConfig(config);

  const tzDayKey = dayKeyFromUtcMs(dateMs, config.timezone);
  const parts = tzDayKey.split("-").map(Number);
  const year = parts[0];
  const month = parts[1]; // 1..12
  const day = parts[2]; // 1..31

  const currentMonthReset = resolveDayOfMonth(config.resetDay, year, month);

  // Determine which month the cycle's range starts in. If the day-of-month
  // is >= the current month's resolved resetDay, the cycle started this
  // month; otherwise last month.
  let startYear: number;
  let startMonth: number;
  if (day >= currentMonthReset) {
    startYear = year;
    startMonth = month;
  } else {
    if (month === 1) {
      startYear = year - 1;
      startMonth = 12;
    } else {
      startYear = year;
      startMonth = month - 1;
    }
  }

  const startDay = resolveDayOfMonth(config.resetDay, startYear, startMonth);
  const cycleStartDayKey = formatYMD(startYear, startMonth, startDay);

  // End month is start month + 1.
  let endYear: number;
  let endMonth: number;
  if (startMonth === 12) {
    endYear = startYear + 1;
    endMonth = 1;
  } else {
    endYear = startYear;
    endMonth = startMonth + 1;
  }
  const endDay = resolveDayOfMonth(config.resetDay, endYear, endMonth);
  const cycleEndDayKey = formatYMD(endYear, endMonth, endDay);

  // Reset event: 00:00 local on cycleEndDayKey in the account's tz.
  // The cycle stops accumulating; the next cycle opens and starts
  // accumulating.
  const resetAtMs = dayKeyToUtcMsInTz(cycleEndDayKey, config.timezone);

  // Payment event: paymentDay of the end month at closingTime in tz.
  const paymentAtMs = computePaymentAtMs(
    cycleEndDayKey,
    config.paymentDay,
    config.closingTime,
    config.timezone,
  );

  // openAtMs: midnight local on cycleStartDayKey in tz.
  const openAtMs = dayKeyToUtcMsInTz(cycleStartDayKey, config.timezone);

  return { cycleStartDayKey, cycleEndDayKey, resetAtMs, paymentAtMs, openAtMs };
}

/**
 * Computes the payment instant for a cycle from its end-day key and
 * the snapshotted payment config. Used by the reset mutation to
 * schedule the close at `paymentAtMs` from the cycle row's own
 * snapshots (NOT the account's current values — see Q4 design
 * decision: open-time pinning).
 *
 * Pure; safe to import from tests and from the form's shared
 * validation helper.
 */
export function computePaymentAtMs(
  cycleEndDayKey: string,
  paymentDay: number,
  closingTime: string,
  timezone: string,
): number {
  const match = cycleEndDayKey.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) throw new Error(`Invalid cycleEndDayKey: ${cycleEndDayKey}`);
  const endYear = Number(match[1]);
  const endMonth = Number(match[2]);
  const resolvedPaymentDay = resolveDayOfMonth(paymentDay, endYear, endMonth);
  const [hh, mm] = closingTime.split(":").map(Number);
  if (!Number.isFinite(hh) || !Number.isFinite(mm)) {
    throw new Error(`Invalid closingTime: ${closingTime}`);
  }
  return localTimeToUtcMs(endYear, endMonth, resolvedPaymentDay, hh, mm, timezone);
}

/**
 * Computes the cycle that starts where the given closed cycle's range
 * ended. The close event of the previous cycle is not relevant here —
 * the next cycle's range begins at `closedCycleEndDayKey` regardless of
 * when the previous cycle's close event fires.
 */
export function getNextCycleFromClose(config: CycleConfig, closedCycleEndDayKey: string): Cycle {
  const startMs = dayKeyToUtcMsInTz(closedCycleEndDayKey, config.timezone);
  return getCycleForDate(config, startMs);
}

/**
 * Convenience: the cycle whose range contains "now" (in the credit
 * account's timezone). Used by cycleOpen.ts to open a cycle when an
 * account is created.
 */
export function getCurrentOpenCycle(config: CycleConfig): Cycle {
  return getCycleForDate(config, Date.now());
}
