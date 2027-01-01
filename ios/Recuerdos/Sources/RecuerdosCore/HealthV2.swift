import Foundation

// =============================================================================
// Health events v2 (ADR 0035) — client-side contract mirror.
//
// DTOs, registry, event identity, pure builders, deterministic payload
// encoder and a client-side validator for the additive `2.0` health event
// contract served at `POST /api/v1/health/events`.
//
// Foundation only; iOS 17 / Linux testable. The Go API stays authoritative
// for validation, storage and fingerprints; these types let the native
// client fail closed before enqueueing, keep event ids stable across
// retries/restarts and compute the server-facing fingerprint shape
// (domain separator + canonical JSON excluding `clientCreatedAt`).
// =============================================================================

// MARK: - Registry (ADR 0035 §2)

/// One admitted metric of the v2 health contract.
///
/// `allowsFraction == false` means integer-only values (no fractional part).
/// `maxFractionDigits` bounds the decimal grammar for fractional metrics.
/// `allowedKinds` lists the event kinds that may carry the metric;
/// `reserved` metrics exist for server-side derived reads only and are
/// never admitted by a client builder.
public struct HealthMetricDefinition: Equatable, Sendable {
    public let metricId: String
    public let unit: String
    public let scale: Int
    public let allowsFraction: Bool
    public let maxFractionDigits: Int
    public let reserved: Bool
    public let allowedKinds: Set<String>

    public init(
        metricId: String,
        unit: String,
        scale: Int,
        allowsFraction: Bool,
        maxFractionDigits: Int,
        reserved: Bool = false,
        allowedKinds: Set<String>
    ) {
        self.metricId = metricId
        self.unit = unit
        self.scale = scale
        self.allowsFraction = allowsFraction
        self.maxFractionDigits = maxFractionDigits
        self.reserved = reserved
        self.allowedKinds = allowedKinds
    }
}

/// Closed constants of the v2 health contract (ADR 0035 §2).
public enum HealthV2Registry {
    public static let contractVersion = "2.0"

    // Source constants every client event carries.
    public static let originSystem = "healthkit"
    public static let acquiredVia = "native_ios_app"
    public static let decoderId = "healthkit_ios"

    // Canonical event kinds (nutrition admission via the ADR 0035
    // addendum, 2027-01-01).
    public static let kindBodyMassObservation = "body_mass_observation"
    public static let kindActivitySample = "activity_sample"
    public static let kindActivityDailyAggregate = "activity_daily_aggregate"
    public static let kindSleepSession = "sleep_session"
    public static let kindWorkout = "workout"
    public static let kindNutritionDailyAggregate = "nutrition_daily_aggregate"
    public static let eventKinds: Set<String> = [
        kindBodyMassObservation, kindActivitySample, kindActivityDailyAggregate,
        kindSleepSession, kindWorkout, kindNutritionDailyAggregate,
    ]

    // Closed sleep stage set.
    public static let sleepStages: [String] = [
        "in_bed", "asleep_unspecified", "asleep_core", "asleep_deep", "asleep_rem", "awake",
    ]
    public static let sleepStageSet: Set<String> = Set(sleepStages)

    // Closed workout activity tokens.
    public static let workoutActivityTypes: [String] = [
        "running", "walking", "cycling", "swimming", "strength_training", "hiit",
        "yoga", "hiking", "rowing", "elliptical", "other",
    ]
    public static let workoutActivityTypeSet: Set<String> = Set(workoutActivityTypes)

    // Presence vocabulary shared with the frozen v1 metric objects.
    public static let presenceStatusReported = "reported"
    public static let presenceStatuses: Set<String> = [
        "reported", "missing", "unsupported", "not_applicable", "unreadable", "sentinel_missing",
    ]

    // Per-kind metric admission.
    public static let bodyMassMetrics: Set<String> = ["weight"]
    public static let activityMetrics: Set<String> = ["steps", "active_energy", "distance"]
    public static let workoutMetrics: Set<String> = ["active_energy", "distance", "workout_duration"]
    // Nutrition daily totals (ADR 0035 addendum). dietary_energy is food
    // energy consumed, normalized to kcal client-side (kJ ÷ 4.184).
    public static let nutritionMetrics: Set<String> = [
        "dietary_energy", "dietary_carbohydrates", "dietary_fat_total", "dietary_protein",
    ]

    // Bounds.
    public static let offsetRange: ClosedRange<Int> = -50400...50400
    public static let maxSleepStages = 256
    public static let maxSleepSessionSeconds = 7 * 24 * 3600
    public static let maxDailyAggregateMetrics = 3
    public static let maxWorkoutMetrics = 3
    public static let maxNutritionDailyAggregateMetrics = 4
    /// Body mass upper bound in kg (value must be > 0 and <= 1000).
    public static let weightMaxKg = 1000
    /// Scaled upper bound for weight: 1000 kg × scale 1000.
    public static let weightMaxScaled = 1_000_000
    // Extensions limits (reported-only, bounded).
    public static let maxExtensionEntries = 16
    public static let extensionKeyRange: ClosedRange<Int> = 1...64
    public static let maxExtensionValueLength = 256
    // Device-supplied source metadata sanity bound.
    public static let maxSourceMetadataLength = 256

    private static let stepsDefinition = HealthMetricDefinition(
        metricId: "steps", unit: "{count}", scale: 1,
        allowsFraction: false, maxFractionDigits: 0,
        allowedKinds: [kindActivitySample, kindActivityDailyAggregate]
    )
    private static let activeEnergyDefinition = HealthMetricDefinition(
        metricId: "active_energy", unit: "kcal", scale: 1000,
        allowsFraction: true, maxFractionDigits: 3,
        allowedKinds: [kindActivitySample, kindActivityDailyAggregate, kindWorkout]
    )
    private static let distanceDefinition = HealthMetricDefinition(
        metricId: "distance", unit: "km", scale: 1000,
        allowsFraction: true, maxFractionDigits: 3,
        allowedKinds: [kindActivitySample, kindActivityDailyAggregate, kindWorkout]
    )
    private static let workoutDurationDefinition = HealthMetricDefinition(
        metricId: "workout_duration", unit: "s", scale: 1,
        allowsFraction: false, maxFractionDigits: 0,
        allowedKinds: [kindWorkout]
    )
    private static let sleepAsleepDurationDefinition = HealthMetricDefinition(
        metricId: "sleep_asleep_duration", unit: "s", scale: 1,
        allowsFraction: false, maxFractionDigits: 0, reserved: true,
        allowedKinds: []
    )
    private static let sleepInBedDurationDefinition = HealthMetricDefinition(
        metricId: "sleep_in_bed_duration", unit: "s", scale: 1,
        allowsFraction: false, maxFractionDigits: 0, reserved: true,
        allowedKinds: []
    )
    private static let weightDefinition = HealthMetricDefinition(
        metricId: "weight", unit: "kg", scale: 1000,
        allowsFraction: true, maxFractionDigits: 3,
        allowedKinds: [kindBodyMassObservation]
    )
    private static let dietaryEnergyDefinition = HealthMetricDefinition(
        metricId: "dietary_energy", unit: "kcal", scale: 1000,
        allowsFraction: true, maxFractionDigits: 3,
        allowedKinds: [kindNutritionDailyAggregate]
    )
    private static let dietaryCarbohydratesDefinition = HealthMetricDefinition(
        metricId: "dietary_carbohydrates", unit: "g", scale: 1000,
        allowsFraction: true, maxFractionDigits: 3,
        allowedKinds: [kindNutritionDailyAggregate]
    )
    private static let dietaryFatTotalDefinition = HealthMetricDefinition(
        metricId: "dietary_fat_total", unit: "g", scale: 1000,
        allowsFraction: true, maxFractionDigits: 3,
        allowedKinds: [kindNutritionDailyAggregate]
    )
    private static let dietaryProteinDefinition = HealthMetricDefinition(
        metricId: "dietary_protein", unit: "g", scale: 1000,
        allowsFraction: true, maxFractionDigits: 3,
        allowedKinds: [kindNutritionDailyAggregate]
    )

