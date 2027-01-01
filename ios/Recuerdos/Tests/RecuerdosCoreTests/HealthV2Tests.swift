import XCTest
@testable import RecuerdosCore

// ADR 0035 health events v2 (`2.0`) client-contract tests: registry
// constants, pure builders, the fail-closed client validator mirror, the
// deterministic payload encoder/fingerprints, event identity helpers and
// server response decoding. The Go API remains authoritative; these tests
// pin the client mirror.
//
// History: the suite originally pinned two source defects (a scale-parameter
// mismatch in `HealthValueRules.validatedScaledInteger` that blocked every
// scale-1000 metric, and a nil-metrics rejection in `validateWorkout` that
// diverged from the server's 0..3 workout range). Both are fixed in
// `HealthV2.swift`; the formerly pinned tests now assert the contract
// expectations (see testBodyMassBuilder,
// testScale1000BuildersAdmitFractionalValues, testValidatedScaledInteger).

final class HealthV2Tests: XCTestCase {
    // MARK: - Shared fixtures

    private static let madrid = TimeZone(identifier: "Europe/Madrid")!
    private static let jan15 = Date(timeIntervalSince1970: 1_768_435_200) // 2026-01-15T00:00:00Z
    private static let measuredAt7 = Date(timeIntervalSince1970: 1_768_435_200 + 7 * 3600) // 07:00Z
    private static let fixedClientCreatedAt = Date(timeIntervalSince1970: 1_768_521_600) // 2026-01-16T00:00:00Z
    private static let explicitEventID = "12345678-1234-5678-1234-567812345678"

    /// Asserts the block throws exactly the expected HealthBuildError case.
    private func assertBuildError(
        _ expected: HealthBuildError,
        file: StaticString = #filePath,
        line: UInt = #line,
        _ block: () throws -> Void
    ) {
        XCTAssertThrowsError(try block(), file: file, line: line) { error in
            XCTAssertEqual(error as? HealthBuildError, expected, file: file, line: line)
        }
    }

    /// Steps-based sample: scale-1 metric; its scaled integer equals the
    /// decimal value (fractional-digit count 0).
    private func validActivitySample() throws -> HealthEventRequest {
        let start = Self.jan15.addingTimeInterval(8 * 3600)
        return try HealthEventBuilder.activitySample(
            metricId: "steps",
            value: "100",
            start: start,
            end: start.addingTimeInterval(1800),
            timeZone: Self.madrid,
            eventId: Self.explicitEventID,
            clientCreatedAt: Self.fixedClientCreatedAt
        )
    }

    private func validDailyAggregate() throws -> HealthEventRequest {
        try HealthEventBuilder.activityDailyAggregate(
            localDate: "2026-01-15",
            start: Self.jan15.addingTimeInterval(5 * 3600),
            end: Self.jan15.addingTimeInterval(23 * 3600),
            metrics: [(metricId: "steps", value: "8000")],
            timeZone: Self.madrid,
            eventId: Self.explicitEventID,
            clientCreatedAt: Self.fixedClientCreatedAt
        )
    }

    /// Nutrition daily aggregate (ADR 0035 addendum): a two-metric
    /// completed-day total (kcal + grams).
    private func validNutritionDailyAggregate() throws -> HealthEventRequest {
        try HealthEventBuilder.nutritionDailyAggregate(
            localDate: "2026-01-15",
            start: Self.jan15.addingTimeInterval(5 * 3600),
            end: Self.jan15.addingTimeInterval(23 * 3600),
            metrics: [
                (metricId: "dietary_energy", value: "2143.5"),
                (metricId: "dietary_protein", value: "142"),
            ],
            timeZone: Self.madrid,
            eventId: Self.explicitEventID,
            clientCreatedAt: Self.fixedClientCreatedAt
        )
    }

    private func validSleepSession() throws -> HealthEventRequest {
        let jan15 = Self.jan15
        let stages: [(stage: String, start: Date, end: Date)] = [
            (stage: "in_bed", start: jan15.addingTimeInterval(23 * 3600), end: jan15.addingTimeInterval(24 * 3600)),
            (stage: "asleep_deep", start: jan15.addingTimeInterval(24 * 3600), end: jan15.addingTimeInterval(24 * 3600 + 7200)),
            (stage: "awake", start: jan15.addingTimeInterval(24 * 3600 + 7200), end: jan15.addingTimeInterval(24 * 3600 + 7800)),
        ]
        return try HealthEventBuilder.sleepSession(
            stages: stages,
            timeZone: Self.madrid,
            eventId: Self.explicitEventID,
            clientCreatedAt: Self.fixedClientCreatedAt
        )
    }

    private func validWorkout() throws -> HealthEventRequest {
        let start = Self.jan15.addingTimeInterval(6 * 3600)
        return try HealthEventBuilder.workout(
            activityType: "running",
            start: start,
            end: start.addingTimeInterval(2700),
            metrics: [(metricId: "workout_duration", value: "2700")],
            timeZone: Self.madrid,
            eventId: Self.explicitEventID,
            clientCreatedAt: Self.fixedClientCreatedAt
        )
    }

    /// Hand-built body mass request for envelope/encoder/validator tests.
    /// The builder path is covered separately by testBodyMassBuilder.
    private func manualBodyMass() -> HealthEventRequest {
        HealthEventRequest(
            eventId: Self.explicitEventID,
            kind: HealthV2Registry.kindBodyMassObservation,
            timezone: "Europe/Madrid",
            offsetSeconds: 3600,
            clientCreatedAt: RFC3339.formatUTC(Self.fixedClientCreatedAt),
            source: HealthSourceDTO(
                originSystem: HealthV2Registry.originSystem,
                acquiredVia: HealthV2Registry.acquiredVia,
                decoderId: HealthV2Registry.decoderId
            ),
            measuredAtUtc: RFC3339.formatUTC(Self.measuredAt7),
            metrics: [Self.reportedWeight("82.34")]
        )
    }

    private static func reportedWeight(_ value: String) -> HealthMetricDTO {
        HealthMetricDTO(metricId: "weight", presenceStatus: "reported", value: value, unit: "kg")
    }

    // MARK: - Registry (ADR 0035 §2)

    func testRegistryContractConstants() {
        XCTAssertEqual(HealthV2Registry.contractVersion, "2.0")
        XCTAssertEqual(HealthV2Registry.originSystem, "healthkit")
        XCTAssertEqual(HealthV2Registry.acquiredVia, "native_ios_app")
        XCTAssertEqual(HealthV2Registry.decoderId, "healthkit_ios")
        XCTAssertEqual(HealthV2Registry.presenceStatusReported, "reported")
    }

    func testRegistryClosedVocabulary() {
        XCTAssertEqual(HealthV2Registry.eventKinds, [
            "body_mass_observation", "activity_sample", "activity_daily_aggregate",
            "sleep_session", "workout", "nutrition_daily_aggregate",
        ])
        XCTAssertEqual(HealthV2Registry.sleepStages, [
            "in_bed", "asleep_unspecified", "asleep_core", "asleep_deep", "asleep_rem", "awake",
        ])
        XCTAssertEqual(HealthV2Registry.sleepStageSet, Set(HealthV2Registry.sleepStages))
        XCTAssertEqual(HealthV2Registry.workoutActivityTypes, [
            "running", "walking", "cycling", "swimming", "strength_training", "hiit",
            "yoga", "hiking", "rowing", "elliptical", "other",
        ])
        XCTAssertEqual(HealthV2Registry.workoutActivityTypeSet, Set(HealthV2Registry.workoutActivityTypes))
        XCTAssertEqual(HealthV2Registry.presenceStatuses, [
            "reported", "missing", "unsupported", "not_applicable", "unreadable", "sentinel_missing",
        ])
    }

    func testRegistryBounds() {
        XCTAssertEqual(HealthV2Registry.offsetRange, -50_400...50_400)
        XCTAssertTrue(HealthV2Registry.offsetRange.contains(0))
        XCTAssertEqual(HealthV2Registry.maxSleepStages, 256)
        XCTAssertEqual(HealthV2Registry.maxSleepSessionSeconds, 7 * 24 * 3600)
        XCTAssertEqual(HealthV2Registry.maxDailyAggregateMetrics, 3)
        XCTAssertEqual(HealthV2Registry.maxWorkoutMetrics, 3)
        XCTAssertEqual(HealthV2Registry.maxNutritionDailyAggregateMetrics, 4)
        XCTAssertEqual(HealthV2Registry.weightMaxKg, 1000)
        XCTAssertEqual(HealthV2Registry.weightMaxScaled, 1_000_000)
        XCTAssertEqual(HealthV2Registry.maxExtensionEntries, 16)
        XCTAssertEqual(HealthV2Registry.extensionKeyRange, 1...64)
        XCTAssertEqual(HealthV2Registry.maxExtensionValueLength, 256)
        XCTAssertEqual(HealthV2Registry.maxSourceMetadataLength, 256)
    }

    func testMetricDefinitions() throws {
        let steps = try XCTUnwrap(HealthV2Registry.metric("steps"))
        XCTAssertEqual(steps.metricId, "steps")
        XCTAssertEqual(steps.unit, "{count}")
        XCTAssertEqual(steps.scale, 1)
        XCTAssertFalse(steps.allowsFraction)
        XCTAssertEqual(steps.maxFractionDigits, 0)
        XCTAssertFalse(steps.reserved)
        XCTAssertEqual(steps.allowedKinds, ["activity_sample", "activity_daily_aggregate"])

        let activeEnergy = try XCTUnwrap(HealthV2Registry.metric("active_energy"))
        XCTAssertEqual(activeEnergy.unit, "kcal")
        XCTAssertEqual(activeEnergy.scale, 1000)
        XCTAssertTrue(activeEnergy.allowsFraction)
        XCTAssertEqual(activeEnergy.maxFractionDigits, 3)
        XCTAssertFalse(activeEnergy.reserved)
        XCTAssertEqual(activeEnergy.allowedKinds, ["activity_sample", "activity_daily_aggregate", "workout"])

        let distance = try XCTUnwrap(HealthV2Registry.metric("distance"))
        XCTAssertEqual(distance.unit, "km")
        XCTAssertEqual(distance.scale, 1000)
        XCTAssertTrue(distance.allowsFraction)
        XCTAssertEqual(distance.maxFractionDigits, 3)
        XCTAssertFalse(distance.reserved)
        XCTAssertEqual(distance.allowedKinds, ["activity_sample", "activity_daily_aggregate", "workout"])

        let duration = try XCTUnwrap(HealthV2Registry.metric("workout_duration"))
        XCTAssertEqual(duration.unit, "s")
        XCTAssertEqual(duration.scale, 1)
        XCTAssertFalse(duration.allowsFraction)
        XCTAssertEqual(duration.maxFractionDigits, 0)
        XCTAssertFalse(duration.reserved)
        XCTAssertEqual(duration.allowedKinds, ["workout"])

        let weight = try XCTUnwrap(HealthV2Registry.metric("weight"))
        XCTAssertEqual(weight.unit, "kg")
        XCTAssertEqual(weight.scale, 1000)
        XCTAssertTrue(weight.allowsFraction)
        XCTAssertEqual(weight.maxFractionDigits, 3)
        XCTAssertFalse(weight.reserved)
        XCTAssertEqual(weight.allowedKinds, ["body_mass_observation"])

        // Reserved metrics exist for server-side derived reads only.
        let sleepAsleep = try XCTUnwrap(HealthV2Registry.metric("sleep_asleep_duration"))
        XCTAssertTrue(sleepAsleep.reserved)
        XCTAssertEqual(sleepAsleep.unit, "s")
        XCTAssertEqual(sleepAsleep.scale, 1)
        XCTAssertFalse(sleepAsleep.allowsFraction)
        XCTAssertTrue(sleepAsleep.allowedKinds.isEmpty)

        let sleepInBed = try XCTUnwrap(HealthV2Registry.metric("sleep_in_bed_duration"))
        XCTAssertTrue(sleepInBed.reserved)
        XCTAssertEqual(sleepInBed.unit, "s")
        XCTAssertEqual(sleepInBed.scale, 1)
        XCTAssertFalse(sleepInBed.allowsFraction)
        XCTAssertTrue(sleepInBed.allowedKinds.isEmpty)

        // Nutrition daily aggregates (ADR 0035 addendum): kcal + grams,
        // all scale 1000, admitted only for the nutrition kind.
        let dietaryEnergy = try XCTUnwrap(HealthV2Registry.metric("dietary_energy"))
        XCTAssertEqual(dietaryEnergy.unit, "kcal")
        XCTAssertEqual(dietaryEnergy.scale, 1000)
        XCTAssertTrue(dietaryEnergy.allowsFraction)
        XCTAssertEqual(dietaryEnergy.maxFractionDigits, 3)
        XCTAssertFalse(dietaryEnergy.reserved)
        XCTAssertEqual(dietaryEnergy.allowedKinds, ["nutrition_daily_aggregate"])

        for (metricId, unit) in [
            ("dietary_carbohydrates", "g"),
            ("dietary_fat_total", "g"),
            ("dietary_protein", "g"),
        ] {
            let definition = try XCTUnwrap(HealthV2Registry.metric(metricId))
            XCTAssertEqual(definition.unit, unit)
            XCTAssertEqual(definition.scale, 1000)
            XCTAssertTrue(definition.allowsFraction)
            XCTAssertEqual(definition.maxFractionDigits, 3)
            XCTAssertFalse(definition.reserved)
            XCTAssertEqual(definition.allowedKinds, ["nutrition_daily_aggregate"])
        }

        XCTAssertEqual(HealthV2Registry.metricDefinitions.count, 11)
        XCTAssertEqual(HealthV2Registry.metrics.map(\.metricId), [
            "active_energy", "dietary_carbohydrates", "dietary_energy", "dietary_fat_total",
            "dietary_protein", "distance", "sleep_asleep_duration", "sleep_in_bed_duration",
            "steps", "weight", "workout_duration",
        ])
        XCTAssertNil(HealthV2Registry.metric("vo2_max"))
    }

