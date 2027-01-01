import Foundation

/// Live HealthKit totals for the current local day, queried directly
/// from Apple Health rather than derived from captured records (the
/// capture policy stores completed-day totals only, so captured records
/// cannot answer "what have I done today so far"). Each field is
/// optional: nil means "no data yet" or "unavailable" (HealthKit not
/// authorized, query failed) — never a fabricated zero.
public struct LiveHealthTotals: Equatable, Sendable {
    public var steps: Int64?
    public var activeEnergyKcal: Double?
    public var distanceKilometers: Double?

    public init(
        steps: Int64? = nil,
        activeEnergyKcal: Double? = nil,
        distanceKilometers: Double? = nil
    ) {
        self.steps = steps
        self.activeEnergyKcal = activeEnergyKcal
        self.distanceKilometers = distanceKilometers
    }
}

/// Presentation-only formatting for locally captured health records.
/// Never derives server state; values shown are the captured metrics.
public enum HealthRecordFormatter {
    public static func summary(for record: LocalHealthRecord) -> String {
        switch record.kind {
        case "body_mass_observation":
            return metricLine(record.metrics, prefix: "Body mass")
        case "activity_sample":
            return metricLine(record.metrics, prefix: nil)
        case "activity_daily_aggregate":
            return metricLine(record.metrics, prefix: "Daily")
        case "nutrition_daily_aggregate":
            return metricLine(record.metrics, prefix: "Daily nutrition")
        case "sleep_session":
            return sleepSummary(record)
        case "workout":
            return workoutSummary(record)
        default:
            return metricLine(record.metrics, prefix: record.kind)
        }
    }

    /// Concise "Today" lines. Steps, active energy and distance come
    /// from `liveTotals` — a live HealthKit query over the current local
    /// day — because per-sample activity capture was retired (owner
    /// decision 2027-01-01: completed-day daily totals only) and stale
    /// pre-policy `activity_sample` records must never pollute Today.
    /// Sleep, body mass and workout counts still derive from locally
    /// captured records. When `liveTotals` is nil (HealthKit unavailable
    /// or not authorized) the live lines are simply omitted — never
    /// zeros, never stale sample sums.
    public static func todayLines(
        records: [LocalHealthRecord],
        liveTotals: LiveHealthTotals? = nil,
        now: Date = Date()
    ) -> [String] {
        let calendar = Calendar.current
        let startOfDay = calendar.startOfDay(for: now)
        let endOfDay = calendar.date(byAdding: .day, value: 1, to: startOfDay) ?? startOfDay.addingTimeInterval(86_400)

        func inToday(_ iso: String?) -> Bool {
            guard let iso, let date = RFC3339.parse(iso) else { return false }
            return date >= startOfDay && date < endOfDay
        }

        var bodyMass: (Double, String)?
        var sleepSeconds: Double = 0
        var hasSleep = false
        var workoutCount = 0

        for record in records {
            switch record.kind {
            case "body_mass_observation":
                guard inToday(record.startAtUtc) else { continue }
                if let metric = record.metrics.first(where: {
                    $0.metricId == "weight" && $0.presenceStatus == "reported"
                }), let value = Double(metric.value ?? "") {
                    bodyMass = (value, metric.unit ?? "kg")
                }
            case "sleep_session":
                guard inToday(record.startAtUtc) || inToday(record.endAtUtc) else { continue }
                sleepSeconds += Self.asleepSeconds(record.stages)
                hasSleep = true
            case "workout":
                guard inToday(record.startAtUtc) else { continue }
                workoutCount += 1
            default:
                // activity_sample (retired capture policy), daily
                // aggregates and nutrition intentionally never contribute
                // to Today: the live totals above are the only honest
                // source for steps/energy/distance, and aggregates are
                // completed-day records by definition.
                break
            }
        }

        var lines: [String] = []
        if let steps = liveTotals?.steps {
            lines.append("Steps: \(formatInteger(steps))")
        }
        if let energy = liveTotals?.activeEnergyKcal {
            lines.append("Active energy: \(formatDecimal(energy)) kcal")
        }
        if let distance = liveTotals?.distanceKilometers {
            lines.append("Distance: \(formatDecimal(distance)) km")
        }
        if hasSleep {
            lines.append("Sleep: \(formatDuration(sleepSeconds))")
        }
        if let bodyMass {
            lines.append("Body mass: \(formatDecimal(bodyMass.0)) \(bodyMass.1)")
        }
        if workoutCount > 0 {
            lines.append("Workouts: \(workoutCount)")
        }
        return lines
    }

    // MARK: Helpers

    private static func metricLine(_ metrics: [HealthMetricDTO], prefix: String?) -> String {
        let parts = metrics.compactMap { metric -> String? in
            guard metric.presenceStatus == "reported", let raw = metric.value else { return nil }
            let label = displayName(metric.metricId)
            let value = Double(raw).map { 
                metric.metricId == "steps"
                    ? formatInteger(Int64($0.rounded()))
                    : formatDecimal($0)
            } ?? raw
            let unit = metric.unit.map { $0 == "{count}" ? "" : " \($0)" } ?? ""
            return "\(label) \(value)\(unit)"
        }
        guard !parts.isEmpty else { return "No reported values" }
        let joined = parts.joined(separator: " · ")
        if let prefix, !prefix.isEmpty {
            return "\(prefix): \(joined)"
        }
        return joined
    }

