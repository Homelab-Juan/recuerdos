/// <reference types="vite/client" />
import { describe, expect, test } from "vitest";

import {
  computePaymentAtMs,
  dayKeyFromUtcMs,
  dayKeyToUtcMsInTz,
  getCycleForDate,
  getNextCycleFromClose,
  getTimezoneOffsetMs,
  localTimeToUtcMs,
  resolveDayOfMonth,
  type CycleConfig,
} from "./billingCycles";

// ── Helpers for "the current cycle for an instant" semantics ────────────
//
// We need precise UTC ms for the asserted instants. We compute them via
// the SAME timezone-aware helpers the production code uses
// (localTimeToUtcMs / dayKeyToUtcMsInTz) and cross-check that the cycle
// math agrees. If the helpers themselves were wrong, every test in this
// file would fail in a way that's diagnosable by reading the test name.

function utc(year: number, month0: number, day: number, hour = 0, minute = 0, second = 0, ms = 0): number {
  return Date.UTC(year, month0, day, hour, minute, second, ms);
}

describe("resolveDayOfMonth", () => {
  test("0 → last day of month (leap year)", () => {
    expect(resolveDayOfMonth(0, 2024, 2)).toBe(29);
  });
  test("0 → last day of month (non-leap year)", () => {
    expect(resolveDayOfMonth(0, 2023, 2)).toBe(28);
  });
  test("0 → 31-day month", () => {
    expect(resolveDayOfMonth(0, 2024, 1)).toBe(31);
    expect(resolveDayOfMonth(0, 2024, 3)).toBe(31);
    expect(resolveDayOfMonth(0, 2024, 5)).toBe(31);
    expect(resolveDayOfMonth(0, 2024, 7)).toBe(31);
    expect(resolveDayOfMonth(0, 2024, 8)).toBe(31);
    expect(resolveDayOfMonth(0, 2024, 10)).toBe(31);
    expect(resolveDayOfMonth(0, 2024, 12)).toBe(31);
  });
  test("0 → 30-day month", () => {
    expect(resolveDayOfMonth(0, 2024, 4)).toBe(30);
    expect(resolveDayOfMonth(0, 2024, 6)).toBe(30);
    expect(resolveDayOfMonth(0, 2024, 9)).toBe(30);
    expect(resolveDayOfMonth(0, 2024, 11)).toBe(30);
  });
  test("31 clamps to month length", () => {
    expect(resolveDayOfMonth(31, 2024, 2)).toBe(29);
    expect(resolveDayOfMonth(31, 2023, 2)).toBe(28);
    expect(resolveDayOfMonth(31, 2024, 4)).toBe(30);
    expect(resolveDayOfMonth(31, 2024, 1)).toBe(31);
  });
  test("non-zero non-clamping values pass through", () => {
    expect(resolveDayOfMonth(15, 2024, 2)).toBe(15);
    expect(resolveDayOfMonth(28, 2024, 2)).toBe(28);
    expect(resolveDayOfMonth(5, 2024, 12)).toBe(5);
  });
});

