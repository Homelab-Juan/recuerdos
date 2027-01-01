import Foundation
import XCTest
@testable import RecuerdosCore

/// Presentation-seam tests for `HealthRecordFormatter.todayLines` after
/// the move into Core: the "Today" summary takes steps/active energy/
/// distance exclusively from LIVE HealthKit totals (`LiveHealthTotals`)
/// — retired per-sample `activity_sample` records and completed-day
/// aggregates must never pollute it — while sleep, body mass and workout
/// counts still derive from locally captured records. Synthetic dates
/// and values only; no HealthKit.
final class HealthRecordFormatterTests: XCTestCase {

    // MARK: - Helpers

    /// Mirrors the formatter's cached integer NumberFormatter (decimal,
    /// 0 fraction digits) so expectations are locale-independent.
    private func expectedInteger(_ value: Int64) -> String {
        let formatter = NumberFormatter()
        formatter.numberStyle = .decimal
        formatter.maximumFractionDigits = 0
        return formatter.string(from: NSNumber(value: value)) ?? String(value)
    }

    /// Mirrors the formatter's cached decimal NumberFormatter (0…3
    /// fraction digits).
    private func expectedDecimal(_ value: Double) -> String {
        let formatter = NumberFormatter()
        formatter.numberStyle = .decimal
        formatter.minimumFractionDigits = 0
        formatter.maximumFractionDigits = 3
        return formatter.string(from: NSNumber(value: value)) ?? String(format: "%.3f", value)
    }

