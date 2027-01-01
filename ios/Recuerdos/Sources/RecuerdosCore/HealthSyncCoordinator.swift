import Foundation

// MARK: - Device transport seam

/// HTTP result returned by the health device gateway. Network failures are
/// thrown as `TransportFailure`; any HTTP status is returned verbatim so the
/// coordinator can apply its strict classification.
public struct HealthDeviceHTTPResponse: Equatable, Sendable {
    public var statusCode: Int
    public var headers: [String: String]
    public var body: Data

    public init(statusCode: Int, headers: [String: String] = [:], body: Data = Data()) {
        self.statusCode = statusCode
        self.headers = headers
        self.body = body
    }

    public func header(_ name: String) -> String? {
        let lowered = name.lowercased()
        for (key, value) in headers where key.lowercased() == lowered {
            return value
        }
        return nil
    }
}

/// Seam over the health ingest auth routes:
/// `POST /api/v1/health/pairing-tokens/exchange` (no session credential)
/// and `POST /api/v1/health/events` with `Authorization: Bearer …`.
/// Per ADR 0036 §1 the upload bearer is either the write-only `hdev_`
/// device credential (legacy path) or the first-party session token;
/// implementations must not validate the token shape.
/// Redirects must never be followed by implementations.
public protocol HealthDeviceGateway: Sendable {
    func exchangePairing(
        baseURL: URL,
        pairingToken: String,
        deviceSlot: String
    ) async throws -> HealthDeviceHTTPResponse

    func uploadEvent(
        baseURL: URL,
        credential: String,
        eventId: String,
        payload: Data
    ) async throws -> HealthDeviceHTTPResponse
}

// MARK: - Coordinator states and reports

public enum HealthSyncPhase: Equatable, Sendable {
    case idle
    case syncing
    case synchronized
    case localOnly
    case awaitingPairing
    case pairingMismatch(String)
    case parked(Int)
    case failed(String)
}

public struct HealthPendingSummary: Equatable, Sendable {
    public var pendingCount: Int
    public var retryCount: Int
    public var pausedAuthCount: Int
    public var parkedCount: Int
    public var deliveredCount: Int
    public var discardedCount: Int

    public var totalActive: Int {
        pendingCount + retryCount + pausedAuthCount + parkedCount
    }

    public init(
        pendingCount: Int = 0,
        retryCount: Int = 0,
        pausedAuthCount: Int = 0,
        parkedCount: Int = 0,
        deliveredCount: Int = 0,
        discardedCount: Int = 0
    ) {
        self.pendingCount = pendingCount
        self.retryCount = retryCount
        self.pausedAuthCount = pausedAuthCount
        self.parkedCount = parkedCount
        self.deliveredCount = deliveredCount
        self.discardedCount = discardedCount
    }

    /// Derives the summary from already-decoded outbox entries so callers
    /// holding the envelope in memory never pay for a second full load
    /// (real-device perf: each decode is a multi-megabyte parse).
    public init(entries: [HealthOutboxEntry]) {
        self.init()
        for entry in entries {
            switch entry.state {
            case .pending: pendingCount += 1
            case .retryScheduled: retryCount += 1
            case .pausedAuth: pausedAuthCount += 1
            case .parked: parkedCount += 1
            case .delivered: deliveredCount += 1
            case .discarded: discardedCount += 1
            }
        }
    }
}

public struct HealthIngestReport: Equatable, Sendable {
    public var addedRecords: Int = 0
    public var skippedExisting: Int = 0
    public var queuedEvents: Int = 0
    public var parkedCollisions: Int = 0
    public var queuedWithoutPairing: Int = 0

    public init() {}
}

public struct HealthUploadReport: Equatable, Sendable {
    public var deliveredIds: [String] = []
    public var retriedIds: [String] = []
    public var parkedIds: [String] = []
    public var pausedAuthEventId: String?
    public var stoppedReason: String?
    public var attemptedCount: Int = 0

    public init() {}
}

public enum HealthSyncError: Error, Equatable, Sendable {
    case scopeMismatch
    case invalidPairingCode
    case invalidPairingResponse
    case pairingRejected
    case rateLimited(retryAfterSeconds: Int?)
    case storage(String)
    case transport(TransportFailure)
}