describe("dayKeyToUtcMsInTz", () => {
  test("00:00 local on a non-DST day in Europe/Madrid (winter, UTC+1)", () => {
    // 2024-02-15 00:00 Madrid = 2024-02-14 23:00 UTC
    expect(dayKeyToUtcMsInTz("2024-02-15", "Europe/Madrid")).toBe(utc(2024, 1, 14, 23));
  });

  test("00:00 local on a summer day in Europe/Madrid (summer, UTC+2)", () => {
    // 2024-06-15 00:00 Madrid = 2024-06-14 22:00 UTC
    expect(dayKeyToUtcMsInTz("2024-06-15", "Europe/Madrid")).toBe(utc(2024, 5, 14, 22));
  });

  test("the 23-hour spring-forward day in Europe/Madrid (2024-03-31)", () => {
    // 2024-03-31 00:00 Madrid (winter) = 2024-03-30 23:00 UTC
    // 2024-04-01 00:00 Madrid (summer) = 2024-03-31 22:00 UTC
    // Gap: 23 hours.
    const mar31 = dayKeyToUtcMsInTz("2024-03-31", "Europe/Madrid");
    const apr01 = dayKeyToUtcMsInTz("2024-04-01", "Europe/Madrid");
    expect(mar31).toBe(utc(2024, 2, 30, 23));
    expect(apr01).toBe(utc(2024, 2, 31, 22));
    expect((apr01 - mar31) / 3_600_000).toBe(23);
  });

  test("the 25-hour fall-back day in Europe/Madrid (2024-10-27)", () => {
    // 2024-10-27 00:00 Madrid (summer) = 2024-10-26 22:00 UTC
    // 2024-10-28 00:00 Madrid (winter) = 2024-10-27 23:00 UTC
    // Gap: 25 hours.
    const oct27 = dayKeyToUtcMsInTz("2024-10-27", "Europe/Madrid");
    const oct28 = dayKeyToUtcMsInTz("2024-10-28", "Europe/Madrid");
    expect(oct27).toBe(utc(2024, 9, 26, 22));
    expect(oct28).toBe(utc(2024, 9, 27, 23));
    expect((oct28 - oct27) / 3_600_000).toBe(25);
  });

  test("Tokyo (no DST) — gap is always 24 hours", () => {
    expect(dayKeyToUtcMsInTz("2024-03-31", "Asia/Tokyo")).toBe(utc(2024, 2, 30, 15));
    expect(dayKeyToUtcMsInTz("2024-04-01", "Asia/Tokyo")).toBe(utc(2024, 2, 31, 15));
    expect((dayKeyToUtcMsInTz("2024-04-01", "Asia/Tokyo") - dayKeyToUtcMsInTz("2024-03-31", "Asia/Tokyo")) / 3_600_000).toBe(24);
  });

  test("UTC is its own offset", () => {
    expect(dayKeyToUtcMsInTz("2024-03-31", "UTC")).toBe(utc(2024, 2, 31));
    expect(dayKeyToUtcMsInTz("2024-04-01", "UTC")).toBe(utc(2024, 3, 1));
  });

  test("leap-year Feb 29 in Madrid", () => {
    // 2024-02-29 00:00 Madrid (winter) = 2024-02-28 23:00 UTC
    expect(dayKeyToUtcMsInTz("2024-02-29", "Europe/Madrid")).toBe(utc(2024, 1, 28, 23));
  });

  test("throws on malformed input", () => {
    expect(() => dayKeyToUtcMsInTz("not-a-date", "Europe/Madrid")).toThrow("Invalid dayKey");
    expect(() => dayKeyToUtcMsInTz("", "Europe/Madrid")).toThrow("Invalid dayKey");
  });

  test("non-leap-year Feb 29 silently rolls over to March (documented)", () => {
    // JS Date.UTC(2023, 1, 29) → March 1, 2023 00:00 UTC (rolled over).
    // The helper does not throw; the cycle math never produces this
    // input. The returned instant is therefore garbage but finite — the
    // real safety net is "the cycle math never produces this input", not
    // input validation in this helper.
    const result = dayKeyToUtcMsInTz("2023-02-29", "Europe/Madrid");
    expect(Number.isFinite(result)).toBe(true);
    // Document the actual behavior: March 1 00:00 UTC (rolled over) −
    // 3,600,000 ms (Madrid winter offset) = Feb 28 23:00 UTC. This is
    // the UTC instant that, expressed in Madrid, is 2023-03-01 00:00.
    expect(result).toBe(utc(2023, 1, 28, 23));
  });
});