    func testMetricKindGating() {
        // Reserved metrics are never admitted for any client kind.
        XCTAssertNil(HealthV2Registry.metric("sleep_asleep_duration", allowedIn: HealthV2Registry.kindSleepSession))
        XCTAssertNil(HealthV2Registry.metric("sleep_in_bed_duration", allowedIn: HealthV2Registry.kindSleepSession))
        XCTAssertNil(HealthV2Registry.metric("sleep_asleep_duration", allowedIn: HealthV2Registry.kindActivityDailyAggregate))
        // Closed per-kind admission.
        XCTAssertNil(HealthV2Registry.metric("weight", allowedIn: HealthV2Registry.kindWorkout))
        XCTAssertNil(HealthV2Registry.metric("steps", allowedIn: HealthV2Registry.kindSleepSession))
        XCTAssertNil(HealthV2Registry.metric("workout_duration", allowedIn: HealthV2Registry.kindActivitySample))
        XCTAssertNotNil(HealthV2Registry.metric("weight", allowedIn: HealthV2Registry.kindBodyMassObservation))
        XCTAssertNotNil(HealthV2Registry.metric("steps", allowedIn: HealthV2Registry.kindActivitySample))
        XCTAssertNotNil(HealthV2Registry.metric("steps", allowedIn: HealthV2Registry.kindActivityDailyAggregate))
        XCTAssertNotNil(HealthV2Registry.metric("distance", allowedIn: HealthV2Registry.kindWorkout))
        XCTAssertNotNil(HealthV2Registry.metric("workout_duration", allowedIn: HealthV2Registry.kindWorkout))
        // Nutrition admission is closed per kind: dietary metrics are
        // nutrition-only, activity metrics are never admitted there.
        XCTAssertNotNil(HealthV2Registry.metric("dietary_energy", allowedIn: HealthV2Registry.kindNutritionDailyAggregate))
        XCTAssertNotNil(HealthV2Registry.metric("dietary_protein", allowedIn: HealthV2Registry.kindNutritionDailyAggregate))
        XCTAssertNil(HealthV2Registry.metric("dietary_energy", allowedIn: HealthV2Registry.kindActivityDailyAggregate))
        XCTAssertNil(HealthV2Registry.metric("steps", allowedIn: HealthV2Registry.kindNutritionDailyAggregate))

        XCTAssertEqual(HealthV2Registry.allowedMetrics(for: HealthV2Registry.kindBodyMassObservation), ["weight"])
        XCTAssertEqual(HealthV2Registry.allowedMetrics(for: HealthV2Registry.kindActivitySample), ["steps", "active_energy", "distance"])
        XCTAssertEqual(HealthV2Registry.allowedMetrics(for: HealthV2Registry.kindActivityDailyAggregate), ["steps", "active_energy", "distance"])
        XCTAssertEqual(HealthV2Registry.allowedMetrics(for: HealthV2Registry.kindWorkout), ["active_energy", "distance", "workout_duration"])
        XCTAssertEqual(HealthV2Registry.allowedMetrics(for: HealthV2Registry.kindNutritionDailyAggregate), [
            "dietary_energy", "dietary_carbohydrates", "dietary_fat_total", "dietary_protein",
        ])
        XCTAssertEqual(HealthV2Registry.allowedMetrics(for: HealthV2Registry.kindSleepSession), [])
        XCTAssertEqual(HealthV2Registry.allowedMetrics(for: "weigh_in"), [])
    }

    // MARK: - Builders

    /// Contract (ADR 0035 §2, server v2 corpus): weight "82.34" builds a
    /// `body_mass_observation` with one reported `weight` metric in kg;
    /// the scaled minor units must match the server's exact conversion
    /// (×1000 → 82340, exercised through the weight bound check).
    func testBodyMassBuilder() throws {
        for weight in ["82.34", "82.340", "1000", "0.001"] {
            let req = try HealthEventBuilder.bodyMass(
                weightKg: weight,
                measuredAt: Self.measuredAt7,
                timeZone: Self.madrid,
                clientCreatedAt: Self.fixedClientCreatedAt
            )
            XCTAssertEqual(req.contractVersion, "2.0")
            XCTAssertEqual(req.kind, "body_mass_observation")
            XCTAssertEqual(req.measuredAtUtc, RFC3339.formatUTC(Self.measuredAt7))
            XCTAssertNil(req.startUtc)
            XCTAssertNil(req.endUtc)
            XCTAssertNil(req.localDate)
            XCTAssertNil(req.activityType)
            XCTAssertNil(req.stages)
            XCTAssertEqual(req.metrics?.count, 1)
            let metric = try XCTUnwrap(req.metrics?.first)
            XCTAssertEqual(metric.metricId, "weight")
            XCTAssertEqual(metric.presenceStatus, "reported")
            XCTAssertEqual(metric.value, weight)
            XCTAssertEqual(metric.unit, "kg")
            XCTAssertEqual(req.source.originSystem, "healthkit")
            try HealthEventValidator.validate(req)
        }

        // Inclusive upper bound and grammar rejections still fail closed.
        for bad in ["0", "0.000", "-1", "1e3", ".5", "5.", "82.3405", "1000.001", "abc"] {
            assertBuildError(.invalidValue(metricId: "weight", value: bad)) {
                _ = try HealthEventBuilder.bodyMass(
                    weightKg: bad,
                    measuredAt: Self.measuredAt7,
                    timeZone: Self.madrid,
                    clientCreatedAt: Self.fixedClientCreatedAt
                )
            }
        }
    }

    func testActivitySampleBuilder() throws {
        let start = Self.jan15.addingTimeInterval(8 * 3600)
        let end = start.addingTimeInterval(1800)
        let req = try HealthEventBuilder.activitySample(
            metricId: "steps",
            value: "8432",
            start: start,
            end: end,
            timeZone: Self.madrid,
            clientCreatedAt: Self.fixedClientCreatedAt
        )
        XCTAssertEqual(req.contractVersion, "2.0")
        XCTAssertEqual(req.kind, "activity_sample")
        XCTAssertEqual(req.startUtc, RFC3339.formatUTC(start))
        XCTAssertEqual(req.endUtc, RFC3339.formatUTC(end))
        XCTAssertNil(req.measuredAtUtc)
        XCTAssertNil(req.localDate)
        XCTAssertNil(req.activityType)
        XCTAssertNil(req.stages)
        XCTAssertEqual(req.metrics?.count, 1)
        let metric = try XCTUnwrap(req.metrics?.first)
        XCTAssertEqual(metric.metricId, "steps")
        XCTAssertEqual(metric.presenceStatus, "reported")
        XCTAssertEqual(metric.value, "8432")
        XCTAssertEqual(metric.unit, "{count}")
        XCTAssertEqual(req.source.originSystem, "healthkit")
        XCTAssertEqual(req.source.acquiredVia, "native_ios_app")
        XCTAssertEqual(req.source.decoderId, "healthkit_ios")
        XCTAssertNotNil(UUID(uuidString: req.eventId))
        XCTAssertEqual(req.eventId, req.eventId.lowercased())
        XCTAssertEqual(req.eventId.split(separator: "-")[2].first, "5")
        try HealthEventValidator.validate(req)

        // end == start is admitted for samples.
        let instant = try HealthEventBuilder.activitySample(
            metricId: "steps", value: "0", start: start, end: start,
            timeZone: Self.madrid, clientCreatedAt: Self.fixedClientCreatedAt
        )
        try HealthEventValidator.validate(instant)

        // Optional source metadata flows through unchanged.
        let withMeta = try HealthEventBuilder.activitySample(
            metricId: "steps", value: "1", start: start, end: end,
            timeZone: Self.madrid,
            sourceBundleId: "com.recuerdos.ios",
            deviceName: "Juan's Watch",
            clientCreatedAt: Self.fixedClientCreatedAt
        )
        XCTAssertEqual(withMeta.source.sourceBundleId, "com.recuerdos.ios")
        XCTAssertEqual(withMeta.source.deviceName, "Juan's Watch")
        try HealthEventValidator.validate(withMeta)
    }

    func testActivitySampleBuilderRejects() throws {
        let start = Self.jan15.addingTimeInterval(8 * 3600)
        let end = start.addingTimeInterval(1800)
        assertBuildError(.invalidMetric(metricId: "weight")) {
            _ = try HealthEventBuilder.activitySample(
                metricId: "weight", value: "82.34", start: start, end: end,
                timeZone: Self.madrid, clientCreatedAt: Self.fixedClientCreatedAt
            )
        }
        assertBuildError(.invalidMetric(metricId: "sleep_asleep_duration")) {
            _ = try HealthEventBuilder.activitySample(
                metricId: "sleep_asleep_duration", value: "1", start: start, end: end,
                timeZone: Self.madrid, clientCreatedAt: Self.fixedClientCreatedAt
            )
        }
        assertBuildError(.invalidMetric(metricId: "vo2_max")) {
            _ = try HealthEventBuilder.activitySample(
                metricId: "vo2_max", value: "1", start: start, end: end,
                timeZone: Self.madrid, clientCreatedAt: Self.fixedClientCreatedAt
            )
        }
        // steps is integer-only.
        for bad in ["100.5", "100.0", "-5"] {
            assertBuildError(.invalidValue(metricId: "steps", value: bad)) {
                _ = try HealthEventBuilder.activitySample(
                    metricId: "steps", value: bad, start: start, end: end,
                    timeZone: Self.madrid, clientCreatedAt: Self.fixedClientCreatedAt
                )
            }
        }
        assertBuildError(.invalidValue(metricId: "active_energy", value: "12.3456")) {
            _ = try HealthEventBuilder.activitySample(
                metricId: "active_energy", value: "12.3456", start: start, end: end,
                timeZone: Self.madrid, clientCreatedAt: Self.fixedClientCreatedAt
            )
        }
        assertBuildError(.invalidTimeRange(reason: "activity sample end before start")) {
            _ = try HealthEventBuilder.activitySample(
                metricId: "steps", value: "100", start: end, end: start,
                timeZone: Self.madrid, clientCreatedAt: Self.fixedClientCreatedAt
            )
        }
        // Explicit event ids must be UUIDs.
        assertBuildError(.invalidEventId(eventId: "nope")) {
            _ = try HealthEventBuilder.activitySample(
                metricId: "steps", value: "100", start: start, end: end,
                timeZone: Self.madrid, eventId: "nope",
                clientCreatedAt: Self.fixedClientCreatedAt
            )
        }
    }

    func testActivityDailyAggregateBuilder() throws {
        let start = Self.jan15.addingTimeInterval(5 * 3600)
        let end = Self.jan15.addingTimeInterval(23 * 3600)
        let req = try HealthEventBuilder.activityDailyAggregate(
            localDate: "2026-01-15",
            start: start,
            end: end,
            metrics: [(metricId: "steps", value: "8000")],
            timeZone: Self.madrid,
            clientCreatedAt: Self.fixedClientCreatedAt
        )
        XCTAssertEqual(req.kind, "activity_daily_aggregate")
        XCTAssertEqual(req.localDate, "2026-01-15")
        XCTAssertEqual(req.startUtc, RFC3339.formatUTC(start))
        XCTAssertEqual(req.endUtc, RFC3339.formatUTC(end))
        XCTAssertNil(req.measuredAtUtc)
        XCTAssertNil(req.activityType)
        XCTAssertNil(req.stages)
        XCTAssertEqual(req.metrics?.count, 1)
        XCTAssertEqual(req.metrics?.first?.metricId, "steps")
        XCTAssertEqual(req.metrics?.first?.value, "8000")
        XCTAssertEqual(req.metrics?.first?.unit, "{count}")
        try HealthEventValidator.validate(req)

        // Leap day is a valid local date.
        let leap = try HealthEventBuilder.activityDailyAggregate(
            localDate: "2024-02-29",
            start: start,
            end: end,
            metrics: [(metricId: "steps", value: "100")],
            timeZone: Self.madrid,
            clientCreatedAt: Self.fixedClientCreatedAt
        )
        XCTAssertEqual(leap.localDate, "2024-02-29")
        try HealthEventValidator.validate(leap)
    }

    func testActivityDailyAggregateBuilderRejects() throws {
        let start = Self.jan15.addingTimeInterval(5 * 3600)
        let end = Self.jan15.addingTimeInterval(23 * 3600)
        for bad in ["2026-02-30", "2026-1-5", "2025-02-29", "2026-13-01", "not-a-date"] {
            assertBuildError(.invalidDate(value: bad)) {
                _ = try HealthEventBuilder.activityDailyAggregate(
                    localDate: bad,
                    start: start,
                    end: end,
                    metrics: [(metricId: "steps", value: "1")],
                    timeZone: Self.madrid,
                    clientCreatedAt: Self.fixedClientCreatedAt
                )
            }
        }
        assertBuildError(.missingSubject(subject: "activity_daily_aggregate metrics")) {
            _ = try HealthEventBuilder.activityDailyAggregate(
                localDate: "2026-01-15", start: start, end: end,
                metrics: [],
                timeZone: Self.madrid, clientCreatedAt: Self.fixedClientCreatedAt
            )
        }
        assertBuildError(.tooManyMetrics(count: 4)) {
            _ = try HealthEventBuilder.activityDailyAggregate(
                localDate: "2026-01-15", start: start, end: end,
                metrics: [
                    (metricId: "steps", value: "1"),
                    (metricId: "active_energy", value: "1"),
                    (metricId: "distance", value: "1"),
                    (metricId: "workout_duration", value: "1"),
                ],
                timeZone: Self.madrid, clientCreatedAt: Self.fixedClientCreatedAt
            )
        }
        assertBuildError(.duplicateMetric(metricId: "steps")) {
            _ = try HealthEventBuilder.activityDailyAggregate(
                localDate: "2026-01-15", start: start, end: end,
                metrics: [(metricId: "steps", value: "1"), (metricId: "steps", value: "2")],
                timeZone: Self.madrid, clientCreatedAt: Self.fixedClientCreatedAt
            )
        }
        assertBuildError(.invalidMetric(metricId: "sleep_asleep_duration")) {
            _ = try HealthEventBuilder.activityDailyAggregate(
                localDate: "2026-01-15", start: start, end: end,
                metrics: [(metricId: "sleep_asleep_duration", value: "1")],
                timeZone: Self.madrid, clientCreatedAt: Self.fixedClientCreatedAt
            )
        }
        assertBuildError(.invalidValue(metricId: "steps", value: "8000.5")) {
            _ = try HealthEventBuilder.activityDailyAggregate(
                localDate: "2026-01-15", start: start, end: end,
                metrics: [(metricId: "steps", value: "8000.5")],
                timeZone: Self.madrid, clientCreatedAt: Self.fixedClientCreatedAt
            )
        }
        assertBuildError(.invalidTimeRange(reason: "daily aggregate end before start")) {
            _ = try HealthEventBuilder.activityDailyAggregate(
                localDate: "2026-01-15", start: end, end: start,
                metrics: [(metricId: "steps", value: "1")],
                timeZone: Self.madrid, clientCreatedAt: Self.fixedClientCreatedAt
            )
        }
    }

