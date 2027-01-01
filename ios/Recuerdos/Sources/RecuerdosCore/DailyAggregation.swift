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

    // MARK: - Nutrition daily totals (ADR 0035 addendum, 2027-01-01)

    /// Source unit of a HealthKit dietary energy sample (closed set).
    /// `dietaryEnergyConsumed` is canonically kcal, but third-party
    /// writers sometimes log kJ; anything else is `unknown` and the
    /// sample is skipped — never guessed.
    public enum NutritionEnergyUnit: Equatable, Sendable {
        case kilocalorie
        case kilojoule
        case unknown
    }

    /// Exact energy conversion factor: 1 kcal = 4.184 kJ. Owner decision
    /// (ADR 0035 addendum): sources writing energy in kJ are normalized
    /// to kcal client-side before emission; the registry unit stays kcal.
    public static let kilojoulesPerKcal = 4.184

    /// Normalizes one dietary energy sample value to the registry unit
    /// kcal. Negative or non-finite values reject (`nil`): consumed
    /// energy totals are sums of non-negative amounts, and a NaN sample
    /// must never poison a day's total. Unknown units reject too.
    public static func normalizeEnergyToKcal(_ value: Double, unit: NutritionEnergyUnit) -> Double? {
        guard value.isFinite, value >= 0 else { return nil }
        switch unit {
        case .kilocalorie: return value
        case .kilojoule: return value / kilojoulesPerKcal
        case .unknown: return nil
        }
    }

    /// Buckets `(timestamp, value)` observations into per-local-day
    /// sums, one ascending entry per day that carries at least one
    /// usable sample. Days are calendar days in `calendar`
    /// (`startOfDay`), so DST-short/long days fall where the calendar
    /// puts them. Non-finite and non-positive values are dropped before
    /// bucketing — a day with only such samples produces no entry, and
    /// absence of data is not an honest zero. The caller applies the
    /// completed-day rule (`isCompletedDay`) before emitting.
    public static func bucketDailySums(
        _ samples: [(timestamp: Date, value: Double)],
        calendar: Calendar
    ) -> [(dayStart: Date, sum: Double)] {
        var dayOrder: [Date] = []
        var sums: [Date: Double] = [:]
        for sample in samples {
            guard sample.value.isFinite, sample.value > 0 else { continue }
            let day = calendar.startOfDay(for: sample.timestamp)
            if sums[day] == nil { dayOrder.append(day) }
            sums[day, default: 0] += sample.value
        }
        return dayOrder.sorted().map { (dayStart: $0, sum: sums[$0] ?? 0) }
    }
}