describe("localTimeToUtcMs", () => {
  test("00:13 Madrid on a non-DST day (user's bank close time)", () => {
    // 2024-02-26 00:13 Madrid (winter) = 2024-02-25 23:13 UTC
    expect(localTimeToUtcMs(2024, 2, 26, 0, 13, "Europe/Madrid")).toBe(utc(2024, 1, 25, 23, 13));
  });

  test("00:13 Madrid in summer (DST active)", () => {
    // 2024-06-26 00:13 Madrid (summer, UTC+2) = 2024-06-25 22:13 UTC
    expect(localTimeToUtcMs(2024, 6, 26, 0, 13, "Europe/Madrid")).toBe(utc(2024, 5, 25, 22, 13));
  });

  test("00:00 Madrid on the spring-forward night is well-defined (winter side)", () => {
    // 2024-03-31 00:00 Madrid (still winter, UTC+1) = 2024-03-30 23:00 UTC
    expect(localTimeToUtcMs(2024, 3, 31, 0, 0, "Europe/Madrid")).toBe(utc(2024, 2, 30, 23));
  });

  test("non-existent local time on spring-forward night uses post-transition offset", () => {
    // 2024-03-31 02:30 does not exist in Madrid (clock jumps 02:00 → 03:00).
    // Intl picks the post-transition offset (summer, UTC+2) for the
    // UTC guess of 02:30, and the result is the UTC instant that, when
    // expressed in Madrid, is "02:30 summer" — i.e. 2024-03-31 00:30 UTC.
    // Document the actual behavior.
    expect(localTimeToUtcMs(2024, 3, 31, 2, 30, "Europe/Madrid")).toBe(utc(2024, 2, 31, 0, 30));
  });

  test("ambiguous local time on fall-back night picks post-transition offset", () => {
    // 2024-10-27 02:30 happens twice in Madrid (CEST then CET). The
    // helper's UTC-guess approach picks the post-transition offset,
    // so the result is the SECOND occurrence (02:30 CET, 01:30 UTC).
    expect(localTimeToUtcMs(2024, 10, 27, 2, 30, "Europe/Madrid")).toBe(utc(2024, 9, 27, 1, 30));
  });

  test("UTC is its own offset", () => {
    expect(localTimeToUtcMs(2024, 3, 31, 0, 13, "UTC")).toBe(utc(2024, 2, 31, 0, 13));
  });
});

describe("dayKeyFromUtcMs (inverse of dayKeyToUtcMsInTz)", () => {
  test("round-trip: dayKeyToUtcMsInTz → dayKeyFromUtcMs", () => {
    const samples: Array<[string, string]> = [
      ["2024-02-15", "Europe/Madrid"],
      ["2024-06-15", "Europe/Madrid"],
      ["2024-03-31", "Europe/Madrid"],
      ["2024-10-27", "Europe/Madrid"],
      ["2024-02-29", "Europe/Madrid"],
      ["2024-12-31", "America/New_York"],
      ["2025-01-01", "Asia/Tokyo"],
    ];
    for (const [dayKey, tz] of samples) {
      const ms = dayKeyToUtcMsInTz(dayKey, tz);
      expect(dayKeyFromUtcMs(ms, tz)).toBe(dayKey);
    }
  });
});

describe("getCycleForDate — the user's actual config (resetDay=26, paymentDay=0, 00:13 Madrid)", () => {
  const userConfig: CycleConfig = {
    resetDay: 26,
    paymentDay: 0,
    closingTime: "00:13",
    timezone: "Europe/Madrid",
  };

  test("a date mid-cycle returns the enclosing cycle", () => {
    // 2024-02-15 10:00 Madrid → cycle [2024-01-26, 2024-02-26)
    const cycle = getCycleForDate(userConfig, dayKeyToUtcMsInTz("2024-02-15", "Europe/Madrid") + 10 * 3_600_000);
    expect(cycle.cycleStartDayKey).toBe("2024-01-26");
    expect(cycle.cycleEndDayKey).toBe("2024-02-26");
  });

  test("a date exactly on cycleEndDayKey belongs to the NEXT cycle", () => {
    // 2024-02-26 00:00 Madrid → next cycle [2024-02-26, 2024-03-26)
    const cycle = getCycleForDate(userConfig, dayKeyToUtcMsInTz("2024-02-26", "Europe/Madrid"));
    expect(cycle.cycleStartDayKey).toBe("2024-02-26");
    expect(cycle.cycleEndDayKey).toBe("2024-03-26");
  });

  test("a date exactly on cycleStartDayKey belongs to that cycle (half-open)", () => {
    const cycle = getCycleForDate(userConfig, dayKeyToUtcMsInTz("2024-01-26", "Europe/Madrid"));
    expect(cycle.cycleStartDayKey).toBe("2024-01-26");
    expect(cycle.cycleEndDayKey).toBe("2024-02-26");
  });

  test("paymentAtMs for a cycle is the last day of the end month at 00:13 Madrid", () => {
    // Cycle [2024-01-26, 2024-02-26) → payment on 2024-02-29 00:13 Madrid
    // = 2024-02-28 23:13 UTC (winter, UTC+1)
    const cycle = getCycleForDate(userConfig, dayKeyToUtcMsInTz("2024-02-15", "Europe/Madrid"));
    expect(cycle.paymentAtMs).toBe(utc(2024, 1, 28, 23, 13));
  });

  test("February payment in a non-leap year is on Feb 28", () => {
    // 2025-02-15 → cycle [2025-01-26, 2025-02-26) → payment on 2025-02-28 00:13 Madrid
    // = 2025-02-27 23:13 UTC
    const cycle = getCycleForDate(userConfig, dayKeyToUtcMsInTz("2025-02-15", "Europe/Madrid"));
    expect(cycle.cycleStartDayKey).toBe("2025-01-26");
    expect(cycle.cycleEndDayKey).toBe("2025-02-26");
    expect(cycle.paymentAtMs).toBe(utc(2025, 1, 27, 23, 13));
  });
});