    /// Nutrition daily aggregate (ADR 0035 addendum): 1..4 unique dietary
    /// metrics for one strict local date; kcal and grams keep their
    /// registry units and scale-1000 grammar.
    func testNutritionDailyAggregateBuilder() throws {
        let start = Self.jan15.addingTimeInterval(5 * 3600)
        let end = Self.jan15.addingTimeInterval(23 * 3600)
        let req = try HealthEventBuilder.nutritionDailyAggregate(
            localDate: "2026-01-15",
            start: start,
            end: end,
            metrics: [
                (metricId: "dietary_energy", value: "2143.5"),
                (metricId: "dietary_carbohydrates", value: "250.25"),
                (metricId: "dietary_fat_total", value: "71.125"),
                (metricId: "dietary_protein", value: "142"),
            ],
            timeZone: Self.madrid,
            clientCreatedAt: Self.fixedClientCreatedAt
        )
        XCTAssertEqual(req.kind, "nutrition_daily_aggregate")
        XCTAssertEqual(req.localDate, "2026-01-15")
        XCTAssertEqual(req.startUtc, RFC3339.formatUTC(start))
        XCTAssertEqual(req.endUtc, RFC3339.formatUTC(end))
        XCTAssertNil(req.measuredAtUtc)
        XCTAssertNil(req.activityType)
        XCTAssertNil(req.stages)
        XCTAssertEqual(req.metrics?.count, 4)
        XCTAssertEqual(req.metrics?.map(\.metricId), [
            "dietary_energy", "dietary_carbohydrates", "dietary_fat_total", "dietary_protein",
        ])
        XCTAssertEqual(req.metrics?.map(\.unit), ["kcal", "g", "g", "g"])
        try HealthEventValidator.validate(req)

        // A single-metric day is legal (only what was logged is reported).
        let single = try HealthEventBuilder.nutritionDailyAggregate(
            localDate: "2026-01-15",
            start: start,
            end: end,
            metrics: [(metricId: "dietary_energy", value: "612")],
            timeZone: Self.madrid,
            clientCreatedAt: Self.fixedClientCreatedAt
        )
        XCTAssertEqual(single.metrics?.count, 1)
        try HealthEventValidator.validate(single)

        // Leap day is a valid local date.
        let leap = try HealthEventBuilder.nutritionDailyAggregate(
            localDate: "2024-02-29",
            start: start,
            end: end,
            metrics: [(metricId: "dietary_energy", value: "100")],
            timeZone: Self.madrid,
            clientCreatedAt: Self.fixedClientCreatedAt
        )
        XCTAssertEqual(leap.localDate, "2024-02-29")
        try HealthEventValidator.validate(leap)
    }

    func testNutritionDailyAggregateBuilderRejects() throws {
        let start = Self.jan15.addingTimeInterval(5 * 3600)
        let end = Self.jan15.addingTimeInterval(23 * 3600)
        for bad in ["2026-02-30", "2026-1-5", "2025-02-29", "2026-13-01", "not-a-date"] {
            assertBuildError(.invalidDate(value: bad)) {
                _ = try HealthEventBuilder.nutritionDailyAggregate(
                    localDate: bad,
                    start: start,
                    end: end,
                    metrics: [(metricId: "dietary_energy", value: "1")],
                    timeZone: Self.madrid,
                    clientCreatedAt: Self.fixedClientCreatedAt
                )
            }
        }
        assertBuildError(.missingSubject(subject: "nutrition_daily_aggregate metrics")) {
            _ = try HealthEventBuilder.nutritionDailyAggregate(
                localDate: "2026-01-15", start: start, end: end,
                metrics: [],
                timeZone: Self.madrid, clientCreatedAt: Self.fixedClientCreatedAt
            )
        }
        // The nutrition cap is 4; a fifth metric rejects.
        assertBuildError(.tooManyMetrics(count: 5)) {
            _ = try HealthEventBuilder.nutritionDailyAggregate(
                localDate: "2026-01-15", start: start, end: end,
                metrics: [
                    (metricId: "dietary_energy", value: "1"),
                    (metricId: "dietary_carbohydrates", value: "1"),
                    (metricId: "dietary_fat_total", value: "1"),
                    (metricId: "dietary_protein", value: "1"),
                    (metricId: "dietary_energy", value: "2"),
                ],
                timeZone: Self.madrid, clientCreatedAt: Self.fixedClientCreatedAt
            )
        }
        assertBuildError(.duplicateMetric(metricId: "dietary_energy")) {
            _ = try HealthEventBuilder.nutritionDailyAggregate(
                localDate: "2026-01-15", start: start, end: end,
                metrics: [
                    (metricId: "dietary_energy", value: "1"),
                    (metricId: "dietary_energy", value: "2"),
                ],
                timeZone: Self.madrid, clientCreatedAt: Self.fixedClientCreatedAt
            )
        }
        // Activity metrics are not admitted for the nutrition kind.
        assertBuildError(.invalidMetric(metricId: "steps")) {
            _ = try HealthEventBuilder.nutritionDailyAggregate(
                localDate: "2026-01-15", start: start, end: end,
                metrics: [(metricId: "steps", value: "9000")],
                timeZone: Self.madrid, clientCreatedAt: Self.fixedClientCreatedAt
            )
        }
        // Reserved metrics are never client-admitted.
        assertBuildError(.invalidMetric(metricId: "sleep_asleep_duration")) {
            _ = try HealthEventBuilder.nutritionDailyAggregate(
                localDate: "2026-01-15", start: start, end: end,
                metrics: [(metricId: "sleep_asleep_duration", value: "1")],
                timeZone: Self.madrid, clientCreatedAt: Self.fixedClientCreatedAt
            )
        }
        // More fractional digits than the scale-1000 registry allows.
        assertBuildError(.invalidValue(metricId: "dietary_protein", value: "142.0005")) {
            _ = try HealthEventBuilder.nutritionDailyAggregate(
                localDate: "2026-01-15", start: start, end: end,
                metrics: [(metricId: "dietary_protein", value: "142.0005")],
                timeZone: Self.madrid, clientCreatedAt: Self.fixedClientCreatedAt
            )
        }
        // The decimal grammar is unsigned: negative totals reject.
        assertBuildError(.invalidValue(metricId: "dietary_energy", value: "-5")) {
            _ = try HealthEventBuilder.nutritionDailyAggregate(
                localDate: "2026-01-15", start: start, end: end,
                metrics: [(metricId: "dietary_energy", value: "-5")],
                timeZone: Self.madrid, clientCreatedAt: Self.fixedClientCreatedAt
            )
        }
        assertBuildError(.invalidTimeRange(reason: "nutrition daily aggregate end before start")) {
            _ = try HealthEventBuilder.nutritionDailyAggregate(
                localDate: "2026-01-15", start: end, end: start,
                metrics: [(metricId: "dietary_energy", value: "1")],
                timeZone: Self.madrid, clientCreatedAt: Self.fixedClientCreatedAt
            )
        }
    }

    func testSleepSessionBuilder() throws {
        let jan15 = Self.jan15
        let sortedStages: [(stage: String, start: Date, end: Date)] = [
            (stage: "in_bed", start: jan15.addingTimeInterval(23 * 3600), end: jan15.addingTimeInterval(24 * 3600)),
            (stage: "asleep_deep", start: jan15.addingTimeInterval(24 * 3600), end: jan15.addingTimeInterval(24 * 3600 + 7200)),
            (stage: "awake", start: jan15.addingTimeInterval(24 * 3600 + 7200), end: jan15.addingTimeInterval(24 * 3600 + 7800)),
        ]
        let req = try HealthEventBuilder.sleepSession(
            stages: sortedStages,
            timeZone: Self.madrid,
            clientCreatedAt: Self.fixedClientCreatedAt
        )
        XCTAssertEqual(req.kind, "sleep_session")
        XCTAssertEqual(req.startUtc, RFC3339.formatUTC(sortedStages[0].start))
        XCTAssertEqual(req.endUtc, RFC3339.formatUTC(sortedStages[2].end))
        XCTAssertNil(req.measuredAtUtc)
        XCTAssertNil(req.localDate)
        XCTAssertNil(req.activityType)
        XCTAssertNil(req.metrics)
        XCTAssertEqual(req.stages?.count, 3)
        let first = try XCTUnwrap(req.stages?.first)
        XCTAssertEqual(first.stage, "in_bed")
        XCTAssertEqual(first.startUtc, RFC3339.formatUTC(sortedStages[0].start))
        XCTAssertEqual(first.endUtc, RFC3339.formatUTC(sortedStages[0].end))
        XCTAssertEqual(req.stages?[1].stage, "asleep_deep")
        XCTAssertEqual(req.stages?[2].stage, "awake")
        try HealthEventValidator.validate(req)

        // Unsorted input is stably sorted by start, yielding the same event.
        let unsorted: [(stage: String, start: Date, end: Date)] = [sortedStages[2], sortedStages[0], sortedStages[1]]
        let reqUnsorted = try HealthEventBuilder.sleepSession(
            stages: unsorted,
            timeZone: Self.madrid,
            clientCreatedAt: Self.fixedClientCreatedAt
        )
        XCTAssertEqual(reqUnsorted.stages?.map(\.stage), ["in_bed", "asleep_deep", "awake"])
        XCTAssertEqual(reqUnsorted.eventId, req.eventId)
    }

    func testSleepSessionBuilderRejects() throws {
        let jan15 = Self.jan15
        assertBuildError(.missingSubject(subject: "sleep stages")) {
            _ = try HealthEventBuilder.sleepSession(
                stages: [],
                timeZone: Self.madrid, clientCreatedAt: Self.fixedClientCreatedAt
            )
        }
        assertBuildError(.invalidStage(stage: "dreaming")) {
            _ = try HealthEventBuilder.sleepSession(
                stages: [(stage: "dreaming", start: jan15, end: jan15.addingTimeInterval(60))],
                timeZone: Self.madrid, clientCreatedAt: Self.fixedClientCreatedAt
            )
        }
        assertBuildError(.invalidTimeRange(reason: "sleep stage end before start")) {
            _ = try HealthEventBuilder.sleepSession(
                stages: [(stage: "in_bed", start: jan15, end: jan15)],
                timeZone: Self.madrid, clientCreatedAt: Self.fixedClientCreatedAt
            )
        }
        assertBuildError(.invalidTimeRange(reason: "overlapping sleep stages")) {
            _ = try HealthEventBuilder.sleepSession(
                stages: [
                    (stage: "in_bed", start: jan15, end: jan15.addingTimeInterval(7200)),
                    (stage: "asleep_core", start: jan15.addingTimeInterval(3600), end: jan15.addingTimeInterval(10_800)),
                ],
                timeZone: Self.madrid, clientCreatedAt: Self.fixedClientCreatedAt
            )
        }
        // Exactly 7 days is admitted; one second more is not.
        let exactlySevenDays = try HealthEventBuilder.sleepSession(
            stages: [(stage: "in_bed", start: jan15, end: jan15.addingTimeInterval(7 * 24 * 3600))],
            timeZone: Self.madrid, clientCreatedAt: Self.fixedClientCreatedAt
        )
        try HealthEventValidator.validate(exactlySevenDays)
        assertBuildError(.sessionTooLong(seconds: 7 * 24 * 3600 + 1)) {
            _ = try HealthEventBuilder.sleepSession(
                stages: [(stage: "in_bed", start: jan15, end: jan15.addingTimeInterval(7 * 24 * 3600 + 1))],
                timeZone: Self.madrid, clientCreatedAt: Self.fixedClientCreatedAt
            )
        }
    }

    func testSleepSessionStageCountBounds() throws {
        let jan15 = Self.jan15
        let stages256: [(stage: String, start: Date, end: Date)] = (0..<256).map { i in
            (
                stage: "asleep_core",
                start: jan15.addingTimeInterval(TimeInterval(i * 60)),
                end: jan15.addingTimeInterval(TimeInterval((i + 1) * 60))
            )
        }
        let ok = try HealthEventBuilder.sleepSession(
            stages: stages256,
            timeZone: Self.madrid,
            clientCreatedAt: Self.fixedClientCreatedAt
        )
        XCTAssertEqual(ok.stages?.count, 256)
        try HealthEventValidator.validate(ok)

        let stages257 = stages256 + [
            (
                stage: "asleep_core",
                start: jan15.addingTimeInterval(256 * 60),
                end: jan15.addingTimeInterval(257 * 60)
            ),
        ]
        assertBuildError(.tooManyStages(count: 257)) {
            _ = try HealthEventBuilder.sleepSession(
                stages: stages257,
                timeZone: Self.madrid, clientCreatedAt: Self.fixedClientCreatedAt
            )
        }
    }

