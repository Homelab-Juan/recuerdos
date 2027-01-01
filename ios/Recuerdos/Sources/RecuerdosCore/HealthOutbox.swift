import Foundation

// MARK: - Health outbox model

public enum HealthOutboxState: String, Codable, Equatable, Sendable {
    case pending
    case retryScheduled = "retry_scheduled"
    case pausedAuth = "paused_authentication"
    case parked
    case delivered
    case discarded

    public var isTerminal: Bool { self == .delivered || self == .discarded }
}

public enum HealthOutboxCategory {
    public static let networkUnavailable = "network_unavailable"
    public static let requestTimeout = "request_timeout"
    public static let rateLimited = "rate_limited"
    public static let serverError = "server_error"
    public static let authenticationPaused = "authentication_paused"
    public static let redirectBlocked = "redirect_blocked"
    public static let ownerScopeMismatch = "owner_scope_mismatch"
    public static let contractMismatch = "contract_mismatch"
    public static let invalidRequest = "invalid_body"
    public static let conflict = "idempotency_key_reuse"
    public static let validationFailed = "validation_failed"
    public static let payloadTooLarge = "payload_too_large"
    public static let serverRejected = "server_rejected"

    public static func userFacingText(for category: String?) -> String {
        switch category {
        case ownerScopeMismatch:
            return "needs attention — captured for a different Recuerdos account"
        case contractMismatch:
            return "needs attention — sync data conflict"
        case validationFailed, invalidRequest, conflict, payloadTooLarge, serverRejected:
            return "needs attention — Recuerdos rejected this health event"
        case authenticationPaused:
            return "sync paused — sign in again (or re-pair) to resume"
        default:
            return "needs attention"
        }
    }
}

public struct HealthOutboxEntry: Codable, Equatable, Identifiable, Sendable {
    /// Synthetic owner-scope label for entries enqueued under first-party
    /// session auth (ADR 0036 §1). The server resolves the owner from the
    /// bearer session, so no device `hscope_` binding is captured; entries
    /// with this label are only ever sent with the session bearer of the
    /// principal whose per-principal store holds them. Never issued by the
    /// server and never compared against a server-provided scope.
    public static let sessionAuthOwnerScope = "hsess_authenticated"

    public var eventId: String
    public var id: String { eventId }
    public var ownerScope: String
    public var payloadJSON: String?
    public var payloadFingerprint: String?
    public var sequence: Int64
    public var createdAtMs: Int64
    public var retryCount: Int
    public var nextAttemptAtMs: Int64
    public var lastAttemptAtMs: Int64?
    public var state: HealthOutboxState
    public var lastErrorCategory: String?

    public init(
        eventId: String,
        ownerScope: String,
        payloadJSON: String?,
        payloadFingerprint: String?,
        sequence: Int64,
        createdAtMs: Int64,
        retryCount: Int = 0,
        nextAttemptAtMs: Int64? = nil,
        lastAttemptAtMs: Int64? = nil,
        state: HealthOutboxState = .pending,
        lastErrorCategory: String? = nil
    ) {
        self.eventId = eventId
        self.ownerScope = ownerScope
        self.payloadJSON = payloadJSON
        self.payloadFingerprint = payloadFingerprint
        self.sequence = sequence
        self.createdAtMs = createdAtMs
        self.retryCount = retryCount
        self.nextAttemptAtMs = nextAttemptAtMs ?? createdAtMs
        self.lastAttemptAtMs = lastAttemptAtMs
        self.state = state
        self.lastErrorCategory = lastErrorCategory
    }
}

public struct HealthOutboxPayload: Codable, Equatable, Sendable {
    public var principalUserId: String
    public var principalHouseholdId: String
    public var nextSequence: Int64
    public var entries: [HealthOutboxEntry]

    public init(
        principalUserId: String,
        principalHouseholdId: String,
        nextSequence: Int64 = 1,
        entries: [HealthOutboxEntry] = []
    ) {
        self.principalUserId = principalUserId
        self.principalHouseholdId = principalHouseholdId
        self.nextSequence = nextSequence
        self.entries = entries
    }
}

public enum HealthOutboxEnqueueOutcome: Equatable, Sendable {
    case enqueued(sequence: Int64)
    case alreadyQueuedSamePayload
    case alreadyReceipted
    case collisionParked
}

public enum HealthOutboxError: Error, Equatable, Sendable {
    case scopeMismatch
    case entryNotFound
    case invalidState
    case storage(String)
}

// MARK: - Durable health outbox

/// Per-principal durable health upload outbox. Payload bytes are built
/// once and persisted before the first attempt; retries send the exact
/// same bytes under the same event ID. Terminal receipts are retained
/// (without payload bytes) so reconciliation cannot resurrect delivered
/// events. A queued event is bound to its captured ownerScope; pairing
/// the device to another owner parks the old entry rather than
/// delivering it under a different principal.
public final class HealthOutboxStore: @unchecked Sendable {
    public let principal: Principal
    private let store: HardenedJSONStore<HealthOutboxPayload>
    private let lock = NSRecursiveLock()