describe("getCycleForDate — paymentDay > resetDay (close is after the range end)", () => {
  // resetDay=5, paymentDay=20. The cycle range ends on the 5th of the
  // end month; the close happens 15 days later, on the 20th.
  const config: CycleConfig = {
    resetDay: 5,
    paymentDay: 20,
    closingTime: "23:59",
    timezone: "Europe/Madrid",
  };

  test("a date mid-cycle returns the enclosing cycle", () => {
    const cycle = getCycleForDate(config, dayKeyToUtcMsInTz("2024-03-15", "Europe/Madrid"));
    expect(cycle.cycleStartDayKey).toBe("2024-03-05");
    expect(cycle.cycleEndDayKey).toBe("2024-04-05");
  });

  test("paymentAtMs is on the 20th of the end month, not the 5th", () => {
    const cycle = getCycleForDate(config, dayKeyToUtcMsInTz("2024-03-15", "Europe/Madrid"));
    // end month = April 2024. paymentDay=20 → 2024-04-20 23:59 Madrid.
    // April is summer time, UTC+2.
    expect(cycle.paymentAtMs).toBe(utc(2024, 3, 20, 21, 59));
  });
});

describe("getNextCycleFromClose", () => {
  const config: CycleConfig = {
    resetDay: 26,
    paymentDay: 0,
    closingTime: "00:13",
    timezone: "Europe/Madrid",
  };

  test("the next cycle's range starts where the previous one's ended", () => {
    const closedEnd = "2024-02-26";
    const next = getNextCycleFromClose(config, closedEnd);
    expect(next.cycleStartDayKey).toBe(closedEnd);
    expect(next.cycleEndDayKey).toBe("2024-03-26");
  });
});

// ── Contiguity invariant (the test the .first() relies on) ─────────────

const CONTIGUITY_CONFIGS: Array<{ name: string; config: CycleConfig }> = [
  { name: "reset=26, payment=0, Madrid, 00:13 (user's actual config)", config: { resetDay: 26, paymentDay: 0, closingTime: "00:13", timezone: "Europe/Madrid" } },
  { name: "reset=26, payment=15, Madrid", config: { resetDay: 26, paymentDay: 15, closingTime: "23:59", timezone: "Europe/Madrid" } },
  { name: "reset=31, payment=0, Madrid", config: { resetDay: 31, paymentDay: 0, closingTime: "23:59", timezone: "Europe/Madrid" } },
  { name: "reset=31, payment=28, Madrid", config: { resetDay: 31, paymentDay: 28, closingTime: "23:59", timezone: "Europe/Madrid" } },
  { name: "reset=0, payment=15, Madrid", config: { resetDay: 0, paymentDay: 15, closingTime: "23:59", timezone: "Europe/Madrid" } },
  { name: "reset=26, payment=0, NYC", config: { resetDay: 26, paymentDay: 0, closingTime: "23:59", timezone: "America/New_York" } },
  { name: "reset=26, payment=0, Tokyo", config: { resetDay: 26, paymentDay: 0, closingTime: "23:59", timezone: "Asia/Tokyo" } },
  { name: "reset=5, payment=20, Madrid (early-month reset variant)", config: { resetDay: 5, paymentDay: 20, closingTime: "00:13", timezone: "Europe/Madrid" } },
  { name: "reset=14, payment=2, Madrid (paymentDay earlier in following month)", config: { resetDay: 14, paymentDay: 2, closingTime: "08:00", timezone: "Europe/Madrid" } },
];