    private static let allDefinitions: [HealthMetricDefinition] = [
        stepsDefinition, activeEnergyDefinition, distanceDefinition,
        workoutDurationDefinition, sleepAsleepDurationDefinition,
        sleepInBedDurationDefinition, weightDefinition,
        dietaryEnergyDefinition, dietaryCarbohydratesDefinition,
        dietaryFatTotalDefinition, dietaryProteinDefinition,
    ]

    /// Metric definitions keyed by metric id.
    public static let metricDefinitions: [String: HealthMetricDefinition] = {
        var result: [String: HealthMetricDefinition] = [:]
        for definition in allDefinitions {
            result[definition.metricId] = definition
        }
        return result
    }()

    /// All metric definitions ordered by metric id.
    public static let metrics: [HealthMetricDefinition] =
        allDefinitions.sorted { $0.metricId < $1.metricId }

    public static func metric(_ metricId: String) -> HealthMetricDefinition? {
        metricDefinitions[metricId]
    }

    /// Registered metric admitted for the given event kind. Reserved
    /// metrics and metrics outside the kind's closed set are rejected.
    public static func metric(_ metricId: String, allowedIn kind: String) -> HealthMetricDefinition? {
        guard let definition = metricDefinitions[metricId],
              !definition.reserved,
              definition.allowedKinds.contains(kind)
        else { return nil }
        return definition
    }

    /// Metric ids admitted for the given event kind.
    public static func allowedMetrics(for kind: String) -> Set<String> {
        switch kind {
        case kindBodyMassObservation: return bodyMassMetrics
        case kindActivitySample, kindActivityDailyAggregate: return activityMetrics
        case kindWorkout: return workoutMetrics
        case kindNutritionDailyAggregate: return nutritionMetrics
        case kindSleepSession: return []
        default: return []
        }
    }
}

// MARK: - Contract DTOs (ADR 0035 §1–§2, camelCase JSON)

/// A metric value object. Decimal values are JSON strings, never floats.
public struct HealthMetricDTO: Codable, Equatable, Sendable {
    public var metricId: String
    public var presenceStatus: String
    public var value: String?
    public var unit: String?

    public init(metricId: String, presenceStatus: String, value: String? = nil, unit: String? = nil) {
        self.metricId = metricId
        self.presenceStatus = presenceStatus
        self.value = value
        self.unit = unit
    }
}

/// One canonical sleep stage span inside a sleep session.
public struct SleepStageDTO: Codable, Equatable, Sendable {
    public var stage: String
    public var startUtc: String
    public var endUtc: String

    public init(stage: String, startUtc: String, endUtc: String) {
        self.stage = stage
        self.startUtc = startUtc
        self.endUtc = endUtc
    }
}

/// Provenance object every client event carries. Never carries credentials.
public struct HealthSourceDTO: Codable, Equatable, Sendable {
    public var originSystem: String
    public var acquiredVia: String
    public var decoderId: String
    public var sourceBundleId: String?
    public var deviceName: String?

    public init(
        originSystem: String,
        acquiredVia: String,
        decoderId: String,
        sourceBundleId: String? = nil,
        deviceName: String? = nil
    ) {
        self.originSystem = originSystem
        self.acquiredVia = acquiredVia
        self.decoderId = decoderId
        self.sourceBundleId = sourceBundleId
        self.deviceName = deviceName
    }
}

/// The `POST /api/v1/health/events` create payload (contract `2.0`).
///
/// Encodable-only: the server is authoritative for reads. Nil optional
/// fields are omitted from JSON by the synthesized `encodeIfPresent`
/// behaviour; present arrays encode as `[]`, never `null`.
public struct HealthEventRequest: Encodable, Equatable, Sendable {
    public var contractVersion: String
    public var eventId: String
    public var kind: String
    public var timezone: String
    public var offsetSeconds: Int
    public var clientCreatedAt: String
    public var source: HealthSourceDTO
    public var extensions: [String: String]?
    public var measuredAtUtc: String?
    public var startUtc: String?
    public var endUtc: String?
    public var localDate: String?
    public var activityType: String?
    public var metrics: [HealthMetricDTO]?
    public var stages: [SleepStageDTO]?

    public init(
        contractVersion: String = HealthV2Registry.contractVersion,
        eventId: String,
        kind: String,
        timezone: String,
        offsetSeconds: Int,
        clientCreatedAt: String,
        source: HealthSourceDTO,
        extensions: [String: String]? = nil,
        measuredAtUtc: String? = nil,
        startUtc: String? = nil,
        endUtc: String? = nil,
        localDate: String? = nil,
        activityType: String? = nil,
        metrics: [HealthMetricDTO]? = nil,
        stages: [SleepStageDTO]? = nil
    ) {
        self.contractVersion = contractVersion
        self.eventId = eventId
        self.kind = kind
        self.timezone = timezone
        self.offsetSeconds = offsetSeconds
        self.clientCreatedAt = clientCreatedAt
        self.source = source
        self.extensions = extensions
        self.measuredAtUtc = measuredAtUtc
        self.startUtc = startUtc
        self.endUtc = endUtc
        self.localDate = localDate
        self.activityType = activityType
        self.metrics = metrics
        self.stages = stages
    }

    private enum CodingKeys: String, CodingKey {
        case contractVersion, eventId, kind, timezone, offsetSeconds, clientCreatedAt
        case source, extensions, measuredAtUtc, startUtc, endUtc
        case localDate, activityType, metrics, stages
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        contractVersion = try container.decode(String.self, forKey: .contractVersion)
        eventId = try container.decode(String.self, forKey: .eventId)
        kind = try container.decode(String.self, forKey: .kind)
        timezone = try container.decode(String.self, forKey: .timezone)
        offsetSeconds = try container.decode(Int.self, forKey: .offsetSeconds)
        clientCreatedAt = try container.decode(String.self, forKey: .clientCreatedAt)
        source = try container.decode(HealthSourceDTO.self, forKey: .source)
        extensions = try container.decodeIfPresent([String: String].self, forKey: .extensions)
        measuredAtUtc = try container.decodeIfPresent(String.self, forKey: .measuredAtUtc)
        startUtc = try container.decodeIfPresent(String.self, forKey: .startUtc)
        endUtc = try container.decodeIfPresent(String.self, forKey: .endUtc)
        localDate = try container.decodeIfPresent(String.self, forKey: .localDate)
        activityType = try container.decodeIfPresent(String.self, forKey: .activityType)
        metrics = try container.decodeIfPresent([HealthMetricDTO].self, forKey: .metrics)
        stages = try container.decodeIfPresent([SleepStageDTO].self, forKey: .stages)
    }
}

/// Idempotent-create acknowledgement: `201` → `replayed:false`,
/// replay of the same event id + fingerprint → `200` with `replayed:true`.
public struct HealthEventAck: Codable, Equatable, Sendable {
    public var eventId: String
    public var replayed: Bool

    public init(eventId: String, replayed: Bool) {
        self.eventId = eventId
        self.replayed = replayed
    }
}

/// Owner-scoped read DTO (`GET /api/v1/health/events`). `metrics` and
/// `stages` decode from missing, `null` or `[]` into empty arrays.
public struct HealthEventDTO: Codable, Equatable, Sendable {
    public var id: String
    public var contractVersion: String
    public var kind: String
    public var valueClass: String
    public var originSystem: String
    public var acquiredVia: String
    public var timezone: String
    public var offsetSeconds: Int
    public var measuredAtUtc: String?
    public var startAtUtc: String?
    public var endAtUtc: String?
    public var localDate: String?
    public var activityType: String?
    public var metrics: [HealthMetricDTO]
    public var stages: [SleepStageDTO]
    public var receivedAt: String

