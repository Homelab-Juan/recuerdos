import Foundation
import RecuerdosCore

/// Result of one local-first HealthKit collection pass. Records are not
/// uploaded by this service; `HealthSyncCoordinator.ingest` persists them
/// locally first and reconciles the upload outbox afterwards.
struct HealthCollectionResult: Equatable {
    var records: [LocalHealthRecord] = []
    var anchors: [String: Data] = [:]
    var errors: [String] = []
}

/// Failure modes of the Apple Health write path (ADR 0036 §3). Shared by
/// the HealthKit and non-HealthKit builds so callers see one error type.
enum AppleHealthServiceError: Error {
    case healthDataUnavailable
    case unsupportedMetric
    case saveFailed
}

#if canImport(HealthKit)
import HealthKit

/// HealthKit adapter (ADR 0034 D6, ADR 0035 §5): read-only collection of
/// sleep/workout/body-mass samples plus daily activity totals and daily
/// nutrition totals, and the embedded scale's Apple Health writes
/// (ADR 0036 §3 — bodyMass, bodyFatPercentage, leanBodyMass from
/// finalized `OkOkMeasurement`s).
/// Owner capture policy (2027-01-01): steps, active energy and distance
/// are captured ONLY as completed-day daily totals (`activity_daily_aggregate`:
/// one total per metric per completed local day; the current local day is
/// excluded because its total is still growing), never per-sample.
/// Nutrition (ADR 0035 addendum) follows the same completed-day policy:
/// per-meal dietary samples are summed into ONE `nutrition_daily_aggregate`
/// per completed local day. Body mass, sleep sessions and workouts keep
/// their sample/session capture.
/// Anchors are persisted with the local health archive so incremental
/// anchored queries resume across launches; daily aggregates are
/// deterministic UUIDv5 events and skip already-captured ids.
final class AppleHealthService: @unchecked Sendable {
    static var isAvailable: Bool { HKHealthStore.isHealthDataAvailable() }

    private static let aggregateNamespace = UUID(
        uuidString: "5c2f0d4e-7a1b-5e8c-9d3f-2a6b8c0d1e4f"
    )!
    private static let aggregateDays = 30
    private static let initialSampleDays = 30
    private static let sleepGroupGap: TimeInterval = 2 * 60 * 60
    private static let sleepLookbackDays = 30
    /// kJ unit for the explicit client-side energy normalization:
    /// joule unit with the kilo metric prefix (HealthKit's first-class
    /// route — there is no `kilojoule()` factory and the string API is
    /// deprecated in current SDKs).
    private static let kilojouleUnit = HKUnit.jouleUnit(with: .kilo)

    private let store = HKHealthStore()
    private let stateLock = NSLock()
    private var observerQueries: [HKObserverQuery] = []
    private var observersStarted = false

    private var readTypes: Set<HKObjectType> {
        var types = Set<HKObjectType>()
        for identifier in [
            HKQuantityTypeIdentifier.stepCount,
            .activeEnergyBurned,
            .distanceWalkingRunning,
            .distanceCycling,
            .bodyMass,
            // Nutrition daily totals (ADR 0035 addendum): the four
            // dietary quantity types, read for completed-day sums.
            .dietaryEnergyConsumed,
            .dietaryCarbohydrates,
            .dietaryFatTotal,
            .dietaryProtein,
        ] {
            if let type = HKQuantityType.quantityType(forIdentifier: identifier) {
                types.insert(type)
            }
        }
        if let sleep = HKCategoryType.categoryType(forIdentifier: .sleepAnalysis) {
            types.insert(sleep)
        }
        types.insert(HKWorkoutType.workoutType())
        return types
    }

    private var observedSampleTypes: [HKSampleType] {
        var types: [HKSampleType] = []
        for identifier in [
            HKQuantityTypeIdentifier.stepCount,
            .activeEnergyBurned,
            .distanceWalkingRunning,
            .distanceCycling,
            .bodyMass,
            .dietaryEnergyConsumed,
            .dietaryCarbohydrates,
            .dietaryFatTotal,
            .dietaryProtein,
        ] {
            if let type = HKQuantityType.quantityType(forIdentifier: identifier) {
                types.append(type)
            }
        }
        if let sleep = HKCategoryType.categoryType(forIdentifier: .sleepAnalysis) {
            types.append(sleep)
        }
        types.append(HKWorkoutType.workoutType())
        return types
    }

    /// Quantity types this app writes for embedded scale measurements
    /// (ADR 0036 §3). Share-only: reading them back is never requested
    /// beyond the body-mass read already in `readTypes`.
    private var scaleWriteTypes: Set<HKSampleType> {
        var types = Set<HKSampleType>()
        for identifier in [
            HKQuantityTypeIdentifier.bodyMass,
            .bodyFatPercentage,
            .leanBodyMass,
        ] {
            if let type = HKQuantityType.quantityType(forIdentifier: identifier) {
                types.insert(type)
            }
        }
        return types
    }

