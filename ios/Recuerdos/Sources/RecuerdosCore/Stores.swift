import Foundation
#if canImport(Darwin)
import Darwin
#elseif canImport(Glibc)
import Glibc
#endif

// MARK: - Errors and load results

public enum LocalStoreError: Error, Equatable, Sendable {
    case corrupted(byteCount: Int, quarantinedPath: String?)
    case corruptedBackup(byteCount: Int)
    case unsupportedVersion(found: Int, supported: Int)
    case backupMissing
    case blockedByUnreadablePrimary
    case verificationFailed(stage: String)
    case ioFailed(stage: String, code: Int32)
    case encodingFailed
}

public enum LocalStoreLoad<Payload: Equatable & Sendable>: Equatable, Sendable {
    case notFound
    case loaded(Payload)
}

// MARK: - Hardened versioned JSON envelope store

private struct StoreEnvelope<Payload: Codable & Equatable & Sendable>: Codable {
    var schemaVersion: Int
    var payload: Payload
}

private struct EnvelopeProbe: Decodable {
    var schemaVersion: Int
}

/// Corruption-safe, versioned whole-file JSON store with atomic
/// verify-before-commit writes and a rolling backup (ADR 0034 D3).
///
/// - Missing file returns `.notFound` (writable empty history).
/// - Corrupt/truncated/unsupported files throw and are never silently
///   treated as empty; `save` refuses to overwrite an unreadable primary.
/// - Writes encode once, write a sibling temp file, re-read/verify the
///   temp, refresh the rolling backup, atomically rename over the
///   primary and re-verify it (rolling back on failure).
/// - `quarantinePrimary()` copies the unreadable primary aside byte-for-
///   byte before removing it; `restoreFromBackup()` validates the backup
///   and atomically restores it without discarding the corrupt bytes.
public final class HardenedJSONStore<Payload: Codable & Equatable & Sendable>: @unchecked Sendable {
    public let directory: URL
    public let name: String
    public let schemaVersion: Int
    private let migrate: (@Sendable (Int, Data) throws -> Payload)?
    private let lock = NSRecursiveLock()

    public init(
        directory: URL,
        name: String,
        schemaVersion: Int = 1,
        migrate: (@Sendable (Int, Data) throws -> Payload)? = nil
    ) {
        self.directory = directory
        self.name = name
        self.schemaVersion = schemaVersion
        self.migrate = migrate
    }

    public var primaryURL: URL {
        directory.appendingPathComponent("\(name).json")
    }

    public var backupURL: URL {
        directory.appendingPathComponent("\(name).json.bak")
    }

    // MARK: Load

    public func load() throws -> LocalStoreLoad<Payload> {
        lock.lock(); defer { lock.unlock() }
        guard FileManager.default.fileExists(atPath: primaryURL.path) else {
            return .notFound
        }
        let data: Data
        do {
            data = try Data(contentsOf: primaryURL)
        } catch {
            throw LocalStoreError.ioFailed(stage: "readPrimary", code: (error as NSError).code.asInt32)
        }
        do {
            return .loaded(try decode(data: data))
        } catch let error as LocalStoreError {
            throw error
        } catch {
            throw LocalStoreError.corrupted(byteCount: data.count, quarantinedPath: nil)
        }
    }

    /// Non-throwing convenience used by UI state; corruption is reported
    /// distinctly from absence.
    public func loadOrReport() -> LocalStoreLoad<Payload>? {
        do {
            return try load()
        } catch {
            return nil
        }
    }

    // MARK: Save