    private static func sleepSummary(_ record: LocalHealthRecord) -> String {
        let asleep = asleepSeconds(record.stages)
        let inBed = record.stages
            .filter { $0.stage == "in_bed" }
            .reduce(0.0) { $0 + stageDuration($1) }
        var parts: [String] = []
        if asleep > 0 {
            parts.append("Asleep \(formatDuration(asleep))")
        } else if inBed > 0 {
            parts.append("In bed \(formatDuration(inBed))")
        } else {
            parts.append("Sleep stages recorded")
        }
        var breakdown: [String] = []
        for (stage, total) in stageTotals(record.stages) where total > 0 {
            breakdown.append("\(displayName(stage)) \(formatDuration(total))")
        }
        if !breakdown.isEmpty {
            parts.append(breakdown.joined(separator: ", "))
        }
        return parts.joined(separator: " · ")
    }

    private static func workoutSummary(_ record: LocalHealthRecord) -> String {
        let token = record.activityType ?? "other"
        let title = token.replacingOccurrences(of: "_", with: " ").capitalized
        var parts = [title]
        if let start = RFC3339.parse(record.startAtUtc), let end = RFC3339.parse(record.endAtUtc ?? "") {
            let seconds = max(0, end.timeIntervalSince(start))
            parts.append(formatDuration(seconds))
        } else if let metric = record.metrics.first(where: { $0.metricId == "workout_duration" }),
                  let raw = metric.value, let seconds = Double(raw) {
            parts.append(formatDuration(seconds))
        }
        for metric in record.metrics where metric.presenceStatus == "reported" {
            guard let raw = metric.value, let value = Double(raw) else { continue }
            switch metric.metricId {
            case "active_energy":
                parts.append("\(formatDecimal(value)) kcal")
            case "distance":
                parts.append("\(formatDecimal(value)) km")
            default:
                break
            }
        }
        return parts.joined(separator: " · ")
    }

    private static func asleepSeconds(_ stages: [SleepStageDTO]) -> Double {
        stages
            .filter { $0.stage.hasPrefix("asleep_") }
            .reduce(0.0) { $0 + stageDuration($1) }
    }

    private static func stageTotals(_ stages: [SleepStageDTO]) -> [(String, Double)] {
        var order: [String] = []
        var totals: [String: Double] = [:]
        for stage in stages {
            if totals[stage.stage] == nil { order.append(stage.stage) }
            totals[stage.stage, default: 0] += stageDuration(stage)
        }
        return order.map { ($0, totals[$0] ?? 0) }
    }

    private static func stageDuration(_ stage: SleepStageDTO) -> Double {
        guard let start = RFC3339.parse(stage.startUtc),
              let end = RFC3339.parse(stage.endUtc)
        else { return 0 }
        return max(0, end.timeIntervalSince(start))
    }

    private static func displayName(_ token: String) -> String {
        switch token {
        case "steps": return "Steps"
        case "active_energy": return "Active energy"
        case "distance": return "Distance"
        case "workout_duration": return "Duration"
        case "weight": return "Weight"
        case "dietary_energy": return "Energy"
        case "dietary_carbohydrates": return "Carbs"
        case "dietary_fat_total": return "Fat"
        case "dietary_protein": return "Protein"
        case "in_bed": return "in bed"
        case "asleep_unspecified": return "asleep"
        case "asleep_core": return "core"
        case "asleep_deep": return "deep"
        case "asleep_rem": return "REM"
        case "awake": return "awake"
        default: return token.replacingOccurrences(of: "_", with: " ")
        }
    }

    private static func formatInteger(_ value: Int64) -> String {
        integerFormatter.string(from: NSNumber(value: value)) ?? String(value)
    }

    private static func formatDecimal(_ value: Double) -> String {
        decimalFormatter.string(from: NSNumber(value: value)) ?? String(format: "%.3f", value)
    }

    // Cached formatters, same read-only-after-init thread-safety basis as
    // RFC3339's formatters in RecuerdosCore/HTTPSupport: a fixed-
    // configuration NumberFormatter used for formatting only (never
    // mutated) is safe to share across threads; the Today-summary recompute
    // runs on a background queue while rows format on the main actor.
    // (This SDK already marks NumberFormatter Sendable, so no isolation
    // escape hatch is needed.) Allocating one per call was per-row render
    // churn (60 rows × metrics).
    private static let integerFormatter: NumberFormatter = {
        let formatter = NumberFormatter()
        formatter.numberStyle = .decimal
        formatter.maximumFractionDigits = 0
        return formatter
    }()

    private static let decimalFormatter: NumberFormatter = {
        let formatter = NumberFormatter()
        formatter.numberStyle = .decimal
        formatter.minimumFractionDigits = 0
        formatter.maximumFractionDigits = 3
        return formatter
    }()

    private static func formatDuration(_ seconds: Double) -> String {
        let total = Int(max(0, seconds).rounded())
        let hours = total / 3600
        let minutes = (total % 3600) / 60
        if hours > 0 {
            return "\(hours)h \(minutes)m"
        }
        return "\(minutes)m"
    }
}