    /// Requests read authorization for the collection types **and** share
    /// authorization for the scale write types (bodyMass, bodyFatPercentage,
    /// leanBodyMass) in a single `requestAuthorization` call: iOS presents
    /// read+share in one prompt, so the user is asked once for both. The
    /// returned Bool only reflects that the prompt completed without a
    /// HealthKit error, not the user's per-type decisions.
    func requestReadAuthorization() async -> Bool {
        guard Self.isAvailable else { return false }
        do {
            try await store.requestAuthorization(toShare: scaleWriteTypes, read: readTypes)
            return true
        } catch {
            return false
        }
    }

    // MARK: Scale writes (ADR 0036 §3)

    /// Save one finalized scale measurement into Apple Health. The pure
    /// mapping (`AppleHealthMapping`, in `RecuerdosCore`) produces the
    /// specs; this method only translates them to `HKQuantitySample`s:
    /// metric → `HKQuantityTypeIdentifier`, unit → `HKUnit` (kilograms
    /// verbatim; the body-fat percent-points→fraction conversion already
    /// happened in the mapping), and the measurement's original capture
    /// instant as the sample date (start == end). The sync metadata
    /// (external UUID, sync identifier, constant sync version) makes an
    /// equal-version retry unable to duplicate or replace samples.
    ///
    /// Returns the number of samples saved; 0 when the mapping yields no
    /// specs (e.g. implausible composition). The duplicate-skip policy
    /// (`AppleHealthExportLedger`) belongs to the scale-sync orchestrator,
    /// not here.
    ///
    /// A fresh `HKHealthStore` is created per call — the same value-type
    /// pattern the retired OkOkScale app used — so no non-Sendable store
    /// is shared with the read-side `store`.
    func saveScaleMeasurement(_ measurement: OkOkMeasurement) async throws -> Int {
        guard Self.isAvailable else { throw AppleHealthServiceError.healthDataUnavailable }
        let specs = AppleHealthMapping.specs(for: measurement)
        guard !specs.isEmpty else { return 0 }
        let samples = try specs.map { spec -> HKQuantitySample in
            guard let type = HKQuantityType.quantityType(forIdentifier: spec.metric.hkIdentifier)
            else { throw AppleHealthServiceError.unsupportedMetric }
            let quantity = HKQuantity(unit: spec.unit.hkUnit, doubleValue: spec.value)
            let metadata: [String: Any] = [
                HKMetadataKeyExternalUUID: spec.externalUUID,
                HKMetadataKeySyncIdentifier: spec.syncIdentifier,
                HKMetadataKeySyncVersion: spec.syncVersion,
            ]
            return HKQuantitySample(
                type: type, quantity: quantity,
                start: spec.date, end: spec.date, metadata: metadata)
        }

        try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, Error>) in
            HKHealthStore().save(samples) { success, error in
                if let error {
                    continuation.resume(throwing: error)
                } else if success {
                    continuation.resume()
                } else {
                    continuation.resume(throwing: AppleHealthServiceError.saveFailed)
                }
            }
        }
        return samples.count
    }

    /// Registers observer queries with best-effort background delivery.
    /// The handler only signals "something changed"; callers run their
    /// regular idempotent collection pass.
    func startBackgroundObservers(handler: @escaping @Sendable () -> Void) {
        guard Self.isAvailable else { return }
        stateLock.lock()
        if observersStarted {
            stateLock.unlock()
            return
        }
        observersStarted = true
        stateLock.unlock()

        var queries: [HKObserverQuery] = []
        for type in observedSampleTypes {
            store.enableBackgroundDelivery(for: type, frequency: .immediate) { _, _ in }
            let query = HKObserverQuery(sampleType: type, predicate: nil) { _, completionHandler, error in
                if error == nil {
                    handler()
                }
                completionHandler()
            }
            queries.append(query)
            store.execute(query)
        }
        stateLock.lock()
        observerQueries = queries
        stateLock.unlock()
    }

    // MARK: Collection

    func collect(
        anchors: [String: Data],
        existingEventIds: Set<String>,
        now: Date = Date()
    ) async -> HealthCollectionResult {
        var result = HealthCollectionResult()
        guard Self.isAvailable else { return result }
        var knownIds = existingEventIds
        let calendar = Calendar.current
        let timeZone = TimeZone.current
        let windowStart = calendar.startOfDay(
            for: now.addingTimeInterval(-Double(Self.initialSampleDays) * 86_400)
        )
        let windowEnd = now

        func add(_ request: HealthEventRequest, label: String) {
            guard !knownIds.contains(request.eventId) else { return }
            do {
                try HealthEventValidator.validate(request)
                let data = try HealthPayloadEncoder.encode(request)
                let json = String(decoding: data, as: UTF8.self)
                knownIds.insert(request.eventId)
                let record = LocalHealthRecord(
                    id: request.eventId,
                    kind: request.kind,
                    startAtUtc: request.startUtc ?? request.measuredAtUtc ?? request.clientCreatedAt,
                    endAtUtc: request.endUtc,
                    localDate: request.localDate,
                    timezone: request.timezone,
                    offsetSeconds: request.offsetSeconds,
                    label: label,
                    metrics: request.metrics ?? [],
                    activityType: request.activityType,
                    stages: request.stages ?? [],
                    sourceBundleId: request.source.sourceBundleId,
                    capturedAt: request.clientCreatedAt,
                    eventJSON: json
                )
                result.records.append(record)
            } catch {
                result.errors.append("Skipped \(label): \(error)")
            }
        }

        // 1. Anchored body-mass samples. Owner capture policy
        // (2027-01-01): steps/active energy/distance are no longer
        // captured per-sample — they are captured exclusively as
        // completed-day daily totals in section 4 — so the anchored
        // quantity path keeps only body mass, a point observation
        // whose total never grows. Its anchor key is unchanged; any
        // anchors left under the retired activity keys in the
        // persisted store are inert and never read again.
        if let bodyMassType = HKQuantityType.quantityType(forIdentifier: .bodyMass) {
            let anchorKey = HKQuantityTypeIdentifier.bodyMass.rawValue
            let storedAnchor = anchors[anchorKey].flatMap(Self.decodeAnchor)
            let predicate: NSPredicate? = storedAnchor == nil
                ? HKQuery.predicateForSamples(withStart: windowStart, end: windowEnd, options: .strictStartDate)
                : nil
            do {
                let page = try await anchoredQuery(type: bodyMassType, anchor: storedAnchor, predicate: predicate)
                for case let sample as HKQuantitySample in page.samples {
                    let raw = sample.quantity.doubleValue(for: HKUnit.gramUnit(with: .kilo))
                    guard raw.isFinite, raw >= 0 else { continue }
                    let value = Self.decimal(raw)
                    let eventId = Self.eventId(for: sample.uuid)
                    let request = try HealthEventBuilder.bodyMass(
                        weightKg: value,
                        measuredAt: sample.startDate,
                        timeZone: timeZone,
                        eventId: eventId,
                        sourceBundleId: sample.sourceRevision.source.bundleIdentifier,
                        deviceName: sample.device?.name,
                        clientCreatedAt: now
                    )
                    add(request, label: "Body mass")
                }
                if let newAnchor = page.anchor, let data = Self.encodeAnchor(newAnchor) {
                    result.anchors[anchorKey] = data
                }
            } catch {
                result.errors.append("Body mass: \(error.localizedDescription)")
            }
        }

        // 2. Sleep analysis: grouped into sessions with normalized stage spans.
        if let sleepType = HKCategoryType.categoryType(forIdentifier: .sleepAnalysis) {
            let anchorKey = HKCategoryTypeIdentifier.sleepAnalysis.rawValue
            let storedAnchor = anchors[anchorKey].flatMap(Self.decodeAnchor)
            let sleepStart = calendar.startOfDay(
                for: now.addingTimeInterval(-Double(Self.sleepLookbackDays) * 86_400)
            )
            let predicate: NSPredicate? = storedAnchor == nil
                ? HKQuery.predicateForSamples(withStart: sleepStart, end: windowEnd, options: .strictStartDate)
                : nil
            do {
                let page = try await anchoredQuery(type: sleepType, anchor: storedAnchor, predicate: predicate)
                let categorySamples = page.samples.compactMap { $0 as? HKCategorySample }
                for session in Self.buildSleepSessions(from: categorySamples) {
                    let request = try HealthEventBuilder.sleepSession(
                        stages: session.stages,
                        timeZone: timeZone,
                        eventId: session.eventId,
                        sourceBundleId: session.sourceBundleId,
                        deviceName: session.deviceName,
                        clientCreatedAt: now
                    )
                    add(request, label: "Sleep")
                }
                if let newAnchor = page.anchor, let data = Self.encodeAnchor(newAnchor) {
                    result.anchors[anchorKey] = data
                }
            } catch {
                result.errors.append("Sleep: \(error.localizedDescription)")
            }
        }

        // 3. Workouts.
        do {
            let workoutType = HKWorkoutType.workoutType()
            let anchorKey = HKObjectType.workoutType().identifier
            let storedAnchor = anchors[anchorKey].flatMap(Self.decodeAnchor)
            let predicate: NSPredicate? = storedAnchor == nil
                ? HKQuery.predicateForSamples(withStart: windowStart, end: windowEnd, options: .strictStartDate)
                : nil
            let page = try await anchoredQuery(type: workoutType, anchor: storedAnchor, predicate: predicate)
            for case let workout as HKWorkout in page.samples {
                // Inverse source filter (owner decision 2027-01-02,
                // ADR 0035 addendum): workouts written by the Speediance
                // app are machine sessions the Speediance bridge owns;
                // re-ingesting them from HealthKit would duplicate them.
                let source = workout.sourceRevision.source
                if WorkoutSourcePolicy.isExcluded(
                    bundleIdentifier: source.bundleIdentifier,
                    sourceName: source.name
                ) { continue }
                let token = Self.activityToken(for: workout.workoutActivityType)
                var metrics: [(metricId: String, value: String)] = []
                let duration = max(0, workout.duration)
                if duration > 0 {
                    metrics.append(("workout_duration", String(Int64(duration.rounded()))))
                }
                if let energyType = HKQuantityType.quantityType(forIdentifier: .activeEnergyBurned),
                   let energy = workout.statistics(for: energyType)?.sumQuantity() {
                    let kcal = energy.doubleValue(for: .kilocalorie())
                    if kcal.isFinite, kcal >= 0 {
                        metrics.append(("active_energy", Self.decimal(kcal)))
                    }
                }
                if let distance = Self.workoutDistanceKilometers(workout) {
                    metrics.append(("distance", Self.decimal(distance)))
                }
                let eventId = Self.eventId(for: workout.uuid)
                let request = try HealthEventBuilder.workout(
                    activityType: token,
                    start: workout.startDate,
                    end: max(workout.endDate, workout.startDate),
                    metrics: metrics,
                    timeZone: timeZone,
                    eventId: eventId,
                    sourceBundleId: workout.sourceRevision.source.bundleIdentifier,
                    deviceName: workout.device?.name,
                    clientCreatedAt: now
                )
                add(request, label: "Workout (\(token.replacingOccurrences(of: "_", with: " ")))")
            }
            if let newAnchor = page.anchor, let data = Self.encodeAnchor(newAnchor) {
                result.anchors[anchorKey] = data
            }
        } catch {
            result.errors.append("Workouts: \(error.localizedDescription)")
        }

        // 4. Daily totals for COMPLETED local days — the owner's capture
        // policy (2027-01-01): steps, active energy and distance are sent
        // as ONE total per metric per completed local day, never
        // per-sample, and never for the current (still-growing) day. The
        // completed-day rule lives in the pure `DailyAggregation` seam
        // (RecuerdosCore, unit-tested); this code owns the HealthKit
        // query mechanics. Days with no recorded data produce no event:
        // absence of data is not an honest zero (the `dailySums` helper
        // skips nil/zero sums).
        //
        // Identity/dedup convention: each event id is a deterministic
        // UUIDv5 over "daily:<metricId>:<yyyy-MM-dd>" in
        // `aggregateNamespace` — seeded by (metric, day), NOT by the
        // day's value. Consequences:
        // - Repeated collections for an unchanged day rebuild the same
        //   id and `add` skips it via `existingEventIds`: re-import is
        //   a no-op for known days.
        // - A late-revised past day (HealthKit corrections, late-arriving
        //   samples) rebuilds the SAME id, so it is never re-emitted and
        //   the day keeps the total captured at first write. If local
        //   knowledge of the id were ever lost and a revised value were
        //   re-emitted, the server would see the same eventId with a
        //   different fingerprint — a conflict (parked), never a silent
        //   duplicate. Frozen-at-first-capture semantics are accepted as
        //   honest; a value-seeded scheme is deliberately NOT used here
        //   because it would fork one (metric, day) into multiple
        //   events. The frozen builder's own fallback seed is untouched.
        let aggregateEnd = DailyAggregation.completedWindowEnd(for: now, calendar: calendar)
        let aggregateStart = DailyAggregation.completedWindowStart(
            days: Self.aggregateDays, endingAt: aggregateEnd, calendar: calendar
        )

        struct DailyTotalSpec {
            let metricId: String
            let label: String
            let asInteger: Bool
            let sources: [(typeIdentifier: HKQuantityTypeIdentifier, unit: HKUnit)]
        }
        let dailyTotalSpecs: [DailyTotalSpec] = [
            DailyTotalSpec(
                metricId: "steps", label: "steps", asInteger: true,
                sources: [(.stepCount, HKUnit.count())]
            ),
            DailyTotalSpec(
                metricId: "active_energy", label: "active energy", asInteger: false,
                sources: [(.activeEnergyBurned, HKUnit.kilocalorie())]
            ),
            // "distance" is ONE frozen metric: walking/running and cycling
            // distances are summed into a single daily total so retiring
            // per-sample capture loses no distance source. Both queries
            // share the same anchor date and day interval, so their
            // per-day starts align and merge by day.
            DailyTotalSpec(
                metricId: "distance", label: "distance", asInteger: false,
                sources: [
                    (.distanceWalkingRunning, HKUnit.meterUnit(with: .kilo)),
                    (.distanceCycling, HKUnit.meterUnit(with: .kilo)),
                ]
            ),
        ]

        for spec in dailyTotalSpecs {
            do {
                var dayOrder: [Date] = []
                var sums: [Date: Double] = [:]
                for source in spec.sources {
                    guard let quantityType = HKQuantityType.quantityType(forIdentifier: source.typeIdentifier)
                    else { continue }
                    let points = try await dailySums(
                        type: quantityType, unit: source.unit, start: aggregateStart, end: aggregateEnd
                    )
                    for point in points {
                        if sums[point.dayStart] == nil { dayOrder.append(point.dayStart) }
                        sums[point.dayStart, default: 0] += point.sum
                    }
                }
                for dayStart in dayOrder.sorted() {
                    // Completed-day rule (pure seam): the current local
                    // day is never emitted, whatever its growing total.
                    guard DailyAggregation.isCompletedDay(
                        dayStart: dayStart, now: now, calendar: calendar
                    ) else { continue }
                    let localDate = DailyAggregation.dayKey(for: dayStart, calendar: calendar)
                    let eventId = UUIDv5.make(
                        namespace: Self.aggregateNamespace,
                        name: "daily:\(spec.metricId):\(localDate)"
                    ).uuidString.lowercased()
                    let dayEnd = calendar.date(byAdding: .day, value: 1, to: dayStart)
                        ?? dayStart.addingTimeInterval(86_400)
                    let sum = sums[dayStart] ?? 0
                    let value = spec.asInteger
                        ? String(Int64(max(0, sum.rounded())))
                        : Self.decimal(sum)
                    let request = try HealthEventBuilder.activityDailyAggregate(
                        localDate: localDate,
                        start: dayStart,
                        end: dayEnd,
                        metrics: [(metricId: spec.metricId, value: value)],
                        timeZone: timeZone,
                        eventId: eventId,
                        clientCreatedAt: now
                    )
                    add(request, label: "Daily \(spec.label)")
                }
            } catch {
                result.errors.append("Daily \(spec.label): \(error.localizedDescription)")
            }
        }

        // 5. Nutrition daily totals — ADR 0035 addendum (owner decision
        // 2027-01-01): calories, carbs, fats and proteins are summed from
        // per-meal HealthKit samples into ONE `nutrition_daily_aggregate`
        // per COMPLETED local day; the current (still-growing) day is
        // excluded and days without data emit nothing (absence of data is
        // not an honest zero). Per-meal samples are fetched over the
        // completed-day window and bucketed by the pure `DailyAggregation`
        // seam; energy logged in kJ is normalized to kcal client-side
        // (÷4.184) before emission, and only the metrics actually present
        // for a day are carried.
        //
        // Identity/dedup convention: one event id per DAY — deterministic
        // UUIDv5 over "nutrition:<yyyy-MM-dd>" in `aggregateNamespace`,
        // NOT seeded by the day's totals. Repeated collections rebuild the
        // same id and `add` skips it via `knownIds`: re-import is a no-op
        // for known days, and a late-revised past day keeps the total
        // captured at first write (frozen-at-first-capture, the same
        // accepted semantics as section 4). No anchor is persisted for
        // these types: the window is recomputed on every pass and dedup
        // happens by event id, exactly like the activity daily totals.
        struct NutritionSpec {
            let metricId: String
            let label: String
            let typeIdentifier: HKQuantityTypeIdentifier
            let unit: HKUnit
            let isEnergy: Bool
        }
        let nutritionSpecs: [NutritionSpec] = [
            NutritionSpec(
                metricId: "dietary_energy", label: "energy",
                typeIdentifier: .dietaryEnergyConsumed, unit: .kilocalorie(), isEnergy: true
            ),
            NutritionSpec(
                metricId: "dietary_carbohydrates", label: "carbohydrates",
                typeIdentifier: .dietaryCarbohydrates, unit: .gram(), isEnergy: false
            ),
            NutritionSpec(
                metricId: "dietary_fat_total", label: "fat",
                typeIdentifier: .dietaryFatTotal, unit: .gram(), isEnergy: false
            ),
            NutritionSpec(
                metricId: "dietary_protein", label: "protein",
                typeIdentifier: .dietaryProtein, unit: .gram(), isEnergy: false
            ),
        ]
        // dayStart -> metricId -> sum (kcal or grams), merged across the
        // four queries so each completed day yields exactly one event.
        var nutritionDays: [Date: [String: Double]] = [:]
        for spec in nutritionSpecs {
            do {
                guard let quantityType = HKQuantityType.quantityType(forIdentifier: spec.typeIdentifier)
                else { continue }
                let predicate = HKQuery.predicateForSamples(
                    withStart: aggregateStart, end: aggregateEnd, options: .strictStartDate
                )
                let page = try await anchoredQuery(type: quantityType, anchor: nil, predicate: predicate)
                var observations: [(timestamp: Date, value: Double)] = []
                for case let sample as HKQuantitySample in page.samples {
                    if spec.isEnergy {
                        // Read every energy sample in kJ — HealthKit
                        // converts any compatible source unit — then
                        // normalize to the registry unit kcal through the
                        // pure seam (÷4.184). The division happens
                        // client-side, deterministically and unit-tested,
                        // whatever unit the source writer logged (ADR 0035
                        // addendum). Invalid values (<= 0, non-finite) drop
                        // silently, same policy as the macro branch.
                        let rawKJ = sample.quantity.doubleValue(for: Self.kilojouleUnit)
                        guard rawKJ.isFinite, rawKJ > 0 else { continue }
                        guard let kcal = DailyAggregation.normalizeEnergyToKcal(
                            rawKJ, unit: .kilojoule
                        ) else { continue }
                        observations.append((sample.startDate, kcal))
                    } else {
                        let raw = sample.quantity.doubleValue(for: spec.unit)
                        guard raw.isFinite, raw > 0 else { continue }
                        observations.append((sample.startDate, raw))
                    }
                }
                for bucket in DailyAggregation.bucketDailySums(observations, calendar: calendar) {
                    // Completed-day rule (pure seam): the current local
                    // day is never emitted, whatever its growing totals.
                    guard DailyAggregation.isCompletedDay(
                        dayStart: bucket.dayStart, now: now, calendar: calendar
                    ) else { continue }
                    nutritionDays[bucket.dayStart, default: [:]][spec.metricId] = bucket.sum
                }
            } catch {
                result.errors.append("Daily nutrition \(spec.label): \(error.localizedDescription)")
            }
        }
        do {
            // Registry emission order; only metrics actually present.
            let metricOrder = nutritionSpecs.map(\.metricId)
            for dayStart in nutritionDays.keys.sorted() {
                guard let sumsByMetric = nutritionDays[dayStart] else { continue }
                var metrics: [(metricId: String, value: String)] = []
                for metricId in metricOrder {
                    guard let sum = sumsByMetric[metricId], sum.isFinite, sum > 0 else { continue }
                    metrics.append((metricId: metricId, value: Self.decimal(sum)))
                }
                guard !metrics.isEmpty else { continue }
                let localDate = DailyAggregation.dayKey(for: dayStart, calendar: calendar)
                let eventId = UUIDv5.make(
                    namespace: Self.aggregateNamespace,
                    name: "nutrition:\(localDate)"
                ).uuidString.lowercased()
                let dayEnd = calendar.date(byAdding: .day, value: 1, to: dayStart)
                    ?? dayStart.addingTimeInterval(86_400)
                let request = try HealthEventBuilder.nutritionDailyAggregate(
                    localDate: localDate,
                    start: dayStart,
                    end: dayEnd,
                    metrics: metrics,
                    timeZone: timeZone,
                    eventId: eventId,
                    clientCreatedAt: now
                )
                add(request, label: "Daily nutrition")
            }
        } catch {
            result.errors.append("Daily nutrition: \(error.localizedDescription)")
        }

        result.records.sort { lhs, rhs in
            if lhs.startAtUtc != rhs.startAtUtc { return lhs.startAtUtc > rhs.startAtUtc }
            return lhs.id < rhs.id
        }
        return result
    }

    // MARK: Query bridges

    private func anchoredQuery(
        type: HKSampleType,
        anchor: HKQueryAnchor?,
        predicate: NSPredicate?
    ) async throws -> (samples: [HKSample], anchor: HKQueryAnchor?) {
        try await withCheckedThrowingContinuation { continuation in
            let query = HKAnchoredObjectQuery(
                type: type,
                predicate: predicate,
                anchor: anchor,
                limit: HKObjectQueryNoLimit
            ) { _, samples, _, newAnchor, error in
                if let error {
                    continuation.resume(throwing: error)
                    return
                }
                continuation.resume(returning: (samples ?? [], newAnchor))
            }
            store.execute(query)
        }
    }

    private func dailySums(
        type: HKQuantityType,
        unit: HKUnit,
        start: Date,
        end: Date
    ) async throws -> [(dayStart: Date, sum: Double)] {
        let calendar = Calendar.current
        let anchorDate = calendar.startOfDay(for: start)
        let interval = DateComponents(day: 1)
        let predicate = HKQuery.predicateForSamples(withStart: start, end: end, options: .strictStartDate)
        return try await withCheckedThrowingContinuation { continuation in
            let query = HKStatisticsCollectionQuery(
                quantityType: type,
                quantitySamplePredicate: predicate,
                options: .cumulativeSum,
                anchorDate: anchorDate,
                intervalComponents: interval
            )
            query.initialResultsHandler = { _, collection, error in
                if let error {
                    continuation.resume(throwing: error)
                    return
                }
                var output: [(Date, Double)] = []
                collection?.enumerateStatistics(from: start, to: end) { statistics, _ in
                    guard let quantity = statistics.sumQuantity() else { return }
                    let value = quantity.doubleValue(for: unit)
                    if value.isFinite, value > 0 {
                        output.append((statistics.startDate, value))
                    }
                }
                continuation.resume(returning: output)
            }
            store.execute(query)
        }
    }

    /// Live totals for the current local day for the Today summary:
    /// steps; active energy in kcal; distance in km summed across
    /// walking+running (`distanceWalkingRunning` is the single HealthKit
    /// type for both) and cycling. Queried directly from HealthKit over
    /// `[startOfDay, now]` — independent of capture anchors and the
    /// completed-day policy — so Today reflects what the watch has
    /// recorded so far, including during the day. Per-field nil means
    /// no data or unavailable, never a fabricated zero.
    func todayTotals(now: Date = Date()) async -> LiveHealthTotals {
        guard Self.isAvailable else { return LiveHealthTotals() }
        let calendar = Calendar.current
        let startOfDay = calendar.startOfDay(for: now)
        let end = now > startOfDay ? now : startOfDay.addingTimeInterval(1)

        async let stepsValue = statisticsSum(
            identifier: .stepCount, unit: .count(), start: startOfDay, end: end
        )
        async let energyValue = statisticsSum(
            identifier: .activeEnergyBurned, unit: .kilocalorie(), start: startOfDay, end: end
        )
        async let walkingRunningDistance = statisticsSum(
            identifier: .distanceWalkingRunning, unit: .meterUnit(with: .kilo),
            start: startOfDay, end: end
        )
        async let cyclingDistance = statisticsSum(
            identifier: .distanceCycling, unit: .meterUnit(with: .kilo),
            start: startOfDay, end: end
        )
        let (steps, energy, walkingRunning, cycling) =
            await (stepsValue, energyValue, walkingRunningDistance, cyclingDistance)
        let distanceParts = [walkingRunning, cycling].compactMap { $0 }
        let distance = distanceParts.isEmpty ? nil : distanceParts.reduce(0.0, +)
        return LiveHealthTotals(
            steps: steps.map { Int64($0.rounded()) },
            activeEnergyKcal: energy,
            distanceKilometers: distance.flatMap { $0 > 0 ? $0 : nil }
        )
    }

    /// Cumulative sum of one quantity type over `[start, end]`, read in
    /// `unit`; nil when there are no samples, the query fails, or the
    /// value is not a usable positive number. Never throws: the Today
    /// summary degrades to the fields that did resolve.
    private func statisticsSum(
        identifier: HKQuantityTypeIdentifier,
        unit: HKUnit,
        start: Date,
        end: Date
    ) async -> Double? {
        guard let type = HKQuantityType.quantityType(forIdentifier: identifier) else { return nil }
        let predicate = HKQuery.predicateForSamples(withStart: start, end: end, options: .strictStartDate)
        return await withCheckedContinuation { continuation in
            let query = HKStatisticsQuery(
                quantityType: type,
                quantitySamplePredicate: predicate,
                options: .cumulativeSum
            ) { _, statistics, error in
                guard error == nil, let quantity = statistics?.sumQuantity() else {
                    continuation.resume(returning: nil)
                    return
                }
                let value = quantity.doubleValue(for: unit)
                continuation.resume(returning: value.isFinite && value > 0 ? value : nil)
            }
            store.execute(query)
        }
    }

    // MARK: Mapping helpers

    private struct SleepSessionBuild {
        var eventId: String
        var stages: [(stage: String, start: Date, end: Date)]
        var sourceBundleId: String?
        var deviceName: String?
    }

    private static func buildSleepSessions(from samples: [HKCategorySample]) -> [SleepSessionBuild] {
        let sorted = samples.sorted { $0.startDate < $1.startDate }
        var rawSessions: [[HKCategorySample]] = []
        for sample in sorted {
            guard stageToken(for: sample.value) != nil, sample.endDate > sample.startDate else { continue }
            if var last = rawSessions.last, let previousEnd = last.map(\.endDate).max(),
               sample.startDate.timeIntervalSince(previousEnd) <= sleepGroupGap {
                last.append(sample)
                rawSessions[rawSessions.count - 1] = last
            } else {
                rawSessions.append([sample])
            }
        }

        return rawSessions.compactMap { group in
            let spans = group.compactMap { sample -> (String, Date, Date)? in
                guard let token = stageToken(for: sample.value) else { return nil }
                return (token, sample.startDate, sample.endDate)
            }
            let hasDetailed = spans.contains {
                $0.0 == "asleep_core" || $0.0 == "asleep_deep" || $0.0 == "asleep_rem" || $0.0 == "asleep_unspecified"
            }
            let filtered = hasDetailed ? spans.filter { $0.0 != "in_bed" } : spans
            guard !filtered.isEmpty else { return nil }
            let sessionStart = filtered.map(\.1).min() ?? group[0].startDate
            let sessionEnd = filtered.map(\.2).max() ?? group[group.count - 1].endDate
            guard sessionEnd > sessionStart else { return nil }
            // Sorted, non-overlapping, clamped inside session bounds.
            var normalized: [(stage: String, start: Date, end: Date)] = []
            var cursor = sessionStart
            for span in filtered.sorted(by: { $0.1 < $1.1 }) {
                let start = max(span.1, cursor)
                let end = min(span.2, sessionEnd)
                guard end > start else { continue }
                normalized.append((span.0, start, end))
                cursor = end
            }
            guard !normalized.isEmpty, normalized.count <= 256 else { return nil }
            let uuidKey = group.map { $0.uuid.uuidString.lowercased() }.joined(separator: ",")
            let eventId = UUIDv5.make(
                namespace: aggregateNamespace,
                name: "sleep:\(uuidKey)"
            ).uuidString.lowercased()
            let firstSample = group[0]
            return SleepSessionBuild(
                eventId: eventId,
                stages: normalized,
                sourceBundleId: firstSample.sourceRevision.source.bundleIdentifier,
                deviceName: firstSample.device?.name
            )
        }
    }

    private static func stageToken(for value: Int) -> String? {
        switch HKCategoryValueSleepAnalysis(rawValue: value) {
        case .inBed: return "in_bed"
        case .asleepUnspecified: return "asleep_unspecified"
        case .awake: return "awake"
        case .asleepCore: return "asleep_core"
        case .asleepDeep: return "asleep_deep"
        case .asleepREM: return "asleep_rem"
        default: return nil
        }
    }

    private static func activityToken(for type: HKWorkoutActivityType) -> String {
        switch type {
        case .running: return "running"
        case .walking: return "walking"
        case .cycling: return "cycling"
        case .swimming: return "swimming"
        case .traditionalStrengthTraining, .functionalStrengthTraining: return "strength_training"
        case .highIntensityIntervalTraining: return "hiit"
        case .yoga: return "yoga"
        case .hiking: return "hiking"
        case .rowing: return "rowing"
        case .elliptical: return "elliptical"
        default: return "other"
        }
    }

    private static func workoutDistanceKilometers(_ workout: HKWorkout) -> Double? {
        let candidates: [(HKQuantityTypeIdentifier, HKUnit)] = [
            (.distanceWalkingRunning, .meterUnit(with: .kilo)),
            (.distanceCycling, .meterUnit(with: .kilo)),
            (.distanceSwimming, .meterUnit(with: .kilo)),
        ]
        for (identifier, unit) in candidates {
            guard let type = HKQuantityType.quantityType(forIdentifier: identifier),
                  let quantity = workout.statistics(for: type)?.sumQuantity()
            else { continue }
            let value = quantity.doubleValue(for: unit)
            if value.isFinite, value > 0 { return value }
        }
        if let total = workout.totalDistance {
            let value = total.doubleValue(for: .meterUnit(with: .kilo))
            if value.isFinite, value > 0 { return value }
        }
        return nil
    }

    // MARK: Formatting / identity

    private static func eventId(for uuid: UUID) -> String {
        uuid.uuidString.lowercased()
    }


    private static func utc(_ date: Date) -> String {
        RFC3339.format(date, fractional: false)
    }

    private static func decimal(_ value: Double) -> String {
        String(format: "%.3f", locale: Locale(identifier: "en_US_POSIX"), value)
    }

    private static func encodeAnchor(_ anchor: HKQueryAnchor) -> Data? {
        try? NSKeyedArchiver.archivedData(withRootObject: anchor, requiringSecureCoding: false)
    }

    private static func decodeAnchor(_ data: Data) -> HKQueryAnchor? {
        try? NSKeyedUnarchiver.unarchivedObject(ofClass: HKQueryAnchor.self, from: data)
    }
}

