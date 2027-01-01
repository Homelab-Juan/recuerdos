import Foundation

// MARK: - Sync state

/// Truthful sync states shown to the user (ADR 0034 D8). A successful
/// local write is never described as synchronized until the server
/// acknowledged it.
public enum SyncPhase: Equatable, Sendable {
    case idle
    case syncing
    case synchronized
    case offlineStale
    case authPaused
    case storageUnavailable
    case failed(String)
}

public struct OutboxPendingSummary: Equatable, Sendable {
    public var activeCount: Int
    public var retryCount: Int
    public var pausedAuthCount: Int
    public var parkedCount: Int
    public var conflictCount: Int

    public init(
        activeCount: Int = 0,
        retryCount: Int = 0,
        pausedAuthCount: Int = 0,
        parkedCount: Int = 0,
        conflictCount: Int = 0
    ) {
        self.activeCount = activeCount
        self.retryCount = retryCount
        self.pausedAuthCount = pausedAuthCount
        self.parkedCount = parkedCount
        self.conflictCount = conflictCount
    }
}

public struct OutboxDrainReport: Equatable, Sendable {
    public var deliveredIds: [String] = []
    public var retriedIds: [String] = []
    public var parkedIds: [String] = []
    public var conflictedIds: [String] = []
    public var pausedAuthEventId: String?
    public var stoppedReason: String?
    public var attemptedCount = 0

    public init() {}
}

public struct FinanceSyncResult: Equatable, Sendable {
    public var phase: SyncPhase
    public var lastSuccessfulRefreshAt: String?
    public var drain: OutboxDrainReport
    public var pending: OutboxPendingSummary
    public var errorCategory: String?

    public init(
        phase: SyncPhase,
        lastSuccessfulRefreshAt: String? = nil,
        drain: OutboxDrainReport = OutboxDrainReport(),
        pending: OutboxPendingSummary = OutboxPendingSummary(),
        errorCategory: String? = nil
    ) {
        self.phase = phase
        self.lastSuccessfulRefreshAt = lastSuccessfulRefreshAt
        self.drain = drain
        self.pending = pending
        self.errorCategory = errorCategory
    }
}

// MARK: - Coordinator