    func testWorkoutBuilder() throws {
        let start = Self.jan15.addingTimeInterval(6 * 3600)
        let end = start.addingTimeInterval(2700)
        let req = try HealthEventBuilder.workout(
            activityType: "running",
            start: start,
            end: end,
            metrics: [(metricId: "workout_duration", value: "2700")],
            timeZone: Self.madrid,
            clientCreatedAt: Self.fixedClientCreatedAt
        )
        XCTAssertEqual(req.kind, "workout")
        XCTAssertEqual(req.activityType, "running")
        XCTAssertEqual(req.startUtc, RFC3339.formatUTC(start))
        XCTAssertEqual(req.endUtc, RFC3339.formatUTC(end))
        XCTAssertNil(req.measuredAtUtc)
        XCTAssertNil(req.localDate)
        XCTAssertNil(req.stages)
        XCTAssertEqual(req.metrics?.count, 1)
        XCTAssertEqual(req.metrics?.first?.metricId, "workout_duration")
        XCTAssertEqual(req.metrics?.first?.unit, "s")
        XCTAssertEqual(req.metrics?.first?.value, "2700")
        try HealthEventValidator.validate(req)

        // Metrics are optional for the builder: zero metrics omits the
        // field entirely, and the validator mirrors the server's 0..3
        // workout metric range (nil is admitted).
        let bare = try HealthEventBuilder.workout(
            activityType: "yoga", start: start, end: end,
            timeZone: Self.madrid, clientCreatedAt: Self.fixedClientCreatedAt
        )
        XCTAssertNil(bare.metrics)
        try HealthEventValidator.validate(bare)

        // end == start is admitted for workouts.
        let instant = try HealthEventBuilder.workout(
            activityType: "other", start: start, end: start,
            metrics: [(metricId: "workout_duration", value: "0")],
            timeZone: Self.madrid, clientCreatedAt: Self.fixedClientCreatedAt
        )
        try HealthEventValidator.validate(instant)

        // Every closed activity token builds.
        for token in HealthV2Registry.workoutActivityTypes {
            let ok = try HealthEventBuilder.workout(
                activityType: token, start: start, end: end,
                timeZone: Self.madrid, clientCreatedAt: Self.fixedClientCreatedAt
            )
            XCTAssertEqual(ok.activityType, token)
        }
    }

    func testWorkoutBuilderRejects() throws {
        let start = Self.jan15.addingTimeInterval(6 * 3600)
        let end = start.addingTimeInterval(2700)
        for bad in ["sprinting", "Running", "yoga_yin", ""] {
            assertBuildError(.invalidActivityType(activityType: bad)) {
                _ = try HealthEventBuilder.workout(
                    activityType: bad, start: start, end: end,
                    timeZone: Self.madrid, clientCreatedAt: Self.fixedClientCreatedAt
                )
            }
        }
        assertBuildError(.tooManyMetrics(count: 4)) {
            _ = try HealthEventBuilder.workout(
                activityType: "running", start: start, end: end,
                metrics: [
                    (metricId: "active_energy", value: "1"),
                    (metricId: "distance", value: "1"),
                    (metricId: "workout_duration", value: "1"),
                    (metricId: "steps", value: "1"),
                ],
                timeZone: Self.madrid, clientCreatedAt: Self.fixedClientCreatedAt
            )
        }
        // steps is not admitted for workouts.
        assertBuildError(.invalidMetric(metricId: "steps")) {
            _ = try HealthEventBuilder.workout(
                activityType: "running", start: start, end: end,
                metrics: [(metricId: "steps", value: "1")],
                timeZone: Self.madrid, clientCreatedAt: Self.fixedClientCreatedAt
            )
        }
        assertBuildError(.duplicateMetric(metricId: "workout_duration")) {
            _ = try HealthEventBuilder.workout(
                activityType: "running", start: start, end: end,
                metrics: [(metricId: "workout_duration", value: "2700"), (metricId: "workout_duration", value: "2800")],
                timeZone: Self.madrid, clientCreatedAt: Self.fixedClientCreatedAt
            )
        }
        // workout_duration is integer-only.
        assertBuildError(.invalidValue(metricId: "workout_duration", value: "2700.5")) {
            _ = try HealthEventBuilder.workout(
                activityType: "running", start: start, end: end,
                metrics: [(metricId: "workout_duration", value: "2700.5")],
                timeZone: Self.madrid, clientCreatedAt: Self.fixedClientCreatedAt
            )
        }
        assertBuildError(.invalidTimeRange(reason: "workout end before start")) {
            _ = try HealthEventBuilder.workout(
                activityType: "running", start: end, end: start,
                timeZone: Self.madrid, clientCreatedAt: Self.fixedClientCreatedAt
            )
        }
    }

    // MARK: - Builder determinism / event identity seeds

    func testBuilderDeterministicEventIds() throws {
        let start = Self.jan15.addingTimeInterval(8 * 3600)
        let end = start.addingTimeInterval(1800)
        let a = try HealthEventBuilder.activitySample(
            metricId: "steps", value: "100", start: start, end: end,
            timeZone: Self.madrid, clientCreatedAt: Self.fixedClientCreatedAt
        )
        let b = try HealthEventBuilder.activitySample(
            metricId: "steps", value: "100", start: start, end: end,
            timeZone: Self.madrid, clientCreatedAt: Self.fixedClientCreatedAt
        )
        XCTAssertEqual(a.eventId, b.eventId)
        XCTAssertEqual(a, b)

        // clientCreatedAt is not part of the identity seed.
        let later = try HealthEventBuilder.activitySample(
            metricId: "steps", value: "100", start: start, end: end,
            timeZone: Self.madrid, clientCreatedAt: Self.fixedClientCreatedAt.addingTimeInterval(60)
        )
        XCTAssertEqual(a.eventId, later.eventId)

        // Different content derives a different event id.
        let differentValue = try HealthEventBuilder.activitySample(
            metricId: "steps", value: "101", start: start, end: end,
            timeZone: Self.madrid, clientCreatedAt: Self.fixedClientCreatedAt
        )
        XCTAssertNotEqual(a.eventId, differentValue.eventId)
        let laterTime = try HealthEventBuilder.activitySample(
            metricId: "steps", value: "100", start: start.addingTimeInterval(1), end: end,
            timeZone: Self.madrid, clientCreatedAt: Self.fixedClientCreatedAt
        )
        XCTAssertNotEqual(a.eventId, laterTime.eventId)

        // An explicit event id wins and is canonicalized to lowercase.
        let explicit = try HealthEventBuilder.activitySample(
            metricId: "steps", value: "100", start: start, end: end,
            timeZone: Self.madrid,
            eventId: "12345678-ABCD-5678-1234-567812345678",
            clientCreatedAt: Self.fixedClientCreatedAt
        )
        XCTAssertEqual(explicit.eventId, "12345678-abcd-5678-1234-567812345678")
        // Surrounding whitespace is trimmed before validation.
        let padded = try HealthEventBuilder.activitySample(
            metricId: "steps", value: "100", start: start, end: end,
            timeZone: Self.madrid,
            eventId: "  12345678-1234-5678-1234-567812345678  ",
            clientCreatedAt: Self.fixedClientCreatedAt
        )
        XCTAssertEqual(padded.eventId, Self.explicitEventID)

        // Nutrition daily aggregate (ADR 0035 addendum): the fallback
        // seed is content-derived (same content → same id; a revised
        // total forks the id), while the capture path passes an explicit
        // day-only id that always wins.
        let nStart = Self.jan15.addingTimeInterval(5 * 3600)
        let nEnd = Self.jan15.addingTimeInterval(23 * 3600)
        let nA = try HealthEventBuilder.nutritionDailyAggregate(
            localDate: "2026-01-15", start: nStart, end: nEnd,
            metrics: [(metricId: "dietary_energy", value: "100")],
            timeZone: Self.madrid, clientCreatedAt: Self.fixedClientCreatedAt
        )
        let nB = try HealthEventBuilder.nutritionDailyAggregate(
            localDate: "2026-01-15", start: nStart, end: nEnd,
            metrics: [(metricId: "dietary_energy", value: "100")],
            timeZone: Self.madrid, clientCreatedAt: Self.fixedClientCreatedAt
        )
        XCTAssertEqual(nA.eventId, nB.eventId)
        let nRevised = try HealthEventBuilder.nutritionDailyAggregate(
            localDate: "2026-01-15", start: nStart, end: nEnd,
            metrics: [(metricId: "dietary_energy", value: "101")],
            timeZone: Self.madrid, clientCreatedAt: Self.fixedClientCreatedAt
        )
        XCTAssertNotEqual(nA.eventId, nRevised.eventId)
        let nExplicit = try HealthEventBuilder.nutritionDailyAggregate(
            localDate: "2026-01-15", start: nStart, end: nEnd,
            metrics: [(metricId: "dietary_energy", value: "101")],
            timeZone: Self.madrid,
            eventId: Self.explicitEventID,
            clientCreatedAt: Self.fixedClientCreatedAt
        )
        XCTAssertEqual(nExplicit.eventId, Self.explicitEventID)
    }

    // MARK: - Validator: envelope

    func testValidatorEnvelopeGating() throws {
        var req = try validActivitySample()
        req.contractVersion = "1.9"
        assertBuildError(.invalidContractVersion(version: "1.9")) {
            try HealthEventValidator.validate(req)
        }
        req = try validActivitySample()
        req.contractVersion = "2.1"
        assertBuildError(.invalidContractVersion(version: "2.1")) {
            try HealthEventValidator.validate(req)
        }

        req = try validActivitySample()
        // Mixed-case UUIDs parse but fail the canonical-lowercase gate.
        let upper = "12345678-abcd-5678-1234-567812345678".uppercased()
        req.eventId = upper
        assertBuildError(.invalidEventId(eventId: upper)) {
            try HealthEventValidator.validate(req)
        }
        req = try validActivitySample()
        req.eventId = "not-a-uuid"
        assertBuildError(.invalidEventId(eventId: "not-a-uuid")) {
            try HealthEventValidator.validate(req)
        }

        req = try validActivitySample()
        req.kind = "weigh_in"
        assertBuildError(.invalidKind(kind: "weigh_in")) {
            try HealthEventValidator.validate(req)
        }
        req = try validActivitySample()
        req.kind = "sleepy_time"
        assertBuildError(.invalidKind(kind: "sleepy_time")) {
            try HealthEventValidator.validate(req)
        }

        req = try validActivitySample()
        req.timezone = ""
        assertBuildError(.invalidTimezone(identifier: "")) {
            try HealthEventValidator.validate(req)
        }
        req = try validActivitySample()
        req.timezone = "Mars/Olympus"
        assertBuildError(.invalidTimezone(identifier: "Mars/Olympus")) {
            try HealthEventValidator.validate(req)
        }

        req = try validActivitySample()
        req.clientCreatedAt = "yesterday"
        assertBuildError(.invalidDate(value: "yesterday")) {
            try HealthEventValidator.validate(req)
        }
        // The client mirror is stricter than the server here: the
        // clientCreatedAt hint must be a zero-offset UTC instant (builders
        // always emit `Z` via RFC3339.formatUTC).
        req = try validActivitySample()
        req.clientCreatedAt = "2026-01-16T01:00:00+01:00"
        assertBuildError(.invalidDate(value: "2026-01-16T01:00:00+01:00")) {
            try HealthEventValidator.validate(req)
        }
    }

    func testValidatorSourceStamps() throws {
        var req = try validActivitySample()
        req.source.originSystem = "garmin"
        assertBuildError(.invalidSource) { try HealthEventValidator.validate(req) }
        req = try validActivitySample()
        req.source.acquiredVia = "file_import"
        assertBuildError(.invalidSource) { try HealthEventValidator.validate(req) }
        req = try validActivitySample()
        req.source.decoderId = "other_decoder"
        assertBuildError(.invalidSource) { try HealthEventValidator.validate(req) }
        req = try validActivitySample()
        req.source.deviceName = String(repeating: "d", count: 257)
        assertBuildError(.invalidSource) { try HealthEventValidator.validate(req) }
        req = try validActivitySample()
        req.source.sourceBundleId = String(repeating: "b", count: 257)
        assertBuildError(.invalidSource) { try HealthEventValidator.validate(req) }
        // 256-char metadata is within bounds.
        req = try validActivitySample()
        req.source.deviceName = String(repeating: "d", count: 256)
        try HealthEventValidator.validate(req)
    }

    func testValidatorOffsetBounds() throws {
        var req = try validActivitySample()
        req.offsetSeconds = 50_400
        try HealthEventValidator.validate(req)
        req = try validActivitySample()
        req.offsetSeconds = -50_400
        try HealthEventValidator.validate(req)
        req = try validActivitySample()
        req.offsetSeconds = 50_401
        assertBuildError(.invalidOffset(seconds: 50_401)) {
            try HealthEventValidator.validate(req)
        }
        req = try validActivitySample()
        req.offsetSeconds = -50_401
        assertBuildError(.invalidOffset(seconds: -50_401)) {
            try HealthEventValidator.validate(req)
        }
    }

    func testValidatorExtensions() throws {
        var req = try validActivitySample()
        var extensions: [String: String] = [:]
        for i in 0..<16 {
            extensions["key\(i)"] = String(repeating: "v", count: 256)
        }
        req.extensions = extensions
        try HealthEventValidator.validate(req)
        extensions["key16"] = "v"
        req.extensions = extensions
        assertBuildError(.invalidExtensions(reason: "more than 16 entries")) {
            try HealthEventValidator.validate(req)
        }

        req = try validActivitySample()
        req.extensions = ["": "v"]
        assertBuildError(.invalidExtensions(reason: "extension key length out of bounds")) {
            try HealthEventValidator.validate(req)
        }
        req = try validActivitySample()
        req.extensions = [String(repeating: "k", count: 65): "v"]
        assertBuildError(.invalidExtensions(reason: "extension key length out of bounds")) {
            try HealthEventValidator.validate(req)
        }
        req = try validActivitySample()
        req.extensions = [String(repeating: "k", count: 64): "v"]
        try HealthEventValidator.validate(req)
        req = try validActivitySample()
        req.extensions = ["k": String(repeating: "v", count: 257)]
        assertBuildError(.invalidExtensions(reason: "extension value too long")) {
            try HealthEventValidator.validate(req)
        }
        req = try validActivitySample()
        req.extensions = ["_bindingId": "v"]
        assertBuildError(.invalidExtensions(reason: "reserved extension key prefix")) {
            try HealthEventValidator.validate(req)
        }
        req = try validActivitySample()
        req.extensions = ["a__proto__b": "v"]
        assertBuildError(.invalidExtensions(reason: "reserved extension key")) {
            try HealthEventValidator.validate(req)
        }
    }