    public init(
        id: String,
        contractVersion: String,
        kind: String,
        valueClass: String,
        originSystem: String,
        acquiredVia: String,
        timezone: String,
        offsetSeconds: Int,
        measuredAtUtc: String? = nil,
        startAtUtc: String? = nil,
        endAtUtc: String? = nil,
        localDate: String? = nil,
        activityType: String? = nil,
        metrics: [HealthMetricDTO] = [],
        stages: [SleepStageDTO] = [],
        receivedAt: String
    ) {
        self.id = id
        self.contractVersion = contractVersion
        self.kind = kind
        self.valueClass = valueClass
        self.originSystem = originSystem
        self.acquiredVia = acquiredVia
        self.timezone = timezone
        self.offsetSeconds = offsetSeconds
        self.measuredAtUtc = measuredAtUtc
        self.startAtUtc = startAtUtc
        self.endAtUtc = endAtUtc
        self.localDate = localDate
        self.activityType = activityType
        self.metrics = metrics
        self.stages = stages
        self.receivedAt = receivedAt
    }

    private enum CodingKeys: String, CodingKey {
        case id, contractVersion, kind, valueClass, originSystem, acquiredVia
        case timezone, offsetSeconds, measuredAtUtc, startAtUtc, endAtUtc
        case localDate, activityType, metrics, stages, receivedAt
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        id = try container.decode(String.self, forKey: .id)
        contractVersion = try container.decode(String.self, forKey: .contractVersion)
        kind = try container.decode(String.self, forKey: .kind)
        valueClass = try container.decode(String.self, forKey: .valueClass)
        originSystem = try container.decode(String.self, forKey: .originSystem)
        acquiredVia = try container.decode(String.self, forKey: .acquiredVia)
        timezone = try container.decode(String.self, forKey: .timezone)
        offsetSeconds = try container.decode(Int.self, forKey: .offsetSeconds)
        measuredAtUtc = try container.decodeIfPresent(String.self, forKey: .measuredAtUtc)
        startAtUtc = try container.decodeIfPresent(String.self, forKey: .startAtUtc)
        endAtUtc = try container.decodeIfPresent(String.self, forKey: .endAtUtc)
        localDate = try container.decodeIfPresent(String.self, forKey: .localDate)
        activityType = try container.decodeIfPresent(String.self, forKey: .activityType)
        metrics = try container.decodeIfPresent([HealthMetricDTO].self, forKey: .metrics) ?? []
        stages = try container.decodeIfPresent([SleepStageDTO].self, forKey: .stages) ?? []
        receivedAt = try container.decode(String.self, forKey: .receivedAt)
    }
}

/// Cursor-paginated owner-scoped event list.
public struct HealthEventListResponse: Codable, Equatable, Sendable {
    public var events: [HealthEventDTO]
    public var nextCursor: String?

    public init(events: [HealthEventDTO] = [], nextCursor: String? = nil) {
        self.events = events
        self.nextCursor = nextCursor
    }

    private enum CodingKeys: String, CodingKey {
        case events, nextCursor
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        events = try container.decodeIfPresent([HealthEventDTO].self, forKey: .events) ?? []
        nextCursor = try container.decodeIfPresent(String.self, forKey: .nextCursor)
    }
}

// MARK: - Event identity (ADR 0035 §5)

/// Canonical and deterministic event identifiers.
///
/// HealthKit sample UUIDs that are canonical UUIDs are reused as-is
/// (lowercased); anything else derives a deterministic UUIDv5 over the
/// HealthKit identifier so retries and app restarts reuse the same event.
public enum HealthEventIdentity {
    public static let deterministicNamePrefix = "recuerdos.healthkit:"
    private static let contentEventNamePrefix = "recuerdos.healthkit.event:"

    /// Deterministic UUIDv5 over `recuerdos.healthkit:<identifier>` in the
    /// DNS namespace, always rendered lowercase.
    public static func deterministicEventId(healthKitIdentifier: String) -> String {
        UUIDv5.make(
            namespace: UUIDv5.dnsNamespace,
            name: deterministicNamePrefix + healthKitIdentifier
        ).uuidString.lowercased()
    }

    /// Canonical lowercase UUID for a HealthKit identifier.
    ///
    /// - Valid UUID string (any accepted case): returned in canonical
    ///   lowercase form.
    /// - Non-empty invalid string: deterministic UUIDv5 fallback.
    /// - nil/empty: no identifier exists to derive from, so a random
    ///   canonical UUID is generated (callers needing retry stability must
    ///   pass an identifier or an explicit event id).
    public static func canonicalEventId(uuidString: String?) -> String {
        guard let raw = uuidString?.trimmingCharacters(in: .whitespacesAndNewlines),
              !raw.isEmpty
        else {
            return UUID().uuidString.lowercased()
        }
        if let uuid = UUID(uuidString: raw) {
            return uuid.uuidString.lowercased()
        }
        return deterministicEventId(healthKitIdentifier: raw)
    }

    /// Deterministic UUIDv5 over a canonical content description. Used by
    /// builders when no explicit event id is supplied so rebuilding the
    /// same source data yields the same event (replay, not duplication).
    static func contentEventId(seed: String) -> String {
        UUIDv5.make(namespace: UUIDv5.dnsNamespace, name: contentEventNamePrefix + seed)
            .uuidString.lowercased()
    }
}

// MARK: - Build errors

public enum HealthBuildError: Error, Equatable, Sendable {
    case invalidValue(metricId: String, value: String)
    case missingMetricValue(metricId: String)
    case invalidMetric(metricId: String)
    case invalidUnit(metricId: String, expectedUnit: String, foundUnit: String?)
    case invalidPresenceStatus(metricId: String, presenceStatus: String)
    case duplicateMetric(metricId: String)
    case tooManyMetrics(count: Int)
    case missingSubject(subject: String)
    case invalidTimeRange(reason: String)
    case invalidStage(stage: String)
    case tooManyStages(count: Int)
    case sessionTooLong(seconds: Int)
    case invalidActivityType(activityType: String)
    case invalidTimezone(identifier: String)
    case invalidOffset(seconds: Int)
    case invalidDate(value: String)
    case invalidEventId(eventId: String)
    case invalidContractVersion(version: String)
    case invalidKind(kind: String)
    case invalidSource
    case invalidExtensions(reason: String)
    case missingField(kind: String, field: String)
    case forbiddenField(kind: String, field: String)
}

// MARK: - Shared value rules (builders and validator)

/// Non-negative decimal grammar `[0-9]+(\.[0-9]+)?` — no exponent, no
/// sign, no empty parts.
enum HealthDecimalGrammar {
    static func isValid(_ value: String) -> Bool {
        guard !value.isEmpty else { return false }
        var seenDot = false
        for scalar in value.unicodeScalars {
            if scalar.value == 0x2E { // "."
                if seenDot { return false }
                seenDot = true
            } else if scalar.value >= 0x30, scalar.value <= 0x39 { // 0-9
                continue
            } else {
                return false
            }
        }
        // Reject leading dot, trailing dot and empty integer part.
        guard let first = value.unicodeScalars.first else { return false }
        if first.value == 0x2E { return false }
        if value.hasSuffix(".") { return false }
        return true
    }

    static func fractionDigitCount(_ value: String) -> Int {
        guard let dot = value.firstIndex(of: ".") else { return 0 }
        return value.distance(from: value.index(after: dot), to: value.endIndex)
    }
}

enum HealthValueRules {
    /// Validates the decimal grammar, fractional-digit bound and registry
    /// scale, returning the scaled integer minor units. Weight carries the
    /// contract bound `0 < value <= 1000` kg.
    static func validatedScaledInteger(
        definition: HealthMetricDefinition,
        value: String
    ) throws -> Int64 {
        guard HealthDecimalGrammar.isValid(value) else {
            throw HealthBuildError.invalidValue(metricId: definition.metricId, value: value)
        }
        let fractionDigits = HealthDecimalGrammar.fractionDigitCount(value)
        if !definition.allowsFraction, fractionDigits > 0 {
            throw HealthBuildError.invalidValue(metricId: definition.metricId, value: value)
        }
        if fractionDigits > definition.maxFractionDigits {
            throw HealthBuildError.invalidValue(metricId: definition.metricId, value: value)
        }
        // `DecimalMath.scaledInteger` takes the FRACTIONAL-DIGIT count
        // (it pads the fraction to that width and multiplies by 10^n),
        // not the registry power-of-ten multiplier. Every registry entry
        // keeps `scale == 10^maxFractionDigits` (pinned by
        // testMetricDefinitions), so the scaled minor units match the
        // server's exact decimal→scaled-integer conversion (ADR 0035:
        // "82.34" kg → 82340).
        guard let scaled = DecimalMath.scaledInteger(
            fromDecimal: value,
            scale: definition.maxFractionDigits
        ) else {
            throw HealthBuildError.invalidValue(metricId: definition.metricId, value: value)
        }
        if definition.metricId == "weight" {
            guard scaled > 0, scaled <= HealthV2Registry.weightMaxScaled else {
                throw HealthBuildError.invalidValue(metricId: definition.metricId, value: value)
            }
        }
        return scaled
    }