const ANCHOR_MS = utc(2024, 0, 1); // Jan 1, 2024
const MONTHS = 30; // 30 consecutive months covers leap year, non-leap, December→January wraps, multiple DST cycles

for (const { name, config } of CONTIGUITY_CONFIGS) {
  test(`cycles are contiguous: ${name}`, () => {
    const cycles: Array<{ start: string; end: string }> = [];
    let current = getCycleForDate(config, ANCHOR_MS);
    cycles.push({ start: current.cycleStartDayKey, end: current.cycleEndDayKey });

    for (let i = 1; i < MONTHS; i++) {
      // Advance to one millisecond past the current cycle's end, in the
      // account's timezone. getCycleForDate then returns the next cycle.
      const nextAnchorMs = dayKeyToUtcMsInTz(current.cycleEndDayKey, config.timezone) + 1;
      current = getCycleForDate(config, nextAnchorMs);
      cycles.push({ start: current.cycleStartDayKey, end: current.cycleEndDayKey });
    }

    // Every adjacent pair must be exactly contiguous.
    for (let i = 1; i < cycles.length; i++) {
      expect(cycles[i].start).toBe(cycles[i - 1].end);
    }
  });
}

describe("Intl longOffset parsing regression guard", () => {
  // The `Intl.DateTimeFormat` with `timeZoneName: "longOffset"` must
  // return strings of the form "GMT", "GMT+HH:MM", or "GMT-HH:MM" — never
  // a reformat like "24:00" that would have required a `hour === 24`
  // special case under the old part-parsing approach.
  test("every timezone returns a parseable longOffset at every instant", () => {
    const tzs = ["UTC", "Europe/Madrid", "America/New_York", "Asia/Tokyo", "Pacific/Auckland"];
    const instants = [
      utc(2024, 0, 1, 12),
      utc(2024, 2, 31, 1, 30), // spring-forward night in Madrid
      utc(2024, 9, 27, 1, 30), // fall-back night in Madrid
      utc(2024, 5, 15, 12),
    ];
    for (const tz of tzs) {
      for (const ms of instants) {
        const dtf = new Intl.DateTimeFormat("en-US", { timeZone: tz, timeZoneName: "longOffset" });
        const part = dtf.formatToParts(new Date(ms)).find((p) => p.type === "timeZoneName");
        expect(part?.value).toMatch(/^GMT(?:[+-]\d{2}:\d{2})?$/);
        // The offset parser handles all of these without throwing.
        expect(typeof getTimezoneOffsetMs(ms, tz)).toBe("number");
      }
    }
  });
});

// ── Two-instant cycle timeline (Phase A) ────────────────────────────────
//
// The cycle has two event instants: `resetAtMs` (when accumulation
// stops and the next cycle opens) and `paymentAtMs` (when the
// frozen total is paid into checking). `resetAtMs` is always
// `00:00 local on cycleEndDayKey in tz`; `paymentAtMs` is on
// `paymentDay of the end month at closingTime in tz`. They are
// independent and may coincide, or one may be before the other
// depending on the (resetDay, paymentDay) config.