public struct HealthPairingExchange: Equatable, Sendable {
    public var credential: String
    public var ownerScope: String

    public init(credential: String, ownerScope: String) {
        self.credential = credential
        self.ownerScope = ownerScope
    }
}

// MARK: - Coordinator

/// Owns local-first health archive persistence, per-principal pairing
/// binding verification, archive → outbox reconciliation and single-flight
/// ordered upload to the health v2 route (ADR 0034 D6, ADR 0035).
/// Per ADR 0036 §1 the first-party session bearer is the primary upload
/// auth: entries captured while a valid session exists carry the
/// synthetic session scope and upload with the session token; legacy
/// device-scoped entries keep uploading under their validated `hdev_`
/// credential. Local archive writes commit before any queue/network work;
/// uploads never mutate local records.
public actor HealthSyncCoordinator {
    public let apiClient: APIClient
    public let layout: LocalStoreLayout
    public let vault: HealthDeviceCredentialVault
    public let gateway: HealthDeviceGateway
    private let now: @Sendable () -> Date
    private let backoffBaseSeconds: Int
    private let backoffMaxSeconds: Int
    private var uploading = false

    public init(
        apiClient: APIClient,
        layout: LocalStoreLayout,
        vault: HealthDeviceCredentialVault,
        gateway: HealthDeviceGateway,
        now: @escaping @Sendable () -> Date = { Date() },
        backoffBaseSeconds: Int = 2,
        backoffMaxSeconds: Int = 300
    ) {
        self.apiClient = apiClient
        self.layout = layout
        self.vault = vault
        self.gateway = gateway
        self.now = now
        self.backoffBaseSeconds = max(1, backoffBaseSeconds)
        self.backoffMaxSeconds = max(backoffBaseSeconds, backoffMaxSeconds)
    }

    // MARK: Stores

    private func archiveStore(principal: Principal) -> HardenedJSONStore<StoredHealthArchive> {
        HardenedJSONStore(
            directory: layout.principalDirectory(for: principal),
            name: "health-archive",
            schemaVersion: 1
        )
    }

    private func outbox(principal: Principal) -> HealthOutboxStore {
        HealthOutboxStore(layout: layout, principal: principal)
    }

    private func pairingStore(principal: Principal) -> HealthPairingStore {
        HealthPairingStore(layout: layout, principal: principal)
    }

    // MARK: Session auth (ADR 0036 §1)

    /// Current first-party session bearer for `principal`, or nil when
    /// absent, expired, or belonging to a different principal. Read at use
    /// time so token rotation is picked up. The principal match makes
    /// cross-principal delivery structurally impossible even if app-level
    /// state ever drifts: a session only ever authorizes uploads for the
    /// principal it was established for.
    private func currentSessionToken(for principal: Principal) async -> String? {
        let box = await apiClient.credentialBox()
        guard let session = box.session,
              !session.token.isEmpty,
              !session.isExpired(now: now()),
              session.principal.userId == principal.userId,
              session.principal.householdId == principal.householdId
        else { return nil }
        return session.token
    }

    // MARK: Archive

    public func loadArchive(principal: Principal) throws -> StoredHealthArchive? {
        switch try archiveStore(principal: principal).load() {
        case .notFound:
            return nil
        case .loaded(let archive):
            guard archive.principalUserId == principal.userId,
                  archive.principalHouseholdId == principal.householdId
            else { throw HealthSyncError.scopeMismatch }
            return archive
        }
    }

    public func loadOrCreateArchive(principal: Principal) throws -> StoredHealthArchive {
        if let archive = try loadArchive(principal: principal) { return archive }
        return StoredHealthArchive(
            principalUserId: principal.userId,
            principalHouseholdId: principal.householdId
        )
    }

    public func saveArchive(principal: Principal, archive: StoredHealthArchive) throws {
        guard archive.principalUserId == principal.userId,
              archive.principalHouseholdId == principal.householdId
        else { throw HealthSyncError.scopeMismatch }
        do {
            try archiveStore(principal: principal).save(archive)
        } catch {
            throw HealthSyncError.storage("archive_save_failed")
        }
    }

    /// Persists newly collected local records and anchors atomically.
    /// Existing records (by event id) are never rewritten, so the exact
    /// `eventJSON` built at capture time stays stable across retries and
    /// restarts. After the local commit, records missing from the outbox
    /// are reconciled in: under the synthetic session scope when a valid
    /// first-party session exists (ADR 0036 §1), otherwise under the
    /// currently paired owner scope (if any).
    @discardableResult
    public func ingest(
        principal: Principal,
        records: [LocalHealthRecord],
        anchors: [String: Data] = [:]
    ) async throws -> HealthIngestReport {
        var report = HealthIngestReport()
        var archive = try loadOrCreateArchive(principal: principal)
        var knownIds = Set(archive.records.map(\.id))

        for record in records {
            guard !record.id.isEmpty else { continue }
            if knownIds.contains(record.id) {
                report.skippedExisting += 1
                continue
            }
            knownIds.insert(record.id)
            archive.records.append(record)
            report.addedRecords += 1
        }
        for (key, value) in anchors {
            archive.anchors[key] = value
        }
        if report.addedRecords > 0 || !anchors.isEmpty {
            archive.records.sort { lhs, rhs in
                if lhs.startAtUtc != rhs.startAtUtc { return lhs.startAtUtc > rhs.startAtUtc }
                return lhs.id < rhs.id
            }
            archive.metadata.lastSuccessfulRefreshAt = RFC3339.formatUTC(now())
            try saveArchive(principal: principal, archive: archive)
        }

        let queued = try await reconcileLocked(principal: principal, archive: archive)
        report.queuedEvents = queued.queued
        report.parkedCollisions = queued.parked
        report.queuedWithoutPairing = queued.unpaired
        return report
    }

    /// Re-queues any archived record with an immutable payload that is
    /// missing from the outbox (e.g. crash between archive commit and
    /// enqueue). Terminal receipts are never resurrected.
    @discardableResult
    public func reconcile(principal: Principal) async throws -> HealthIngestReport {
        let archive = try loadOrCreateArchive(principal: principal)
        var report = HealthIngestReport()
        let queued = try await reconcileLocked(principal: principal, archive: archive)
        report.queuedEvents = queued.queued
        report.parkedCollisions = queued.parked
        report.queuedWithoutPairing = queued.unpaired
        return report
    }

    private func reconcileLocked(
        principal: Principal,
        archive: StoredHealthArchive
    ) async throws -> (queued: Int, parked: Int, unpaired: Int) {
        let pendingRecords = archive.records.filter { record in
            guard let json = record.eventJSON, !json.isEmpty else { return false }
            return true
        }
        guard !pendingRecords.isEmpty else { return (0, 0, 0) }

        // ADR 0036 §1: with a valid first-party session, records missing
        // from the outbox are enqueued under the synthetic session scope
        // and delivered with the session bearer. Without a session, the
        // legacy device pairing is the only queue path (unchanged
        // semantics).
        let ownerScope: String
        if await currentSessionToken(for: principal) != nil {
            ownerScope = HealthOutboxEntry.sessionAuthOwnerScope
        } else {
            let validation = try pairingStore(principal: principal).validate(
                vault: vault,
                currentServerBaseURL: apiClient.baseURL.absoluteString
            )
            guard case .paired(let binding) = validation else {
                // Local capture never requires a pairing. Records keep their
                // immutable payload and will queue once an auth path exists.
                return (0, 0, pendingRecords.count)
            }
            ownerScope = binding.ownerScope
        }

        let store = outbox(principal: principal)
        let nowMs = currentMs()
        // Captured attribution is immutable: records already present in the
        // outbox (queued, parked, paused or terminal) are never re-scoped
        // by a later auth-mode change — re-enqueueing them under a
        // different scope would park entries captured under the other auth
        // mode. Only records missing from the outbox are enqueued.
        let existingIDs = Set(((try? store.entries()) ?? []).map(\.eventId))
        var items: [(eventId: String, ownerScope: String, payloadData: Data)] = []
        items.reserveCapacity(pendingRecords.count)
        for record in pendingRecords {
            guard let json = record.eventJSON, let data = json.data(using: .utf8) else { continue }
            guard !existingIDs.contains(record.id) else { continue }
            items.append((eventId: record.id, ownerScope: ownerScope, payloadData: data))
        }
        // One in-memory pass + one durable commit for the whole batch
        // (HealthOutboxStore.enqueueBatch): the per-entry semantics —
        // owner-scope stamping, fingerprint computation, collision parking,
        // receipt skips — are applied by the store before the commit, and
        // the counts are reported only after the save succeeded
        // (queue-before-send, OFFLINE_AND_SYNC §14). A batch failure leaves
        // the previous envelope untouched; the archive is the source of
        // truth and the next reconcile retries.
        do {
            let result = try store.enqueueBatch(items, nowMs: nowMs)
            return (result.queued, result.parked, 0)
        } catch {
            throw HealthSyncError.storage("outbox_enqueue_failed")
        }
    }

    // MARK: Pairing

    public func pairingValidation(principal: Principal) throws -> HealthPairingValidation {
        try pairingStore(principal: principal).validate(
            vault: vault,
            currentServerBaseURL: apiClient.baseURL.absoluteString
        )
    }

    /// Exchanges a single-use pairing code for a write-only device
    /// credential, binds it to this principal + server origin, resumes
    /// auth-paused uploads for the same owner scope and reconciles the
    /// local archive into the outbox. Pairing another owner scope leaves
    /// old queued events parked (never delivered across principals).
    @discardableResult
    public func pairDevice(
        principal: Principal,
        code: String,
        deviceName: String?
    ) async throws -> HealthPairingBinding {
        let trimmed = code.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { throw HealthSyncError.invalidPairingCode }
        // Mint a fresh opaque UUID slot per pairing exchange: the slot is a
        // non-secret installation label, and the server rejects reusing a
        // slot actively bound to another owner in the same household.
        let deviceSlot = UUID().uuidString.lowercased()
        let response: HealthDeviceHTTPResponse
        do {
            response = try await gateway.exchangePairing(
                baseURL: apiClient.baseURL,
                pairingToken: trimmed,
                deviceSlot: deviceSlot
            )
        } catch let failure as TransportFailure {
            throw HealthSyncError.transport(failure)
        } catch {
            throw HealthSyncError.transport(.other)
        }

        switch response.statusCode {
        case 201, 200:
            break
        case 429:
            throw HealthSyncError.rateLimited(retryAfterSeconds: Self.retryAfterSeconds(response.header("retry-after")))
        case 400, 401, 403, 404, 409, 422:
            throw HealthSyncError.pairingRejected
        default:
            throw HealthSyncError.invalidPairingResponse
        }

        struct ExchangeBody: Decodable {
            var credential: String?
            var ownerScope: String?
        }
        guard let body = try? JSONCoding.decoder().decode(ExchangeBody.self, from: response.body),
              let credential = body.credential, credential.hasPrefix("hdev_"),
              credential.count > 8,
              let ownerScope = body.ownerScope, ownerScope.hasPrefix("hscope_"),
              ownerScope.count > 8
        else { throw HealthSyncError.invalidPairingResponse }

        let nowDate = now()
        let server = apiClient.baseURL.absoluteString
        let stored = StoredHealthDeviceCredential(
            credential: credential,
            ownerScope: ownerScope,
            serverBaseURL: server,
            deviceSlot: deviceSlot,
            savedAt: RFC3339.formatUTC(nowDate)
        )
        do {
            // Credential first, binding second: a crash between the two
            // leaves no binding, so uploads fail closed until re-pairing.
            try vault.saveCredential(stored)
        } catch {
            throw HealthSyncError.storage("credential_store_failed")
        }
        let binding = HealthPairingBinding(
            principalUserId: principal.userId,
            principalHouseholdId: principal.householdId,
            serverBaseURL: server,
            ownerScope: ownerScope,
            credentialFingerprint: SHA256.hexDigest(of: Data(credential.utf8)),
            deviceSlot: deviceSlot,
            deviceName: deviceName?.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty == false
                ? deviceName!.trimmingCharacters(in: .whitespacesAndNewlines)
                : "iPhone",
            pairedAt: RFC3339.formatUTC(nowDate)
        )
        do {
            try pairingStore(principal: principal).save(binding)
        } catch {
            try? vault.clearCredential()
            throw HealthSyncError.storage("pairing_binding_failed")
        }
        let store = outbox(principal: principal)
        _ = try? store.resumePausedAfterPairing(ownerScope: ownerScope)
        _ = try? await reconcile(principal: principal)
        return binding
    }

    /// Forgets the local pairing binding and device credential. Queued
    /// events stay bound to their captured owner scope so re-pairing the
    /// same owner can resume them; another owner's pairing parks them.
    public func unpair(principal: Principal) throws {
        do {
            try pairingStore(principal: principal).clear()
        } catch {
            throw HealthSyncError.storage("pairing_clear_failed")
        }
        try? vault.clearCredential()
    }

    // MARK: Upload

    /// Single-flight, creation-ordered upload of pending health events.
    /// ADR 0036 §1: the first-party session bearer is the primary auth —
    /// session-attributed entries upload with the current session token,
    /// and legacy device-scoped entries upload under their validated
    /// `hdev_` credential when one exists. Ordering is guaranteed within
    /// each auth class; across classes, session entries are attempted
    /// first. Returns a truthful report of what the server acknowledged
    /// (never marks local records uploaded without an authoritative
    /// success response).
    @discardableResult
    public func uploadPending(principal: Principal) async -> HealthUploadReport {
        var report = HealthUploadReport()
        if uploading {
            report.stoppedReason = "already_running"
            return report
        }
        uploading = true
        defer { uploading = false }

        // Resolve both auth modes. Device-validation problems never block
        // session uploads; they are only reported when no session is
        // available to cover the queue.
        let sessionToken = await currentSessionToken(for: principal)
        var deviceAuth: (ownerScope: String, credential: String)?
        var deviceBlockedReason: String?
        do {
            let validation = try pairingStore(principal: principal).validate(
                vault: vault,
                currentServerBaseURL: apiClient.baseURL.absoluteString
            )
            switch validation {
            case .paired(let binding):
                if let loaded = try vault.loadCredential(),
                   loaded.credential.hasPrefix("hdev_"),
                   loaded.ownerScope == binding.ownerScope,
                   loaded.deviceSlot == binding.deviceSlot,
                   SHA256.hexDigest(of: Data(loaded.credential.utf8)) == binding.credentialFingerprint {
                    deviceAuth = (binding.ownerScope, loaded.credential)
                } else {
                    deviceBlockedReason = "pairing_mismatch"
                }
            case .unpaired:
                break
            case .credentialMissing:
                deviceBlockedReason = "pairing_required"
            case .credentialMismatch(_, let reason):
                deviceBlockedReason = "pairing_mismatch:\(reason)"
            case .serverMismatch:
                deviceBlockedReason = "server_mismatch"
            }
        } catch {
            deviceBlockedReason = "storage_unavailable"
        }

        if sessionToken == nil && deviceAuth == nil {
            report.stoppedReason = deviceBlockedReason ?? "sign_in_required"
            return report
        }

        // Close the archive→outbox crash window before draining. Any
        // failure to reconcile only affects newly found records; existing
        // queued entries can still be attempted.
        _ = try? await reconcile(principal: principal)

        let store = outbox(principal: principal)
        let serverBaseURL = apiClient.baseURL

        // One selection pass per run instead of a full envelope read per
        // entry: the deliverable prefix of each auth class, oldest first,
        // copied under the store lock. Session-attributed entries go first;
        // then legacy device-scoped entries under the validated credential.
        // A backing-off head blocks its own auth class only; the other class
        // can still drain. A device head captured under a foreign owner
        // scope is reported (not parked) so the fail-closed park happens
        // only if the drain actually reaches the device class — exactly
        // when the per-entry loop would have called `nextReady` and parked
        // it.
        let snapshot: HealthOutboxDrainSnapshot
        do {
            snapshot = try store.deliverableSnapshot(
                nowMs: currentMs(),
                hasSessionAuth: sessionToken != nil,
                currentDeviceOwnerScope: deviceAuth?.ownerScope
            )
        } catch {
            report.stoppedReason = "storage_unavailable"
            return report
        }

        // Checkpointed marks: per-entry attempt/disposition marks stay in
        // memory and are committed in batches — every
        // `defaultDrainCheckpointInterval` state-changing entries and once
        // more at every loop exit (the `defer` below covers break/return;
        // this method never throws). A crash therefore loses at most that
        // many marks; the affected entries stay queued and are re-attempted,
        // and the server's event-id + fingerprint idempotency (`200
        // replayed` on an identical-body replay) makes the duplicate attempt
        // harmless. See `HealthOutboxStore.drainCheckpointAfterEntry` for
        // the full crash-safety argument and the flagged retry-count
        // governance note.
        store.beginDrain(checkpointInterval: HealthOutboxStore.defaultDrainCheckpointInterval)
        defer { try? store.drainFinish() }

        var sessionCursor = 0
        var deviceCursor = 0
        while true {
            if Task.isCancelled {
                report.stoppedReason = "cancelled"
                break
            }
            let nowDate = now()
            let nowMs = Int64(nowDate.timeIntervalSince1970 * 1000)
            var entry: HealthOutboxEntry?
            var bearer: String?
            if sessionCursor < snapshot.sessionEntries.count {
                entry = snapshot.sessionEntries[sessionCursor]
                sessionCursor += 1
                bearer = sessionToken
            } else if let deviceAuth, deviceCursor < snapshot.deviceEntries.count {
                entry = snapshot.deviceEntries[deviceCursor]
                deviceCursor += 1
                bearer = deviceAuth.credential
            } else if deviceAuth != nil, let mismatchHead = snapshot.deviceScopeMismatchHead {
                // Fail-closed park of a device head captured under another
                // owner's scope. Silent, exactly like the old `nextReady`
                // park: no report fields, and only once the drain reached
                // the device class.
                store.drainMarkParked(
                    eventId: mismatchHead.eventId,
                    category: HealthOutboxCategory.ownerScopeMismatch
                )
                break
            }
            guard let entry, let bearer else { break }
            guard let payloadJSON = entry.payloadJSON, let payload = payloadJSON.data(using: .utf8)
            else {
                store.drainMarkParked(eventId: entry.eventId, category: HealthOutboxCategory.contractMismatch)
                report.parkedIds.append(entry.eventId)
                report.stoppedReason = "contract_mismatch"
                break
            }
            // Re-check the payload has not been altered since capture.
            if let expected = entry.payloadFingerprint,
               SHA256.hexDigest(of: payload) != expected {
                store.drainMarkParked(eventId: entry.eventId, category: HealthOutboxCategory.contractMismatch)
                report.parkedIds.append(entry.eventId)
                report.stoppedReason = "contract_mismatch"
                break
            }
            // Buffered mark: committed by the next checkpoint or by the
            // run's exit flush (see the crash-safety note above).
            store.drainMarkAttempt(eventId: entry.eventId, atMs: nowMs)
            report.attemptedCount += 1

            let response: HealthDeviceHTTPResponse
            do {
                response = try await gateway.uploadEvent(
                    baseURL: serverBaseURL,
                    credential: bearer,
                    eventId: entry.eventId,
                    payload: payload
                )
            } catch let failure as TransportFailure {
                if failure == .cancelled {
                    store.drainMarkRetry(
                        eventId: entry.eventId, atMs: nowMs,
                        nextAttemptAtMs: nowMs, category: HealthOutboxCategory.networkUnavailable
                    )
                    report.stoppedReason = "cancelled"
                    break
                }
                scheduleRetry(
                    store: store, entry: entry, nowMs: nowMs,
                    retryAfterSeconds: nil,
                    category: failure == .timeout
                        ? HealthOutboxCategory.requestTimeout
                        : HealthOutboxCategory.networkUnavailable,
                    report: &report
                )
                break
            } catch {
                scheduleRetry(
                    store: store, entry: entry, nowMs: nowMs,
                    retryAfterSeconds: nil,
                    category: HealthOutboxCategory.networkUnavailable,
                    report: &report
                )
                break
            }

            // Capture a session rotation that won on the upload response
            // (same seam APIClient.sendRaw uses) so subsequent requests
            // use the replacement token.
            if bearer == sessionToken,
               let rotated = response.header(APIClient.sessionTokenHeader),
               !rotated.isEmpty {
                _ = try? await apiClient.credentialBox().replaceToken(rotated)
            }

            switch response.statusCode {
            case 201, 200:
                if Self.responseConfirmsEvent(response.body, eventId: entry.eventId) {
                    store.drainMarkDelivered(eventId: entry.eventId, atMs: nowMs)
                    report.deliveredIds.append(entry.eventId)
                    do {
                        try store.drainCheckpointAfterEntry()
                    } catch {
                        report.stoppedReason = "storage_unavailable"
                        break
                    }
                    continue
                }
                store.drainMarkParked(eventId: entry.eventId, category: HealthOutboxCategory.contractMismatch)
                report.parkedIds.append(entry.eventId)
                report.stoppedReason = "contract_mismatch"
            case 401:
                store.drainMarkPausedAuth(eventId: entry.eventId)
                report.pausedAuthEventId = entry.eventId
                report.stoppedReason = "authentication_paused"
            case 409:
                store.drainMarkParked(eventId: entry.eventId, category: HealthOutboxCategory.conflict)
                report.parkedIds.append(entry.eventId)
                report.stoppedReason = "parked"
            case 408, 429, 500...599:
                let category: String
                switch response.statusCode {
                case 408: category = HealthOutboxCategory.requestTimeout
                case 429: category = HealthOutboxCategory.rateLimited
                default: category = HealthOutboxCategory.serverError
                }
                scheduleRetry(
                    store: store, entry: entry, nowMs: nowMs,
                    retryAfterSeconds: Self.retryAfterSeconds(response.header("retry-after")),
                    category: category,
                    report: &report
                )
            case 413:
                store.drainMarkParked(eventId: entry.eventId, category: HealthOutboxCategory.payloadTooLarge)
                report.parkedIds.append(entry.eventId)
                report.stoppedReason = "parked"
            case 400:
                store.drainMarkParked(eventId: entry.eventId, category: HealthOutboxCategory.invalidRequest)
                report.parkedIds.append(entry.eventId)
                report.stoppedReason = "parked"
            case 422:
                store.drainMarkParked(eventId: entry.eventId, category: HealthOutboxCategory.validationFailed)
                report.parkedIds.append(entry.eventId)
                report.stoppedReason = "parked"
            case 300...399:
                store.drainMarkParked(eventId: entry.eventId, category: HealthOutboxCategory.redirectBlocked)
                report.parkedIds.append(entry.eventId)
                report.stoppedReason = "parked"
            default:
                store.drainMarkParked(eventId: entry.eventId, category: HealthOutboxCategory.serverRejected)
                report.parkedIds.append(entry.eventId)
                report.stoppedReason = "parked"
            }
            break
        }
        return report
    }

    /// Strict success classification: a 2xx response only acknowledges the
    /// event when its body names the same `eventId` (and never a different
    /// one). A truncated/garbled response is parked for explicit review;
    /// a replay of the same id (response-loss retry) confirms delivery.
    static func responseConfirmsEvent(_ body: Data, eventId: String) -> Bool {
        struct Confirmation: Decodable {
            var eventId: String?
            var id: String?
        }
        guard let decoded = try? JSONCoding.decoder().decode(Confirmation.self, from: body) else {
            return false
        }
        if let returned = decoded.eventId { return returned == eventId }
        if let returned = decoded.id { return returned == eventId }
        return false
    }

    private func scheduleRetry(
        store: HealthOutboxStore,
        entry: HealthOutboxEntry,
        nowMs: Int64,
        retryAfterSeconds: Int?,
        category: String,
        report: inout HealthUploadReport
    ) {
        let attempt = max(1, entry.retryCount + 1)
        let exponential = min(
            backoffMaxSeconds,
            backoffBaseSeconds * Int(pow(2.0, Double(min(attempt - 1, 20))))
        )
        let delaySeconds = max(0, retryAfterSeconds ?? exponential)
        let nextMs = nowMs + Int64(delaySeconds) * 1000
        // Buffered mark: committed by the next checkpoint or by the run's
        // exit flush. The backoff computation is unchanged — `entry` is the
        // snapshot selection, whose retryCount is the pre-attempt count,
        // exactly what the per-entry loop handed this helper before. A crash
        // before the commit loses the retry schedule; the entry stays queued
        // and is re-attempted (idempotent server-side).
        store.drainMarkRetry(
            eventId: entry.eventId, atMs: nowMs,
            nextAttemptAtMs: nextMs, category: category
        )
        report.retriedIds.append(entry.eventId)
        report.stoppedReason = "retry_scheduled"
    }

    static func retryAfterSeconds(_ raw: String?) -> Int? {
        guard let raw else { return nil }
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let seconds = Int(trimmed), seconds >= 0 else { return nil }
        return min(seconds, 86_400)
    }

    // MARK: Introspection / local resolution

    public func pendingSummary(principal: Principal) -> HealthPendingSummary {
        guard let entries = try? outbox(principal: principal).entries() else {
            return HealthPendingSummary()
        }
        return HealthPendingSummary(entries: entries)
    }

    public func outboxEntries(principal: Principal) throws -> [HealthOutboxEntry] {
        try outbox(principal: principal).entries()
    }

    @discardableResult
    public func discardAllPending(principal: Principal) throws -> Int {
        do {
            return try outbox(principal: principal).discardAllPending()
        } catch {
            throw HealthSyncError.storage("outbox_discard_failed")
        }
    }

    /// Result of an explicit local health data reset (recovery path).
    public struct HealthResetReport: Equatable, Sendable {
        public var recordsRemoved: Int
        public var queueEntriesRemoved: Int

        public init(recordsRemoved: Int = 0, queueEntriesRemoved: Int = 0) {
            self.recordsRemoved = recordsRemoved
            self.queueEntriesRemoved = queueEntriesRemoved
        }
    }

    /// Explicit local-only reset: replaces the archive with an empty one
    /// (records AND anchors — the next collection rescans the window) and
    /// empties the upload outbox including terminal receipts. Apple Health
    /// and the server are untouched. This is the documented recovery path
    /// when the local cache is stale or bloated: terminal receipts would
    /// otherwise block re-queueing of the same data.
    @discardableResult
    public func resetLocalHealthData(principal: Principal) throws -> HealthResetReport {
        let existing = try loadArchive(principal: principal)
        let recordsRemoved = existing?.records.count ?? 0
        try saveArchive(
            principal: principal,
            archive: StoredHealthArchive(
                principalUserId: principal.userId,
                principalHouseholdId: principal.householdId
            )
        )
        let queueEntriesRemoved: Int
        do {
            queueEntriesRemoved = try outbox(principal: principal).resetAll()
        } catch {
            throw HealthSyncError.storage("outbox_reset_failed")
        }
        return HealthResetReport(recordsRemoved: recordsRemoved, queueEntriesRemoved: queueEntriesRemoved)
    }

    @discardableResult
    public func discardEntry(principal: Principal, eventId: String) throws -> Bool {
        do {
            try outbox(principal: principal).discard(eventId: eventId)
            return true
        } catch {
            return false
        }
    }

    /// Resolves an auth-paused head by re-queuing it for the same captured
    /// owner scope after an explicit user retry (does not bypass scope
    /// binding; mismatched scopes park). Session-attributed entries resume
    /// whenever a valid session for the principal exists — no pairing
    /// required (ADR 0036 §1).
    @discardableResult
    public func retryPausedEntry(principal: Principal, eventId: String) async throws -> Bool {
        guard let entry = try outbox(principal: principal).entries().first(where: { $0.eventId == eventId }),
              entry.state == .pausedAuth
        else { return false }
        if entry.ownerScope == HealthOutboxEntry.sessionAuthOwnerScope {
            guard await currentSessionToken(for: principal) != nil else { return false }
        } else {
            let validation = try pairingStore(principal: principal).validate(
                vault: vault,
                currentServerBaseURL: apiClient.baseURL.absoluteString
            )
            guard case .paired(let binding) = validation,
                  entry.ownerScope == binding.ownerScope
            else { return false }
        }
        try outbox(principal: principal).markRetry(
            eventId: eventId, atMs: currentMs(), nextAttemptAtMs: currentMs(),
            category: HealthOutboxCategory.networkUnavailable
        )
        return true
    }

    /// Resumes auth-paused session-attributed entries after the principal
    /// re-authenticated (login/foreground). Device-scoped paused entries
    /// are untouched — they remain the pairing path's responsibility.
    @discardableResult
    public func resumeSessionPaused(principal: Principal) async throws -> Int {
        guard await currentSessionToken(for: principal) != nil else { return 0 }
        do {
            return try outbox(principal: principal).resumePausedForSessionAuth()
        } catch {
            throw HealthSyncError.storage("outbox_resume_failed")
        }
    }

    private func currentMs() -> Int64 {
        Int64(now().timeIntervalSince1970 * 1000)
    }
}