    private let isoFormatter: ISO8601DateFormatter = {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime]
        return formatter
    }()

    private func record(
        id: String,
        kind: String,
        startAtUtc: String,
        endAtUtc: String? = nil,
        metrics: [HealthMetricDTO] = [],
        stages: [SleepStageDTO] = [],
        activityType: String? = nil
    ) -> LocalHealthRecord {
        LocalHealthRecord(
            id: id, kind: kind, startAtUtc: startAtUtc, endAtUtc: endAtUtc,
            timezone: "UTC", offsetSeconds: 0, label: id, metrics: metrics,
            activityType: activityType, stages: stages, capturedAt: startAtUtc
        )
    }

    /// A fixed midday instant plus its local-day anchors, so "today"
    /// membership matches whatever timezone the test process runs in.
    private func dayAnchors() -> (now: Date, startOfDay: Date, iso: (Date) -> String) {
        let calendar = Calendar.current
        let startOfDay = calendar.startOfDay(for: Date())
        let now = calendar.date(byAdding: .hour, value: 12, to: startOfDay) ?? Date()
        let isoFormatter = self.isoFormatter
        let iso: (Date) -> String = { date in isoFormatter.string(from: date) }
        return (now, startOfDay, iso)
    }

    // MARK: - Live totals render first

    func testLiveTotalsRenderStepsEnergyDistanceInOrder() throws {
        let anchors = dayAnchors()
        let totals = LiveHealthTotals(steps: 7_539, activeEnergyKcal: 204.5, distanceKilometers: 6.539)
        let lines = HealthRecordFormatter.todayLines(records: [], liveTotals: totals, now: anchors.now)
        XCTAssertEqual(lines.count, 3)
        XCTAssertEqual(lines[0], "Steps: \(expectedInteger(7_539))")
        XCTAssertEqual(lines[1], "Active energy: \(expectedDecimal(204.5)) kcal")
        XCTAssertEqual(lines[2], "Distance: \(expectedDecimal(6.539)) km")
    }

    func testPartialLiveTotalsRenderOnlyPresentFields() {
        let anchors = dayAnchors()
        let totals = LiveHealthTotals(steps: 120)
        let lines = HealthRecordFormatter.todayLines(records: [], liveTotals: totals, now: anchors.now)
        XCTAssertEqual(lines, ["Steps: \(expectedInteger(120))"])
    }

    // MARK: - Stale/retired records never pollute Today

    func testNilLiveTotalsOmitActivityLinesEvenWithStaleSamples() {
        let anchors = dayAnchors()
        // The exact shape of the pre-policy archive that produced the
        // absurd owner-reported numbers (x1000 unit bug): per-sample
        // activity records must not surface in Today at all.
        let stale = record(
            id: "stale-sample", kind: "activity_sample",
            startAtUtc: anchors.iso(anchors.now),
            metrics: [
                HealthMetricDTO(metricId: "steps", presenceStatus: "reported", value: "3420", unit: "{count}"),
                HealthMetricDTO(metricId: "active_energy", presenceStatus: "reported", value: "473552", unit: "kcal"),
                HealthMetricDTO(metricId: "distance", presenceStatus: "reported", value: "2562", unit: "km"),
            ]
        )
        let lines = HealthRecordFormatter.todayLines(records: [stale], liveTotals: nil, now: anchors.now)
        XCTAssertTrue(lines.isEmpty, "stale activity_sample records must not render Today lines, got \(lines)")
    }

    func testStaleSamplesNeverMixWithLiveTotals() {
        let anchors = dayAnchors()
        let stale = record(
            id: "stale-sample", kind: "activity_sample",
            startAtUtc: anchors.iso(anchors.now),
            metrics: [HealthMetricDTO(metricId: "steps", presenceStatus: "reported", value: "3420", unit: "{count}")]
        )
        let totals = LiveHealthTotals(steps: 7_539)
        let lines = HealthRecordFormatter.todayLines(records: [stale], liveTotals: totals, now: anchors.now)
        XCTAssertEqual(lines, ["Steps: \(expectedInteger(7_539))"])
    }

    func testCompletedDayAggregatesAndNutritionNeverRenderInToday() {
        let anchors = dayAnchors()
        let aggregate = record(
            id: "daily", kind: "activity_daily_aggregate",
            startAtUtc: anchors.iso(anchors.now),
            metrics: [HealthMetricDTO(metricId: "steps", presenceStatus: "reported", value: "9000", unit: "{count}")]
        )
        let nutrition = record(
            id: "nutrition", kind: "nutrition_daily_aggregate",
            startAtUtc: anchors.iso(anchors.now),
            metrics: [HealthMetricDTO(metricId: "dietary_energy", presenceStatus: "reported", value: "2100", unit: "kcal")]
        )
        let lines = HealthRecordFormatter.todayLines(
            records: [aggregate, nutrition], liveTotals: nil, now: anchors.now
        )
        XCTAssertTrue(lines.isEmpty, "completed-day records must not render Today lines, got \(lines)")
    }

    // MARK: - Record-derived lines still render

    func testSleepBodyMassAndWorkoutsStillDeriveFromRecords() {
        let anchors = dayAnchors()
        let sleepStart = anchors.iso(anchors.startOfDay)
        let sleepEnd = anchors.iso(anchors.startOfDay.addingTimeInterval(7 * 3600))
        let sleep = record(
            id: "sleep", kind: "sleep_session", startAtUtc: sleepStart, endAtUtc: sleepEnd,
            stages: [SleepStageDTO(stage: "asleep_core", startUtc: sleepStart, endUtc: sleepEnd)]
        )
        let bodyMass = record(
            id: "mass", kind: "body_mass_observation", startAtUtc: anchors.iso(anchors.now),
            metrics: [HealthMetricDTO(metricId: "weight", presenceStatus: "reported", value: "78.4", unit: "kg")]
        )
        let workout = record(
            id: "workout", kind: "workout", startAtUtc: anchors.iso(anchors.now),
            activityType: "walking"
        )
        let lines = HealthRecordFormatter.todayLines(records: [sleep, bodyMass, workout], liveTotals: nil, now: anchors.now)
        XCTAssertEqual(lines, [
            "Sleep: 7h 0m",
            "Body mass: \(expectedDecimal(78.4)) kg",
            "Workouts: 1",
        ])
    }

    func testLiveTotalsPrecedeRecordDerivedLines() {
        let anchors = dayAnchors()
        let workout = record(
            id: "workout", kind: "workout", startAtUtc: anchors.iso(anchors.now),
            activityType: "walking"
        )
        let totals = LiveHealthTotals(steps: 10)
        let lines = HealthRecordFormatter.todayLines(records: [workout], liveTotals: totals, now: anchors.now)
        XCTAssertEqual(lines.first, "Steps: \(expectedInteger(10))")
        XCTAssertEqual(lines.last, "Workouts: 1")
    }

    func testYesterdayRecordsDoNotCountAsToday() {
        let anchors = dayAnchors()
        let yesterday = anchors.startOfDay.addingTimeInterval(-86_400)
        let workout = record(
            id: "yesterday-workout", kind: "workout",
            startAtUtc: anchors.iso(yesterday), activityType: "walking"
        )
        let sleep = record(
            id: "yesterday-sleep", kind: "sleep_session",
            startAtUtc: anchors.iso(yesterday),
            endAtUtc: anchors.iso(yesterday.addingTimeInterval(3600)),
            stages: [SleepStageDTO(
                stage: "asleep_core",
                startUtc: anchors.iso(yesterday),
                endUtc: anchors.iso(yesterday.addingTimeInterval(3600))
            )]
        )
        let lines = HealthRecordFormatter.todayLines(
            records: [workout, sleep], liveTotals: nil, now: anchors.now
        )
        XCTAssertTrue(lines.isEmpty, "yesterday's records must not render Today lines, got \(lines)")
    }

    // MARK: - Record list summary (unchanged surface, now Core-tested)

    func testSummaryRendersNutritionDailyAggregate() {
        let nutrition = record(
            id: "nutrition", kind: "nutrition_daily_aggregate",
            startAtUtc: "2026-12-31T00:00:00Z",
            metrics: [
                HealthMetricDTO(metricId: "dietary_energy", presenceStatus: "reported", value: "2100", unit: "kcal"),
                HealthMetricDTO(metricId: "dietary_protein", presenceStatus: "reported", value: "120", unit: "g"),
            ]
        )
        let summary = HealthRecordFormatter.summary(for: nutrition)
        XCTAssertTrue(summary.hasPrefix("Daily nutrition: "), summary)
        XCTAssertTrue(summary.contains("Energy"), summary)
        XCTAssertTrue(summary.contains("kcal"), summary)
        XCTAssertTrue(summary.contains("Protein"), summary)
    }
}