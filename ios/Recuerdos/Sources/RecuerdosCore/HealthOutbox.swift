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

// MARK: - Batched drain selection

/// One read-only selection pass over the outbox for a batched drain run
/// (see `HealthOutboxStore.deliverableSnapshot`). Every element is a copy
/// taken under the store lock; the drain iterates the copies without
/// touching the store, so no lock is ever held across a network attempt.
///
/// Each auth class contributes the longest oldest-first prefix of entries
/// that are deliverable right now — the same head-of-line rule
/// `nextSessionReady`/`nextReady` apply per call, computed in a single load:
/// a pending/retryScheduled head that is due is deliverable, and the walk
/// continues behind it with the same due/scope checks (so no skip-ahead is
/// possible), while a parked, auth-paused or backing-off head blocks its own
/// class only.
public struct HealthOutboxDrainSnapshot: Equatable, Sendable {
    /// Session-attributed entries deliverable now, oldest first. Empty when
    /// the drain has no session bearer — the session class is never selected
    /// without one, exactly as `uploadPending` only calls `nextSessionReady`
    /// when a session token resolved.
    public let sessionEntries: [HealthOutboxEntry]
    /// Device-scoped entries deliverable now under the drain's current owner
    /// scope, oldest first. Empty when no validated device credential is
    /// available.
    public let deviceEntries: [HealthOutboxEntry]
    /// Oldest device-class entry captured under a different owner scope, when
    /// the deliverable prefix ended on one. Never deliverable. The snapshot
    /// deliberately does NOT park it here: the drain parks it
    /// (`owner_scope_mismatch`, fail-closed) only when it actually reaches
    /// the device class — which is exactly when the per-entry loop would have
    /// called `nextReady` and parked it. A run that stops inside the session
    /// class (401, cancellation, network loss) therefore never parks a device
    /// head, preserving the old observable behavior.
    public let deviceScopeMismatchHead: HealthOutboxEntry?

    public init(
        sessionEntries: [HealthOutboxEntry],
        deviceEntries: [HealthOutboxEntry],
        deviceScopeMismatchHead: HealthOutboxEntry?
    ) {
        self.sessionEntries = sessionEntries
        self.deviceEntries = deviceEntries
        self.deviceScopeMismatchHead = deviceScopeMismatchHead
    }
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

    /// Default checkpoint cadence for a batched drain: buffered marks are
    /// committed after every 25 state-changing entries.
    public static let defaultDrainCheckpointInterval = 25

    /// Buffered drain marks not yet committed, in application order. Guarded
    /// by `lock`. Only ever touched between drain I/O boundaries — never
    /// across a network await.
    private var drainMarks: [(eventId: String, mark: HealthOutboxDrainMark)] = []
    private var drainCheckpointInterval = HealthOutboxStore.defaultDrainCheckpointInterval
    private var drainEntriesSinceCheckpoint = 0

    /// A single buffered drain mark. Field-for-field equivalent to the
    /// single-entry `mark…` APIs it defers.
    private enum HealthOutboxDrainMark {
        case attempt(atMs: Int64)
        case delivered(atMs: Int64)
        case retry(atMs: Int64, nextAttemptAtMs: Int64, category: String)
        case pausedAuth
        case parked(category: String)
    }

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

    /// Loads the envelope, mapping non-domain failures to `store_unavailable`
    /// exactly as the single-entry APIs always did. Callers must hold `lock`.
    private func loadEnvelope() throws -> HealthOutboxPayload {
        do {
            return try load()
        } catch let error as HealthOutboxError {
            throw error
        } catch {
            throw HealthOutboxError.storage("store_unavailable")
        }
    }