    // MARK: - Validator: per-kind rules

    func testValidatorBodyMassRules() throws {
        var req = manualBodyMass()
        req.measuredAtUtc = nil
        assertBuildError(.missingField(kind: "body_mass_observation", field: "measuredAtUtc")) {
            try HealthEventValidator.validate(req)
        }
        req = manualBodyMass()
        req.measuredAtUtc = "2026-01-15 07:00:00Z"
        assertBuildError(.invalidDate(value: "2026-01-15 07:00:00Z")) {
            try HealthEventValidator.validate(req)
        }
        req = manualBodyMass()
        req.measuredAtUtc = "2026-01-15T07:00:00z"
        assertBuildError(.invalidDate(value: "2026-01-15T07:00:00z")) {
            try HealthEventValidator.validate(req)
        }

        req = manualBodyMass()
        req.startUtc = "2026-01-15T07:00:00Z"
        assertBuildError(.forbiddenField(kind: "body_mass_observation", field: "startUtc")) {
            try HealthEventValidator.validate(req)
        }
        req = manualBodyMass()
        req.endUtc = "2026-01-15T07:00:00Z"
        assertBuildError(.forbiddenField(kind: "body_mass_observation", field: "endUtc")) {
            try HealthEventValidator.validate(req)
        }
        req = manualBodyMass()
        req.localDate = "2026-01-15"
        assertBuildError(.forbiddenField(kind: "body_mass_observation", field: "localDate")) {
            try HealthEventValidator.validate(req)
        }
        req = manualBodyMass()
        req.activityType = "running"
        assertBuildError(.forbiddenField(kind: "body_mass_observation", field: "activityType")) {
            try HealthEventValidator.validate(req)
        }
        req = manualBodyMass()
        req.stages = [SleepStageDTO(stage: "in_bed", startUtc: "2026-01-15T07:00:00Z", endUtc: "2026-01-15T08:00:00Z")]
        assertBuildError(.forbiddenField(kind: "body_mass_observation", field: "stages")) {
            try HealthEventValidator.validate(req)
        }

        // Exactly one metric is required.
        req = manualBodyMass()
        req.metrics = []
        assertBuildError(.invalidMetric(metricId: "<body mass requires exactly one metric>")) {
            try HealthEventValidator.validate(req)
        }
        req = manualBodyMass()
        req.metrics = [Self.reportedWeight("82.34"), Self.reportedWeight("83")]
        assertBuildError(.invalidMetric(metricId: "<body mass requires exactly one metric>")) {
            try HealthEventValidator.validate(req)
        }

        // The value must match the registry unit (checked before the
        // scaled-integer conversion).
        req = manualBodyMass()
        req.metrics = [HealthMetricDTO(metricId: "weight", presenceStatus: "reported", value: "82.34", unit: "g")]
        assertBuildError(.invalidUnit(metricId: "weight", expectedUnit: "kg", foundUnit: "g")) {
            try HealthEventValidator.validate(req)
        }
        req = manualBodyMass()
        req.metrics = [HealthMetricDTO(metricId: "weight", presenceStatus: "reported", value: "82.34")]
        assertBuildError(.invalidUnit(metricId: "weight", expectedUnit: "kg", foundUnit: nil)) {
            try HealthEventValidator.validate(req)
        }

        // Presence vocabulary.
        req = manualBodyMass()
        req.metrics = [HealthMetricDTO(metricId: "weight", presenceStatus: "reported", unit: "kg")]
        assertBuildError(.missingMetricValue(metricId: "weight")) {
            try HealthEventValidator.validate(req)
        }
        req = manualBodyMass()
        req.metrics = [HealthMetricDTO(metricId: "weight", presenceStatus: "guessed", unit: "kg")]
        assertBuildError(.invalidPresenceStatus(metricId: "weight", presenceStatus: "guessed")) {
            try HealthEventValidator.validate(req)
        }
        req = manualBodyMass()
        req.metrics = [HealthMetricDTO(metricId: "weight", presenceStatus: "missing", value: "82.34", unit: "kg")]
        assertBuildError(.invalidPresenceStatus(metricId: "weight", presenceStatus: "missing")) {
            try HealthEventValidator.validate(req)
        }

        // Reserved and unknown metric ids never pass the mirror.
        req = manualBodyMass()
        req.metrics = [HealthMetricDTO(metricId: "sleep_asleep_duration", presenceStatus: "reported", value: "1", unit: "s")]
        assertBuildError(.invalidMetric(metricId: "sleep_asleep_duration")) {
            try HealthEventValidator.validate(req)
        }
        req = manualBodyMass()
        req.metrics = [HealthMetricDTO(metricId: "vo2_max", presenceStatus: "reported", value: "1", unit: "ml")]
        assertBuildError(.invalidMetric(metricId: "vo2_max")) {
            try HealthEventValidator.validate(req)
        }

        // Contract-valid values pass the mirror (scale-1000 weight).
        req = manualBodyMass()
        try HealthEventValidator.validate(req)
        req = manualBodyMass()
        req.metrics = [Self.reportedWeight("-82.34")]
        assertBuildError(.invalidValue(metricId: "weight", value: "-82.34")) {
            try HealthEventValidator.validate(req)
        }
        req = manualBodyMass()
        req.metrics = [Self.reportedWeight("82.3405")]
        assertBuildError(.invalidValue(metricId: "weight", value: "82.3405")) {
            try HealthEventValidator.validate(req)
        }
    }

    func testValidatorActivitySampleRules() throws {
        var req = try validActivitySample()
        req.startUtc = nil
        assertBuildError(.missingField(kind: "activity_sample", field: "startUtc")) {
            try HealthEventValidator.validate(req)
        }
        req = try validActivitySample()
        req.endUtc = nil
        assertBuildError(.missingField(kind: "activity_sample", field: "endUtc")) {
            try HealthEventValidator.validate(req)
        }
        req = try validActivitySample()
        req.endUtc = "2026-01-15T06:00:00Z" // before the 08:00Z start
        assertBuildError(.invalidTimeRange(reason: "activity_sample end before start")) {
            try HealthEventValidator.validate(req)
        }

        req = try validActivitySample()
        req.measuredAtUtc = "2026-01-15T07:00:00Z"
        assertBuildError(.forbiddenField(kind: "activity_sample", field: "measuredAtUtc")) {
            try HealthEventValidator.validate(req)
        }
        req = try validActivitySample()
        req.localDate = "2026-01-15"
        assertBuildError(.forbiddenField(kind: "activity_sample", field: "localDate")) {
            try HealthEventValidator.validate(req)
        }
        req = try validActivitySample()
        req.activityType = "running"
        assertBuildError(.forbiddenField(kind: "activity_sample", field: "activityType")) {
            try HealthEventValidator.validate(req)
        }
        req = try validActivitySample()
        req.stages = []
        assertBuildError(.forbiddenField(kind: "activity_sample", field: "stages")) {
            try HealthEventValidator.validate(req)
        }

        req = try validActivitySample()
        req.metrics = nil
        assertBuildError(.invalidMetric(metricId: "<activity_sample requires exactly one metric>")) {
            try HealthEventValidator.validate(req)
        }
        req = try validActivitySample()
        req.metrics = [
            HealthMetricDTO(metricId: "steps", presenceStatus: "reported", value: "100", unit: "{count}"),
            HealthMetricDTO(metricId: "active_energy", presenceStatus: "reported", value: "1", unit: "kcal"),
        ]
        assertBuildError(.invalidMetric(metricId: "<activity_sample requires exactly one metric>")) {
            try HealthEventValidator.validate(req)
        }
        req = try validActivitySample()
        req.metrics = [HealthMetricDTO(metricId: "steps", presenceStatus: "reported", value: "100", unit: "kcal")]
        assertBuildError(.invalidUnit(metricId: "steps", expectedUnit: "{count}", foundUnit: "kcal")) {
            try HealthEventValidator.validate(req)
        }
        // Non-reported metrics are allowed without values.
        req = try validActivitySample()
        req.metrics = [HealthMetricDTO(metricId: "steps", presenceStatus: "missing")]
        try HealthEventValidator.validate(req)
    }

    func testValidatorDailyAggregateRules() throws {
        var req = try validDailyAggregate()
        req.localDate = nil
        assertBuildError(.missingField(kind: "activity_daily_aggregate", field: "localDate")) {
            try HealthEventValidator.validate(req)
        }
        req = try validDailyAggregate()
        req.localDate = "2026-02-30"
        assertBuildError(.invalidDate(value: "2026-02-30")) {
            try HealthEventValidator.validate(req)
        }

        req = try validDailyAggregate()
        req.metrics = nil
        assertBuildError(.tooManyMetrics(count: 0)) {
            try HealthEventValidator.validate(req)
        }
        req = try validDailyAggregate()
        req.metrics = []
        assertBuildError(.tooManyMetrics(count: 0)) {
            try HealthEventValidator.validate(req)
        }
        req = try validDailyAggregate()
        req.metrics = [
            HealthMetricDTO(metricId: "steps", presenceStatus: "reported", value: "1", unit: "{count}"),
            HealthMetricDTO(metricId: "active_energy", presenceStatus: "reported", value: "1", unit: "kcal"),
            HealthMetricDTO(metricId: "distance", presenceStatus: "reported", value: "1", unit: "km"),
            HealthMetricDTO(metricId: "workout_duration", presenceStatus: "reported", value: "1", unit: "s"),
        ]
        assertBuildError(.tooManyMetrics(count: 4)) {
            try HealthEventValidator.validate(req)
        }
        req = try validDailyAggregate()
        req.metrics = [
            HealthMetricDTO(metricId: "steps", presenceStatus: "reported", value: "1", unit: "{count}"),
            HealthMetricDTO(metricId: "steps", presenceStatus: "reported", value: "2", unit: "{count}"),
        ]
        assertBuildError(.duplicateMetric(metricId: "steps")) {
            try HealthEventValidator.validate(req)
        }

        req = try validDailyAggregate()
        req.measuredAtUtc = "2026-01-15T07:00:00Z"
        assertBuildError(.forbiddenField(kind: "activity_daily_aggregate", field: "measuredAtUtc")) {
            try HealthEventValidator.validate(req)
        }
        req = try validDailyAggregate()
        req.activityType = "running"
        assertBuildError(.forbiddenField(kind: "activity_daily_aggregate", field: "activityType")) {
            try HealthEventValidator.validate(req)
        }
        req = try validDailyAggregate()
        req.stages = []
        assertBuildError(.forbiddenField(kind: "activity_daily_aggregate", field: "stages")) {
            try HealthEventValidator.validate(req)
        }

        // A scale-1000 metric (distance) alongside steps validates: the
        // scaled minor units follow the registry (6.2 km → 6200).
        req = try validDailyAggregate()
        req.metrics = [
            HealthMetricDTO(metricId: "steps", presenceStatus: "reported", value: "8000", unit: "{count}"),
            HealthMetricDTO(metricId: "distance", presenceStatus: "reported", value: "6.2", unit: "km"),
        ]
        try HealthEventValidator.validate(req)
    }

    func testValidatorNutritionDailyRules() throws {
        var req = try validNutritionDailyAggregate()
        req.localDate = nil
        assertBuildError(.missingField(kind: "nutrition_daily_aggregate", field: "localDate")) {
            try HealthEventValidator.validate(req)
        }
        req = try validNutritionDailyAggregate()
        req.localDate = "2026-02-30"
        assertBuildError(.invalidDate(value: "2026-02-30")) {
            try HealthEventValidator.validate(req)
        }

        req = try validNutritionDailyAggregate()
        req.metrics = nil
        assertBuildError(.tooManyMetrics(count: 0)) {
            try HealthEventValidator.validate(req)
        }
        req = try validNutritionDailyAggregate()
        req.metrics = []
        assertBuildError(.tooManyMetrics(count: 0)) {
            try HealthEventValidator.validate(req)
        }
        // The nutrition cap is 4: five metrics reject.
        req = try validNutritionDailyAggregate()
        req.metrics = [
            HealthMetricDTO(metricId: "dietary_energy", presenceStatus: "reported", value: "1", unit: "kcal"),
            HealthMetricDTO(metricId: "dietary_carbohydrates", presenceStatus: "reported", value: "1", unit: "g"),
            HealthMetricDTO(metricId: "dietary_fat_total", presenceStatus: "reported", value: "1", unit: "g"),
            HealthMetricDTO(metricId: "dietary_protein", presenceStatus: "reported", value: "1", unit: "g"),
            HealthMetricDTO(metricId: "dietary_energy", presenceStatus: "reported", value: "2", unit: "kcal"),
        ]
        assertBuildError(.tooManyMetrics(count: 5)) {
            try HealthEventValidator.validate(req)
        }
        // Four unique dietary metrics validate.
        req = try validNutritionDailyAggregate()
        req.metrics = [
            HealthMetricDTO(metricId: "dietary_energy", presenceStatus: "reported", value: "2143.5", unit: "kcal"),
            HealthMetricDTO(metricId: "dietary_carbohydrates", presenceStatus: "reported", value: "250.25", unit: "g"),
            HealthMetricDTO(metricId: "dietary_fat_total", presenceStatus: "reported", value: "71.125", unit: "g"),
            HealthMetricDTO(metricId: "dietary_protein", presenceStatus: "reported", value: "142", unit: "g"),
        ]
        try HealthEventValidator.validate(req)
        req = try validNutritionDailyAggregate()
        req.metrics = [
            HealthMetricDTO(metricId: "dietary_energy", presenceStatus: "reported", value: "1", unit: "kcal"),
            HealthMetricDTO(metricId: "dietary_protein", presenceStatus: "reported", value: "2", unit: "g"),
            HealthMetricDTO(metricId: "dietary_energy", presenceStatus: "reported", value: "3", unit: "kcal"),
        ]
        assertBuildError(.duplicateMetric(metricId: "dietary_energy")) {
            try HealthEventValidator.validate(req)
        }
        // Activity metrics are not admitted for the nutrition kind.
        req = try validNutritionDailyAggregate()
        req.metrics = [
            HealthMetricDTO(metricId: "steps", presenceStatus: "reported", value: "9000", unit: "{count}"),
        ]
        assertBuildError(.invalidMetric(metricId: "steps")) {
            try HealthEventValidator.validate(req)
        }

        req = try validNutritionDailyAggregate()
        req.measuredAtUtc = "2026-01-15T07:00:00Z"
        assertBuildError(.forbiddenField(kind: "nutrition_daily_aggregate", field: "measuredAtUtc")) {
            try HealthEventValidator.validate(req)
        }
        req = try validNutritionDailyAggregate()
        req.activityType = "running"
        assertBuildError(.forbiddenField(kind: "nutrition_daily_aggregate", field: "activityType")) {
            try HealthEventValidator.validate(req)
        }
        req = try validNutritionDailyAggregate()
        req.stages = []
        assertBuildError(.forbiddenField(kind: "nutrition_daily_aggregate", field: "stages")) {
            try HealthEventValidator.validate(req)
        }
    }

