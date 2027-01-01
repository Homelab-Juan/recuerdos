import Foundation

// MARK: - Outbox model

public enum OutboxState: String, Codable, Equatable, Sendable {
    case pending
    case retryScheduled = "retry_scheduled"
    case pausedAuth = "paused_authentication"
    case parked
    case conflict
    case delivered
    case discarded

    public var isTerminal: Bool {
        self == .delivered || self == .discarded
    }

    public var isBlocking: Bool {
        self == .parked || self == .conflict
    }
}

public struct OutboxEntry: Codable, Equatable, Identifiable, Sendable {
    public var id: String
    public var sequence: Int64
    public var operation: String
    public var method: String
    public var path: String
    public var body: Data?
    public var bodyFingerprint: String?
    public var idempotencyKey: String
    public var expectedRevision: Int64?
    public var createdAtMs: Int64
    public var attemptCount: Int
    public var nextAttemptAtMs: Int64
    public var lastAttemptAtMs: Int64?
    public var state: OutboxState
    public var lastErrorCategory: String?
    public var conflictDetails: String?
    public var deliveredAtMs: Int64?
    public var responseSummary: String?

    public init(
        id: String,
        sequence: Int64,
        operation: String,
        method: String,
        path: String,
        body: Data?,
        idempotencyKey: String,
        expectedRevision: Int64? = nil,
        createdAtMs: Int64,
        state: OutboxState = .pending
    ) {
        self.id = id
        self.sequence = sequence
        self.operation = operation
        self.method = method
        self.path = path
        self.body = body
        self.bodyFingerprint = body.map { SHA256.hexDigest(of: $0) }
        self.idempotencyKey = idempotencyKey
        self.expectedRevision = expectedRevision
        self.createdAtMs = createdAtMs
        self.attemptCount = 0
        self.nextAttemptAtMs = createdAtMs
        self.state = state
    }
}

public struct OutboxPayload: Codable, Equatable, Sendable {
    public var principalUserId: String
    public var principalHouseholdId: String
    public var nextSequence: Int64
    public var entries: [OutboxEntry]

    public init(
        principalUserId: String,
        principalHouseholdId: String,
        nextSequence: Int64 = 1,
        entries: [OutboxEntry] = []
    ) {
        self.principalUserId = principalUserId
        self.principalHouseholdId = principalHouseholdId
        self.nextSequence = nextSequence
        self.entries = entries
    }
}

public enum OutboxError: Error, Equatable, Sendable {
    case scopeMismatch
    case duplicateIdWithDifferentPayload
    case entryNotFound
    case invalidState
    case storage(String)
}

public enum OutboxEnqueueOutcome: Equatable, Sendable {
    case enqueued(sequence: Int64)
    case alreadyQueuedSamePayload
    case alreadyTerminal
}

// MARK: - Durable outbox store

/// Durable per-principal outbox backed by a hardened versioned JSON
/// store. Entries are appended in creation order and their exact body
/// bytes are immutable until an explicit conflict resolution replaces
/// them with a fresh idempotency key. Terminal entries remain as
/// compact receipts so a response-loss replay can never be re-enqueued.
public final class OutboxStore: @unchecked Sendable {
    public let principal: Principal
    private let store: HardenedJSONStore<OutboxPayload>
    private let lock = NSRecursiveLock()

    public init(layout: LocalStoreLayout, principal: Principal) {
        self.principal = principal
        self.store = HardenedJSONStore(
            directory: layout.principalDirectory(for: principal),
            name: "finance-outbox",
            schemaVersion: 1
        )
    }

    public func load() throws -> OutboxPayload {
        lock.lock(); defer { lock.unlock() }
        switch try store.load() {
        case .notFound:
            return OutboxPayload(
                principalUserId: principal.userId,
                principalHouseholdId: principal.householdId
            )
        case .loaded(let payload):
            guard payload.principalUserId == principal.userId,
                  payload.principalHouseholdId == principal.householdId
            else { throw OutboxError.scopeMismatch }
            return payload
        }
    }

    @discardableResult
    public func enqueue(
        id: String,
        operation: String,
        method: String,
        path: String,
        body: Data?,
        idempotencyKey: String,
        expectedRevision: Int64? = nil,
        nowMs: Int64
    ) throws -> OutboxEnqueueOutcome {
        lock.lock(); defer { lock.unlock() }
        var payload: OutboxPayload
        do {
            payload = try load()
        } catch let error as OutboxError {
            throw error
        } catch {
            throw OutboxError.storage("store_unavailable")
        }
        let fingerprint = body.map { SHA256.hexDigest(of: $0) }
        if let existing = payload.entries.first(where: { $0.id == id }) {
            if existing.state.isTerminal { return .alreadyTerminal }
            if existing.bodyFingerprint == fingerprint,
               existing.idempotencyKey == idempotencyKey {
                return .alreadyQueuedSamePayload
            }
            throw OutboxError.duplicateIdWithDifferentPayload
        }
        let sequence = payload.nextSequence
        payload.nextSequence += 1
        payload.entries.append(OutboxEntry(
            id: id,
            sequence: sequence,
            operation: operation,
            method: method,
            path: path,
            body: body,
            idempotencyKey: idempotencyKey,
            expectedRevision: expectedRevision,
            createdAtMs: nowMs
        ))
        try persist(payload)
        return .enqueued(sequence: sequence)
    }

    public func entries() throws -> [OutboxEntry] {
        try load().entries.sorted { $0.sequence < $1.sequence }
    }