    /// The exact per-entry decision table of `enqueue`, applied to an
    /// in-memory envelope. `changed` is true exactly when the payload was
    /// mutated (collision parking or append); the already/skip outcomes never
    /// dirty the envelope, matching the per-entry persistence rules: only a
    /// mutation commits.
    private func applyEnqueue(
        eventId: String,
        ownerScope: String,
        payloadJSON: String,
        fingerprint: String,
        nowMs: Int64,
        into payload: inout HealthOutboxPayload
    ) -> (outcome: HealthOutboxEnqueueOutcome, changed: Bool) {
        if let index = payload.entries.firstIndex(where: { $0.eventId == eventId }) {
            let existing = payload.entries[index]
            if existing.state.isTerminal {
                return (
                    existing.ownerScope == ownerScope ? .alreadyReceipted : .collisionParked,
                    false
                )
            }
            if existing.ownerScope != ownerScope {
                payload.entries[index].state = .parked
                payload.entries[index].lastErrorCategory = HealthOutboxCategory.ownerScopeMismatch
                return (.collisionParked, true)
            }
            if existing.payloadFingerprint == fingerprint {
                return (.alreadyQueuedSamePayload, false)
            }
            payload.entries[index].state = .parked
            payload.entries[index].lastErrorCategory = HealthOutboxCategory.contractMismatch
            return (.collisionParked, true)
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
        return (.enqueued(sequence: sequence), true)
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
        var payload = try loadEnvelope()
        let result = applyEnqueue(
            eventId: eventId,
            ownerScope: ownerScope,
            payloadJSON: String(decoding: payloadData, as: UTF8.self),
            fingerprint: SHA256.hexDigest(of: payloadData),
            nowMs: nowMs,
            into: &payload
        )
        if result.changed { try persist(payload) }
        return result.outcome
    }

    /// Enqueues many items with exactly one durable commit.
    ///
    /// Applies the exact per-entry semantics of `enqueue` — owner-scope
    /// stamping, fingerprint computation, collision parking, terminal-receipt
    /// skips — to one in-memory envelope and saves once at the end through
    /// the same hardened verify-before-commit path. The commit is
    /// all-or-nothing: counts are returned only after the save succeeded, so
    /// nothing can be claimed queued (or sent) before persistence is
    /// acknowledged (queue-before-send, OFFLINE_AND_SYNC §14). A failure of
    /// the single commit leaves the previous envelope untouched; the archive
    /// remains the source of truth and the next reconcile retries.
    ///
    /// Duplicate ids inside one batch behave exactly like sequential
    /// `enqueue` calls: the second occurrence meets the entry the first one
    /// appended (same scope + fingerprint ⇒ `alreadyQueuedSamePayload`).
    /// Invalid input (empty event id or owner scope) throws `invalidState`
    /// before anything is touched, atomically, like the single-entry API.
    @discardableResult
    public func enqueueBatch(
        _ items: [(eventId: String, ownerScope: String, payloadData: Data)],
        nowMs: Int64
    ) throws -> (queued: Int, parked: Int) {
        lock.lock(); defer { lock.unlock() }
        for item in items {
            guard !item.eventId.isEmpty, !item.ownerScope.isEmpty else {
                throw HealthOutboxError.invalidState
            }
        }
        var payload = try loadEnvelope()
        var queued = 0
        var parked = 0
        var changed = false
        for item in items {
            let result = applyEnqueue(
                eventId: item.eventId,
                ownerScope: item.ownerScope,
                payloadJSON: String(decoding: item.payloadData, as: UTF8.self),
                fingerprint: SHA256.hexDigest(of: item.payloadData),
                nowMs: nowMs,
                into: &payload
            )
            switch result.outcome {
            case .enqueued:
                queued += 1
            case .collisionParked:
                parked += 1
            case .alreadyQueuedSamePayload, .alreadyReceipted:
                break
            }
            if result.changed { changed = true }
        }
        if changed { try persist(payload) }
        return (queued, parked)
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

    /// One read-only selection pass for a batched drain run: the deliverable
    /// prefix of each auth class, oldest first, as copies — the same
    /// head-of-line semantics `nextSessionReady`/`nextReady` apply per call,
    /// computed with a single envelope load instead of one per entry.
    ///
    /// - A pending/retryScheduled head that is due is deliverable; the walk
    ///   continues behind it applying the same due and scope checks, so a
    ///   backing-off or parked entry can never be skipped over.
    /// - A parked/auth-paused head blocks its own class only; the other class
    ///   still drains.
    /// - A device head captured under a different owner scope is reported as
    ///   `deviceScopeMismatchHead` without being parked: the drain parks it
    ///   (fail-closed) only when it actually reaches the device class — the
    ///   exact moment `nextReady` would have been called and parked it in the
    ///   per-entry loop.
    ///
    /// `hasSessionAuth: false` leaves the session class empty, and a nil
    /// `currentDeviceOwnerScope` leaves the device class empty — mirroring
    /// the auth resolution of `uploadPending`, which only ever queries the
    /// auth paths it resolved for this run.
    public func deliverableSnapshot(
        nowMs: Int64,
        hasSessionAuth: Bool,
        currentDeviceOwnerScope: String?
    ) throws -> HealthOutboxDrainSnapshot {
        lock.lock(); defer { lock.unlock() }
        let ordered = try loadEnvelope().entries.sorted { $0.sequence < $1.sequence }

        var sessionEntries: [HealthOutboxEntry] = []
        if hasSessionAuth {
            for entry in ordered
            where !entry.state.isTerminal
                && entry.ownerScope == HealthOutboxEntry.sessionAuthOwnerScope {
                guard entry.state == .pending || entry.state == .retryScheduled,
                      nowMs >= entry.nextAttemptAtMs else { break }
                sessionEntries.append(entry)
            }
        }

        var deviceEntries: [HealthOutboxEntry] = []
        var mismatchHead: HealthOutboxEntry?
        if let currentDeviceOwnerScope {
            for entry in ordered
            where !entry.state.isTerminal
                && entry.ownerScope != HealthOutboxEntry.sessionAuthOwnerScope {
                if entry.ownerScope != currentDeviceOwnerScope {
                    mismatchHead = entry
                    break
                }
                guard entry.state == .pending || entry.state == .retryScheduled,
                      nowMs >= entry.nextAttemptAtMs else { break }
                deviceEntries.append(entry)
            }
        }

        return HealthOutboxDrainSnapshot(
            sessionEntries: sessionEntries,
            deviceEntries: deviceEntries,
            deviceScopeMismatchHead: mismatchHead
        )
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

    /// Explicit full reset: replaces the envelope with an empty one
    /// (terminal receipts included) and restarts the sequence. Used only
    /// by the explicit local health data reset recovery path — normal
    /// flows never call this. Returns the number of entries removed.
    @discardableResult
    public func resetAll() throws -> Int {
        lock.lock(); defer { lock.unlock() }
        let removed = try load().entries.count
        let empty = HealthOutboxPayload(
            principalUserId: principal.userId,
            principalHouseholdId: principal.householdId
        )
        try persist(empty)
        return removed
    }

    // MARK: - Checkpointed drain marks

    /// Begins a batched drain run on this store instance: any drain state
    /// left by a previous run on the same instance is discarded (the
    /// coordinator creates a fresh store per run, so this is a safety net).
    /// Marks recorded afterwards stay in memory until a checkpoint commits
    /// them — see `drainCheckpointAfterEntry` and `drainFinish`.
    public func beginDrain(
        checkpointInterval: Int = HealthOutboxStore.defaultDrainCheckpointInterval
    ) {
        lock.lock(); defer { lock.unlock() }
        drainMarks.removeAll(keepingCapacity: true)
        drainEntriesSinceCheckpoint = 0
        drainCheckpointInterval = max(1, checkpointInterval)
    }

    /// Records an attempt mark in memory. No disk I/O; the mark is committed
    /// by the next checkpoint or by `drainFinish`. Applying it mirrors
    /// `markAttempt` field-for-field (including its pending/retryScheduled
    /// guard, enforced at commit time).
    public func drainMarkAttempt(eventId: String, atMs: Int64) {
        recordDrainMark((eventId: eventId, mark: .attempt(atMs: atMs)))
    }

    /// Buffered `markDelivered`. Terminal receipts still carry no health
    /// values or payload bytes: committing drops the payload.
    public func drainMarkDelivered(eventId: String, atMs: Int64) {
        recordDrainMark((eventId: eventId, mark: .delivered(atMs: atMs)))
    }

    /// Buffered `markRetry`.
    public func drainMarkRetry(
        eventId: String,
        atMs: Int64,
        nextAttemptAtMs: Int64,
        category: String
    ) {
        recordDrainMark((
            eventId: eventId,
            mark: .retry(
                atMs: atMs, nextAttemptAtMs: nextAttemptAtMs, category: category
            )
        ))
    }

    /// Buffered `markPausedAuth`.
    public func drainMarkPausedAuth(eventId: String) {
        recordDrainMark((eventId: eventId, mark: .pausedAuth))
    }

    /// Buffered `markParked`.
    public func drainMarkParked(eventId: String, category: String) {
        recordDrainMark((eventId: eventId, mark: .parked(category: category)))
    }

    private func recordDrainMark(_ pending: (eventId: String, mark: HealthOutboxDrainMark)) {
        lock.lock(); defer { lock.unlock() }
        drainMarks.append(pending)
    }

    /// Call once per processed entry, after all of that entry's marks are
    /// recorded. Commits the buffered marks with one hardened save every
    /// `checkpointInterval` state-changing entries.
    ///
    /// Crash-safety argument: a crash between checkpoints loses at most
    /// `checkpointInterval - 1` entries' worth of marks. Those entries stay
    /// pending/retryScheduled on disk and are re-attempted by the next run.
    /// That is safe because delivery is idempotent end to end — the server
    /// deduplicates by event id + payload fingerprint and answers a replay of
    /// an identical body with `200 {"replayed":true}`, which the strict ack
    /// classifier accepts — so a lost mark can cause at most one duplicate
    /// upload, never a lost or double-counted event. Orderly exits always
    /// commit via `drainFinish`, so the window only opens on process death.
    ///
    /// Governance note: deferring the attempt-count commit widens the crash
    /// window of the persisted retry count compared with per-entry
    /// persistence (tension with OFFLINE_AND_SYNC §5 / ADR 0008 D3's
    /// "persisted retry count" reading). Flagged for ADR review; the entry
    /// itself is never lost, and normal restarts after an orderly drain exit
    /// always see committed counts.
    public func drainCheckpointAfterEntry() throws {
        lock.lock(); defer { lock.unlock() }
        drainEntriesSinceCheckpoint += 1
        guard drainEntriesSinceCheckpoint >= drainCheckpointInterval else { return }
        try flushDrainMarksLocked()
    }

    /// Commits any marks left buffered by the run. Must be called on every
    /// drain exit path (break/return/throw); the coordinator wraps the run in
    /// `defer`. No-op when nothing is buffered — a run that processed nothing
    /// never writes.
    public func drainFinish() throws {
        lock.lock(); defer { lock.unlock() }
        try flushDrainMarksLocked()
    }

    /// Re-applies the buffered marks to the latest envelope and commits once
    /// through the unchanged hardened store. Callers must hold `lock`.
    ///
    /// The envelope is re-read instead of persisting a copy taken at drain
    /// start: a concurrent enqueue (capture during a long sync) must not be
    /// clobbered by a checkpoint, and every mark applies on top of whatever
    /// state the entry is in now — exactly the freshness the per-entry
    /// `mutate` path always had, so a concurrent discard/pause is never
    /// silently resurrected by a stale write-back. A mark that no longer
    /// applies (e.g. the attempt guard on an entry a concurrent owner action
    /// made terminal) fails the checkpoint with the same error the
    /// single-entry API would have thrown; the buffered marks survive the
    /// failure so a later `drainFinish` can retry.
    private func flushDrainMarksLocked() throws {
        guard !drainMarks.isEmpty else { return }
        var payload = try loadEnvelope()
        for pending in drainMarks {
            guard let index = payload.entries.firstIndex(where: { $0.eventId == pending.eventId })
            else { throw HealthOutboxError.entryNotFound }
            try applyDrainMark(pending.mark, to: &payload.entries[index])
        }
        try persist(payload)
        drainMarks.removeAll(keepingCapacity: true)
        drainEntriesSinceCheckpoint = 0
    }

    private func applyDrainMark(
        _ mark: HealthOutboxDrainMark,
        to entry: inout HealthOutboxEntry
    ) throws {
        switch mark {
        case .attempt(let atMs):
            guard entry.state == .pending || entry.state == .retryScheduled else {
                throw HealthOutboxError.invalidState
            }
            entry.retryCount += 1
            entry.lastAttemptAtMs = atMs
        case .delivered(let atMs):
            entry.state = .delivered
            entry.nextAttemptAtMs = atMs
            entry.lastErrorCategory = nil
            // Terminal receipts carry no health values or payload bytes.
            entry.payloadJSON = nil
            entry.payloadFingerprint = nil
        case .retry(let atMs, let nextAttemptAtMs, let category):
            entry.state = .retryScheduled
            entry.nextAttemptAtMs = max(nextAttemptAtMs, atMs)
            entry.lastErrorCategory = category
        case .pausedAuth:
            entry.state = .pausedAuth
            entry.lastErrorCategory = HealthOutboxCategory.authenticationPaused
        case .parked(let category):
            entry.state = .parked
            entry.lastErrorCategory = category
        }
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