describe("getCycleForDate — two-instant timeline", () => {
  test("user's actual config (resetDay=26, paymentDay=0, 00:13 Madrid): resetAtMs < paymentAtMs by ~3 days", () => {
    // Cycle [2024-01-26, 2024-02-26) in Madrid.
    //   resetAtMs   = 2024-02-26 00:00 Madrid (winter, UTC+1)
    //               = 2024-02-25 23:00 UTC
    //   paymentAtMs = 2024-02-29 00:13 Madrid (last day of Feb in
    //                 leap year)
    //               = 2024-02-28 23:13 UTC
    const config: CycleConfig = { resetDay: 26, paymentDay: 0, closingTime: "00:13", timezone: "Europe/Madrid" };
    const cycle = getCycleForDate(config, dayKeyToUtcMsInTz("2024-02-15", "Europe/Madrid"));
    expect(cycle.cycleStartDayKey).toBe("2024-01-26");
    expect(cycle.cycleEndDayKey).toBe("2024-02-26");
    expect(cycle.resetAtMs).toBe(utc(2024, 1, 25, 23));
    expect(cycle.paymentAtMs).toBe(utc(2024, 1, 28, 23, 13));
    // The "between reset and payment" window: 3 days 0 hours 13 minutes.
    // (Feb 25 23:00 UTC → Feb 28 23:13 UTC = 3 days + 13 min.)
    expect(cycle.paymentAtMs - cycle.resetAtMs).toBe(3 * 24 * 3_600_000 + 13 * 60_000);
  });

  test("resetDay=5, paymentDay=5, 00:00 Madrid: resetAtMs == paymentAtMs (same-instant case)", () => {
    // Cycle [2024-03-05, 2024-04-05) in Madrid.
    //   resetAtMs   = 2024-04-05 00:00 Madrid (summer, UTC+2)
    //               = 2024-04-04 22:00 UTC
    //   paymentAtMs = 2024-04-05 00:00 Madrid
    //               = 2024-04-04 22:00 UTC
    const config: CycleConfig = { resetDay: 5, paymentDay: 5, closingTime: "00:00", timezone: "Europe/Madrid" };
    const cycle = getCycleForDate(config, dayKeyToUtcMsInTz("2024-03-15", "Europe/Madrid"));
    expect(cycle.cycleStartDayKey).toBe("2024-03-05");
    expect(cycle.cycleEndDayKey).toBe("2024-04-05");
    expect(cycle.resetAtMs).toBe(cycle.paymentAtMs);
    // Phase B's reset-enqueues-close ordering guarantee: when the
    // two instants coincide, the reset runs first and enqueues the
    // close, so the close sees a `pending_payment` row.
  });

  test("resetDay=26, paymentDay=5, 00:13 Madrid: paymentAtMs < resetAtMs by ~21 days (pathological case, hard-rejected in Phase E)", () => {
    // Cycle [2024-05-26, 2024-06-26) in Madrid.
    //   resetAtMs   = 2024-06-26 00:00 Madrid (summer, UTC+2)
    //               = 2024-06-25 22:00 UTC
    //   paymentAtMs = 2024-06-05 00:13 Madrid (summer, UTC+2)
    //               = 2024-06-04 22:13 UTC
    const config: CycleConfig = { resetDay: 26, paymentDay: 5, closingTime: "00:13", timezone: "Europe/Madrid" };
    const cycle = getCycleForDate(config, dayKeyToUtcMsInTz("2024-05-28", "Europe/Madrid"));
    expect(cycle.cycleStartDayKey).toBe("2024-05-26");
    expect(cycle.cycleEndDayKey).toBe("2024-06-26");
    expect(cycle.paymentAtMs).toBe(utc(2024, 5, 4, 22, 13));
    expect(cycle.resetAtMs).toBe(utc(2024, 5, 25, 22));
    expect(cycle.resetAtMs - cycle.paymentAtMs).toBe(21 * 24 * 3_600_000 - 13 * 60_000);
  });

  test("resetAtMs is exactly 00:00 local on cycleEndDayKey in the timezone", () => {
    // Anchor 2024-02-15 in each timezone. The expected cycleEndDayKey
    // depends on the config's resetDay relative to the anchor's day.
    const samples: Array<[CycleConfig, string]> = [
      // Madrid, resetDay=26, anchor Feb 15: 15 < 26 → start month=Jan
      // → cycle [2024-01-26, 2024-02-26).
      [{ resetDay: 26, paymentDay: 0, closingTime: "00:13", timezone: "Europe/Madrid" }, "2024-02-26"],
      // NYC, resetDay=1, anchor Feb 15: 15 >= 1 → start month=Feb
      // → cycle [2024-02-01, 2024-03-01).
      [{ resetDay: 1, paymentDay: 15, closingTime: "23:59", timezone: "America/New_York" }, "2024-03-01"],
      // Tokyo, resetDay=15, anchor Feb 15: 15 >= 15 → start month=Feb
      // → cycle [2024-02-15, 2024-03-15).
      [{ resetDay: 15, paymentDay: 20, closingTime: "00:00", timezone: "Asia/Tokyo" }, "2024-03-15"],
      // UTC, resetDay=0 (last day), anchor Feb 15: 15 < 29 (last day
      // of Feb 2024 leap) → start month=Jan → cycle
      // [2024-01-31, 2024-02-29).
      [{ resetDay: 0, paymentDay: 15, closingTime: "00:00", timezone: "UTC" }, "2024-02-29"],
    ];
    for (const [config, expectedEndKey] of samples) {
      const cycle = getCycleForDate(
        config,
        dayKeyToUtcMsInTz("2024-02-15", config.timezone),
      );
      expect(cycle.cycleEndDayKey).toBe(expectedEndKey);
      expect(cycle.resetAtMs).toBe(
        dayKeyToUtcMsInTz(cycle.cycleEndDayKey, config.timezone),
      );
    }
  });
});