    public init(layout: LocalStoreLayout, principal: Principal) {
        self.principal = principal
        self.store = HardenedJSONStore(
            directory: layout.principalDirectory(for: principal),
            name: "health-outbox",
            schemaVersion: 1
        )
    }

    public func load() throws -> HealthOutboxPayload {
        lock.lock(); defer { lock.unlock() }
        switch try store.load() {
        case .notFound:
            return HealthOutboxPayload(
                principalUserId: principal.userId,
                principalHouseholdId: principal.householdId
            )
        case .loaded(let payload):
            guard payload.principalUserId == principal.userId,
                  payload.principalHouseholdId == principal.householdId
            else { throw HealthOutboxError.scopeMismatch }
            return payload
        }
    }

    public func entries() throws -> [HealthOutboxEntry] {
        try load().entries.sorted { $0.sequence < $1.sequence }
    }

    public func receipt(eventId: String) throws -> HealthOutboxEntry? {
        try load().entries.first(where: { $0.eventId == eventId && $0.state.isTerminal })
    }

    @discardableResult
    public func enqueue(
        eventId: String,
        ownerScope: String,
        payloadData: Data,
        nowMs: Int64
    ) throws -> HealthOutboxEnqueueOutcome {
        lock.lock(); defer { lock.unlock() }
        guard !eventId.isEmpty, !ownerScope.isEmpty else {
            throw HealthOutboxError.invalidState
        }
        let payloadJSON = String(decoding: payloadData, as: UTF8.self)
        let fingerprint = SHA256.hexDigest(of: payloadData)
        var payload: HealthOutboxPayload
        do {
            payload = try load()
        } catch let error as HealthOutboxError {
            throw error
        } catch {
            throw HealthOutboxError.storage("store_unavailable")
        }
        if let index = payload.entries.firstIndex(where: { $0.eventId == eventId }) {
            let existing = payload.entries[index]
            if existing.state.isTerminal {
                return existing.ownerScope == ownerScope ? .alreadyReceipted : .collisionParked
            }
            if existing.ownerScope != ownerScope {
                payload.entries[index].state = .parked
                payload.entries[index].lastErrorCategory = HealthOutboxCategory.ownerScopeMismatch
                try persist(payload)
                return .collisionParked
            }
            if existing.payloadFingerprint == fingerprint {
                return .alreadyQueuedSamePayload
            }
            payload.entries[index].state = .parked
            payload.entries[index].lastErrorCategory = HealthOutboxCategory.contractMismatch
            try persist(payload)
            return .collisionParked
        }
        let sequence = payload.nextSequence
        payload.nextSequence += 1
        payload.entries.append(HealthOutboxEntry(
            eventId: eventId,
            ownerScope: ownerScope,
            payloadJSON: payloadJSON,
            payloadFingerprint: fingerprint,
            sequence: sequence,
            createdAtMs: nowMs
        ))
        try persist(payload)
        return .enqueued(sequence: sequence)
    }

    public func oldestActive() throws -> HealthOutboxEntry? {
        try entries().first(where: { !$0.state.isTerminal })
    }

    /// Oldest entry ready to send for the currently paired owner scope.
    /// A scope mismatch on the head parks it (never delivers across
    /// principals) and blocks the queue until the owner resolves it.
    /// Session-attributed entries are skipped here: they belong to the
    /// session-upload path (`nextSessionReady`), never to the device path.
    public func nextReady(nowMs: Int64, currentOwnerScope: String) throws -> HealthOutboxEntry? {
        guard let head = try entries().first(where: {
            !$0.state.isTerminal && $0.ownerScope != HealthOutboxEntry.sessionAuthOwnerScope
        }) else { return nil }
        if head.ownerScope != currentOwnerScope {
            try mutate(eventId: head.eventId) { entry in
                entry.state = .parked
                entry.lastErrorCategory = HealthOutboxCategory.ownerScopeMismatch
            }
            return nil
        }
        switch head.state {
        case .pending, .retryScheduled:
            return nowMs >= head.nextAttemptAtMs ? head : nil
        case .pausedAuth, .parked, .delivered, .discarded:
            return nil
        }
    }

    /// Oldest session-attributed entry ready to send under the principal's
    /// session bearer (ADR 0036 §1). Session entries live only in this
    /// principal's per-principal store, so no owner-scope check applies;
    /// the server resolves the owner from the bearer. A backing-off head
    /// blocks the session queue (in-order delivery within the auth class);
    /// scoped entries never overtake or block it.
    public func nextSessionReady(nowMs: Int64) throws -> HealthOutboxEntry? {
        guard let head = try entries().first(where: {
            !$0.state.isTerminal && $0.ownerScope == HealthOutboxEntry.sessionAuthOwnerScope
        }) else { return nil }
        switch head.state {
        case .pending, .retryScheduled:
            return nowMs >= head.nextAttemptAtMs ? head : nil
        case .pausedAuth, .parked, .delivered, .discarded:
            return nil
        }
    }