    public func save(_ payload: Payload) throws {
        lock.lock(); defer { lock.unlock() }

        try ensureDirectory()

        // Refuse to overwrite a corrupt or unsupported primary: recovery
        // is an explicit user/owner action, never a silent overwrite.
        var previousValidBytes: Data?
        if FileManager.default.fileExists(atPath: primaryURL.path) {
            let existing: Data
            do {
                existing = try Data(contentsOf: primaryURL)
            } catch {
                throw LocalStoreError.ioFailed(stage: "readPrimary", code: (error as NSError).code.asInt32)
            }
            do {
                _ = try decode(data: existing)
                previousValidBytes = existing
            } catch {
                throw LocalStoreError.blockedByUnreadablePrimary
            }
        }

        let encoded: Data
        do {
            let envelope = StoreEnvelope(schemaVersion: schemaVersion, payload: payload)
            let encoder = JSONCoding.encoder(sortedKeys: true)
            encoded = try encoder.encode(envelope)
        } catch {
            throw LocalStoreError.encodingFailed
        }

        let tempURL = directory.appendingPathComponent("\(name).tmp-\(UUID().uuidString)")
        do {
            try encoded.write(to: tempURL, options: [])
            try applyFileProtection(to: tempURL)
        } catch {
            try? FileManager.default.removeItem(at: tempURL)
            throw LocalStoreError.ioFailed(stage: "writeTemporary", code: (error as NSError).code.asInt32)
        }

        // Verify temp before touching primary/backup.
        do {
            let verifyData = try Data(contentsOf: tempURL)
            let decoded = try decode(data: verifyData)
            guard decoded == payload else {
                throw LocalStoreError.verificationFailed(stage: "verifyTemporary")
            }
        } catch let error as LocalStoreError {
            try? FileManager.default.removeItem(at: tempURL)
            throw error
        } catch {
            try? FileManager.default.removeItem(at: tempURL)
            throw LocalStoreError.verificationFailed(stage: "verifyTemporary")
        }

        // Rolling backup of the previous valid primary.
        if let previousValidBytes {
            do {
                try previousValidBytes.write(to: backupURL, options: [])
                try applyFileProtection(to: backupURL)
            } catch {
                try? FileManager.default.removeItem(at: tempURL)
                throw LocalStoreError.ioFailed(stage: "backupPrimary", code: (error as NSError).code.asInt32)
            }
        }

        // Atomic replace(2) over the primary.
        if rename(tempURL.path, primaryURL.path) != 0 {
            let code = errno
            try? FileManager.default.removeItem(at: tempURL)
            throw LocalStoreError.ioFailed(stage: "replacePrimary", code: Int32(code))
        }
        try? applyFileProtection(to: primaryURL)

        // Verify committed primary; roll back from temp/backup on failure.
        do {
            let committed = try Data(contentsOf: primaryURL)
            let decoded = try decode(data: committed)
            guard decoded == payload else {
                throw LocalStoreError.verificationFailed(stage: "verifyCommitted")
            }
        } catch {
            if let previousValidBytes {
                let rollbackTemp = directory.appendingPathComponent("\(name).rollback-\(UUID().uuidString)")
                if (try? previousValidBytes.write(to: rollbackTemp, options: [])) != nil {
                    _ = rename(rollbackTemp.path, primaryURL.path)
                }
            } else {
                try? FileManager.default.removeItem(at: primaryURL)
            }
            throw LocalStoreError.verificationFailed(stage: "verifyCommitted")
        }
    }

    // MARK: Recovery

    /// Byte-copies an unreadable primary into a quarantine sibling and
    /// removes it so a fresh store can be written. Returns the quarantine
    /// path. Refuses to quarantine a valid primary.
    @discardableResult
    public func quarantinePrimary() throws -> String {
        lock.lock(); defer { lock.unlock() }
        guard FileManager.default.fileExists(atPath: primaryURL.path) else {
            throw LocalStoreError.ioFailed(stage: "quarantineMissing", code: 0)
        }
        let data: Data
        do {
            data = try Data(contentsOf: primaryURL)
        } catch {
            throw LocalStoreError.ioFailed(stage: "readPrimary", code: (error as NSError).code.asInt32)
        }
        // Refuse to quarantine a valid primary.
        if (try? decode(data: data)) != nil {
            throw LocalStoreError.verificationFailed(stage: "quarantineValidPrimary")
        }
        try ensureDirectory()
        let stamp = Int(Date().timeIntervalSince1970)
        var candidate = directory.appendingPathComponent("\(name).json.quarantine-\(stamp)")
        var suffix = 2
        while FileManager.default.fileExists(atPath: candidate.path) {
            candidate = directory.appendingPathComponent("\(name).json.quarantine-\(stamp)-\(suffix)")
            suffix += 1
        }
        do {
            try data.write(to: candidate, options: [])
            try applyFileProtection(to: candidate)
            try FileManager.default.removeItem(at: primaryURL)
        } catch {
            throw LocalStoreError.ioFailed(stage: "quarantinePrimary", code: (error as NSError).code.asInt32)
        }
        return candidate.path
    }