    public func activeEntries() throws -> [OutboxEntry] {
        try entries().filter { !$0.state.isTerminal }
    }

    public func entry(id: String) throws -> OutboxEntry? {
        try load().entries.first(where: { $0.id == id })
    }

    /// Oldest non-terminal entry in strict creation order. Delivery is
    /// single-flight: nothing overtakes an earlier unresolved entry.
    public func oldestActive() throws -> OutboxEntry? {
        try entries().first(where: { !$0.state.isTerminal })
    }

    /// Oldest entry ready for an attempt at `nowMs`, or nil when the
    /// head is scheduled later, auth-paused, parked or conflicted.
    public func nextReady(nowMs: Int64) throws -> OutboxEntry? {
        guard let head = try oldestActive() else { return nil }
        switch head.state {
        case .pending:
            return nowMs >= head.nextAttemptAtMs ? head : nil
        case .retryScheduled:
            return nowMs >= head.nextAttemptAtMs ? head : nil
        case .pausedAuth, .parked, .conflict, .delivered, .discarded:
            return nil
        }
    }

    public func markAttempt(id: String, atMs: Int64) throws {
        try mutate(id: id) { entry in
            guard !entry.state.isTerminal, !entry.state.isBlocking else {
                throw OutboxError.invalidState
            }
            entry.attemptCount += 1
            entry.lastAttemptAtMs = atMs
        }
    }

    public func markDelivered(id: String, atMs: Int64, responseSummary: String? = nil) throws {
        try mutate(id: id) { entry in
            entry.state = .delivered
            entry.deliveredAtMs = atMs
            entry.nextAttemptAtMs = atMs
            entry.lastErrorCategory = nil
            entry.responseSummary = responseSummary
        }
    }

    public func markRetry(
        id: String,
        atMs: Int64,
        nextAttemptAtMs: Int64,
        category: String
    ) throws {
        try mutate(id: id) { entry in
            entry.state = .retryScheduled
            entry.nextAttemptAtMs = max(nextAttemptAtMs, atMs)
            entry.lastErrorCategory = category
        }
    }

    public func markPausedAuth(id: String) throws {
        try mutate(id: id) { entry in
            entry.state = .pausedAuth
            entry.lastErrorCategory = "authentication_paused"
        }
    }

    public func markParked(id: String, category: String) throws {
        try mutate(id: id) { entry in
            entry.state = .parked
            entry.lastErrorCategory = category
        }
    }

    public func markConflict(id: String, details: String?) throws {
        try mutate(id: id) { entry in
            entry.state = .conflict
            entry.lastErrorCategory = "conflict"
            entry.conflictDetails = details
        }
    }

    public func discard(id: String) throws {
        try mutate(id: id) { entry in
            guard entry.state != .delivered else { throw OutboxError.invalidState }
            entry.state = .discarded
            entry.nextAttemptAtMs = 0
        }
    }

    /// Explicit conflict resolution: re-apply with a fresh body,
    /// expected revision and idempotency key. Only allowed for an
    /// unresolved parked/conflict entry (or retry/pending reset request),
    /// never for a delivered receipt.
    public func reapply(
        id: String,
        body: Data?,
        idempotencyKey: String,
        expectedRevision: Int64?,
        nowMs: Int64
    ) throws {
        try mutate(id: id) { entry in
            guard entry.state == .conflict || entry.state == .parked else {
                throw OutboxError.invalidState
            }
            entry.body = body
            entry.bodyFingerprint = body.map { SHA256.hexDigest(of: $0) }
            entry.idempotencyKey = idempotencyKey
            entry.expectedRevision = expectedRevision
            entry.state = .pending
            entry.attemptCount = 0
            entry.nextAttemptAtMs = nowMs
            entry.lastErrorCategory = nil
            entry.conflictDetails = nil
        }
    }

    /// Called after the same principal re-authenticates.
    @discardableResult
    public func resumePausedAuth() throws -> Int {
        lock.lock(); defer { lock.unlock() }
        var payload = try load()
        var resumed = 0
        for index in payload.entries.indices where payload.entries[index].state == .pausedAuth {
            payload.entries[index].state = .pending
            payload.entries[index].lastErrorCategory = nil
            resumed += 1
        }
        if resumed > 0 { try persist(payload) }
        return resumed
    }

    /// Explicit logout discard: counts and terminally discards every
    /// non-terminal entry for this principal. Never deletes delivered
    /// receipts.
    @discardableResult
    public func discardAllPending() throws -> Int {
        lock.lock(); defer { lock.unlock() }
        var payload = try load()
        var count = 0
        for index in payload.entries.indices where !payload.entries[index].state.isTerminal {
            payload.entries[index].state = .discarded
            payload.entries[index].nextAttemptAtMs = 0
            count += 1
        }
        if count > 0 { try persist(payload) }
        return count
    }

    private func mutate(id: String, _ change: (inout OutboxEntry) throws -> Void) throws {
        lock.lock(); defer { lock.unlock() }
        var payload = try load()
        guard let index = payload.entries.firstIndex(where: { $0.id == id }) else {
            throw OutboxError.entryNotFound
        }
        try change(&payload.entries[index])
        try persist(payload)
    }

    private func persist(_ payload: OutboxPayload) throws {
        do {
            try store.save(payload)
        } catch let error as OutboxError {
            throw error
        } catch {
            throw OutboxError.storage("persist failed")
        }
    }
}
