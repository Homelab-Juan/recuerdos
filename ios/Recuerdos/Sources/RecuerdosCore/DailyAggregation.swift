import Foundation

/// Pure policy seam for the daily activity-totals capture policy.
///
/// Owner decision (2027-01-01): steps, active energy and distance are
/// captured as ONE daily total per metric per COMPLETED local day —
/// never per-sample (a 30-day window of anchored samples produced
/// ~29,000 tiny records), never hourly, and never for the current
/// local day, whose total is still growing (3,000 steps now, 6,000
/// after an evening walk). The app shows today's number live through
/// a separate path; this policy ends at completed days.
///
/// Foundation only — no HealthKit — so the completed-day rule is
/// unit-testable from `RecuerdosCoreTests` on Linux. The app-target
/// `AppleHealthService` owns the HealthKit query mechanics and calls
/// into this seam for every policy decision.
public enum DailyAggregation {

    /// Exclusive end of the completed-day window: the start of the
    /// current local day in the given calendar. `now` always belongs
    /// to a day that is NOT completed — including exactly at midnight,
    /// where `startOfDay(for: now) == now` — so a window ending here
    /// can never contain the current day.
    public static func completedWindowEnd(for now: Date, calendar: Calendar) -> Date {
        calendar.startOfDay(for: now)
    }

    /// Start of the completed-day window: `days` local days before
    /// `end`. Calendar-day arithmetic (never fixed 86,400-second
    /// arithmetic) so DST-short (23h) and DST-long (25h) days fall
    /// where the given calendar puts them. `days <= 0` yields an
    /// empty window (`end` itself).
    public static func completedWindowStart(days: Int, endingAt end: Date, calendar: Calendar) -> Date {
        guard days > 0 else { return end }
        return calendar.date(byAdding: .day, value: -days, to: end)
            ?? end.addingTimeInterval(-Double(days) * 86_400)
    }

    /// True when the local day containing `dayStart` is strictly
    /// earlier than the local day containing `now` — the day is
    /// completed and its total can no longer grow. Both sides are
    /// normalized through `startOfDay` instead of raw interval
    /// arithmetic, so the rule is exact at midnight boundaries and
    /// across DST transitions (a day is a calendar day, not 86,400 s).
    public static func isCompletedDay(dayStart: Date, now: Date, calendar: Calendar) -> Bool {
        calendar.startOfDay(for: dayStart) < calendar.startOfDay(for: now)
    }

    /// Stable key for one local day: `yyyy-MM-dd` in the calendar's own
    /// time zone, formatted with the codebase-standard POSIX locale.
    /// Every instant inside the same local day yields the same key —
    /// including both sides of a DST fall-back fold — and the same day
    /// yields the same key across launches. This is what makes
    /// `(metric, day)` event identity deterministic.
    public static func dayKey(for date: Date, calendar: Calendar) -> String {
        let formatter = DateFormatter()
        formatter.calendar = calendar
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = calendar.timeZone
        formatter.dateFormat = "yyyy-MM-dd"
        return formatter.string(from: date)
    }
}