    func testValidatorSleepSessionRules() throws {
        let jan15 = Self.jan15
        var req = try validSleepSession()
        let originalStages = try XCTUnwrap(req.stages)

        // Sleep carries no metrics.
        req.metrics = [HealthMetricDTO(metricId: "steps", presenceStatus: "reported", value: "1", unit: "{count}")]
        assertBuildError(.forbiddenField(kind: "sleep_session", field: "metrics")) {
            try HealthEventValidator.validate(req)
        }

        req = try validSleepSession()
        req.stages = []
        assertBuildError(.missingSubject(subject: "sleep stages")) {
            try HealthEventValidator.validate(req)
        }

        req = try validSleepSession()
        req.stages = (0..<257).map { i in
            SleepStageDTO(
                stage: "asleep_core",
                startUtc: RFC3339.formatUTC(jan15.addingTimeInterval(TimeInterval(i * 60))),
                endUtc: RFC3339.formatUTC(jan15.addingTimeInterval(TimeInterval((i + 1) * 60)))
            )
        }
        req.startUtc = RFC3339.formatUTC(jan15)
        req.endUtc = RFC3339.formatUTC(jan15.addingTimeInterval(257 * 60))
        assertBuildError(.tooManyStages(count: 257)) {
            try HealthEventValidator.validate(req)
        }

        req = try validSleepSession()
        req.stages = [
            SleepStageDTO(
                stage: "dreaming",
                startUtc: originalStages[0].startUtc,
                endUtc: originalStages[0].endUtc
            ),
        ]
        assertBuildError(.invalidStage(stage: "dreaming")) {
            try HealthEventValidator.validate(req)
        }

        // Unsorted stages reject (still inside the session bounds).
        req = try validSleepSession()
        req.stages = [originalStages[2], originalStages[1], originalStages[0]]
        assertBuildError(.invalidTimeRange(reason: "sleep stages not sorted by start")) {
            try HealthEventValidator.validate(req)
        }

        // Overlapping stages reject.
        req = try validSleepSession()
        req.stages = [
            SleepStageDTO(
                stage: "in_bed",
                startUtc: originalStages[0].startUtc,
                endUtc: RFC3339.formatUTC(jan15.addingTimeInterval(25 * 3600)) // 01:00Z
            ),
            SleepStageDTO(
                stage: "asleep_core",
                startUtc: RFC3339.formatUTC(jan15.addingTimeInterval(24 * 3600 + 1800)), // 00:30Z
                endUtc: originalStages[1].endUtc
            ),
        ]
        assertBuildError(.invalidTimeRange(reason: "overlapping sleep stages")) {
            try HealthEventValidator.validate(req)
        }

        // A stage starting before the session span rejects.
        req = try validSleepSession()
        req.startUtc = RFC3339.formatUTC(jan15.addingTimeInterval(23 * 3600 + 1800)) // 23:30Z
        assertBuildError(.invalidTimeRange(reason: "sleep stage outside session bounds")) {
            try HealthEventValidator.validate(req)
        }

        // A stage ending after the session span rejects.
        req = try validSleepSession()
        req.endUtc = RFC3339.formatUTC(jan15.addingTimeInterval(24 * 3600)) // midnight; last stage ends 02:10Z
        assertBuildError(.invalidTimeRange(reason: "sleep stage outside session bounds")) {
            try HealthEventValidator.validate(req)
        }

        // Zero-length stage rejects.
        req = try validSleepSession()
        req.stages = [
            SleepStageDTO(
                stage: "in_bed",
                startUtc: originalStages[0].startUtc,
                endUtc: originalStages[0].startUtc
            ),
        ]
        assertBuildError(.invalidTimeRange(reason: "sleep stage end before start")) {
            try HealthEventValidator.validate(req)
        }

        // Non-UTC stage timestamps reject.
        req = try validSleepSession()
        req.stages = [
            SleepStageDTO(
                stage: "in_bed",
                startUtc: "2026-01-14T23:00:00z",
                endUtc: originalStages[0].endUtc
            ),
        ]
        assertBuildError(.invalidDate(value: "2026-01-14T23:00:00z")) {
            try HealthEventValidator.validate(req)
        }

        // Sessions longer than 7 days reject. The span is measured from
        // the first stage start (23:00Z), not from midnight.
        req = try validSleepSession()
        req.endUtc = RFC3339.formatUTC(jan15.addingTimeInterval(8 * 24 * 3600))
        assertBuildError(.sessionTooLong(seconds: 8 * 24 * 3600 - 23 * 3600)) {
            try HealthEventValidator.validate(req)
        }

        // Kind-specific forbidden fields.
        req = try validSleepSession()
        req.measuredAtUtc = "2026-01-15T07:00:00Z"
        assertBuildError(.forbiddenField(kind: "sleep_session", field: "measuredAtUtc")) {
            try HealthEventValidator.validate(req)
        }
        req = try validSleepSession()
        req.localDate = "2026-01-15"
        assertBuildError(.forbiddenField(kind: "sleep_session", field: "localDate")) {
            try HealthEventValidator.validate(req)
        }
        req = try validSleepSession()
        req.activityType = "running"
        assertBuildError(.forbiddenField(kind: "sleep_session", field: "activityType")) {
            try HealthEventValidator.validate(req)
        }
    }

    func testValidatorWorkoutRules() throws {
        var req = try validWorkout()
        req.activityType = nil
        assertBuildError(.missingField(kind: "workout", field: "activityType")) {
            try HealthEventValidator.validate(req)
        }
        req = try validWorkout()
        req.activityType = "sprinting"
        assertBuildError(.invalidActivityType(activityType: "sprinting")) {
            try HealthEventValidator.validate(req)
        }

        req = try validWorkout()
        req.startUtc = nil
        assertBuildError(.missingField(kind: "workout", field: "startUtc")) {
            try HealthEventValidator.validate(req)
        }
        req = try validWorkout()
        req.endUtc = "2026-01-15T05:00:00Z" // before the 06:00Z start
        assertBuildError(.invalidTimeRange(reason: "workout end before start")) {
            try HealthEventValidator.validate(req)
        }

        req = try validWorkout()
        req.measuredAtUtc = "2026-01-15T07:00:00Z"
        assertBuildError(.forbiddenField(kind: "workout", field: "measuredAtUtc")) {
            try HealthEventValidator.validate(req)
        }
        req = try validWorkout()
        req.localDate = "2026-01-15"
        assertBuildError(.forbiddenField(kind: "workout", field: "localDate")) {
            try HealthEventValidator.validate(req)
        }
        req = try validWorkout()
        req.stages = []
        assertBuildError(.forbiddenField(kind: "workout", field: "stages")) {
            try HealthEventValidator.validate(req)
        }

        req = try validWorkout()
        req.metrics = [
            HealthMetricDTO(metricId: "active_energy", presenceStatus: "reported", value: "1", unit: "kcal"),
            HealthMetricDTO(metricId: "distance", presenceStatus: "reported", value: "1", unit: "km"),
            HealthMetricDTO(metricId: "workout_duration", presenceStatus: "reported", value: "1", unit: "s"),
            HealthMetricDTO(metricId: "steps", presenceStatus: "reported", value: "1", unit: "{count}"),
        ]
        assertBuildError(.tooManyMetrics(count: 4)) {
            try HealthEventValidator.validate(req)
        }
        req = try validWorkout()
        req.metrics = [HealthMetricDTO(metricId: "steps", presenceStatus: "reported", value: "1", unit: "{count}")]
        assertBuildError(.invalidMetric(metricId: "steps")) {
            try HealthEventValidator.validate(req)
        }
        // Nil metrics are admitted for workouts: the server range is 0..3
        // and the builder omits the field for the zero-metric case.
        req = try validWorkout()
        req.metrics = nil
        try HealthEventValidator.validate(req)
    }

    // MARK: - Internal value rules shared by builders and validator

    func testDecimalGrammar() {
        for good in ["0", "12", "12.34", "0.5", "007.10", "1000"] {
            XCTAssertTrue(HealthDecimalGrammar.isValid(good), "\(good) should be valid")
        }
        for bad in ["", "-1", "+1", "1e3", ".5", "5.", "5.5.5", "1,5", "abc", " 1", "1 ", "12 34"] {
            XCTAssertFalse(HealthDecimalGrammar.isValid(bad), "\(bad) should be invalid")
        }
        XCTAssertEqual(HealthDecimalGrammar.fractionDigitCount("12"), 0)
        XCTAssertEqual(HealthDecimalGrammar.fractionDigitCount("12.34"), 2)
        XCTAssertEqual(HealthDecimalGrammar.fractionDigitCount("12.340"), 3)
    }

    func testUTCInstantRules() {
        XCTAssertTrue(HealthValueRules.isUTCInstant("2026-01-15T07:30:00Z"))
        XCTAssertTrue(HealthValueRules.isUTCInstant("2026-01-15T07:30:00+00:00"))
        XCTAssertTrue(HealthValueRules.isUTCInstant("2026-01-15T07:30:00-00:00"))
        XCTAssertTrue(HealthValueRules.isUTCInstant("2026-01-15T07:30:00.123456789Z"))
        XCTAssertFalse(HealthValueRules.isUTCInstant("2026-01-15T08:35:00+01:00"))
        XCTAssertFalse(HealthValueRules.isUTCInstant("2026-01-15T07:30:00z"))
        XCTAssertFalse(HealthValueRules.isUTCInstant("2026-01-15 07:30:00Z"))
        XCTAssertFalse(HealthValueRules.isUTCInstant("2026-01-15T07:30:00"))
        XCTAssertFalse(HealthValueRules.isUTCInstant(""))
        XCTAssertFalse(HealthValueRules.isUTCInstant("not-a-date"))
    }

    func testCalendarDateRules() {
        XCTAssertTrue(HealthValueRules.isValidCalendarDate("2026-01-15"))
        XCTAssertTrue(HealthValueRules.isValidCalendarDate("2024-02-29")) // leap year
        XCTAssertTrue(HealthValueRules.isValidCalendarDate("2000-02-29")) // 400-year rule
        XCTAssertFalse(HealthValueRules.isValidCalendarDate("2100-02-29")) // century non-leap
        XCTAssertFalse(HealthValueRules.isValidCalendarDate("2025-02-29"))
        XCTAssertFalse(HealthValueRules.isValidCalendarDate("2026-02-30"))
        XCTAssertFalse(HealthValueRules.isValidCalendarDate("2026-01-32"))
        XCTAssertFalse(HealthValueRules.isValidCalendarDate("2026-01-00"))
        XCTAssertFalse(HealthValueRules.isValidCalendarDate("2026-13-01"))
        XCTAssertFalse(HealthValueRules.isValidCalendarDate("2026-00-10"))
        XCTAssertFalse(HealthValueRules.isValidCalendarDate("2026-1-5"))
        XCTAssertFalse(HealthValueRules.isValidCalendarDate("2026-01-15T00:00:00Z"))
        XCTAssertFalse(HealthValueRules.isValidCalendarDate(""))
    }

    func testValidatedScaledInteger() throws {
        let steps = try XCTUnwrap(HealthV2Registry.metric("steps"))
        let duration = try XCTUnwrap(HealthV2Registry.metric("workout_duration"))
        let weight = try XCTUnwrap(HealthV2Registry.metric("weight"))
        let energy = try XCTUnwrap(HealthV2Registry.metric("active_energy"))

        // Scale-1 metrics: scaled minor units equal the decimal value.
        XCTAssertEqual(try HealthValueRules.validatedScaledInteger(definition: steps, value: "0"), 0)
        XCTAssertEqual(try HealthValueRules.validatedScaledInteger(definition: steps, value: "100"), 100)
        XCTAssertEqual(try HealthValueRules.validatedScaledInteger(definition: duration, value: "2700"), 2700)

        // Scale-1000 metrics: exact ×1000 minor units, matching the
        // server's big.Int conversion (ADR 0035: "82.34" kg → 82340).
        XCTAssertEqual(try HealthValueRules.validatedScaledInteger(definition: weight, value: "82.34"), 82_340)
        XCTAssertEqual(try HealthValueRules.validatedScaledInteger(definition: weight, value: "82.340"), 82_340)
        XCTAssertEqual(try HealthValueRules.validatedScaledInteger(definition: weight, value: "1000"), 1_000_000)
        XCTAssertEqual(try HealthValueRules.validatedScaledInteger(definition: weight, value: "0.001"), 1)
        XCTAssertEqual(try HealthValueRules.validatedScaledInteger(definition: energy, value: "350.5"), 350_500)

        // Grammar/bound rejections (independent of the defect).
        assertBuildError(.invalidValue(metricId: "weight", value: "0")) {
            _ = try HealthValueRules.validatedScaledInteger(definition: weight, value: "0")
        }
        assertBuildError(.invalidValue(metricId: "weight", value: "0.000")) {
            _ = try HealthValueRules.validatedScaledInteger(definition: weight, value: "0.000")
        }
        assertBuildError(.invalidValue(metricId: "weight", value: "1000.001")) {
            _ = try HealthValueRules.validatedScaledInteger(definition: weight, value: "1000.001")
        }
        assertBuildError(.invalidValue(metricId: "weight", value: "82.3405")) {
            _ = try HealthValueRules.validatedScaledInteger(definition: weight, value: "82.3405")
        }
        assertBuildError(.invalidValue(metricId: "steps", value: "100.5")) {
            _ = try HealthValueRules.validatedScaledInteger(definition: steps, value: "100.5")
        }
        assertBuildError(.invalidValue(metricId: "steps", value: "100.0")) {
            _ = try HealthValueRules.validatedScaledInteger(definition: steps, value: "100.0")
        }
        assertBuildError(.invalidValue(metricId: "active_energy", value: "12.3456")) {
            _ = try HealthValueRules.validatedScaledInteger(definition: energy, value: "12.3456")
        }
    }

