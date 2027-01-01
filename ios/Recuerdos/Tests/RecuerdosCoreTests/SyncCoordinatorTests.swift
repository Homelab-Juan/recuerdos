import Foundation
import XCTest
@testable import RecuerdosCore

final class LockedFlag: @unchecked Sendable {
    private let lock = NSLock()
    private var value: Bool

    init(_ initial: Bool) { self.value = initial }

    func take() -> Bool {
        lock.withLock {
            let current = value
            value = false
            return current
        }
    }
}

final class MutableClock: @unchecked Sendable {
    private let lock = NSLock()
    private var value: Date

    init(_ date: Date) { self.value = date }

    var now: Date {
        lock.lock(); defer { lock.unlock() }
        return value
    }

    func advance(_ seconds: TimeInterval) {
        lock.lock()
        value = value.addingTimeInterval(seconds)
        lock.unlock()
    }
}

final class SyncCoordinatorTests: XCTestCase, @unchecked Sendable {
    private var tempDir: URL!
    private let startDate = Date(timeIntervalSince1970: 1_700_000_000)
    private let futureExpiry = "2030-01-01T00:00:00Z"

    override func setUpWithError() throws {
        tempDir = FileManager.default.temporaryDirectory
            .appendingPathComponent("recuerdos-sync-tests-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(at: tempDir, withIntermediateDirectories: true)
    }

    override func tearDownWithError() throws {
        try? FileManager.default.removeItem(at: tempDir)
    }

    private func session() -> StoredSession {
        StoredSession(
            token: "tok_1", expiresAt: futureExpiry,
            user: UserDTO(id: "user-1", loginName: "alice"),
            household: HouseholdDTO(id: "house-1", name: "Home", role: "owner")
        )
    }

    private func makeClient(_ transport: HTTPTransport) -> APIClient {
        APIClient(
            baseURL: URL(string: "https://recuerdos.test")!,
            transport: transport,
            credentialStore: InMemorySessionCredentialStore(session: session()),
            now: { self.startDate }
        )
    }

    private func financeResponse(for request: HTTPRequest) -> HTTPResponse {
        switch request.path {
        case "/api/v1/finance/accounts":
            return HTTPResponse(statusCode: 200, body: Data(#"{"accounts":[]}"#.utf8))
        case "/api/v1/finance/transactions":
            return HTTPResponse(statusCode: 200, body: Data(#"{"transactions":[]}"#.utf8))
        case "/api/v1/finance/categories":
            return HTTPResponse(statusCode: 200, body: Data(#"{"categories":[]}"#.utf8))
        case "/api/v1/finance/category-groups":
            return HTTPResponse(statusCode: 200, body: Data(#"{"categoryGroups":[]}"#.utf8))
        case "/api/v1/finance/payees":
            return HTTPResponse(statusCode: 200, body: Data(#"{"payees":[]}"#.utf8))
        case "/api/v1/finance/summary":
            return HTTPResponse(statusCode: 200, body: Data("""
            {"currencyCode":"EUR","totalBalanceMinor":1000,"sharedBalanceMinor":1000,
             "privateBalanceMinor":0,"incomeMinor":0,"expenseMinor":0,"netMinor":0,
             "byCategory":[],"recentTransactions":[]}
            """.utf8))
        default:
            return HTTPResponse(statusCode: 404, body: Data(#"{"code":"not_found","message":"no"}"#.utf8))
        }
    }

    private func makeCoordinator(
        transport: HTTPTransport,
        clock: MutableClock
    ) -> FinanceSyncCoordinator {
        FinanceSyncCoordinator(
            apiClient: makeClient(transport),
            layout: LocalStoreLayout(root: tempDir),
            now: { clock.now },
            backoffBaseSeconds: 2,
            backoffMaxSeconds: 60
        )
    }

    func testOnlineSyncPersistsWorkingSetAndOfflineKeepsStaleSnapshot() async throws {
        let clock = MutableClock(startDate)
        let transport = MockHTTPTransport { request in
            if request.method == "GET" && request.path.hasPrefix("/api/v1/finance/") {
                return self.financeResponse(for: request)
            }
            return HTTPResponse(statusCode: 404)
        }
        let coordinator = makeCoordinator(transport: transport, clock: clock)
        let result = await coordinator.syncFinance(session: session())
        XCTAssertEqual(result.phase, .synchronized)
        XCTAssertEqual(result.lastSuccessfulRefreshAt, RFC3339.formatUTC(startDate))
        let cachedRaw = try await coordinator.cachedWorkingSet(principal: session().principal)
        let cached = try XCTUnwrap(cachedRaw)
        XCTAssertEqual(cached.workingSet.summary.totalBalanceMinor, 1000)
        XCTAssertEqual(cached.principalUserId, "user-1")

        let offlineTransport = MockHTTPTransport { _ in throw TransportFailure.offline }
        let offlineCoordinator = makeCoordinator(transport: offlineTransport, clock: clock)
        let offline = await offlineCoordinator.syncFinance(session: session())
        XCTAssertEqual(offline.phase, .offlineStale)
        XCTAssertEqual(offline.errorCategory, "network_unavailable")
        XCTAssertEqual(offline.lastSuccessfulRefreshAt, RFC3339.formatUTC(startDate))
        let stillCachedRaw = try await offlineCoordinator.cachedWorkingSet(principal: session().principal)
        let stillCached = try XCTUnwrap(stillCachedRaw)
        XCTAssertEqual(stillCached.workingSet.summary.totalBalanceMinor, 1000)
    }

    func testFreshSnapshotAcceptedWhenOnlineUnavailable() async throws {
        let clock = MutableClock(startDate)
        let onlineTransport = MockHTTPTransport { request in self.financeResponse(for: request) }
        let coordinator = makeCoordinator(transport: onlineTransport, clock: clock)
        _ = await coordinator.syncFinance(session: session())
        clock.advance(10)
        let fresh = await coordinator.refreshIfStale(session: session(), maxAgeSeconds: 60)
        XCTAssertEqual(fresh.phase, .synchronized)
        XCTAssertEqual(fresh.lastSuccessfulRefreshAt, RFC3339.formatUTC(startDate))
        XCTAssertEqual(onlineTransport.requests.count, 6)
    }

    func testOutboxDrainDeliversInOrderWithIdempotencyHeaders() async throws {
        let clock = MutableClock(startDate)
        let transport = MockHTTPTransport { request in
            if request.method == "GET" && request.path.hasPrefix("/api/v1/finance/") {
                return self.financeResponse(for: request)
            }
            if request.method == "POST" {
                return HTTPResponse(statusCode: 201, body: Data(#"{"id":"tx1"}"#.utf8))
            }
            return HTTPResponse(statusCode: 200, body: Data("{}".utf8))
        }
        let coordinator = makeCoordinator(transport: transport, clock: clock)
        let principal = session().principal
        _ = try await coordinator.enqueueFinanceMutation(
            principal: principal, id: "m1", operation: "create_transaction",
            method: "POST", path: "/api/v1/finance/transactions",
            body: Data(#"{"id":"tx1"}"#.utf8), idempotencyKey: "idem-1"
        )
        _ = try await coordinator.enqueueFinanceMutation(
            principal: principal, id: "m2", operation: "update_transaction",
            method: "PATCH", path: "/api/v1/finance/transactions/tx1",
            body: Data(#"{"description":"x"}"#.utf8), idempotencyKey: "idem-2",
            expectedRevision: 1
        )
        let result = await coordinator.syncFinance(session: session())
        XCTAssertEqual(result.phase, .synchronized)
        XCTAssertEqual(result.drain.deliveredIds, ["m1", "m2"])
        XCTAssertEqual(result.pending.activeCount, 0)
        let mutationRequests = transport.requests.filter {
            $0.method == "POST" && $0.path == "/api/v1/finance/transactions"
                || $0.method == "PATCH"
        }
        XCTAssertEqual(mutationRequests.map(\.path), [
            "/api/v1/finance/transactions",
            "/api/v1/finance/transactions/tx1",
        ])
        XCTAssertEqual(mutationRequests.map { $0.headers["Idempotency-Key"] }, ["idem-1", "idem-2"])
        XCTAssertEqual(mutationRequests[0].headers["Authorization"], "Bearer tok_1")
        XCTAssertEqual(mutationRequests[0].body, Data(#"{"id":"tx1"}"#.utf8))
    }

    func testTransientFailureRetriesIdenticalBytesAndReplaysAfterResponseLoss() async throws {
        let clock = MutableClock(startDate)
        let failFirst = LockedFlag(true)
        let transport = MockHTTPTransport { request in
            if request.method == "GET" && request.path.hasPrefix("/api/v1/finance/") {
                return self.financeResponse(for: request)
            }
            if failFirst.take() {
                throw TransportFailure.timeout
            }
            return HTTPResponse(statusCode: 200, body: Data(#"{"replayed":true}"#.utf8))
        }
        let coordinator = makeCoordinator(transport: transport, clock: clock)
        let principal = session().principal
        _ = try await coordinator.enqueueFinanceMutation(
            principal: principal, id: "m1", operation: "create_transaction",
            method: "POST", path: "/api/v1/finance/transactions",
            body: Data(#"{"id":"tx1"}"#.utf8), idempotencyKey: "idem-loss"
        )
        let first = await coordinator.syncFinance(session: session())
        XCTAssertEqual(first.drain.retriedIds, ["m1"])
        XCTAssertEqual(first.pending.retryCount, 1)
        let failedAttempts = transport.requests.filter { $0.method == "POST" }
        XCTAssertEqual(failedAttempts.count, 1)
        let attemptBody = failedAttempts[0].body
        let attemptKey = failedAttempts[0].headers["Idempotency-Key"]

        // Not due yet: no network attempt.
        let early = await coordinator.drainOutbox(principal: principal)
        XCTAssertEqual(early.attemptedCount, 0)

        clock.advance(5)
        let second = await coordinator.drainOutbox(principal: principal)
        XCTAssertEqual(second.deliveredIds, ["m1"])
        let allAttempts = transport.requests.filter { $0.method == "POST" }
        XCTAssertEqual(allAttempts.count, 2)
        XCTAssertEqual(allAttempts[1].body, attemptBody)
        XCTAssertEqual(allAttempts[1].headers["Idempotency-Key"], attemptKey)
        let deliveredEntry = try await coordinator.entries(principal: principal).first
        XCTAssertEqual(deliveredEntry?.state, .delivered)
    }

    func test401PausesUntilSamePrincipalReauthenticates() async throws {
        let clock = MutableClock(startDate)
        let transport = MockHTTPTransport { request in
            if request.method == "GET" && request.path.hasPrefix("/api/v1/finance/") {
                return self.financeResponse(for: request)
            }
            return HTTPResponse(statusCode: 401, body: Data(#"{"code":"unauthenticated","message":"no"}"#.utf8))
        }
        let coordinator = makeCoordinator(transport: transport, clock: clock)
        let principal = session().principal
        _ = try await coordinator.enqueueFinanceMutation(
            principal: principal, id: "m1", operation: "op",
            method: "POST", path: "/api/v1/finance/transactions",
            body: Data("{}".utf8), idempotencyKey: "k1"
        )
        let result = await coordinator.drainOutbox(principal: principal)
        XCTAssertEqual(result.pausedAuthEventId, "m1")
        XCTAssertEqual(result.stoppedReason, "authentication_paused")
        let entries = try await coordinator.entries(principal: principal)
        XCTAssertEqual(entries[0].state, .pausedAuth)
        let attemptsAfterPause = transport.requests.filter { $0.method == "POST" }.count
        _ = await coordinator.drainOutbox(principal: principal)
        XCTAssertEqual(transport.requests.filter { $0.method == "POST" }.count, attemptsAfterPause)

        let resumed = try await coordinator.resumeAfterReauthentication(principal: principal)
        XCTAssertEqual(resumed.attemptedCount, 1)
        XCTAssertEqual(resumed.pausedAuthEventId, "m1")
    }

    func testConflictParksHeadAndBlocksLaterEntries() async throws {
        let clock = MutableClock(startDate)
        let rejectTx1 = LockedFlag(true)
        let transport = MockHTTPTransport { request in
            if request.method == "GET" && request.path.hasPrefix("/api/v1/finance/") {
                return self.financeResponse(for: request)
            }
            if request.path.hasSuffix("/tx1"), rejectTx1.take() {
                return HTTPResponse(
                    statusCode: 409,
                    body: Data(#"{"code":"record_conflict","message":"stale"}"#.utf8)
                )
            }
            return HTTPResponse(statusCode: 201, body: Data("{}".utf8))
        }
        let coordinator = makeCoordinator(transport: transport, clock: clock)
        let principal = session().principal
        _ = try await coordinator.enqueueFinanceMutation(
            principal: principal, id: "m1", operation: "update_transaction",
            method: "PATCH", path: "/api/v1/finance/transactions/tx1",
            body: Data("{}".utf8), idempotencyKey: "k1", expectedRevision: 1
        )
        _ = try await coordinator.enqueueFinanceMutation(
            principal: principal, id: "m2", operation: "create_transaction",
            method: "POST", path: "/api/v1/finance/transactions",
            body: Data("{}".utf8), idempotencyKey: "k2"
        )
        let result = await coordinator.drainOutbox(principal: principal)
        XCTAssertEqual(result.conflictedIds, ["m1"])
        XCTAssertEqual(result.attemptedCount, 1, "later entry must not be attempted")
        let entries = try await coordinator.entries(principal: principal)
        XCTAssertEqual(entries[0].state, .conflict)
        XCTAssertEqual(entries[0].conflictDetails, "record_conflict")
        XCTAssertEqual(entries[1].state, .pending)

        try await coordinator.reapplyConflict(
            principal: principal, id: "m1",
            body: Data(#"{"description":"resolved"}"#.utf8),
            idempotencyKey: "k1-new", expectedRevision: 2
        )
        let after = await coordinator.drainOutbox(principal: principal)
        XCTAssertEqual(after.deliveredIds, ["m1", "m2"])
    }

    func testPermanent4xxParksAnd429UsesRetryAfter() async throws {
        let clock = MutableClock(startDate)
        let transport = MockHTTPTransport { request in
            if request.method == "GET" && request.path.hasPrefix("/api/v1/finance/") {
                return self.financeResponse(for: request)
            }
            if request.path.hasSuffix("/bad") {
                return HTTPResponse(
                    statusCode: 422,
                    body: Data(#"{"code":"validation_failed","message":"bad"}"#.utf8)
                )
            }
            return HTTPResponse(
                statusCode: 429,
                headers: ["Retry-After": "30"],
                body: Data(#"{"code":"rate_limited","message":"slow"}"#.utf8)
            )
        }
        let coordinator = makeCoordinator(transport: transport, clock: clock)
        let principal = session().principal
        _ = try await coordinator.enqueueFinanceMutation(
            principal: principal, id: "m1", operation: "op",
            method: "POST", path: "/api/v1/finance/bad",
            body: Data("{}".utf8), idempotencyKey: "k1"
        )
        _ = try await coordinator.enqueueFinanceMutation(
            principal: principal, id: "m2", operation: "op",
            method: "POST", path: "/api/v1/finance/transactions",
            body: Data("{}".utf8), idempotencyKey: "k2"
        )
        let first = await coordinator.drainOutbox(principal: principal)
        XCTAssertEqual(first.parkedIds, ["m1"])
        XCTAssertEqual(first.stoppedReason, "parked")
        try await coordinator.discardEntry(principal: principal, id: "m1")
        let second = await coordinator.drainOutbox(principal: principal)
        XCTAssertEqual(second.retriedIds, ["m2"])
        XCTAssertEqual(second.stoppedReason, "retry_scheduled")
        let entry = try await coordinator.entries(principal: principal).first { $0.id == "m2" }
        XCTAssertEqual(entry?.state, .retryScheduled)
        XCTAssertGreaterThanOrEqual(
            (entry?.nextAttemptAtMs ?? 0),
            Int64(clock.now.timeIntervalSince1970 * 1000) + 29_000
        )
        // Still blocked at retry time.
        clock.advance(10)
        let stillEarly = await coordinator.drainOutbox(principal: principal)
        XCTAssertEqual(stillEarly.attemptedCount, 0)
    }

    func testLogoutDiscardPreservesDeliveredReceipts() async throws {
        let clock = MutableClock(startDate)
        let transport = MockHTTPTransport { request in
            if request.method == "GET" && request.path.hasPrefix("/api/v1/finance/") {
                return self.financeResponse(for: request)
            }
            return HTTPResponse(statusCode: 201, body: Data("{}".utf8))
        }
        let coordinator = makeCoordinator(transport: transport, clock: clock)
        let principal = session().principal
        _ = try await coordinator.enqueueFinanceMutation(
            principal: principal, id: "m1", operation: "op",
            method: "POST", path: "/api/v1/finance/transactions",
            body: Data("{}".utf8), idempotencyKey: "k1"
        )
        _ = try await coordinator.drainOutbox(principal: principal)
        _ = try await coordinator.enqueueFinanceMutation(
            principal: principal, id: "m2", operation: "op",
            method: "POST", path: "/api/v1/finance/transactions",
            body: Data("{}".utf8), idempotencyKey: "k2"
        )
        let discarded = try await coordinator.discardAllPending(principal: principal)
        XCTAssertEqual(discarded, 1)
        let entries = try await coordinator.entries(principal: principal)
        XCTAssertEqual(entries.map(\.state), [.delivered, .discarded])
    }
}