/// Owns bounded working-set refresh and single-flight ordered outbox
/// delivery. Background refresh and foreground catch-up call the same
/// methods; concurrent callers observe `.syncing` rather than starting
/// a second delivery (ADR 0034 D1/D2/D7).
public actor FinanceSyncCoordinator {
    public let apiClient: APIClient
    public let layout: LocalStoreLayout
    private let now: @Sendable () -> Date
    private let backoffBaseSeconds: Int
    private let backoffMaxSeconds: Int
    private var running = false

    public init(
        apiClient: APIClient,
        layout: LocalStoreLayout,
        now: @escaping @Sendable () -> Date = { Date() },
        backoffBaseSeconds: Int = 2,
        backoffMaxSeconds: Int = 300
    ) {
        self.apiClient = apiClient
        self.layout = layout
        self.now = now
        self.backoffBaseSeconds = max(1, backoffBaseSeconds)
        self.backoffMaxSeconds = max(backoffBaseSeconds, backoffMaxSeconds)
    }

    // MARK: Working set cache

    private func workingSetStore(principal: Principal) -> HardenedJSONStore<StoredFinanceWorkingSet> {
        HardenedJSONStore(
            directory: layout.principalDirectory(for: principal),
            name: "finance-working-set",
            schemaVersion: 1
        )
    }

    public func cachedWorkingSet(principal: Principal) throws -> StoredFinanceWorkingSet? {
        switch try workingSetStore(principal: principal).load() {
        case .notFound:
            return nil
        case .loaded(let stored):
            guard stored.principalUserId == principal.userId,
                  stored.principalHouseholdId == principal.householdId
            else { throw OutboxError.scopeMismatch }
            return stored
        }
    }

    // MARK: Finance sync

    /// Refetches the bounded finance working set, persists it
    /// verify-before-commit, then drains the durable outbox. Offline
    /// failures keep the cached snapshot and report `.offlineStale`.
    public func syncFinance(
        session: StoredSession,
        summaryFrom: String? = nil,
        summaryTo: String? = nil
    ) async -> FinanceSyncResult {
        let principal = session.principal
        if running {
            return FinanceSyncResult(
                phase: .syncing,
                pending: currentPendingSummary(principal: principal)
            )
        }
        running = true
        defer { running = false }

        let finance = FinanceAPI(client: apiClient)
        let fetched: FinanceWorkingSet
        do {
            fetched = try await finance.fetchWorkingSet(
                summaryFrom: summaryFrom, summaryTo: summaryTo
            )
        } catch {
            let clientError = error as? ClientError
            if let clientError, clientError.requiresReauthentication {
                return FinanceSyncResult(
                    phase: .authPaused,
                    pending: currentPendingSummary(principal: principal),
                    errorCategory: "authentication_paused"
                )
            }
            let category = Self.category(for: error)
            let cached = try? cachedWorkingSet(principal: principal)
            let phase: SyncPhase
            if let clientError, clientError.isTransient || clientError.requiresReauthentication == false {
                phase = cached != nil ? .offlineStale : .failed(category)
            } else {
                phase = cached != nil ? .offlineStale : .failed(category)
            }
            return FinanceSyncResult(
                phase: phase,
                lastSuccessfulRefreshAt: cached?.metadata.lastSuccessfulRefreshAt,
                pending: currentPendingSummary(principal: principal),
                errorCategory: category
            )
        }

        let refreshedAt = RFC3339.formatUTC(now())
        let stored = StoredFinanceWorkingSet(
            principalUserId: principal.userId,
            principalHouseholdId: principal.householdId,
            metadata: WorkingSetMetadata(lastSuccessfulRefreshAt: refreshedAt, schemaVersion: 1),
            workingSet: fetched
        )
        do {
            try workingSetStore(principal: principal).save(stored)
        } catch {
            return FinanceSyncResult(
                phase: .storageUnavailable,
                lastSuccessfulRefreshAt: nil,
                pending: currentPendingSummary(principal: principal),
                errorCategory: "storage_unavailable"
            )
        }

        let drain = await drainLocked(principal: principal)
        let phase: SyncPhase = drain.pausedAuthEventId != nil ? .authPaused : .synchronized
        return FinanceSyncResult(
            phase: phase,
            lastSuccessfulRefreshAt: refreshedAt,
            drain: drain,
            pending: currentPendingSummary(principal: principal)
        )
    }

    /// Refreshes only if the working set snapshot is older than
    /// `maxAgeSeconds` or absent; used by foreground catch-up. Returns
    /// `.synchronized` with the cached timestamp when fresh.
    public func refreshIfStale(
        session: StoredSession,
        maxAgeSeconds: TimeInterval = 60
    ) async -> FinanceSyncResult {
        let principal = session.principal
        if let cached = try? cachedWorkingSet(principal: principal),
           let stamp = cached.metadata.lastSuccessfulRefreshAt,
           let date = RFC3339.parse(stamp),
           now().timeIntervalSince(date) < maxAgeSeconds {
            return FinanceSyncResult(
                phase: .synchronized,
                lastSuccessfulRefreshAt: stamp,
                pending: currentPendingSummary(principal: principal)
            )
        }
        return await syncFinance(session: session)
    }

    // MARK: Outbox

    public func enqueueFinanceMutation(
        principal: Principal,
        id: String,
        operation: String,
        method: String,
        path: String,
        body: Data?,
        idempotencyKey: String,
        expectedRevision: Int64? = nil
    ) throws -> OutboxEnqueueOutcome {
        let store = OutboxStore(layout: layout, principal: principal)
        return try store.enqueue(
            id: id,
            operation: operation,
            method: method,
            path: path,
            body: body,
            idempotencyKey: idempotencyKey,
            expectedRevision: expectedRevision,
            nowMs: nowMs()
        )
    }

    public func drainOutbox(principal: Principal) async -> OutboxDrainReport {
        if running {
            var report = OutboxDrainReport()
            report.stoppedReason = "already_syncing"
            return report
        }
        running = true
        defer { running = false }
        return await drainLocked(principal: principal)
    }

    /// Single-flight, creation-ordered delivery. Stops at the oldest
    /// non-terminal entry when it is not delivered (retry/auth pause/
    /// parked/conflict), so later mutations never overtake it.
    private func drainLocked(principal: Principal) async -> OutboxDrainReport {
        var report = OutboxDrainReport()
        let store = OutboxStore(layout: layout, principal: principal)
        let current = now()
        let currentMs = Int64(current.timeIntervalSince1970 * 1000)

        while true {
            let head: OutboxEntry?
            do {
                head = try store.nextReady(nowMs: currentMs)
            } catch {
                report.stoppedReason = "storage_unavailable"
                break
            }
            guard let entry = head else {
                break
            }
            report.attemptedCount += 1
            do {
                try store.markAttempt(id: entry.id, atMs: currentMs)
            } catch {
                report.stoppedReason = "storage_unavailable"
                break
            }

            var headers = ["Accept": "application/json"]
            headers["Idempotency-Key"] = entry.idempotencyKey
            if entry.body != nil { headers["Content-Type"] = "application/json" }
            let request = HTTPRequest(
                method: entry.method,
                path: entry.path,
                headers: headers,
                body: entry.body
            )

            let response: HTTPResponse
            do {
                response = try await apiClient.sendRaw(request, authenticated: true)
            } catch {
                let category = Self.category(for: error)
                if (error as? ClientError)?.requiresReauthentication == true {
                    try? store.markPausedAuth(id: entry.id)
                    report.pausedAuthEventId = entry.id
                    report.stoppedReason = "authentication_paused"
                } else if Self.isTransient(error) {
                    scheduleRetry(
                        store: store, entry: entry, nowMs: currentMs,
                        retryAfterSeconds: nil, category: category, report: &report
                    )
                } else {
                    try? store.markParked(id: entry.id, category: category)
                    report.parkedIds.append(entry.id)
                    report.stoppedReason = "parked"
                }
                break
            }

            if (200..<300).contains(response.statusCode) {
                try? store.markDelivered(id: entry.id, atMs: currentMs, responseSummary: "ok")
                report.deliveredIds.append(entry.id)
                continue
            }

            let mapped = ErrorMapper.map(
                status: response.statusCode,
                body: response.body,
                retryAfter: response.header("retry-after")
            )
            switch mapped {
            case .unauthenticated, .missingCredential:
                try? store.markPausedAuth(id: entry.id)
                report.pausedAuthEventId = entry.id
                report.stoppedReason = "authentication_paused"
            case .conflict(let code, _, _):
                try? store.markConflict(id: entry.id, details: code)
                report.conflictedIds.append(entry.id)
                report.stoppedReason = "conflict"
            case .validation(_, _, let status) where status >= 300 && status < 400:
                try? store.markParked(id: entry.id, category: "redirect_blocked")
                report.parkedIds.append(entry.id)
                report.stoppedReason = "parked"
            case .validation(let code, _, _):
                try? store.markParked(id: entry.id, category: code)
                report.parkedIds.append(entry.id)
                report.stoppedReason = "parked"
            case .rateLimited(let retryAfter):
                scheduleRetry(
                    store: store, entry: entry, nowMs: currentMs,
                    retryAfterSeconds: retryAfter, category: "rate_limited", report: &report
                )
            case .server(let status, _, _) where status == 408 || status >= 500:
                scheduleRetry(
                    store: store, entry: entry, nowMs: currentMs,
                    retryAfterSeconds: nil,
                    category: status == 408 ? "request_timeout" : "server_error",
                    report: &report
                )
            case .server, .transport, .decoding, .encoding, .storage, .unavailable, .invalidState:
                try? store.markParked(id: entry.id, category: "server_rejected")
                report.parkedIds.append(entry.id)
                report.stoppedReason = "parked"
            }
            break
        }
        return report
    }

    private func scheduleRetry(
        store: OutboxStore,
        entry: OutboxEntry,
        nowMs: Int64,
        retryAfterSeconds: Int?,
        category: String,
        report: inout OutboxDrainReport
    ) {
        let attempt = max(1, entry.attemptCount + 1)
        let exponential = min(
            backoffMaxSeconds,
            backoffBaseSeconds * Int(pow(2, Double(min(attempt - 1, 20))))
        )
        let delaySeconds = retryAfterSeconds.map { max(0, $0) } ?? exponential
        let nextMs = nowMs + Int64(delaySeconds) * 1000
        do {
            try store.markRetry(
                id: entry.id, atMs: nowMs, nextAttemptAtMs: nextMs, category: category
            )
            report.retriedIds.append(entry.id)
            report.stoppedReason = "retry_scheduled"
        } catch {
            report.stoppedReason = "storage_unavailable"
        }
    }

    public func pendingSummary(principal: Principal) -> OutboxPendingSummary {
        currentPendingSummary(principal: principal)
    }

    private func currentPendingSummary(principal: Principal) -> OutboxPendingSummary {
        let store = OutboxStore(layout: layout, principal: principal)
        guard let entries = try? store.entries() else { return OutboxPendingSummary() }
        var summary = OutboxPendingSummary()
        for entry in entries where !entry.state.isTerminal {
            summary.activeCount += 1
            switch entry.state {
            case .pending: break
            case .retryScheduled: summary.retryCount += 1
            case .pausedAuth: summary.pausedAuthCount += 1
            case .parked: summary.parkedCount += 1
            case .conflict: summary.conflictCount += 1
            case .delivered, .discarded: break
            }
        }
        return summary
    }

    /// Explicit same-principal re-authentication: unpauses queued
    /// entries and resumes delivery.
    public func resumeAfterReauthentication(principal: Principal) async throws -> OutboxDrainReport {
        let store = OutboxStore(layout: layout, principal: principal)
        _ = try store.resumePausedAuth()
        return await drainOutbox(principal: principal)
    }

    public func discardAllPending(principal: Principal) throws -> Int {
        try OutboxStore(layout: layout, principal: principal).discardAllPending()
    }

    public func discardEntry(principal: Principal, id: String) throws {
        try OutboxStore(layout: layout, principal: principal).discard(id: id)
    }

    public func reapplyConflict(
        principal: Principal,
        id: String,
        body: Data?,
        idempotencyKey: String,
        expectedRevision: Int64?
    ) throws {
        try OutboxStore(layout: layout, principal: principal).reapply(
            id: id,
            body: body,
            idempotencyKey: idempotencyKey,
            expectedRevision: expectedRevision,
            nowMs: nowMs()
        )
    }

    public func entries(principal: Principal) throws -> [OutboxEntry] {
        try OutboxStore(layout: layout, principal: principal).entries()
    }

    // MARK: Helpers

    private func nowMs() -> Int64 {
        Int64(now().timeIntervalSince1970 * 1000)
    }

    private static func isTransient(_ error: Error) -> Bool {
        guard let clientError = error as? ClientError else { return false }
        if clientError.requiresReauthentication { return false }
        return clientError.isTransient
    }

    private static func category(for error: Error) -> String {
        guard let clientError = error as? ClientError else { return "unknown" }
        switch clientError {
        case .transport(.offline): return "network_unavailable"
        case .transport(.timeout): return "request_timeout"
        case .transport(.cancelled): return "cancelled"
        case .transport(.invalidURL): return "invalid_url"
        case .transport(.tls): return "tls_failure"
        case .transport(.other): return "network_unavailable"
        case .unauthenticated, .missingCredential: return "authentication_paused"
        case .rateLimited: return "rate_limited"
        case .conflict(let code, _, _): return code
        case .validation(let code, _, _): return code
        case .server(let status, _, _): return status >= 500 ? "server_error" : "http_\(status)"
        case .decoding: return "decoding_failed"
        case .encoding: return "encoding_failed"
        case .storage: return "storage_unavailable"
        case .unavailable: return "unavailable"
        case .invalidState: return "invalid_state"
        }
    }
}