    /// Strict UTC RFC3339 instant used in health payloads: parseable and
    /// expressed at UTC (`Z` or a zero `±00:00` offset).
    static func isUTCInstant(_ value: String) -> Bool {
        guard !value.isEmpty else { return false }
        let isZeroOffsetUTC = value.hasSuffix("Z")
            || value.hasSuffix("+00:00")
            || value.hasSuffix("-00:00")
        guard isZeroOffsetUTC else { return false }
        return RFC3339.parse(value) != nil
    }

    /// Strict `YYYY-MM-DD` calendar date (proleptic Gregorian leap rules).
    static func isValidCalendarDate(_ value: String) -> Bool {
        guard value.utf8.count == 10 else { return false }
        let scalars = Array(value.unicodeScalars)
        func digit(_ index: Int) -> UInt32? {
            let scalar = scalars[index]
            guard scalar.value >= 0x30, scalar.value <= 0x39 else { return nil }
            return scalar.value - 0x30
        }
        guard let d0 = digit(0), let d1 = digit(1), let d2 = digit(2), let d3 = digit(3),
              scalars[4].value == 0x2D,
              let d5 = digit(5), let d6 = digit(6),
              scalars[7].value == 0x2D,
              let d8 = digit(8), let d9 = digit(9)
        else { return false }
        let year = Int(d0) * 1000 + Int(d1) * 100 + Int(d2) * 10 + Int(d3)
        let month = Int(d5) * 10 + Int(d6)
        let day = Int(d8) * 10 + Int(d9)
        guard (1...12).contains(month) else { return false }
        guard day >= 1 else { return false }
        let daysInMonth: Int
        switch month {
        case 1, 3, 5, 7, 8, 10, 12: daysInMonth = 31
        case 4, 6, 9, 11: daysInMonth = 30
        default: // February
            let leap = (year % 4 == 0 && year % 100 != 0) || year % 400 == 0
            daysInMonth = leap ? 29 : 28
        }
        return day <= daysInMonth
    }
}

// MARK: - Pure builders (client-side fail-closed)

/// Pure functions that validate HealthKit-derived inputs and build
/// contract `2.0` payloads. Every produced request carries
/// `contractVersion "2.0"`, the HealthKit source constants and a canonical
/// lowercase event id (explicit or deterministic from event content).
public enum HealthEventBuilder {
    // MARK: Body mass

    /// `body_mass_observation` — exactly one `weight` metric (kg, scale
    /// 1000, `0 < value <= 1000`, at most 3 fractional digits).
    public static func bodyMass(
        weightKg: String,
        measuredAt: Date,
        timeZone: TimeZone,
        eventId: String? = nil,
        sourceBundleId: String? = nil,
        deviceName: String? = nil,
        clientCreatedAt: Date = Date()
    ) throws -> HealthEventRequest {
        let definition = try requiredMetric("weight", kind: HealthV2Registry.kindBodyMassObservation)
        _ = try HealthValueRules.validatedScaledInteger(definition: definition, value: weightKg)
        let metrics = [
            HealthMetricDTO(
                metricId: definition.metricId,
                presenceStatus: HealthV2Registry.presenceStatusReported,
                value: weightKg,
                unit: definition.unit
            ),
        ]
        var request = try envelope(
            kind: HealthV2Registry.kindBodyMassObservation,
            eventId: eventId,
            identitySeed: "\(HealthV2Registry.kindBodyMassObservation)|weight=\(weightKg)|\(RFC3339.formatUTC(measuredAt))|\(timeZone.identifier)",
            timeZone: timeZone,
            referenceInstant: measuredAt,
            sourceBundleId: sourceBundleId,
            deviceName: deviceName,
            clientCreatedAt: clientCreatedAt
        )
        request.measuredAtUtc = RFC3339.formatUTC(measuredAt)
        request.metrics = metrics
        return request
    }

    // MARK: Activity sample

    /// `activity_sample` — exactly one metric from steps/active_energy/
    /// distance over a `[start, end]` span (`end >= start`).
    public static func activitySample(
        metricId: String,
        value: String,
        start: Date,
        end: Date,
        timeZone: TimeZone,
        eventId: String? = nil,
        sourceBundleId: String? = nil,
        deviceName: String? = nil,
        clientCreatedAt: Date = Date()
    ) throws -> HealthEventRequest {
        let definition = try requiredMetric(metricId, kind: HealthV2Registry.kindActivitySample)
        _ = try HealthValueRules.validatedScaledInteger(definition: definition, value: value)
        guard end >= start else {
            throw HealthBuildError.invalidTimeRange(reason: "activity sample end before start")
        }
        var request = try envelope(
            kind: HealthV2Registry.kindActivitySample,
            eventId: eventId,
            identitySeed: "\(HealthV2Registry.kindActivitySample)|\(metricId)=\(value)|\(RFC3339.formatUTC(start))|\(RFC3339.formatUTC(end))|\(timeZone.identifier)",
            timeZone: timeZone,
            referenceInstant: start,
            sourceBundleId: sourceBundleId,
            deviceName: deviceName,
            clientCreatedAt: clientCreatedAt
        )
        request.startUtc = RFC3339.formatUTC(start)
        request.endUtc = RFC3339.formatUTC(end)
        request.metrics = [
            HealthMetricDTO(
                metricId: definition.metricId,
                presenceStatus: HealthV2Registry.presenceStatusReported,
                value: value,
                unit: definition.unit
            ),
        ]
        return request
    }

    // MARK: Activity daily aggregate

    /// `activity_daily_aggregate` — 1..3 unique metrics from
    /// steps/active_energy/distance for one strict `YYYY-MM-DD` local date.
    public static func activityDailyAggregate(
        localDate: String,
        start: Date,
        end: Date,
        metrics: [(metricId: String, value: String)],
        timeZone: TimeZone,
        eventId: String? = nil,
        sourceBundleId: String? = nil,
        deviceName: String? = nil,
        clientCreatedAt: Date = Date()
    ) throws -> HealthEventRequest {
        guard HealthValueRules.isValidCalendarDate(localDate) else {
            throw HealthBuildError.invalidDate(value: localDate)
        }
        guard !metrics.isEmpty else {
            throw HealthBuildError.missingSubject(subject: "activity_daily_aggregate metrics")
        }
        guard metrics.count <= HealthV2Registry.maxDailyAggregateMetrics else {
            throw HealthBuildError.tooManyMetrics(count: metrics.count)
        }
        guard end >= start else {
            throw HealthBuildError.invalidTimeRange(reason: "daily aggregate end before start")
        }
        let built = try buildUniqueMetrics(
            metrics,
            kind: HealthV2Registry.kindActivityDailyAggregate
        )
        var request = try envelope(
            kind: HealthV2Registry.kindActivityDailyAggregate,
            eventId: eventId,
            identitySeed: dailyAggregateSeed(
                localDate: localDate,
                start: start,
                end: end,
                metrics: built,
                timeZoneIdentifier: timeZone.identifier
            ),
            timeZone: timeZone,
            referenceInstant: start,
            sourceBundleId: sourceBundleId,
            deviceName: deviceName,
            clientCreatedAt: clientCreatedAt
        )
        request.localDate = localDate
        request.startUtc = RFC3339.formatUTC(start)
        request.endUtc = RFC3339.formatUTC(end)
        request.metrics = built
        return request
    }