    /// Regression test for the fixed scale-parameter defect: every
    /// scale-1000 metric (weight, active_energy, distance) must build and
    /// validate for contract values, and scale-1 metrics must scale by
    /// exactly 1 (the scaled integer equals the decimal value).
    func testScale1000BuildersAdmitFractionalValues() throws {
        let start = Self.jan15.addingTimeInterval(8 * 3600)
        let end = start.addingTimeInterval(1800)
        // Builders: scale-1000 metrics admit fractional values.
        let mass = try HealthEventBuilder.bodyMass(
            weightKg: "82.34", measuredAt: Self.measuredAt7, timeZone: Self.madrid,
            clientCreatedAt: Self.fixedClientCreatedAt
        )
        try HealthEventValidator.validate(mass)
        let energySample = try HealthEventBuilder.activitySample(
            metricId: "active_energy", value: "12.5", start: start, end: end,
            timeZone: Self.madrid, clientCreatedAt: Self.fixedClientCreatedAt
        )
        try HealthEventValidator.validate(energySample)
        let distanceSample = try HealthEventBuilder.activitySample(
            metricId: "distance", value: "1.25", start: start, end: end,
            timeZone: Self.madrid, clientCreatedAt: Self.fixedClientCreatedAt
        )
        try HealthEventValidator.validate(distanceSample)
        let aggregate = try HealthEventBuilder.activityDailyAggregate(
            localDate: "2026-01-15",
            start: Self.jan15.addingTimeInterval(5 * 3600),
            end: Self.jan15.addingTimeInterval(23 * 3600),
            metrics: [(metricId: "active_energy", value: "350.5")],
            timeZone: Self.madrid, clientCreatedAt: Self.fixedClientCreatedAt
        )
        try HealthEventValidator.validate(aggregate)
        let nutrition = try HealthEventBuilder.nutritionDailyAggregate(
            localDate: "2026-01-15",
            start: Self.jan15.addingTimeInterval(5 * 3600),
            end: Self.jan15.addingTimeInterval(23 * 3600),
            metrics: [(metricId: "dietary_energy", value: "350.5")],
            timeZone: Self.madrid, clientCreatedAt: Self.fixedClientCreatedAt
        )
        try HealthEventValidator.validate(nutrition)
        let workout = try HealthEventBuilder.workout(
            activityType: "running", start: start, end: end,
            metrics: [(metricId: "active_energy", value: "350.5")],
            timeZone: Self.madrid, clientCreatedAt: Self.fixedClientCreatedAt
        )
        try HealthEventValidator.validate(workout)
        // Validator mirror: the hand-built contract-valid body mass passes.
        try HealthEventValidator.validate(manualBodyMass())
        // Scale-1 metrics scale by exactly 1 (no silent ×10).
        let steps = try XCTUnwrap(HealthV2Registry.metric("steps"))
        XCTAssertEqual(try HealthValueRules.validatedScaledInteger(definition: steps, value: "100"), 100)
    }

    // MARK: - Payload encoder and fingerprints

    func testEncodeCanonicalSortedKeyJSON() throws {
        let req = try validActivitySample()
        let data = try HealthPayloadEncoder.encode(req)
        let text = String(decoding: data, as: UTF8.self)

        // Compact document with sorted top-level keys: the smallest present
        // key comes first, timezone (largest) closes the object. Note
        // Foundation escapes forward slashes (`Europe\/Madrid`), unlike Go
        // encoding/json.
        XCTAssertTrue(text.hasPrefix("{\"clientCreatedAt\":\""))
        XCTAssertTrue(text.hasSuffix("\"timezone\":\"Europe\\/Madrid\"}"))
        XCTAssertTrue(text.contains("\"contractVersion\":\"2.0\""))

        // Nested metric object: sorted keys, decimal value as JSON string.
        XCTAssertTrue(text.contains(
            "\"metricId\":\"steps\",\"presenceStatus\":\"reported\",\"unit\":\"{count}\",\"value\":\"100\""
        ))
        // Source object: sorted keys, nil optional labels omitted.
        XCTAssertTrue(text.contains(
            "\"source\":{\"acquiredVia\":\"native_ios_app\",\"decoderId\":\"healthkit_ios\",\"originSystem\":\"healthkit\"}"
        ))
        // offsetSeconds is a JSON number, not a string.
        XCTAssertTrue(text.contains("\"offsetSeconds\":\(req.offsetSeconds)"))

        // Absent optional fields are omitted entirely, never null.
        for omitted in ["measuredAtUtc", "localDate", "activityType", "stages", "extensions", "sourceBundleId", "deviceName"] {
            XCTAssertFalse(text.contains("\"\(omitted)\""), "unexpected key \(omitted)")
        }
        XCTAssertFalse(text.contains("null"))

        // Every present top-level key appears exactly once, in sorted order.
        let keys = [
            "clientCreatedAt", "contractVersion", "endUtc", "eventId", "kind",
            "metrics", "offsetSeconds", "source", "startUtc", "timezone",
        ]
        var previous = -1
        for key in keys {
            let range = try XCTUnwrap(text.range(of: "\"\(key)\":"), "missing key \(key)")
            let offset = text.distance(from: text.startIndex, to: range.lowerBound)
            XCTAssertGreaterThan(offset, previous, "key \(key) out of sorted order")
            previous = offset
        }
    }

    func testEncodeStableBytes() throws {
        let req = try validActivitySample()
        let first = try HealthPayloadEncoder.encode(req)
        let second = try HealthPayloadEncoder.encode(req)
        XCTAssertEqual(first, second)

        // Two independently built identical requests encode identically.
        let start = Self.jan15.addingTimeInterval(8 * 3600)
        let rebuilt = try HealthEventBuilder.activitySample(
            metricId: "steps",
            value: "100",
            start: start,
            end: start.addingTimeInterval(1800),
            timeZone: Self.madrid,
            eventId: Self.explicitEventID,
            clientCreatedAt: Self.fixedClientCreatedAt
        )
        XCTAssertEqual(try HealthPayloadEncoder.encode(rebuilt), first)

        // Any content change produces different bytes.
        var changed = req
        changed.metrics?[0].value = "101"
        XCTAssertNotEqual(try HealthPayloadEncoder.encode(changed), first)
    }

    func testEncodeEscapesStringsGoStyle() throws {
        let tricky = "Juan's \"watch\"\n\t\u{0001}back\\slash<>&"
        var req = try validActivitySample()
        req.source.deviceName = tricky
        let data = try HealthPayloadEncoder.encode(req)

        // No raw control characters anywhere in the payload.
        XCTAssertTrue(data.allSatisfy { $0 >= 0x20 })
        let text = String(decoding: data, as: UTF8.self)
        XCTAssertTrue(text.contains("\\\""))
        XCTAssertTrue(text.contains("\\\\"))

        // Round-trip preserves the exact string regardless of HTML-escape
        // variance between platforms.
        let object = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
        let source = try XCTUnwrap(object["source"] as? [String: Any])
        XCTAssertEqual(source["deviceName"] as? String, tricky)
    }

    func testEncodeAllKindsShape() throws {
        // Body mass uses the hand-built shape with an explicit event id;
        // the builder path is covered by testBodyMassBuilder and
        // testScale1000BuildersAdmitFractionalValues.
        let requests: [(name: String, request: HealthEventRequest)] = [
            (HealthV2Registry.kindBodyMassObservation, manualBodyMass()),
            (HealthV2Registry.kindActivitySample, try validActivitySample()),
            (HealthV2Registry.kindActivityDailyAggregate, try validDailyAggregate()),
            (HealthV2Registry.kindSleepSession, try validSleepSession()),
            (HealthV2Registry.kindWorkout, try validWorkout()),
            (HealthV2Registry.kindNutritionDailyAggregate, try validNutritionDailyAggregate()),
        ]
        for (kind, request) in requests {
            XCTAssertEqual(request.kind, kind)
            // Canonical lowercase UUID event id.
            XCTAssertEqual(request.eventId, request.eventId.lowercased())
            XCTAssertNotNil(UUID(uuidString: request.eventId))

            let data = try HealthPayloadEncoder.encode(request)
            let object = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
            XCTAssertEqual(object["contractVersion"] as? String, "2.0")
            XCTAssertEqual(object["eventId"] as? String, request.eventId)
            XCTAssertEqual(object["kind"] as? String, kind)
            XCTAssertEqual(object["timezone"] as? String, "Europe/Madrid")
            XCTAssertEqual(object["offsetSeconds"] as? Int, request.offsetSeconds)
            XCTAssertEqual(object["clientCreatedAt"] as? String, RFC3339.formatUTC(Self.fixedClientCreatedAt))
            let source = try XCTUnwrap(object["source"] as? [String: Any])
            XCTAssertEqual(source["originSystem"] as? String, "healthkit")
            XCTAssertEqual(source["acquiredVia"] as? String, "native_ios_app")
            XCTAssertEqual(source["decoderId"] as? String, "healthkit_ios")

            // Decimal metric values stay JSON strings matching the decimal
            // grammar — never floats.
            if let metrics = object["metrics"] as? [[String: Any]] {
                XCTAssertFalse(metrics.isEmpty)
                for metric in metrics {
                    let value = try XCTUnwrap(metric["value"] as? String)
                    XCTAssertTrue(HealthDecimalGrammar.isValid(value))
                    XCTAssertEqual(metric["presenceStatus"] as? String, "reported")
                    XCTAssertNotNil(metric["unit"] as? String)
                }
            }

            // UTC instants carry fractional seconds and the Z designator.
            for field in ["measuredAtUtc", "startUtc", "endUtc"] {
                if let timestamp = object[field] as? String {
                    XCTAssertTrue(timestamp.hasSuffix("Z"), "\(field) not UTC: \(timestamp)")
                    XCTAssertTrue(timestamp.contains("."), "\(field) lacks fractional seconds: \(timestamp)")
                    XCTAssertNotNil(RFC3339.parse(timestamp))
                }
            }

            switch kind {
            case HealthV2Registry.kindBodyMassObservation:
                XCTAssertNotNil(object["measuredAtUtc"])
                XCTAssertNil(object["startUtc"])
                XCTAssertNil(object["endUtc"])
                XCTAssertNil(object["stages"])
                XCTAssertEqual((object["metrics"] as? [Any])?.count, 1)
                XCTAssertEqual((object["metrics"] as? [[String: Any]])?.first?["metricId"] as? String, "weight")
                XCTAssertEqual((object["metrics"] as? [[String: Any]])?.first?["value"] as? String, "82.34")
                XCTAssertEqual((object["metrics"] as? [[String: Any]])?.first?["unit"] as? String, "kg")
            case HealthV2Registry.kindActivitySample:
                XCTAssertNotNil(object["startUtc"])
                XCTAssertNotNil(object["endUtc"])
                XCTAssertNil(object["measuredAtUtc"])
                XCTAssertNil(object["localDate"])
                XCTAssertNil(object["stages"])
                XCTAssertEqual((object["metrics"] as? [Any])?.count, 1)
                XCTAssertEqual((object["metrics"] as? [[String: Any]])?.first?["metricId"] as? String, "steps")
                XCTAssertEqual((object["metrics"] as? [[String: Any]])?.first?["value"] as? String, "100")
                XCTAssertEqual((object["metrics"] as? [[String: Any]])?.first?["unit"] as? String, "{count}")
            case HealthV2Registry.kindActivityDailyAggregate:
                XCTAssertEqual(object["localDate"] as? String, "2026-01-15")
                XCTAssertNotNil(object["startUtc"])
                XCTAssertNotNil(object["endUtc"])
                XCTAssertNil(object["measuredAtUtc"])
                XCTAssertNil(object["stages"])
                XCTAssertEqual((object["metrics"] as? [Any])?.count, 1)
            case HealthV2Registry.kindSleepSession:
                XCTAssertNil(object["metrics"])
                let stages = try XCTUnwrap(object["stages"] as? [[String: Any]])
                XCTAssertEqual(stages.count, 3)
                XCTAssertEqual(stages[0]["stage"] as? String, "in_bed")
                XCTAssertNotNil(stages[0]["startUtc"] as? String)
                XCTAssertNotNil(stages[0]["endUtc"] as? String)
                XCTAssertNil(object["measuredAtUtc"])
                XCTAssertNil(object["localDate"])
                XCTAssertNil(object["activityType"])
            case HealthV2Registry.kindWorkout:
                XCTAssertEqual(object["activityType"] as? String, "running")
                XCTAssertNotNil(object["startUtc"])
                XCTAssertNotNil(object["endUtc"])
                XCTAssertNil(object["measuredAtUtc"])
                XCTAssertNil(object["localDate"])
                XCTAssertNil(object["stages"])
                XCTAssertEqual((object["metrics"] as? [Any])?.count, 1)
            case HealthV2Registry.kindNutritionDailyAggregate:
                XCTAssertEqual(object["localDate"] as? String, "2026-01-15")
                XCTAssertNotNil(object["startUtc"])
                XCTAssertNotNil(object["endUtc"])
                XCTAssertNil(object["measuredAtUtc"])
                XCTAssertNil(object["stages"])
                XCTAssertNil(object["activityType"])
                let nutritionMetrics = try XCTUnwrap(object["metrics"] as? [[String: Any]])
                XCTAssertEqual(nutritionMetrics.count, 2)
                XCTAssertEqual(nutritionMetrics[0]["metricId"] as? String, "dietary_energy")
                XCTAssertEqual(nutritionMetrics[0]["value"] as? String, "2143.5")
                XCTAssertEqual(nutritionMetrics[0]["unit"] as? String, "kcal")
                XCTAssertEqual(nutritionMetrics[1]["metricId"] as? String, "dietary_protein")
                XCTAssertEqual(nutritionMetrics[1]["unit"] as? String, "g")
            default:
                XCTFail("unexpected kind \(kind)")
            }
        }
    }