    public func markAttempt(eventId: String, atMs: Int64) throws {
        try mutate(eventId: eventId) { entry in
            guard entry.state == .pending || entry.state == .retryScheduled else {
                throw HealthOutboxError.invalidState
            }
            entry.retryCount += 1
            entry.lastAttemptAtMs = atMs
        }
    }

    public func markDelivered(eventId: String, atMs: Int64) throws {
        try mutate(eventId: eventId) { entry in
            entry.state = .delivered
            entry.nextAttemptAtMs = atMs
            entry.lastErrorCategory = nil
            // Terminal receipts carry no health values or payload bytes.
            entry.payloadJSON = nil
            entry.payloadFingerprint = nil
        }
    }

    public func markRetry(
        eventId: String,
        atMs: Int64,
        nextAttemptAtMs: Int64,
        category: String
    ) throws {
        try mutate(eventId: eventId) { entry in
            entry.state = .retryScheduled
            entry.nextAttemptAtMs = max(nextAttemptAtMs, atMs)
            entry.lastErrorCategory = category
        }
    }

    public func markPausedAuth(eventId: String) throws {
        try mutate(eventId: eventId) { entry in
            entry.state = .pausedAuth
            entry.lastErrorCategory = HealthOutboxCategory.authenticationPaused
        }
    }

    public func markParked(eventId: String, category: String) throws {
        try mutate(eventId: eventId) { entry in
            entry.state = .parked
            entry.lastErrorCategory = category
        }
    }

    public func discard(eventId: String) throws {
        try mutate(eventId: eventId) { entry in
            guard entry.state != .delivered else { throw HealthOutboxError.invalidState }
            entry.state = .discarded
            entry.nextAttemptAtMs = 0
            entry.payloadJSON = nil
            entry.payloadFingerprint = nil
        }
    }

    /// Resumes auth-paused entries only when re-pairing resolved to the
    /// same captured owner scope. Entries owned by another scope are
    /// parked instead, structurally forbidding cross-principal delivery.
    /// Session-attributed entries are left untouched: they belong to the
    /// session-upload path and resume via `resumePausedForSessionAuth`.
    @discardableResult
    public func resumePausedAfterPairing(ownerScope: String) throws -> Int {
        lock.lock(); defer { lock.unlock() }
        var payload = try load()
        var resumed = 0
        var changed = false
        for index in payload.entries.indices where payload.entries[index].state == .pausedAuth {
            if payload.entries[index].ownerScope == HealthOutboxEntry.sessionAuthOwnerScope {
                continue
            }
            changed = true
            if payload.entries[index].ownerScope == ownerScope {
                payload.entries[index].state = .pending
                payload.entries[index].lastErrorCategory = nil
                resumed += 1
            } else {
                payload.entries[index].state = .parked
                payload.entries[index].lastErrorCategory = HealthOutboxCategory.ownerScopeMismatch
            }
        }
        if changed { try persist(payload) }
        return resumed
    }

    /// Resumes auth-paused session-attributed entries after the principal
    /// re-authenticated (mirrors `resumePausedAfterPairing` for the device
    /// path). Scoped entries are untouched; the server re-validates the
    /// session on the next upload and re-pauses on 401, so a stale session
    /// can never loop through this path unbounded.
    @discardableResult
    public func resumePausedForSessionAuth() throws -> Int {
        lock.lock(); defer { lock.unlock() }
        var payload = try load()
        var resumed = 0
        var changed = false
        for index in payload.entries.indices
        where payload.entries[index].state == .pausedAuth
            && payload.entries[index].ownerScope == HealthOutboxEntry.sessionAuthOwnerScope {
            changed = true
            payload.entries[index].state = .pending
            payload.entries[index].lastErrorCategory = nil
            resumed += 1
        }
        if changed { try persist(payload) }
        return resumed
    }

    @discardableResult
    public func discardAllPending() throws -> Int {
        lock.lock(); defer { lock.unlock() }
        var payload = try load()
        var count = 0
        for index in payload.entries.indices where !payload.entries[index].state.isTerminal {
            payload.entries[index].state = .discarded
            payload.entries[index].nextAttemptAtMs = 0
            payload.entries[index].payloadJSON = nil
            payload.entries[index].payloadFingerprint = nil
            count += 1
        }
        if count > 0 { try persist(payload) }
        return count
    }

    private func mutate(eventId: String, _ change: (inout HealthOutboxEntry) throws -> Void) throws {
        lock.lock(); defer { lock.unlock() }
        var payload = try load()
        guard let index = payload.entries.firstIndex(where: { $0.eventId == eventId }) else {
            throw HealthOutboxError.entryNotFound
        }
        try change(&payload.entries[index])
        try persist(payload)
    }

    private func persist(_ payload: HealthOutboxPayload) throws {
        do {
            try store.save(payload)
        } catch let error as HealthOutboxError {
            throw error
        } catch {
            throw HealthOutboxError.storage("persist failed")
        }
    }
}