    private static func dailyAggregateSeed(
        localDate: String,
        start: Date,
        end: Date,
        metrics: [HealthMetricDTO],
        timeZoneIdentifier: String
    ) -> String {
        let pairs = metrics
            .map { "\($0.metricId)=\($0.value ?? "")" }
            .joined(separator: ",")
        return "\(HealthV2Registry.kindActivityDailyAggregate)|\(localDate)|\(RFC3339.formatUTC(start))|\(RFC3339.formatUTC(end))|\(pairs)|\(timeZoneIdentifier)"
    }

    // MARK: Nutrition daily aggregate

    /// `nutrition_daily_aggregate` (ADR 0035 addendum) — 1..4 unique
    /// metrics from dietary_energy/dietary_carbohydrates/dietary_fat_total/
    /// dietary_protein for one strict `YYYY-MM-DD` local date. Values are
    /// pre-normalized day sums; the capture path passes an explicit
    /// day-only event id (frozen-at-first-capture), so the fallback seed
    /// below only matters for ad-hoc builds.
    public static func nutritionDailyAggregate(
        localDate: String,
        start: Date,
        end: Date,
        metrics: [(metricId: String, value: String)],
        timeZone: TimeZone,
        eventId: String? = nil,
        sourceBundleId: String? = nil,
        deviceName: String? = nil,
        clientCreatedAt: Date = Date()
    ) throws -> HealthEventRequest {
        guard HealthValueRules.isValidCalendarDate(localDate) else {
            throw HealthBuildError.invalidDate(value: localDate)
        }
        guard !metrics.isEmpty else {
            throw HealthBuildError.missingSubject(subject: "nutrition_daily_aggregate metrics")
        }
        guard metrics.count <= HealthV2Registry.maxNutritionDailyAggregateMetrics else {
            throw HealthBuildError.tooManyMetrics(count: metrics.count)
        }
        guard end >= start else {
            throw HealthBuildError.invalidTimeRange(reason: "nutrition daily aggregate end before start")
        }
        let built = try buildUniqueMetrics(
            metrics,
            kind: HealthV2Registry.kindNutritionDailyAggregate
        )
        var request = try envelope(
            kind: HealthV2Registry.kindNutritionDailyAggregate,
            eventId: eventId,
            identitySeed: nutritionDailyAggregateSeed(
                localDate: localDate,
                start: start,
                end: end,
                metrics: built,
                timeZoneIdentifier: timeZone.identifier
            ),
            timeZone: timeZone,
            referenceInstant: start,
            sourceBundleId: sourceBundleId,
            deviceName: deviceName,
            clientCreatedAt: clientCreatedAt
        )
        request.localDate = localDate
        request.startUtc = RFC3339.formatUTC(start)
        request.endUtc = RFC3339.formatUTC(end)
        request.metrics = built
        return request
    }

    private static func nutritionDailyAggregateSeed(
        localDate: String,
        start: Date,
        end: Date,
        metrics: [HealthMetricDTO],
        timeZoneIdentifier: String
    ) -> String {
        let pairs = metrics
            .map { "\($0.metricId)=\($0.value ?? "")" }
            .joined(separator: ",")
        return "\(HealthV2Registry.kindNutritionDailyAggregate)|\(localDate)|\(RFC3339.formatUTC(start))|\(RFC3339.formatUTC(end))|\(pairs)|\(timeZoneIdentifier)"
    }

    // MARK: Sleep session

    /// `sleep_session` — 1..256 stage spans from the closed stage set,
    /// sorted stably by start, non-overlapping (`next.start >= prev.end`),
    /// each `end > start`, inside the session span bounded by the first
    /// start and last end, total span <= 7 days. No metrics field.
    public static func sleepSession(
        stages: [(stage: String, start: Date, end: Date)],
        timeZone: TimeZone,
        eventId: String? = nil,
        sourceBundleId: String? = nil,
        deviceName: String? = nil,
        clientCreatedAt: Date = Date()
    ) throws -> HealthEventRequest {
        guard !stages.isEmpty else {
            throw HealthBuildError.missingSubject(subject: "sleep stages")
        }
        guard stages.count <= HealthV2Registry.maxSleepStages else {
            throw HealthBuildError.tooManyStages(count: stages.count)
        }
        for stage in stages {
            guard HealthV2Registry.sleepStageSet.contains(stage.stage) else {
                throw HealthBuildError.invalidStage(stage: stage.stage)
            }
            guard stage.end > stage.start else {
                throw HealthBuildError.invalidTimeRange(reason: "sleep stage end before start")
            }
        }
        // Stable sort by start (total order on (start, original index));
        // Swift's sorted(by:) is not guaranteed stable, so ties keep
        // input order via the enumerated offset.
        let sorted = stages.enumerated().sorted { lhs, rhs in
            if lhs.element.start != rhs.element.start {
                return lhs.element.start < rhs.element.start
            }
            return lhs.offset < rhs.offset
        }.map(\.element)
        try validateSortedNonOverlappingStages(sorted)
        guard let sessionStart = sorted.first?.start, let sessionEnd = sorted.last?.end else {
            throw HealthBuildError.missingSubject(subject: "sleep stages")
        }
        let spanSeconds = sessionEnd.timeIntervalSince(sessionStart)
        guard spanSeconds <= Double(HealthV2Registry.maxSleepSessionSeconds) else {
            throw HealthBuildError.sessionTooLong(seconds: Int(spanSeconds))
        }
        let stageDTOs = sorted.map {
            SleepStageDTO(
                stage: $0.stage,
                startUtc: RFC3339.formatUTC($0.start),
                endUtc: RFC3339.formatUTC($0.end)
            )
        }
        var request = try envelope(
            kind: HealthV2Registry.kindSleepSession,
            eventId: eventId,
            identitySeed: sleepSeed(stages: sorted, timeZoneIdentifier: timeZone.identifier),
            timeZone: timeZone,
            referenceInstant: sessionStart,
            sourceBundleId: sourceBundleId,
            deviceName: deviceName,
            clientCreatedAt: clientCreatedAt
        )
        request.startUtc = RFC3339.formatUTC(sessionStart)
        request.endUtc = RFC3339.formatUTC(sessionEnd)
        request.stages = stageDTOs
        return request
    }

    private static func sleepSeed(
        stages: [(stage: String, start: Date, end: Date)],
        timeZoneIdentifier: String
    ) -> String {
        let spans = stages
            .map { "\($0.stage):\(RFC3339.formatUTC($0.start)),\(RFC3339.formatUTC($0.end))" }
            .joined(separator: ";")
        return "\(HealthV2Registry.kindSleepSession)|\(spans)|\(timeZoneIdentifier)"
    }

    /// Validates non-overlap of start-sorted stages: each stage ends
    /// strictly after it starts and the next stage starts no earlier than
    /// the previous stage ends. All stages then lie inside the session
    /// bounds `[first.start, last.end]` by construction.
    static func validateSortedNonOverlappingStages(
        _ stages: [(stage: String, start: Date, end: Date)]
    ) throws {
        guard let first = stages.first else {
            throw HealthBuildError.missingSubject(subject: "sleep stages")
        }
        guard first.end > first.start else {
            throw HealthBuildError.invalidTimeRange(reason: "sleep stage end before start")
        }
        var previousEnd = first.end
        for stage in stages.dropFirst() {
            guard stage.start >= previousEnd else {
                throw HealthBuildError.invalidTimeRange(reason: "overlapping sleep stages")
            }
            guard stage.end > stage.start else {
                throw HealthBuildError.invalidTimeRange(reason: "sleep stage end before start")
            }
            previousEnd = stage.end
        }
    }

    // MARK: Workout