private extension AppleHealthMetric {
    var hkIdentifier: HKQuantityTypeIdentifier {
        switch self {
        case .bodyMass: return .bodyMass
        case .bodyFatPercentage: return .bodyFatPercentage
        case .leanBodyMass: return .leanBodyMass
        }
    }
}

private extension AppleHealthUnit {
    var hkUnit: HKUnit {
        switch self {
        case .kilogram: return .gramUnit(with: .kilo)
        case .percentFraction: return .percent()
        }
    }
}
#else
/// Fallback on platforms without HealthKit (Linux test builds, macOS).
final class AppleHealthService: @unchecked Sendable {
    static var isAvailable: Bool { false }

    func requestReadAuthorization() async -> Bool { false }

    func saveScaleMeasurement(_ measurement: OkOkMeasurement) async throws -> Int {
        throw AppleHealthServiceError.healthDataUnavailable
    }

    func collect(
        anchors: [String: Data],
        existingEventIds: Set<String>,
        now: Date = Date()
    ) async -> HealthCollectionResult {
        HealthCollectionResult(errors: ["Apple Health is not available on this device."])
    }

    func startBackgroundObservers(handler: @escaping @Sendable () -> Void) {}

    func todayTotals(now: Date = Date()) async -> LiveHealthTotals { LiveHealthTotals() }
}
#endif