    func testServerFingerprint() throws {
        XCTAssertEqual(HealthPayloadEncoder.serverFingerprintPrefix, "health.event.create/1\n")

        let req = try validActivitySample()
        let fingerprint = try HealthPayloadEncoder.serverFingerprint(of: req)
        XCTAssertEqual(fingerprint, try HealthPayloadEncoder.serverFingerprint(of: req))
        XCTAssertEqual(fingerprint.count, 64)
        XCTAssertTrue(fingerprint.allSatisfy { $0.isHexDigit })

        // clientCreatedAt is excluded from the server fingerprint.
        var later = req
        later.clientCreatedAt = RFC3339.formatUTC(Self.fixedClientCreatedAt.addingTimeInterval(3600))
        XCTAssertEqual(try HealthPayloadEncoder.serverFingerprint(of: later), fingerprint)

        // The local fingerprint covers the full payload instead.
        let local = HealthPayloadEncoder.localFingerprint(of: try HealthPayloadEncoder.encode(req))
        let localLater = HealthPayloadEncoder.localFingerprint(of: try HealthPayloadEncoder.encode(later))
        XCTAssertNotEqual(local, localLater)
        XCTAssertEqual(local, HealthPayloadEncoder.localFingerprint(of: try HealthPayloadEncoder.encode(req)))
        XCTAssertEqual(local.count, 64)
        XCTAssertTrue(local.allSatisfy { $0.isHexDigit })

        // Content sensitivity and stability across independently built events.
        var heavier = req
        heavier.metrics?[0].value = "101"
        XCTAssertNotEqual(try HealthPayloadEncoder.serverFingerprint(of: heavier), fingerprint)
        let start = Self.jan15.addingTimeInterval(8 * 3600)
        let twin = try HealthEventBuilder.activitySample(
            metricId: "steps",
            value: "100",
            start: start,
            end: start.addingTimeInterval(1800),
            timeZone: Self.madrid,
            eventId: Self.explicitEventID,
            clientCreatedAt: Self.fixedClientCreatedAt
        )
        XCTAssertEqual(try HealthPayloadEncoder.serverFingerprint(of: twin), fingerprint)
    }

    // MARK: - Server response decoding (ADR 0035 §4 read shapes)

    func testDecodeEventListResponse() throws {
        let json = """
        {
          "events": [
            {
              "id": "12345678-1234-5678-1234-567812345678",
              "contractVersion": "2.0",
              "kind": "body_mass_observation",
              "valueClass": "direct",
              "originSystem": "healthkit",
              "acquiredVia": "native_ios_app",
              "timezone": "Europe/Madrid",
              "offsetSeconds": 3600,
              "measuredAtUtc": "2026-01-15T07:00:00.000Z",
              "metrics": [
                {"metricId": "weight", "presenceStatus": "reported", "value": "82.34", "unit": "kg"}
              ],
              "receivedAt": "2026-01-15T07:31:00.000Z"
            },
            {
              "id": "87654321-4321-8765-4321-876543218765",
              "contractVersion": "2.0",
              "kind": "sleep_session",
              "valueClass": "direct",
              "originSystem": "healthkit",
              "acquiredVia": "native_ios_app",
              "timezone": "Europe/Madrid",
              "offsetSeconds": 3600,
              "startAtUtc": "2026-01-14T23:00:00.000Z",
              "endAtUtc": "2026-01-15T02:10:00.000Z",
              "stages": [
                {"stage": "in_bed", "startUtc": "2026-01-14T23:00:00.000Z", "endUtc": "2026-01-15T00:00:00.000Z"},
                {"stage": "asleep_deep", "startUtc": "2026-01-15T00:00:00.000Z", "endUtc": "2026-01-15T02:00:00.000Z"}
              ],
              "receivedAt": "2026-01-15T07:31:00.000Z"
            }
          ],
          "nextCursor": "cursor-2"
        }
        """
        let response = try JSONDecoder().decode(HealthEventListResponse.self, from: Data(json.utf8))
        XCTAssertEqual(response.nextCursor, "cursor-2")
        XCTAssertEqual(response.events.count, 2)

        let bodyMass = try XCTUnwrap(response.events.first)
        XCTAssertEqual(bodyMass.id, "12345678-1234-5678-1234-567812345678")
        XCTAssertEqual(bodyMass.contractVersion, "2.0")
        XCTAssertEqual(bodyMass.kind, "body_mass_observation")
        XCTAssertEqual(bodyMass.valueClass, "direct")
        XCTAssertEqual(bodyMass.originSystem, "healthkit")
        XCTAssertEqual(bodyMass.acquiredVia, "native_ios_app")
        XCTAssertEqual(bodyMass.timezone, "Europe/Madrid")
        XCTAssertEqual(bodyMass.offsetSeconds, 3600)
        XCTAssertEqual(bodyMass.measuredAtUtc, "2026-01-15T07:00:00.000Z")
        XCTAssertNil(bodyMass.startAtUtc)
        XCTAssertNil(bodyMass.endAtUtc)
        XCTAssertNil(bodyMass.localDate)
        XCTAssertNil(bodyMass.activityType)
        XCTAssertEqual(bodyMass.metrics.count, 1)
        XCTAssertEqual(bodyMass.metrics.first?.metricId, "weight")
        XCTAssertEqual(bodyMass.metrics.first?.presenceStatus, "reported")
        XCTAssertEqual(bodyMass.metrics.first?.value, "82.34")
        XCTAssertEqual(bodyMass.metrics.first?.unit, "kg")
        XCTAssertEqual(bodyMass.stages, [])
        XCTAssertEqual(bodyMass.receivedAt, "2026-01-15T07:31:00.000Z")

        let sleep = try XCTUnwrap(response.events.last)
        XCTAssertEqual(sleep.id, "87654321-4321-8765-4321-876543218765")
        XCTAssertEqual(sleep.kind, "sleep_session")
        XCTAssertEqual(sleep.startAtUtc, "2026-01-14T23:00:00.000Z")
        XCTAssertEqual(sleep.endAtUtc, "2026-01-15T02:10:00.000Z")
        XCTAssertNil(sleep.measuredAtUtc)
        XCTAssertEqual(sleep.metrics, [])
        XCTAssertEqual(sleep.stages.count, 2)
        XCTAssertEqual(sleep.stages.first?.stage, "in_bed")
        XCTAssertEqual(sleep.stages.first?.startUtc, "2026-01-14T23:00:00.000Z")
        XCTAssertEqual(sleep.stages.first?.endUtc, "2026-01-15T00:00:00.000Z")
        XCTAssertEqual(sleep.stages.last?.stage, "asleep_deep")
        XCTAssertEqual(sleep.stages.last?.endUtc, "2026-01-15T02:00:00.000Z")
    }

    func testDecodeEventDetailTolerantCollections() throws {
        // Missing metrics/stages keys decode into empty arrays.
        let missing = """
        {"id":"12345678-1234-5678-1234-567812345678","contractVersion":"2.0","kind":"workout","valueClass":"provider_aggregate","originSystem":"healthkit","acquiredVia":"native_ios_app","timezone":"Europe/Madrid","offsetSeconds":3600,"activityType":"running","receivedAt":"2026-01-15T07:31:00.000Z"}
        """
        let detail = try JSONDecoder().decode(HealthEventDTO.self, from: Data(missing.utf8))
        XCTAssertEqual(detail.id, "12345678-1234-5678-1234-567812345678")
        XCTAssertEqual(detail.valueClass, "provider_aggregate")
        XCTAssertEqual(detail.activityType, "running")
        XCTAssertEqual(detail.metrics, [])
        XCTAssertEqual(detail.stages, [])
        XCTAssertNil(detail.measuredAtUtc)
        XCTAssertNil(detail.startAtUtc)
        XCTAssertNil(detail.endAtUtc)
        XCTAssertNil(detail.localDate)
        XCTAssertEqual(detail.receivedAt, "2026-01-15T07:31:00.000Z")

        // Explicit nulls decode into empty arrays too.
        let nulled = """
        {"id":"12345678-1234-5678-1234-567812345678","contractVersion":"2.0","kind":"workout","valueClass":"provider_aggregate","originSystem":"healthkit","acquiredVia":"native_ios_app","timezone":"Europe/Madrid","offsetSeconds":3600,"metrics":null,"stages":null,"receivedAt":"2026-01-15T07:31:00.000Z"}
        """
        let nullDetail = try JSONDecoder().decode(HealthEventDTO.self, from: Data(nulled.utf8))
        XCTAssertEqual(nullDetail.metrics, [])
        XCTAssertEqual(nullDetail.stages, [])

        // Missing/empty collections on the list response.
        let emptyObject = try JSONDecoder().decode(HealthEventListResponse.self, from: Data("{}".utf8))
        XCTAssertEqual(emptyObject.events, [])
        XCTAssertNil(emptyObject.nextCursor)
        let emptyArray = try JSONDecoder().decode(
            HealthEventListResponse.self,
            from: Data(#"{"events":[],"nextCursor":null}"#.utf8)
        )
        XCTAssertEqual(emptyArray.events, [])
        XCTAssertNil(emptyArray.nextCursor)
    }

    // MARK: - Event identity

    func testDeterministicEventId() throws {
        let a = HealthEventIdentity.deterministicEventId(healthKitIdentifier: "sample-1")
        let b = HealthEventIdentity.deterministicEventId(healthKitIdentifier: "sample-1")
        let c = HealthEventIdentity.deterministicEventId(healthKitIdentifier: "sample-2")
        XCTAssertEqual(a, b)
        XCTAssertNotEqual(a, c)
        XCTAssertEqual(a, a.lowercased())
        XCTAssertNotNil(UUID(uuidString: a))

        // RFC 4122 version 5.
        XCTAssertEqual(a.split(separator: "-")[2].first, "5")
        // RFC 4122 variant nibble (10xx).
        XCTAssertTrue("89ab".contains(a.split(separator: "-")[3].first ?? " "))

        // Documented derivation: UUIDv5 in the DNS namespace over
        // `recuerdos.healthkit:<identifier>`.
        XCTAssertEqual(HealthEventIdentity.deterministicNamePrefix, "recuerdos.healthkit:")
        let expected = UUIDv5.make(
            namespace: UUIDv5.dnsNamespace,
            name: HealthEventIdentity.deterministicNamePrefix + "sample-1"
        )
        XCTAssertEqual(a, expected.uuidString.lowercased())
    }

    func testCanonicalEventId() {
        // Canonical UUIDs are reused in lowercase form.
        XCTAssertEqual(
            HealthEventIdentity.canonicalEventId(uuidString: "12345678-1234-5678-1234-567812345678"),
            "12345678-1234-5678-1234-567812345678"
        )
        XCTAssertEqual(
            HealthEventIdentity.canonicalEventId(uuidString: "12345678-ABCD-5678-1234-567812345678"),
            "12345678-abcd-5678-1234-567812345678"
        )
        // Surrounding whitespace is trimmed.
        XCTAssertEqual(
            HealthEventIdentity.canonicalEventId(uuidString: "  12345678-1234-5678-1234-567812345678  "),
            "12345678-1234-5678-1234-567812345678"
        )
        // Non-empty non-UUID identifiers derive the deterministic fallback
        // (stable across calls).
        XCTAssertEqual(
            HealthEventIdentity.canonicalEventId(uuidString: "not-a-uuid"),
            HealthEventIdentity.deterministicEventId(healthKitIdentifier: "not-a-uuid")
        )
        XCTAssertEqual(
            HealthEventIdentity.canonicalEventId(uuidString: "not-a-uuid"),
            HealthEventIdentity.canonicalEventId(uuidString: "not-a-uuid")
        )
        // nil/empty/whitespace identifiers produce random canonical UUIDs
        // with no retry stability.
        for empty in [nil, "", "   "] {
            let first = HealthEventIdentity.canonicalEventId(uuidString: empty)
            let second = HealthEventIdentity.canonicalEventId(uuidString: empty)
            XCTAssertNotEqual(first, second)
            XCTAssertNotNil(UUID(uuidString: first))
            XCTAssertEqual(first, first.lowercased())
        }
    }

    func testContentEventId() {
        let a = HealthEventIdentity.contentEventId(seed: "seed-a")
        let b = HealthEventIdentity.contentEventId(seed: "seed-a")
        let c = HealthEventIdentity.contentEventId(seed: "seed-b")
        XCTAssertEqual(a, b)
        XCTAssertNotEqual(a, c)
        XCTAssertNotNil(UUID(uuidString: a))
        XCTAssertEqual(a, a.lowercased())
        XCTAssertEqual(a.split(separator: "-")[2].first, "5")
    }

    // MARK: - Build errors

    func testHealthBuildErrorCases() {
        XCTAssertEqual(
            HealthBuildError.invalidValue(metricId: "weight", value: "0"),
            HealthBuildError.invalidValue(metricId: "weight", value: "0")
        )
        XCTAssertNotEqual(
            HealthBuildError.invalidValue(metricId: "weight", value: "0"),
            HealthBuildError.invalidValue(metricId: "weight", value: "1")
        )
        XCTAssertEqual(
            HealthBuildError.tooManyMetrics(count: 4),
            HealthBuildError.tooManyMetrics(count: 4)
        )
        XCTAssertNotEqual(
            HealthBuildError.tooManyMetrics(count: 3),
            HealthBuildError.tooManyMetrics(count: 4)
        )
        XCTAssertEqual(HealthBuildError.invalidSource, HealthBuildError.invalidSource)
        XCTAssertNotEqual(
            HealthBuildError.invalidStage(stage: "dreaming"),
            HealthBuildError.invalidStage(stage: "awake")
        )
        XCTAssertEqual(
            HealthBuildError.invalidTimeRange(reason: "activity sample end before start"),
            HealthBuildError.invalidTimeRange(reason: "activity sample end before start")
        )
    }
}