    /// `workout` — closed `activityType` token, `[start, end]` span
    /// (`end >= start`) and 0..3 unique metrics from
    /// active_energy/distance/workout_duration. The duration metric is
    /// validated as a non-negative integer but is not forced to equal the
    /// span (HealthKit-computed durations may differ).
    public static func workout(
        activityType: String,
        start: Date,
        end: Date,
        metrics: [(metricId: String, value: String)] = [],
        timeZone: TimeZone,
        eventId: String? = nil,
        sourceBundleId: String? = nil,
        deviceName: String? = nil,
        clientCreatedAt: Date = Date()
    ) throws -> HealthEventRequest {
        guard HealthV2Registry.workoutActivityTypeSet.contains(activityType) else {
            throw HealthBuildError.invalidActivityType(activityType: activityType)
        }
        guard metrics.count <= HealthV2Registry.maxWorkoutMetrics else {
            throw HealthBuildError.tooManyMetrics(count: metrics.count)
        }
        guard end >= start else {
            throw HealthBuildError.invalidTimeRange(reason: "workout end before start")
        }
        let built = try buildUniqueMetrics(metrics, kind: HealthV2Registry.kindWorkout)
        var request = try envelope(
            kind: HealthV2Registry.kindWorkout,
            eventId: eventId,
            identitySeed: workoutSeed(
                activityType: activityType,
                start: start,
                end: end,
                metrics: built,
                timeZoneIdentifier: timeZone.identifier
            ),
            timeZone: timeZone,
            referenceInstant: start,
            sourceBundleId: sourceBundleId,
            deviceName: deviceName,
            clientCreatedAt: clientCreatedAt
        )
        request.activityType = activityType
        request.startUtc = RFC3339.formatUTC(start)
        request.endUtc = RFC3339.formatUTC(end)
        if !built.isEmpty {
            request.metrics = built
        }
        return request
    }

    private static func workoutSeed(
        activityType: String,
        start: Date,
        end: Date,
        metrics: [HealthMetricDTO],
        timeZoneIdentifier: String
    ) -> String {
        let pairs = metrics
            .map { "\($0.metricId)=\($0.value ?? "")" }
            .joined(separator: ",")
        return "\(HealthV2Registry.kindWorkout)|\(activityType)|\(RFC3339.formatUTC(start))|\(RFC3339.formatUTC(end))|\(pairs)|\(timeZoneIdentifier)"
    }

    // MARK: Shared envelope

    private static func requiredMetric(
        _ metricId: String,
        kind: String
    ) throws -> HealthMetricDefinition {
        guard let definition = HealthV2Registry.metric(metricId, allowedIn: kind) else {
            throw HealthBuildError.invalidMetric(metricId: metricId)
        }
        return definition
    }

    /// Validates uniqueness and per-kind admission, preserving input order.
    static func buildUniqueMetrics(
        _ metrics: [(metricId: String, value: String)],
        kind: String
    ) throws -> [HealthMetricDTO] {
        var seen = Set<String>()
        var built: [HealthMetricDTO] = []
        built.reserveCapacity(metrics.count)
        for entry in metrics {
            guard seen.insert(entry.metricId).inserted else {
                throw HealthBuildError.duplicateMetric(metricId: entry.metricId)
            }
            let definition = try requiredMetric(entry.metricId, kind: kind)
            _ = try HealthValueRules.validatedScaledInteger(
                definition: definition,
                value: entry.value
            )
            built.append(
                HealthMetricDTO(
                    metricId: definition.metricId,
                    presenceStatus: HealthV2Registry.presenceStatusReported,
                    value: entry.value,
                    unit: definition.unit
                )
            )
        }
        return built
    }

    /// Builds the invariant envelope: contract version, canonical event
    /// id, timezone/offset validation, source constants and the RFC3339
    /// UTC `clientCreatedAt`.
    private static func envelope(
        kind: String,
        eventId: String?,
        identitySeed: String,
        timeZone: TimeZone,
        referenceInstant: Date,
        sourceBundleId: String?,
        deviceName: String?,
        clientCreatedAt: Date
    ) throws -> HealthEventRequest {
        let timezoneIdentifier = timeZone.identifier
        guard !timezoneIdentifier.isEmpty,
              TimeZone(identifier: timezoneIdentifier) != nil
        else {
            throw HealthBuildError.invalidTimezone(identifier: timezoneIdentifier)
        }
        let offsetSeconds = timeZone.secondsFromGMT(for: referenceInstant)
        guard HealthV2Registry.offsetRange.contains(offsetSeconds) else {
            throw HealthBuildError.invalidOffset(seconds: offsetSeconds)
        }
        let resolvedEventId: String
        if let provided = eventId {
            let trimmed = provided.trimmingCharacters(in: .whitespacesAndNewlines)
            guard let uuid = UUID(uuidString: trimmed) else {
                throw HealthBuildError.invalidEventId(eventId: provided)
            }
            resolvedEventId = uuid.uuidString.lowercased()
        } else {
            resolvedEventId = HealthEventIdentity.contentEventId(seed: identitySeed)
        }
        return HealthEventRequest(
            contractVersion: HealthV2Registry.contractVersion,
            eventId: resolvedEventId,
            kind: kind,
            timezone: timezoneIdentifier,
            offsetSeconds: offsetSeconds,
            clientCreatedAt: RFC3339.formatUTC(clientCreatedAt),
            source: HealthSourceDTO(
                originSystem: HealthV2Registry.originSystem,
                acquiredVia: HealthV2Registry.acquiredVia,
                decoderId: HealthV2Registry.decoderId,
                sourceBundleId: sourceBundleId,
                deviceName: deviceName
            )
        )
    }
}

// MARK: - Deterministic payload encoding and fingerprints

public enum HealthPayloadEncoder {
    /// Domain separator for the server fingerprint (ADR 0035 §1).
    public static let serverFingerprintPrefix = "health.event.create/1\n"

    /// Deterministic canonical JSON bytes of a request (sorted keys).
    public static func encode(_ request: HealthEventRequest) throws -> Data {
        do {
            return try JSONCoding.encoder(sortedKeys: true).encode(request)
        } catch {
            throw ClientError.encoding
        }
    }

    /// SHA-256 hex over the exact payload bytes (local queue identity).
    public static func localFingerprint(of payloadData: Data) -> String {
        SHA256.hexDigest(of: payloadData)
    }

    /// Client-side mirror of the server fingerprint: SHA-256 hex over
    /// `health.event.create/1\n` + canonical JSON of the payload with
    /// `clientCreatedAt` removed (the server excludes it as an untrusted
    /// hint).
    ///
    /// Limitation: the canonical form here is compact, key-sorted JSON
    /// with Go-compatible string escaping (no HTML escaping of `<`, `>`,
    /// `&`). The server algorithm is authoritative; this mirror exists for
    /// client-side stability checks and conflict detection, and byte
    /// equality with a future server golden value must be confirmed
    /// against the first real client payload (ADR 0035 trade-offs).
    public static func serverFingerprint(of event: HealthEventRequest) throws -> String {
        let encoded = try encode(event)
        guard let object = try JSONSerialization.jsonObject(with: encoded) as? [String: Any]
        else {
            throw ClientError.invalidState("health payload is not a JSON object")
        }
        var canonicalObject = object
        canonicalObject.removeValue(forKey: "clientCreatedAt")
        var combined = Data(serverFingerprintPrefix.utf8)
        combined.append(canonicalJSONData(canonicalObject))
        return SHA256.hexDigest(of: combined)
    }

    // MARK: Canonical JSON writer

    private static func canonicalJSONData(_ value: Any) -> Data {
        var output = Data()
        appendCanonicalJSON(value, to: &output)
        return output
    }

    private static func appendCanonicalJSON(_ value: Any, to output: inout Data) {
        if value is NSNull {
            output.append(contentsOf: Array("null".utf8))
        } else if let boolValue = value as? Bool {
            output.append(contentsOf: Array((boolValue ? "true" : "false").utf8))
        } else if let stringValue = value as? String {
            appendCanonicalJSONString(stringValue, to: &output)
        } else if let dictionary = value as? [String: Any] {
            output.append(0x7B) // {
            for (index, key) in dictionary.keys.sorted().enumerated() {
                if index > 0 { output.append(0x2C) } // ,
                appendCanonicalJSONString(key, to: &output)
                output.append(0x3A) // :
                appendCanonicalJSON(dictionary[key] as Any, to: &output)
            }
            output.append(0x7D) // }
        } else if let array = value as? [Any] {
            output.append(0x5B) // [
            for (index, element) in array.enumerated() {
                if index > 0 { output.append(0x2C) } // ,
                appendCanonicalJSON(element, to: &output)
            }
            output.append(0x5D) // ]
        } else if let number = value as? NSNumber {
            appendCanonicalJSONNumber(number, to: &output)
        } else {
            output.append(contentsOf: Array("null".utf8))
        }
    }