    /// Validates the rolling backup and atomically restores it over the
    /// primary. Does not delete an existing corrupt primary: callers that
    /// need to preserve it should call `quarantinePrimary()` first.
    public func restoreFromBackup() throws -> Payload {
        lock.lock(); defer { lock.unlock() }
        guard FileManager.default.fileExists(atPath: backupURL.path) else {
            throw LocalStoreError.backupMissing
        }
        let backupData: Data
        do {
            backupData = try Data(contentsOf: backupURL)
        } catch {
            throw LocalStoreError.ioFailed(stage: "readBackup", code: (error as NSError).code.asInt32)
        }
        let payload: Payload
        do {
            payload = try decode(data: backupData)
        } catch {
            throw LocalStoreError.corruptedBackup(byteCount: backupData.count)
        }

        // Preserve an unreadable primary as quarantine before replacing it.
        if FileManager.default.fileExists(atPath: primaryURL.path) {
            let primaryData = try? Data(contentsOf: primaryURL)
            if let primaryData, (try? decode(data: primaryData)) == nil {
                try? ensureDirectory()
                let stamp = Int(Date().timeIntervalSince1970)
                let quarantined = directory.appendingPathComponent(
                    "\(name).json.quarantine-\(stamp)-restore"
                )
                try? primaryData.write(to: quarantined, options: [])
            }
        }

        try ensureDirectory()
        let tempURL = directory.appendingPathComponent("\(name).restore-\(UUID().uuidString)")
        do {
            try backupData.write(to: tempURL, options: [])
            try applyFileProtection(to: tempURL)
        } catch {
            try? FileManager.default.removeItem(at: tempURL)
            throw LocalStoreError.ioFailed(stage: "writeTemporary", code: (error as NSError).code.asInt32)
        }
        if rename(tempURL.path, primaryURL.path) != 0 {
            let code = errno
            try? FileManager.default.removeItem(at: tempURL)
            throw LocalStoreError.ioFailed(stage: "replacePrimary", code: Int32(code))
        }
        try? applyFileProtection(to: primaryURL)
        return payload
    }

    // MARK: Internal helpers

    private func decode(data: Data) throws -> Payload {
        // Fast path: decode the full envelope in ONE parse. Every load of a
        // healthy, version-matching envelope previously parsed the whole
        // file twice (schema probe + envelope); on multi-megabyte stores
        // that doubling is the difference between smooth and laggy. Any
        // version mismatch or decode failure falls through to the original
        // probe path, preserving corruption/version/migration semantics
        // exactly.
        if let envelope = try? JSONDecoder().decode(StoreEnvelope<Payload>.self, from: data) {
            if envelope.schemaVersion == schemaVersion {
                return envelope.payload
            }
            if envelope.schemaVersion > schemaVersion {
                throw LocalStoreError.unsupportedVersion(
                    found: envelope.schemaVersion, supported: schemaVersion)
            }
            // Older envelope that still decodes as the current Payload:
            // route through the versioned migration path below.
        }
        let probe: EnvelopeProbe
        do {
            probe = try JSONDecoder().decode(EnvelopeProbe.self, from: data)
        } catch {
            throw LocalStoreError.corrupted(byteCount: data.count, quarantinedPath: nil)
        }
        if probe.schemaVersion == schemaVersion {
            do {
                return try JSONDecoder().decode(StoreEnvelope<Payload>.self, from: data).payload
            } catch {
                throw LocalStoreError.corrupted(byteCount: data.count, quarantinedPath: nil)
            }
        }
        if probe.schemaVersion > schemaVersion {
            throw LocalStoreError.unsupportedVersion(found: probe.schemaVersion, supported: schemaVersion)
        }
        if let migrate {
            do {
                return try migrate(probe.schemaVersion, data)
            } catch {
                throw LocalStoreError.unsupportedVersion(found: probe.schemaVersion, supported: schemaVersion)
            }
        }
        throw LocalStoreError.unsupportedVersion(found: probe.schemaVersion, supported: schemaVersion)
    }

    private func ensureDirectory() throws {
        do {
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        } catch {
            throw LocalStoreError.ioFailed(stage: "createDirectory", code: (error as NSError).code.asInt32)
        }
    }

    private func applyFileProtection(to url: URL) throws {
        #if os(iOS)
        try FileManager.default.setAttributes(
            [.protectionKey: FileProtectionType.complete],
            ofItemAtPath: url.path
        )
        #else
        _ = url
        #endif
    }
}