describe("computePaymentAtMs (Phase A helper)", () => {
  test("matches getCycleForDate's paymentAtMs for the user's config", () => {
    const cycle = getCycleForDate(
      { resetDay: 26, paymentDay: 0, closingTime: "00:13", timezone: "Europe/Madrid" },
      dayKeyToUtcMsInTz("2024-02-15", "Europe/Madrid"),
    );
    const standalone = computePaymentAtMs(
      cycle.cycleEndDayKey,
      0, // paymentDay
      "00:13",
      "Europe/Madrid",
    );
    expect(standalone).toBe(cycle.paymentAtMs);
  });

  test("paymentDay=0 resolves to the last day of the end month", () => {
    // End month is February 2024 (leap year), 29 days.
    const ms = computePaymentAtMs("2024-02-26", 0, "00:13", "Europe/Madrid");
    // 2024-02-29 00:13 Madrid (winter, UTC+1) = 2024-02-28 23:13 UTC
    expect(ms).toBe(utc(2024, 1, 28, 23, 13));
  });

  test("paymentDay > month length clamps to the month length", () => {
    // End month is February 2024 (leap year), 29 days. paymentDay=31
    // clamps to 29.
    const ms = computePaymentAtMs("2024-02-26", 31, "00:13", "Europe/Madrid");
    expect(ms).toBe(utc(2024, 1, 28, 23, 13));
  });

  test("non-Madrid timezone: America/New_York", () => {
    // End month April 2024. paymentDay=15 at 23:59 NYC. April is
    // summer EDT (UTC-4), so 23:59 EDT = 03:59 UTC the next day.
    const ms = computePaymentAtMs("2024-04-15", 15, "23:59", "America/New_York");
    expect(ms).toBe(utc(2024, 3, 16, 3, 59));
  });

  test("DST spring-forward night: end day is in summer, no ambiguity", () => {
    // End month April 2024 (post-DST, UTC+2 in Madrid). paymentDay=1
    // at 00:13 Madrid = 2024-03-31 22:13 UTC (the day before in UTC).
    const ms = computePaymentAtMs("2024-04-05", 1, "00:13", "Europe/Madrid");
    expect(ms).toBe(utc(2024, 2, 31, 22, 13));
  });

  test("throws on malformed cycleEndDayKey", () => {
    expect(() => computePaymentAtMs("not-a-date", 5, "00:13", "Europe/Madrid")).toThrow("Invalid cycleEndDayKey");
  });

  test("throws on malformed closingTime", () => {
    expect(() => computePaymentAtMs("2024-04-05", 5, "bad", "Europe/Madrid")).toThrow("Invalid closingTime");
  });
});