    private static func appendCanonicalJSONNumber(_ number: NSNumber, to output: inout Data) {
        // JSONSerialization reports booleans with objCType "c"; health
        // payloads carry integer offsets only, but render doubles safely.
        let type = String(cString: number.objCType)
        if type == "c" || type == "B" {
            output.append(contentsOf: Array((number.boolValue ? "true" : "false").utf8))
            return
        }
        if type == "d" || type == "f" {
            let doubleValue = number.doubleValue
            if doubleValue == doubleValue.rounded(),
               abs(doubleValue) < 9.2e18,
               let intValue = Int64(exactly: doubleValue.rounded()) {
                output.append(contentsOf: Array(String(intValue).utf8))
            } else {
                output.append(contentsOf: Array(String(doubleValue).utf8))
            }
            return
        }
        output.append(contentsOf: Array(String(number.int64Value).utf8))
    }

    /// Minimal JSON string escaping matching Go `encoding/json` with
    /// `SetEscapeHTML(false)`: quote/backslash/control characters only.
    private static func appendCanonicalJSONString(_ string: String, to output: inout Data) {
        output.append(0x22) // "
        for scalar in string.unicodeScalars {
            switch scalar.value {
            case 0x22: // "
                output.append(contentsOf: Array("\\\"".utf8))
            case 0x5C: // \
                output.append(contentsOf: Array("\\\\".utf8))
            case 0x08:
                output.append(contentsOf: Array("\\u0008".utf8))
            case 0x09:
                output.append(contentsOf: Array("\\t".utf8))
            case 0x0A:
                output.append(contentsOf: Array("\\n".utf8))
            case 0x0C:
                output.append(contentsOf: Array("\\u000C".utf8))
            case 0x0D:
                output.append(contentsOf: Array("\\r".utf8))
            case 0x00...0x1F:
                let hex = Array("0123456789abcdef".utf8)
                let high = hex[Int(scalar.value >> 4)]
                let low = hex[Int(scalar.value & 0x0F)]
                output.append(contentsOf: Array("\\u00".utf8))
                output.append(high)
                output.append(low)
            default:
                output.append(contentsOf: Array(String(scalar).utf8))
            }
        }
        output.append(0x22) // "
    }
}

// MARK: - Client mirror validator

/// Client-side mirror of the server contract checks (ADR 0035 §1–§2):
/// envelope, per-kind field completeness, metric/stage rules, timezone,
/// offset range and extension bounds. The Go API remains authoritative;
/// this validator exists so the client fails closed before enqueueing.
public enum HealthEventValidator {
    public static func validate(_ event: HealthEventRequest) throws {
        try validateEnvelope(event)
        switch event.kind {
        case HealthV2Registry.kindBodyMassObservation:
            try validateBodyMass(event)
        case HealthV2Registry.kindActivitySample:
            try validateActivitySample(event)
        case HealthV2Registry.kindActivityDailyAggregate:
            try validateActivityDailyAggregate(event)
        case HealthV2Registry.kindSleepSession:
            try validateSleepSession(event)
        case HealthV2Registry.kindWorkout:
            try validateWorkout(event)
        case HealthV2Registry.kindNutritionDailyAggregate:
            try validateNutritionDailyAggregate(event)
        default:
            throw HealthBuildError.invalidKind(kind: event.kind)
        }
    }

    // MARK: Envelope

    private static func validateEnvelope(_ event: HealthEventRequest) throws {
        guard event.contractVersion == HealthV2Registry.contractVersion else {
            throw HealthBuildError.invalidContractVersion(version: event.contractVersion)
        }
        guard let uuid = UUID(uuidString: event.eventId),
              uuid.uuidString.lowercased() == event.eventId
        else {
            throw HealthBuildError.invalidEventId(eventId: event.eventId)
        }
        guard HealthV2Registry.eventKinds.contains(event.kind) else {
            throw HealthBuildError.invalidKind(kind: event.kind)
        }
        guard !event.timezone.isEmpty, TimeZone(identifier: event.timezone) != nil else {
            throw HealthBuildError.invalidTimezone(identifier: event.timezone)
        }
        guard HealthV2Registry.offsetRange.contains(event.offsetSeconds) else {
            throw HealthBuildError.invalidOffset(seconds: event.offsetSeconds)
        }
        guard HealthValueRules.isUTCInstant(event.clientCreatedAt) else {
            throw HealthBuildError.invalidDate(value: event.clientCreatedAt)
        }
        guard event.source.originSystem == HealthV2Registry.originSystem,
              event.source.acquiredVia == HealthV2Registry.acquiredVia,
              event.source.decoderId == HealthV2Registry.decoderId
        else {
            throw HealthBuildError.invalidSource
        }
        if let sourceBundleId = event.source.sourceBundleId,
           sourceBundleId.count > HealthV2Registry.maxSourceMetadataLength {
            throw HealthBuildError.invalidSource
        }
        if let deviceName = event.source.deviceName,
           deviceName.count > HealthV2Registry.maxSourceMetadataLength {
            throw HealthBuildError.invalidSource
        }
        try validateExtensions(event.extensions)
    }

    private static func validateExtensions(_ extensions: [String: String]?) throws {
        guard let extensions else { return }
        guard extensions.count <= HealthV2Registry.maxExtensionEntries else {
            throw HealthBuildError.invalidExtensions(
                reason: "more than \(HealthV2Registry.maxExtensionEntries) entries"
            )
        }
        for (key, value) in extensions {
            guard HealthV2Registry.extensionKeyRange.contains(key.count) else {
                throw HealthBuildError.invalidExtensions(reason: "extension key length out of bounds")
            }
            guard !key.hasPrefix("_") else {
                throw HealthBuildError.invalidExtensions(reason: "reserved extension key prefix")
            }
            guard !key.contains("__proto__") else {
                throw HealthBuildError.invalidExtensions(reason: "reserved extension key")
            }
            guard value.count <= HealthV2Registry.maxExtensionValueLength else {
                throw HealthBuildError.invalidExtensions(reason: "extension value too long")
            }
        }
    }

    // MARK: Per-kind

    private static func requireDate(_ value: String?, kind: String, field: String) throws -> Date {
        guard let value else {
            throw HealthBuildError.missingField(kind: kind, field: field)
        }
        guard HealthValueRules.isUTCInstant(value), let date = RFC3339.parse(value) else {
            throw HealthBuildError.invalidDate(value: value)
        }
        return date
    }

    private static func requireAbsent(_ value: String?, kind: String, field: String) throws {
        guard value == nil else {
            throw HealthBuildError.forbiddenField(kind: kind, field: field)
        }
    }

    private static func requireStartEnd(
        _ event: HealthEventRequest,
        kind: String
    ) throws -> (Date, Date) {
        let start = try requireDate(event.startUtc, kind: kind, field: "startUtc")
        let end = try requireDate(event.endUtc, kind: kind, field: "endUtc")
        guard end >= start else {
            throw HealthBuildError.invalidTimeRange(reason: "\(kind) end before start")
        }
        return (start, end)
    }

    private static func validateBodyMass(_ event: HealthEventRequest) throws {
        _ = try requireDate(event.measuredAtUtc, kind: event.kind, field: "measuredAtUtc")
        try requireAbsent(event.startUtc, kind: event.kind, field: "startUtc")
        try requireAbsent(event.endUtc, kind: event.kind, field: "endUtc")
        try requireAbsent(event.localDate, kind: event.kind, field: "localDate")
        try requireAbsent(event.activityType, kind: event.kind, field: "activityType")
        guard event.stages == nil else {
            throw HealthBuildError.forbiddenField(kind: event.kind, field: "stages")
        }
        guard let metrics = event.metrics, metrics.count == 1 else {
            throw HealthBuildError.invalidMetric(metricId: "<body mass requires exactly one metric>")
        }
        try validateMetrics(metrics, kind: event.kind)
    }