private extension Int {
    var asInt32: Int32 {
        if self > Int(Int32.max) { return Int32.max }
        if self < Int(Int32.min) { return Int32.min }
        return Int32(self)
    }
}

// MARK: - Per-principal layout

/// Principal-scoped directory layout derived exclusively from the
/// server-established user/household ids (never a caller-supplied name).
public struct LocalStoreLayout: Sendable {
    public let root: URL

    public init(root: URL) {
        self.root = root
    }

    public func principalDirectory(for session: StoredSession) -> URL {
        root
            .appendingPathComponent("principals", isDirectory: true)
            .appendingPathComponent(session.storeNamespace, isDirectory: true)
    }

    public func principalDirectory(for principal: Principal) -> URL {
        let namespace = StoredSession(
            token: "",
            expiresAt: "",
            user: UserDTO(id: principal.userId, loginName: principal.loginName),
            household: HouseholdDTO(id: principal.householdId, name: principal.householdName, role: principal.role)
        ).storeNamespace
        return root
            .appendingPathComponent("principals", isDirectory: true)
            .appendingPathComponent(namespace, isDirectory: true)
    }
}

// MARK: - Store payloads

public struct WorkingSetMetadata: Codable, Equatable, Sendable {
    public var lastSuccessfulRefreshAt: String?
    public var schemaVersion: Int

    public init(lastSuccessfulRefreshAt: String? = nil, schemaVersion: Int = 1) {
        self.lastSuccessfulRefreshAt = lastSuccessfulRefreshAt
        self.schemaVersion = schemaVersion
    }
}

public struct StoredFinanceWorkingSet: Codable, Equatable, Sendable {
    public var principalUserId: String
    public var principalHouseholdId: String
    public var metadata: WorkingSetMetadata
    public var workingSet: FinanceWorkingSet

    public init(
        principalUserId: String,
        principalHouseholdId: String,
        metadata: WorkingSetMetadata,
        workingSet: FinanceWorkingSet
    ) {
        self.principalUserId = principalUserId
        self.principalHouseholdId = principalHouseholdId
        self.metadata = metadata
        self.workingSet = workingSet
    }
}

/// Local health sample captured from HealthKit (local-first; upload state
/// is tracked separately in the health outbox).
public struct LocalHealthRecord: Codable, Equatable, Identifiable, Sendable {
    public var id: String
    public var kind: String
    public var startAtUtc: String
    public var endAtUtc: String?
    public var localDate: String?
    public var timezone: String
    public var offsetSeconds: Int
    public var label: String
    public var metrics: [HealthMetricDTO]
    public var activityType: String?
    public var stages: [SleepStageDTO]
    public var sourceBundleId: String?
    public var capturedAt: String
    /// Exact v2 payload built once at capture time, so pairing or a
    /// retry never re-mints an event ID or changes bytes.
    public var eventJSON: String?

    public init(
        id: String, kind: String, startAtUtc: String, endAtUtc: String? = nil,
        localDate: String? = nil, timezone: String, offsetSeconds: Int, label: String,
        metrics: [HealthMetricDTO], activityType: String? = nil,
        stages: [SleepStageDTO] = [], sourceBundleId: String? = nil,
        capturedAt: String, eventJSON: String? = nil
    ) {
        self.id = id; self.kind = kind; self.startAtUtc = startAtUtc
        self.endAtUtc = endAtUtc; self.localDate = localDate
        self.timezone = timezone; self.offsetSeconds = offsetSeconds
        self.label = label; self.metrics = metrics
        self.activityType = activityType; self.stages = stages
        self.sourceBundleId = sourceBundleId; self.capturedAt = capturedAt
        self.eventJSON = eventJSON
    }
}

public struct StoredHealthArchive: Codable, Equatable, Sendable {
    public var principalUserId: String
    public var principalHouseholdId: String
    public var metadata: WorkingSetMetadata
    public var records: [LocalHealthRecord]
    public var anchors: [String: Data]

    public init(
        principalUserId: String,
        principalHouseholdId: String,
        metadata: WorkingSetMetadata = WorkingSetMetadata(),
        records: [LocalHealthRecord] = [],
        anchors: [String: Data] = [:]
    ) {
        self.principalUserId = principalUserId
        self.principalHouseholdId = principalHouseholdId
        self.metadata = metadata
        self.records = records
        self.anchors = anchors
    }
}