    private static func validateActivitySample(_ event: HealthEventRequest) throws {
        _ = try requireStartEnd(event, kind: event.kind)
        try requireAbsent(event.measuredAtUtc, kind: event.kind, field: "measuredAtUtc")
        try requireAbsent(event.localDate, kind: event.kind, field: "localDate")
        try requireAbsent(event.activityType, kind: event.kind, field: "activityType")
        guard event.stages == nil else {
            throw HealthBuildError.forbiddenField(kind: event.kind, field: "stages")
        }
        guard let metrics = event.metrics, metrics.count == 1 else {
            throw HealthBuildError.invalidMetric(
                metricId: "<activity_sample requires exactly one metric>"
            )
        }
        try validateMetrics(metrics, kind: event.kind)
    }

    private static func validateActivityDailyAggregate(_ event: HealthEventRequest) throws {
        _ = try requireStartEnd(event, kind: event.kind)
        guard let localDate = event.localDate else {
            throw HealthBuildError.missingField(kind: event.kind, field: "localDate")
        }
        guard HealthValueRules.isValidCalendarDate(localDate) else {
            throw HealthBuildError.invalidDate(value: localDate)
        }
        try requireAbsent(event.measuredAtUtc, kind: event.kind, field: "measuredAtUtc")
        try requireAbsent(event.activityType, kind: event.kind, field: "activityType")
        guard event.stages == nil else {
            throw HealthBuildError.forbiddenField(kind: event.kind, field: "stages")
        }
        guard let metrics = event.metrics,
              (1...HealthV2Registry.maxDailyAggregateMetrics).contains(metrics.count)
        else {
            throw HealthBuildError.tooManyMetrics(count: event.metrics?.count ?? 0)
        }
        try validateMetrics(metrics, kind: event.kind)
    }

    /// Nutrition daily aggregate (ADR 0035 addendum): mirrors the
    /// activity daily aggregate gating (start/end required, localDate
    /// required, measuredAtUtc/activityType/stages rejected) with a
    /// 1..4 closed-metric-set cap.
    private static func validateNutritionDailyAggregate(_ event: HealthEventRequest) throws {
        _ = try requireStartEnd(event, kind: event.kind)
        guard let localDate = event.localDate else {
            throw HealthBuildError.missingField(kind: event.kind, field: "localDate")
        }
        guard HealthValueRules.isValidCalendarDate(localDate) else {
            throw HealthBuildError.invalidDate(value: localDate)
        }
        try requireAbsent(event.measuredAtUtc, kind: event.kind, field: "measuredAtUtc")
        try requireAbsent(event.activityType, kind: event.kind, field: "activityType")
        guard event.stages == nil else {
            throw HealthBuildError.forbiddenField(kind: event.kind, field: "stages")
        }
        guard let metrics = event.metrics,
              (1...HealthV2Registry.maxNutritionDailyAggregateMetrics).contains(metrics.count)
        else {
            throw HealthBuildError.tooManyMetrics(count: event.metrics?.count ?? 0)
        }
        try validateMetrics(metrics, kind: event.kind)
    }

    private static func validateSleepSession(_ event: HealthEventRequest) throws {
        let (sessionStart, sessionEnd) = try requireStartEnd(event, kind: event.kind)
        try requireAbsent(event.measuredAtUtc, kind: event.kind, field: "measuredAtUtc")
        try requireAbsent(event.localDate, kind: event.kind, field: "localDate")
        try requireAbsent(event.activityType, kind: event.kind, field: "activityType")
        guard event.metrics == nil else {
            throw HealthBuildError.forbiddenField(kind: event.kind, field: "metrics")
        }
        guard let stages = event.stages, !stages.isEmpty else {
            throw HealthBuildError.missingSubject(subject: "sleep stages")
        }
        guard stages.count <= HealthV2Registry.maxSleepStages else {
            throw HealthBuildError.tooManyStages(count: stages.count)
        }
        var previousStart: Date?
        var previousEnd: Date?
        for stage in stages {
            guard HealthV2Registry.sleepStageSet.contains(stage.stage) else {
                throw HealthBuildError.invalidStage(stage: stage.stage)
            }
            guard let start = parseStageDate(stage.startUtc, stage: stage.stage),
                  let end = parseStageDate(stage.endUtc, stage: stage.stage)
            else {
                throw HealthBuildError.invalidDate(value: stage.startUtc)
            }
            guard end > start else {
                throw HealthBuildError.invalidTimeRange(reason: "sleep stage end before start")
            }
            if let previousStart, start < previousStart {
                throw HealthBuildError.invalidTimeRange(reason: "sleep stages not sorted by start")
            }
            if let previousEnd, start < previousEnd {
                throw HealthBuildError.invalidTimeRange(reason: "overlapping sleep stages")
            }
            guard start >= sessionStart, end <= sessionEnd else {
                throw HealthBuildError.invalidTimeRange(reason: "sleep stage outside session bounds")
            }
            previousStart = start
            previousEnd = end
        }
        let spanSeconds = sessionEnd.timeIntervalSince(sessionStart)
        guard spanSeconds <= Double(HealthV2Registry.maxSleepSessionSeconds) else {
            throw HealthBuildError.sessionTooLong(seconds: Int(spanSeconds))
        }
    }

    private static func parseStageDate(_ value: String, stage: String) -> Date? {
        guard HealthValueRules.isUTCInstant(value) else { return nil }
        return RFC3339.parse(value)
    }

    private static func validateWorkout(_ event: HealthEventRequest) throws {
        _ = try requireStartEnd(event, kind: event.kind)
        guard let activityType = event.activityType else {
            throw HealthBuildError.missingField(kind: event.kind, field: "activityType")
        }
        guard HealthV2Registry.workoutActivityTypeSet.contains(activityType) else {
            throw HealthBuildError.invalidActivityType(activityType: activityType)
        }
        try requireAbsent(event.measuredAtUtc, kind: event.kind, field: "measuredAtUtc")
        try requireAbsent(event.localDate, kind: event.kind, field: "localDate")
        guard event.stages == nil else {
            throw HealthBuildError.forbiddenField(kind: event.kind, field: "stages")
        }
        // The server admits workouts with zero metrics (range 0…3);
        // the builder omits the field for the zero case, so nil is
        // treated as empty rather than rejected.
        let metrics = event.metrics ?? []
        guard metrics.count <= HealthV2Registry.maxWorkoutMetrics else {
            throw HealthBuildError.tooManyMetrics(count: metrics.count)
        }
        try validateMetrics(metrics, kind: event.kind)
    }

    // MARK: Metrics

    private static func validateMetrics(
        _ metrics: [HealthMetricDTO],
        kind: String
    ) throws {
        let allowed = HealthV2Registry.allowedMetrics(for: kind)
        var seen = Set<String>()
        for metric in metrics {
            guard let definition = HealthV2Registry.metric(metric.metricId),
                  !definition.reserved,
                  allowed.contains(metric.metricId)
            else {
                throw HealthBuildError.invalidMetric(metricId: metric.metricId)
            }
            guard seen.insert(metric.metricId).inserted else {
                throw HealthBuildError.duplicateMetric(metricId: metric.metricId)
            }
            guard HealthV2Registry.presenceStatuses.contains(metric.presenceStatus) else {
                throw HealthBuildError.invalidPresenceStatus(
                    metricId: metric.metricId,
                    presenceStatus: metric.presenceStatus
                )
            }
            if metric.presenceStatus == HealthV2Registry.presenceStatusReported {
                guard let value = metric.value else {
                    throw HealthBuildError.missingMetricValue(metricId: metric.metricId)
                }
                guard let unit = metric.unit, unit == definition.unit else {
                    throw HealthBuildError.invalidUnit(
                        metricId: metric.metricId,
                        expectedUnit: definition.unit,
                        foundUnit: metric.unit
                    )
                }
                _ = try HealthValueRules.validatedScaledInteger(
                    definition: definition,
                    value: value
                )
            } else {
                // Client payloads only carry reported metrics; the strict
                // mirror rejects valued non-reported metrics.
                guard metric.value == nil else {
                    throw HealthBuildError.invalidPresenceStatus(
                        metricId: metric.metricId,
                        presenceStatus: metric.presenceStatus
                    )
                }
            }
        }
    }
}
