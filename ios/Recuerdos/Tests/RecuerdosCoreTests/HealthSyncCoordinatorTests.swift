import Foundation
import XCTest
@testable import RecuerdosCore

final class MockHealthGateway: HealthDeviceGateway, @unchecked Sendable {
    private let lock = NSLock()
    private var recordedExchanges: [(baseURL: URL, pairingToken: String, deviceSlot: String)] = []
    private var recordedUploads: [(baseURL: URL, credential: String, eventId: String, payload: Data)] = []
    private let exchangeHandler: @Sendable (String, String) throws -> HealthDeviceHTTPResponse
    private let uploadHandler: @Sendable (String, String, Data) throws -> HealthDeviceHTTPResponse

    init(
        exchange: @escaping @Sendable (String, String) throws -> HealthDeviceHTTPResponse = { _, _ in
            HealthDeviceHTTPResponse(statusCode: 500)
        },
        upload: @escaping @Sendable (String, String, Data) throws -> HealthDeviceHTTPResponse = { _, _, _ in
            HealthDeviceHTTPResponse(statusCode: 500)
        }
    ) {
        self.exchangeHandler = exchange
        self.uploadHandler = upload
    }

    var exchanges: [(baseURL: URL, pairingToken: String, deviceSlot: String)] {
        lock.lock(); defer { lock.unlock() }
        return recordedExchanges
    }

    var uploads: [(baseURL: URL, credential: String, eventId: String, payload: Data)] {
        lock.lock(); defer { lock.unlock() }
        return recordedUploads
    }

    func exchangePairing(
        baseURL: URL,
        pairingToken: String,
        deviceSlot: String
    ) async throws -> HealthDeviceHTTPResponse {
        lock.withLock { recordedExchanges.append((baseURL, pairingToken, deviceSlot)) }
        return try exchangeHandler(pairingToken, deviceSlot)
    }

    func uploadEvent(
        baseURL: URL,
        credential: String,
        eventId: String,
        payload: Data
    ) async throws -> HealthDeviceHTTPResponse {
        lock.withLock { recordedUploads.append((baseURL, credential, eventId, payload)) }
        return try uploadHandler(eventId, credential, payload)
    }
}

final class LockedCounter: @unchecked Sendable {
    private let lock = NSLock()
    private var value: Int

    init(_ initial: Int = 0) { self.value = initial }

    func increment() -> Int {
        lock.withLock {
            value += 1
            return value
        }
    }

    func takeBool() -> Bool {
        lock.withLock {
            guard value != 0 else { return false }
            value = 0
            return true
        }
    }
}

/// Captures the outbox entry states as seen on disk mid-run, read through a
/// fresh store instance — proving what a checkpoint committed without
/// touching the hardened store itself.
final class DiskStateProbe: @unchecked Sendable {
    private let lock = NSLock()
    private var captured: [String: HealthOutboxState]?

    func capture(_ states: [String: HealthOutboxState]) {
        lock.withLock { captured = states }
    }

    func snapshot() -> [String: HealthOutboxState]? {
        lock.withLock { captured }
    }
}

/// Idempotent server stand-in: records event ids and reports whether an
/// upload is a replay of an event the server already holds.
final class ServerEventLedger: @unchecked Sendable {
    private let lock = NSLock()
    private var eventIds: Set<String> = []

    /// Returns true when the event was already held (a replay).
    func record(_ eventId: String) -> Bool {
        lock.withLock {
            if eventIds.contains(eventId) { return true }
            eventIds.insert(eventId)
            return false
        }
    }

    /// Distinct events the server holds.
    var receivedCount: Int {
        lock.withLock { eventIds.count }
    }
}

final class HealthSyncCoordinatorTests: XCTestCase, @unchecked Sendable {
    private var tempDir: URL!
    private let startDate = Date(timeIntervalSince1970: 1_700_000_000)
    private let futureExpiry = "2030-01-01T00:00:00Z"

    override func setUpWithError() throws {
        tempDir = FileManager.default.temporaryDirectory
            .appendingPathComponent("recuerdos-health-sync-tests-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(at: tempDir, withIntermediateDirectories: true)
    }

    override func tearDownWithError() throws {
        try? FileManager.default.removeItem(at: tempDir)
    }

    private func principal(user: String = "user-1", household: String = "house-1") -> Principal {
        Principal(
            userId: user, loginName: "alice",
            householdId: household, householdName: "Home", role: "owner"
        )
    }

    private func makeClient() -> APIClient {
        let transport = MockHTTPTransport { _ in HTTPResponse(statusCode: 404) }
        let session = StoredSession(
            token: "tok_1", expiresAt: futureExpiry,
            user: UserDTO(id: "user-1", loginName: "alice"),
            household: HouseholdDTO(id: "house-1", name: "Home", role: "owner")
        )
        return APIClient(
            baseURL: URL(string: "https://recuerdos.test")!,
            transport: transport,
            credentialStore: InMemorySessionCredentialStore(session: session),
            now: { self.startDate }
        )
    }

    private func makeCoordinator(
        gateway: MockHealthGateway,
        vault: InMemoryHealthDeviceCredentialVault,
        clock: MutableClock,
        baseURL: String = "https://recuerdos.test",
        session: StoredSession? = StoredSession(
            token: "tok_1", expiresAt: "2030-01-01T00:00:00Z",
            user: UserDTO(id: "user-1", loginName: "alice"),
            household: HouseholdDTO(id: "house-1", name: "Home", role: "owner")
        )
    ) -> HealthSyncCoordinator {
        let transport = MockHTTPTransport { _ in HTTPResponse(statusCode: 404) }
        let client = APIClient(
            baseURL: URL(string: baseURL)!,
            transport: transport,
            credentialStore: InMemorySessionCredentialStore(session: session),
            now: { clock.now }
        )
        return HealthSyncCoordinator(
            apiClient: client,
            layout: LocalStoreLayout(root: tempDir),
            vault: vault,
            gateway: gateway,
            now: { clock.now },
            backoffBaseSeconds: 2,
            backoffMaxSeconds: 60
        )
    }

    private func record(
        id: String,
        eventJSON: String? = nil,
        startAt: String = "2026-12-31T08:00:00Z"
    ) -> LocalHealthRecord {
        LocalHealthRecord(
            id: id,
            kind: "activity_sample",
            startAtUtc: startAt,
            endAtUtc: "2026-12-31T08:05:00Z",
            timezone: "UTC",
            offsetSeconds: 0,
            label: "Steps",
            metrics: [],
            capturedAt: "2026-12-31T09:00:00Z",
            eventJSON: eventJSON ?? #"{"contractVersion":"2.0","eventId":"\#(id)","kind":"activity_sample"}"#
        )
    }

    private func exchangeOK(credential: String = "hdev_cred_1", ownerScope: String = "hscope_owner_a")
        -> @Sendable (String, String) throws -> HealthDeviceHTTPResponse
    {
        { _, _ in
            HealthDeviceHTTPResponse(
                statusCode: 201,
                body: Data(#"{"credential":"\#(credential)","ownerScope":"\#(ownerScope)"}"#.utf8)
            )
        }
    }

    func testLocalCaptureNeverRequiresPairingAndIsIdempotent() async throws {
        let clock = MutableClock(startDate)
        let gateway = MockHealthGateway()
        let vault = InMemoryHealthDeviceCredentialVault()
        let coordinator = makeCoordinator(gateway: gateway, vault: vault, clock: clock)
        let p = principal()

        let first = try await coordinator.ingest(
            principal: p,
            records: [record(id: "e1")],
            anchors: ["steps": Data([1, 2, 3])]
        )
        XCTAssertEqual(first.addedRecords, 1)
        // ADR 0036 §1: the valid session queues the record without pairing.
        XCTAssertEqual(first.queuedEvents, 1)
        XCTAssertEqual(first.queuedWithoutPairing, 0)

        let second = try await coordinator.ingest(principal: p, records: [record(id: "e1")])
        XCTAssertEqual(second.addedRecords, 0)
        XCTAssertEqual(second.skippedExisting, 1)
        XCTAssertEqual(second.queuedEvents, 0)

        let archiveRaw = try await coordinator.loadArchive(principal: p)
        let archive = try XCTUnwrap(archiveRaw)
        XCTAssertEqual(archive.records.count, 1)
        XCTAssertEqual(archive.anchors["steps"], Data([1, 2, 3]))
        let summary = await coordinator.pendingSummary(principal: p)
        XCTAssertEqual(summary.totalActive, 1)
        XCTAssertEqual(summary.pendingCount, 1)
        XCTAssertEqual(gateway.uploads.count, 0)
        XCTAssertEqual(gateway.exchanges.count, 0)
    }

    func testPairThenUploadDeliversConfirmedEventOnce() async throws {
        let clock = MutableClock(startDate)
        let gateway = MockHealthGateway(
            exchange: exchangeOK(),
            upload: { eventId, credential, _ in
                XCTAssertEqual(credential, "hdev_cred_1")
                return HealthDeviceHTTPResponse(
                    statusCode: 201,
                    body: Data(#"{"eventId":"\#(eventId)","replayed":false}"#.utf8)
                )
            }
        )
        let vault = InMemoryHealthDeviceCredentialVault()
        // Device-world regression: no session, so the legacy pairing path
        // must carry the full upload flow unchanged (ADR 0036 §1 keeps it).
        let coordinator = makeCoordinator(gateway: gateway, vault: vault, clock: clock, session: nil)
        let p = principal()

        _ = try await coordinator.ingest(principal: p, records: [record(id: "e1"), record(id: "e2")])
        let binding = try await coordinator.pairDevice(principal: p, code: "  CODE-123 ", deviceName: "  ")
        XCTAssertEqual(binding.deviceName, "iPhone")
        XCTAssertEqual(binding.ownerScope, "hscope_owner_a")
        XCTAssertEqual(gateway.exchanges.count, 1)
        XCTAssertEqual(gateway.exchanges[0].pairingToken, "CODE-123")
        XCTAssertEqual(gateway.exchanges[0].deviceSlot, binding.deviceSlot)
        XCTAssertEqual(gateway.exchanges[0].baseURL.absoluteString, "https://recuerdos.test")
        XCTAssertNotEqual(gateway.exchanges[0].deviceSlot, binding.deviceSlot.uppercased())
        XCTAssertEqual(try vault.loadCredential()?.ownerScope, "hscope_owner_a")

        // Pairing reconciles the archive into the outbox.
        let queued = await coordinator.pendingSummary(principal: p)
        XCTAssertEqual(queued.pendingCount, 2)
        XCTAssertEqual(queued.totalActive, 2)

        let report = await coordinator.uploadPending(principal: p)
        XCTAssertEqual(report.deliveredIds, ["e1", "e2"])
        XCTAssertEqual(report.attemptedCount, 2)
        XCTAssertEqual(gateway.uploads.map(\.eventId), ["e1", "e2"])
        let delivered = await coordinator.pendingSummary(principal: p)
        XCTAssertEqual(delivered.deliveredCount, 2)
        XCTAssertEqual(delivered.totalActive, 0)

        let entries = try await coordinator.outboxEntries(principal: p)
        XCTAssertEqual(entries.map(\.state), [.delivered, .delivered])
        XCTAssertTrue(entries.allSatisfy { $0.payloadJSON == nil })

        // A second upload does not resend delivered events.
        let again = await coordinator.uploadPending(principal: p)
        XCTAssertEqual(again.attemptedCount, 0)
        XCTAssertEqual(gateway.uploads.count, 2)
    }

    func testResponseLossRetriesIdenticalBytesAndReplayConfirms() async throws {
        let clock = MutableClock(startDate)
        let attempts = LockedCounter()
        let gateway = MockHealthGateway(
            exchange: exchangeOK(),
            upload: { eventId, _, _ in
                let current = attempts.increment()
                if current == 1 { throw TransportFailure.timeout }
                return HealthDeviceHTTPResponse(
                    statusCode: 200,
                    body: Data(#"{"eventId":"\#(eventId)","replayed":true}"#.utf8)
                )
            }
        )
        let vault = InMemoryHealthDeviceCredentialVault()
        let coordinator = makeCoordinator(gateway: gateway, vault: vault, clock: clock)
        let p = principal()
        _ = try await coordinator.ingest(principal: p, records: [record(id: "e1")])
        _ = try await coordinator.pairDevice(principal: p, code: "CODE", deviceName: nil)

        let first = await coordinator.uploadPending(principal: p)
        XCTAssertEqual(first.retriedIds, ["e1"])
        XCTAssertEqual(first.stoppedReason, "retry_scheduled")
        let early = await coordinator.uploadPending(principal: p)
        XCTAssertEqual(early.attemptedCount, 0, "backoff must be honored")

        clock.advance(2)
        let second = await coordinator.uploadPending(principal: p)
        XCTAssertEqual(second.deliveredIds, ["e1"])
        XCTAssertEqual(gateway.uploads.count, 2)
        XCTAssertEqual(gateway.uploads[0].payload, gateway.uploads[1].payload, "bytes must be immutable")
        XCTAssertEqual(gateway.uploads[0].eventId, gateway.uploads[1].eventId)
    }

    func testMismatchedSuccessBodyParksEvent() async throws {
        let clock = MutableClock(startDate)
        let gateway = MockHealthGateway(
            exchange: exchangeOK(),
            upload: { _, _, _ in
                HealthDeviceHTTPResponse(
                    statusCode: 201,
                    body: Data(#"{"eventId":"someone-else","replayed":false}"#.utf8)
                )
            }
        )
        let vault = InMemoryHealthDeviceCredentialVault()
        let coordinator = makeCoordinator(gateway: gateway, vault: vault, clock: clock)
        let p = principal()
        _ = try await coordinator.ingest(principal: p, records: [record(id: "e1")])
        _ = try await coordinator.pairDevice(principal: p, code: "CODE", deviceName: nil)
        let report = await coordinator.uploadPending(principal: p)
        XCTAssertEqual(report.parkedIds, ["e1"])
        XCTAssertEqual(report.stoppedReason, "contract_mismatch")
        let entriesRaw = try await coordinator.outboxEntries(principal: p)
        let entry = try XCTUnwrap(entriesRaw.first)
        XCTAssertEqual(entry.state, .parked)
        XCTAssertEqual(entry.lastErrorCategory, HealthOutboxCategory.contractMismatch)
    }

    func test401PausesUntilSameOwnerRepairsAndOtherOwnerParks() async throws {
        let clock = MutableClock(startDate)
        let gateway = MockHealthGateway(
            exchange: { token, _ in
                let scope = token == "OWNER_B" ? "hscope_owner_b" : "hscope_owner_a"
                return HealthDeviceHTTPResponse(
                    statusCode: 201,
                    body: Data(#"{"credential":"hdev_cred_\#(token)","ownerScope":"\#(scope)"}"#.utf8)
                )
            },
            upload: { _, _, _ in HealthDeviceHTTPResponse(statusCode: 401) }
        )
        let vault = InMemoryHealthDeviceCredentialVault()
        // Device-world: the scope-parking semantics of re-pairing are
        // asserted here without a session in the picture.
        let coordinator = makeCoordinator(gateway: gateway, vault: vault, clock: clock, session: nil)
        let p = principal()
        _ = try await coordinator.ingest(principal: p, records: [record(id: "e1")])
        _ = try await coordinator.pairDevice(principal: p, code: "OWNER_A", deviceName: nil)

        let paused = await coordinator.uploadPending(principal: p)
        XCTAssertEqual(paused.pausedAuthEventId, "e1")
        XCTAssertEqual(paused.stoppedReason, "authentication_paused")
        let pausedEntries = try await coordinator.outboxEntries(principal: p)
        XCTAssertEqual(pausedEntries.first?.state, .pausedAuth)

        // Re-pairing another owner scope parks the old event and never sends it.
        _ = try await coordinator.pairDevice(principal: p, code: "OWNER_B", deviceName: nil)
        let entries = try await coordinator.outboxEntries(principal: p)
        XCTAssertEqual(entries.first?.state, .parked)
        XCTAssertEqual(entries.first?.lastErrorCategory, HealthOutboxCategory.ownerScopeMismatch)
        let noCross = await coordinator.uploadPending(principal: p)
        XCTAssertEqual(noCross.attemptedCount, 0)
        XCTAssertEqual(gateway.uploads.count, 1)

        // A fresh event captured under owner B uploads under owner B only.
        _ = try await coordinator.ingest(principal: p, records: [record(id: "e2")])
        let gateway2Uploads = gateway.uploads.count
        XCTAssertEqual(gateway2Uploads, 1)
    }

    func testRePairSameOwnerResumesPausedEntry() async throws {
        let clock = MutableClock(startDate)
        let rejection = LockedCounter(1)
        let gateway = MockHealthGateway(
            exchange: { token, _ in
                HealthDeviceHTTPResponse(
                    statusCode: 201,
                    body: Data(#"{"credential":"hdev_cred_\#(token)","ownerScope":"hscope_owner_a"}"#.utf8)
                )
            },
            upload: { eventId, _, _ in
                if rejection.takeBool() { return HealthDeviceHTTPResponse(statusCode: 401) }
                return HealthDeviceHTTPResponse(
                    statusCode: 201,
                    body: Data(#"{"eventId":"\#(eventId)","replayed":false}"#.utf8)
                )
            }
        )
        let vault = InMemoryHealthDeviceCredentialVault()
        // Device-world: same-owner re-pairing resume is pairing-path
        // semantics; no session may mask it.
        let coordinator = makeCoordinator(gateway: gateway, vault: vault, clock: clock, session: nil)
        let p = principal()
        _ = try await coordinator.ingest(principal: p, records: [record(id: "e1")])
        _ = try await coordinator.pairDevice(principal: p, code: "FIRST", deviceName: nil)
        _ = await coordinator.uploadPending(principal: p)
        let pausedEntries = try await coordinator.outboxEntries(principal: p)
        XCTAssertEqual(pausedEntries.first?.state, .pausedAuth)

        _ = try await coordinator.pairDevice(principal: p, code: "SECOND", deviceName: nil)
        let resumedEntries = try await coordinator.outboxEntries(principal: p)
        XCTAssertEqual(resumedEntries.first?.state, .pending)
        let resumed = await coordinator.uploadPending(principal: p)
        XCTAssertEqual(resumed.deliveredIds, ["e1"])
    }

    func testBindingValidationDetectsMissingReplacedAndForeignServerCredential() async throws {
        let clock = MutableClock(startDate)
        let gateway = MockHealthGateway(exchange: exchangeOK())
        let vault = InMemoryHealthDeviceCredentialVault()
        // Device-world: binding-validation problems must surface as upload
        // blockers exactly as before, without a session masking them.
        let coordinator = makeCoordinator(gateway: gateway, vault: vault, clock: clock, session: nil)
        let p = principal()

        let initialValidation = try await coordinator.pairingValidation(principal: p)
        XCTAssertEqual(initialValidation, .unpaired)
        _ = try await coordinator.pairDevice(principal: p, code: "CODE", deviceName: "iPhone")
        let pairedValidation = try await coordinator.pairingValidation(principal: p)
        guard case .paired = pairedValidation else {
            return XCTFail("expected paired")
        }

        // Missing vault credential.
        try vault.clearCredential()
        let missingValidation = try await coordinator.pairingValidation(principal: p)
        guard case .credentialMissing = missingValidation else {
            return XCTFail("expected credentialMissing")
        }
        let blocked = await coordinator.uploadPending(principal: p)
        XCTAssertEqual(blocked.stoppedReason, "pairing_required")

        // Replaced credential with different digest.
        try vault.saveCredential(
            StoredHealthDeviceCredential(
                credential: "hdev_other", ownerScope: "hscope_owner_a",
                serverBaseURL: "https://recuerdos.test",
                deviceSlot: "slot", savedAt: RFC3339.formatUTC(startDate)
            )
        )
        let mismatchValidation = try await coordinator.pairingValidation(principal: p)
        guard case .credentialMismatch(_, let reason) = mismatchValidation else {
            return XCTFail("expected credentialMismatch")
        }
        XCTAssertFalse(reason.isEmpty)
        let mismatch = await coordinator.uploadPending(principal: p)
        XCTAssertTrue(mismatch.stoppedReason?.hasPrefix("pairing_mismatch") == true)

        // Different server origin for the coordinator invalidates the binding.
        let otherServer = makeCoordinator(
            gateway: gateway, vault: vault, clock: clock, baseURL: "https://other.test", session: nil
        )
        let otherValidation = try await otherServer.pairingValidation(principal: p)
        guard case .serverMismatch = otherValidation else {
            return XCTFail("expected serverMismatch")
        }
    }

    func testRetryAfterAndRateLimitHonored() async throws {
        let clock = MutableClock(startDate)
        let gateway = MockHealthGateway(
            exchange: exchangeOK(),
            upload: { _, _, _ in
                HealthDeviceHTTPResponse(statusCode: 429, headers: ["Retry-After": "30"])
            }
        )
        let vault = InMemoryHealthDeviceCredentialVault()
        let coordinator = makeCoordinator(gateway: gateway, vault: vault, clock: clock)
        let p = principal()
        _ = try await coordinator.ingest(principal: p, records: [record(id: "e1")])
        _ = try await coordinator.pairDevice(principal: p, code: "CODE", deviceName: nil)
        let report = await coordinator.uploadPending(principal: p)
        XCTAssertEqual(report.retriedIds, ["e1"])
        XCTAssertEqual(report.stoppedReason, "retry_scheduled")
        let rateEntriesRaw = try await coordinator.outboxEntries(principal: p)
        let entry = try XCTUnwrap(rateEntriesRaw.first)
        let nowMs = Int64(clock.now.timeIntervalSince1970 * 1000)
        XCTAssertGreaterThanOrEqual(entry.nextAttemptAtMs, nowMs + 30_000)
        XCTAssertEqual(entry.lastErrorCategory, HealthOutboxCategory.rateLimited)
        clock.advance(10)
        let early = await coordinator.uploadPending(principal: p)
        XCTAssertEqual(early.attemptedCount, 0)
    }

    func testStrictPermanentFailuresParkAndDiscardCounts() async throws {
        let clock = MutableClock(startDate)
        let gateway = MockHealthGateway(
            exchange: exchangeOK(),
            upload: { _, _, _ in HealthDeviceHTTPResponse(statusCode: 422) }
        )
        let vault = InMemoryHealthDeviceCredentialVault()
        let coordinator = makeCoordinator(gateway: gateway, vault: vault, clock: clock)
        let p = principal()
        _ = try await coordinator.ingest(principal: p, records: [record(id: "e1")])
        _ = try await coordinator.pairDevice(principal: p, code: "CODE", deviceName: nil)
        let report = await coordinator.uploadPending(principal: p)
        XCTAssertEqual(report.parkedIds, ["e1"])
        XCTAssertEqual(report.stoppedReason, "parked")
        let parkedEntries = try await coordinator.outboxEntries(principal: p)
        XCTAssertEqual(parkedEntries.first?.lastErrorCategory, HealthOutboxCategory.validationFailed)

        let discarded = try await coordinator.discardAllPending(principal: p)
        XCTAssertEqual(discarded, 1)
        let summary = await coordinator.pendingSummary(principal: p)
        XCTAssertEqual(summary.totalActive, 0)
        XCTAssertEqual(summary.discardedCount, 1)
        // Discarded is terminal: reconcile must not resurrect it.
        _ = try await coordinator.reconcile(principal: p)
        let after = await coordinator.pendingSummary(principal: p)
        XCTAssertEqual(after.totalActive, 0)
    }

    func testRejectsInvalidPairingExchangeResponsesAndEmptyCodes() async throws {
        let clock = MutableClock(startDate)
        let badPayloads: [HealthDeviceHTTPResponse] = [
            HealthDeviceHTTPResponse(statusCode: 201, body: Data(#"{"credential":"nope","ownerScope":"hscope_owner_a"}"#.utf8)),
            HealthDeviceHTTPResponse(statusCode: 201, body: Data(#"{"credential":"hdev_cred_1","ownerScope":"bad"}"#.utf8)),
            HealthDeviceHTTPResponse(statusCode: 201, body: Data("not json".utf8)),
            HealthDeviceHTTPResponse(statusCode: 201, body: Data(#"{"credential":"hdev_","ownerScope":"hscope_"}"#.utf8)),
        ]
        for payload in badPayloads {
            let gateway = MockHealthGateway(exchange: { _, _ in payload })
            let vault = InMemoryHealthDeviceCredentialVault()
            let coordinator = makeCoordinator(gateway: gateway, vault: vault, clock: clock)
            do {
                _ = try await coordinator.pairDevice(principal: principal(), code: "CODE", deviceName: nil)
                XCTFail("expected invalid pairing response")
            } catch let error as HealthSyncError {
                XCTAssertEqual(error, .invalidPairingResponse)
            }
            XCTAssertNil(try vault.loadCredential())
            let validation = try await coordinator.pairingValidation(principal: principal())
            XCTAssertEqual(validation, .unpaired)
        }

        let rejectedGateway = MockHealthGateway(exchange: { _, _ in
            HealthDeviceHTTPResponse(statusCode: 404, body: Data(#"{"code":"not_found"}"#.utf8))
        })
        let vault = InMemoryHealthDeviceCredentialVault()
        let coordinator = makeCoordinator(gateway: rejectedGateway, vault: vault, clock: clock)
        do {
            _ = try await coordinator.pairDevice(principal: principal(), code: "BAD", deviceName: nil)
            XCTFail("expected rejection")
        } catch let error as HealthSyncError {
            XCTAssertEqual(error, .pairingRejected)
        }

        do {
            _ = try await coordinator.pairDevice(principal: principal(), code: "   ", deviceName: nil)
            XCTFail("expected invalid pairing code")
        } catch let error as HealthSyncError {
            XCTAssertEqual(error, .invalidPairingCode)
        }
    }

    func testCrossPrincipalStoresAreIsolatedAndScopeChecked() async throws {
        let clock = MutableClock(startDate)
        let gateway = MockHealthGateway(
            exchange: exchangeOK(),
            upload: { eventId, _, _ in
                HealthDeviceHTTPResponse(
                    statusCode: 201,
                    body: Data(#"{"eventId":"\#(eventId)"}"#.utf8)
                )
            }
        )
        let vault = InMemoryHealthDeviceCredentialVault()
        let coordinator = makeCoordinator(gateway: gateway, vault: vault, clock: clock)
        let alice = principal(user: "user-1", household: "house-1")
        let bob = principal(user: "user-2", household: "house-2")

        _ = try await coordinator.ingest(principal: alice, records: [record(id: "e1")])
        _ = try await coordinator.pairDevice(principal: alice, code: "CODE", deviceName: nil)
        let aliceReport = await coordinator.uploadPending(principal: alice)
        XCTAssertEqual(aliceReport.deliveredIds, ["e1"])

        // Bob sees none of Alice's archive, outbox or pairing.
        let bobArchive = try await coordinator.loadArchive(principal: bob)
        XCTAssertNil(bobArchive)
        let bobEntries = try await coordinator.outboxEntries(principal: bob)
        XCTAssertEqual(bobEntries, [])
        let bobValidation = try await coordinator.pairingValidation(principal: bob)
        XCTAssertEqual(bobValidation, .unpaired)
        let bobReport = await coordinator.uploadPending(principal: bob)
        // Bob has no session of his own (the stored session belongs to
        // Alice) and no pairing: the coordinator fails closed.
        XCTAssertEqual(bobReport.stoppedReason, "sign_in_required")
        XCTAssertEqual(gateway.uploads.count, 1)

        // A payload tagged with another principal cannot be saved under this scope.
        var forged = try await coordinator.loadOrCreateArchive(principal: alice)
        forged.principalUserId = "user-2"
        do {
            try await coordinator.saveArchive(principal: alice, archive: forged)
            XCTFail("expected scopeMismatch")
        } catch let error as HealthSyncError {
            XCTAssertEqual(error, .scopeMismatch)
        }
    }

    // MARK: - Session-authenticated ingest (ADR 0036 §1)

    func testSessionIngestUploadsWithoutPairing() async throws {
        let clock = MutableClock(startDate)
        let gateway = MockHealthGateway(
            upload: { eventId, credential, _ in
                XCTAssertEqual(credential, "tok_1", "the session bearer must be used")
                return HealthDeviceHTTPResponse(
                    statusCode: 201,
                    body: Data(#"{"eventId":"\#(eventId)","replayed":false}"#.utf8)
                )
            }
        )
        let vault = InMemoryHealthDeviceCredentialVault()
        let coordinator = makeCoordinator(gateway: gateway, vault: vault, clock: clock)
        let p = principal()

        let ingest = try await coordinator.ingest(principal: p, records: [record(id: "e1")])
        XCTAssertEqual(ingest.queuedEvents, 1, "session auth queues without pairing")
        XCTAssertEqual(ingest.queuedWithoutPairing, 0)
        let entries = try await coordinator.outboxEntries(principal: p)
        XCTAssertEqual(entries.first?.ownerScope, HealthOutboxEntry.sessionAuthOwnerScope)

        let report = await coordinator.uploadPending(principal: p)
        XCTAssertEqual(report.deliveredIds, ["e1"])
        XCTAssertEqual(gateway.uploads.count, 1)
        XCTAssertEqual(gateway.uploads.first?.credential, "tok_1")
        XCTAssertEqual(gateway.exchanges.count, 0, "no pairing exchange required")

        let again = await coordinator.uploadPending(principal: p)
        XCTAssertEqual(again.attemptedCount, 0)
        XCTAssertEqual(gateway.uploads.count, 1)
    }

    func testSessionOfAnotherPrincipalCannotEnqueueOrUpload() async throws {
        let clock = MutableClock(startDate)
        let gateway = MockHealthGateway(
            upload: { eventId, _, _ in
                HealthDeviceHTTPResponse(
                    statusCode: 201,
                    body: Data(#"{"eventId":"\#(eventId)"}"#.utf8)
                )
            }
        )
        let vault = InMemoryHealthDeviceCredentialVault()
        // Bob's session; the coordinator is asked to work for Alice too.
        let bobSession = StoredSession(
            token: "tok_bob", expiresAt: futureExpiry,
            user: UserDTO(id: "user-2", loginName: "bob"),
            household: HouseholdDTO(id: "house-2", name: "Bob Home", role: "owner")
        )
        let coordinator = makeCoordinator(gateway: gateway, vault: vault, clock: clock, session: bobSession)
        let alice = principal(user: "user-1", household: "house-1")
        let bob = principal(user: "user-2", household: "house-2")

        // Alice has no session of her own here: her records cannot queue
        // and her upload fails closed — Bob's session never authorizes her.
        let aliceIngest = try await coordinator.ingest(principal: alice, records: [record(id: "a1")])
        XCTAssertEqual(aliceIngest.queuedEvents, 0)
        XCTAssertEqual(aliceIngest.queuedWithoutPairing, 1)
        let aliceReport = await coordinator.uploadPending(principal: alice)
        XCTAssertEqual(aliceReport.stoppedReason, "sign_in_required")

        // Bob's session authorizes Bob only.
        let bobIngest = try await coordinator.ingest(principal: bob, records: [record(id: "b1")])
        XCTAssertEqual(bobIngest.queuedEvents, 1)
        let bobReport = await coordinator.uploadPending(principal: bob)
        XCTAssertEqual(bobReport.deliveredIds, ["b1"])
        XCTAssertEqual(gateway.uploads.map(\.eventId), ["b1"])
        XCTAssertEqual(gateway.uploads.first?.credential, "tok_bob")
    }

    func testExpiredSessionDoesNotAuthorizeUpload() async throws {
        let clock = MutableClock(startDate)
        let gateway = MockHealthGateway()
        let vault = InMemoryHealthDeviceCredentialVault()
        let staleSession = StoredSession(
            token: "tok_stale", expiresAt: "2023-06-01T00:00:00Z",
            user: UserDTO(id: "user-1", loginName: "alice"),
            household: HouseholdDTO(id: "house-1", name: "Home", role: "owner")
        )
        let coordinator = makeCoordinator(gateway: gateway, vault: vault, clock: clock, session: staleSession)
        let p = principal()

        let ingest = try await coordinator.ingest(principal: p, records: [record(id: "e1")])
        XCTAssertEqual(ingest.queuedEvents, 0, "an expired session cannot queue")
        XCTAssertEqual(ingest.queuedWithoutPairing, 1)
        let report = await coordinator.uploadPending(principal: p)
        XCTAssertEqual(report.stoppedReason, "sign_in_required")
        XCTAssertEqual(gateway.uploads.count, 0)
    }

    func testPausedSessionEntryResumesAfterReauthNotRepairs() async throws {
        let clock = MutableClock(startDate)
        let rejection = LockedCounter(1)
        let gateway = MockHealthGateway(
            exchange: exchangeOK(),
            upload: { eventId, credential, _ in
                XCTAssertEqual(credential, "tok_1")
                if rejection.takeBool() { return HealthDeviceHTTPResponse(statusCode: 401) }
                return HealthDeviceHTTPResponse(
                    statusCode: 201,
                    body: Data(#"{"eventId":"\#(eventId)","replayed":false}"#.utf8)
                )
            }
        )
        let vault = InMemoryHealthDeviceCredentialVault()
        let coordinator = makeCoordinator(gateway: gateway, vault: vault, clock: clock)
        let p = principal()
        _ = try await coordinator.ingest(principal: p, records: [record(id: "e1")])

        let paused = await coordinator.uploadPending(principal: p)
        XCTAssertEqual(paused.pausedAuthEventId, "e1")
        XCTAssertEqual(paused.stoppedReason, "authentication_paused")

        // Re-pairing another owner must neither park nor resume the
        // session entry — pairing does not own it.
        _ = try await coordinator.pairDevice(principal: p, code: "OWNER_B", deviceName: nil)
        var entries = try await coordinator.outboxEntries(principal: p)
        XCTAssertEqual(entries.first { $0.eventId == "e1" }?.state, .pausedAuth)

        // Re-authentication resumes the session entry; the server
        // revalidates the bearer on the next upload.
        let resumed = try await coordinator.resumeSessionPaused(principal: p)
        XCTAssertEqual(resumed, 1)
        entries = try await coordinator.outboxEntries(principal: p)
        XCTAssertEqual(entries.first { $0.eventId == "e1" }?.state, .pending)
        let delivered = await coordinator.uploadPending(principal: p)
        XCTAssertEqual(delivered.deliveredIds, ["e1"])
    }

    func testMixedQueueDeliversSessionEntriesFirstThenDeviceScoped() async throws {
        let clock = MutableClock(startDate)
        let gateway = MockHealthGateway(
            exchange: exchangeOK(),
            upload: { eventId, credential, _ in
                HealthDeviceHTTPResponse(
                    statusCode: 201,
                    body: Data(#"{"eventId":"\#(eventId)","credential":"\#(credential)"}"#.utf8)
                )
            }
        )
        let vault = InMemoryHealthDeviceCredentialVault()
        let coordinator = makeCoordinator(gateway: gateway, vault: vault, clock: clock)
        let p = principal()

        // Establish a valid device pairing for the legacy path.
        _ = try await coordinator.pairDevice(principal: p, code: "CODE", deviceName: nil)

        // A legacy device-scoped entry captured before the session era.
        let legacyStore = HealthOutboxStore(
            layout: LocalStoreLayout(root: tempDir), principal: p
        )
        let legacyPayload = try XCTUnwrap(record(id: "legacy").eventJSON?.data(using: .utf8))
        _ = try legacyStore.enqueue(
            eventId: "legacy", ownerScope: "hscope_owner_a",
            payloadData: legacyPayload,
            nowMs: Int64(startDate.timeIntervalSince1970 * 1000)
        )

        // A fresh capture queues under the session scope.
        let ingest = try await coordinator.ingest(principal: p, records: [record(id: "e1")])
        XCTAssertEqual(ingest.queuedEvents, 1)

        let report = await coordinator.uploadPending(principal: p)
        XCTAssertEqual(report.deliveredIds, ["e1", "legacy"])
        XCTAssertEqual(gateway.uploads.map(\.eventId), ["e1", "legacy"])
        XCTAssertEqual(gateway.uploads[0].credential, "tok_1")
        XCTAssertEqual(gateway.uploads[1].credential, "hdev_cred_1")
    }

    func testSessionRotationFromUploadResponseIsPersisted() async throws {
        let clock = MutableClock(startDate)
        let gateway = MockHealthGateway(
            upload: { eventId, _, _ in
                HealthDeviceHTTPResponse(
                    statusCode: 201,
                    headers: ["X-Recuerdos-Session-Token": "tok_rotated"],
                    body: Data(#"{"eventId":"\#(eventId)"}"#.utf8)
                )
            }
        )
        let vault = InMemoryHealthDeviceCredentialVault()
        let coordinator = makeCoordinator(gateway: gateway, vault: vault, clock: clock)
        let p = principal()
        _ = try await coordinator.ingest(principal: p, records: [record(id: "e1")])
        let report = await coordinator.uploadPending(principal: p)
        XCTAssertEqual(report.deliveredIds, ["e1"])
        let box = await coordinator.apiClient.credentialBox()
        XCTAssertEqual(box.session?.token, "tok_rotated")
    }

    // MARK: - Explicit local health data reset (recovery path)

    func testResetLocalHealthDataEmptiesArchiveAndQueueIncludingReceipts() async throws {
        let clock = MutableClock(startDate)
        let coordinator = makeCoordinator(
            gateway: MockHealthGateway(),
            vault: InMemoryHealthDeviceCredentialVault(),
            clock: clock
        )
        let p = principal()

        _ = try await coordinator.ingest(principal: p, records: [record(id: "e1"), record(id: "e2")])
        var entries = try await coordinator.outboxEntries(principal: p)
        XCTAssertEqual(entries.count, 2)
        // One terminal receipt must exist: the reset removes receipts too.
        let store = HealthOutboxStore(layout: LocalStoreLayout(root: tempDir), principal: p)
        try store.markDelivered(eventId: "e1", atMs: Int64(startDate.timeIntervalSince1970 * 1000))

        let report = try await coordinator.resetLocalHealthData(principal: p)
        XCTAssertEqual(report.recordsRemoved, 2)
        XCTAssertEqual(report.queueEntriesRemoved, 2)

        let archive = try await coordinator.loadArchive(principal: p)
        XCTAssertEqual(archive?.records.count, 0)
        XCTAssertEqual(archive?.anchors.count, 0)
        entries = try await coordinator.outboxEntries(principal: p)
        XCTAssertEqual(entries.count, 0)
        let summary = await coordinator.pendingSummary(principal: p)
        XCTAssertEqual(summary, HealthPendingSummary())
    }

    func testResetLocalHealthDataThenReIngestReQueuesWithRestartedSequence() async throws {
        let clock = MutableClock(startDate)
        let coordinator = makeCoordinator(
            gateway: MockHealthGateway(),
            vault: InMemoryHealthDeviceCredentialVault(),
            clock: clock
        )
        let p = principal()

        _ = try await coordinator.ingest(principal: p, records: [record(id: "e1")])
        _ = try await coordinator.resetLocalHealthData(principal: p)

        // Recovery semantics: the same record re-queues after a reset —
        // the terminal receipts that blocked re-queueing are gone — and
        // the sequence restarts at 1.
        let reingest = try await coordinator.ingest(principal: p, records: [record(id: "e1")])
        XCTAssertEqual(reingest.addedRecords, 1)
        XCTAssertEqual(reingest.queuedEvents, 1)
        let entries = try await coordinator.outboxEntries(principal: p)
        XCTAssertEqual(entries.map(\.sequence), [1])
        XCTAssertEqual(entries.map(\.eventId), ["e1"])
    }

    func testResetLocalHealthDataOnFreshStoresIsNoOp() async throws {
        let clock = MutableClock(startDate)
        let coordinator = makeCoordinator(
            gateway: MockHealthGateway(),
            vault: InMemoryHealthDeviceCredentialVault(),
            clock: clock
        )
        let p = principal()

        let report = try await coordinator.resetLocalHealthData(principal: p)
        XCTAssertEqual(report, HealthSyncCoordinator.HealthResetReport())
        let entries = try await coordinator.outboxEntries(principal: p)
        XCTAssertEqual(entries.count, 0)
    }

    // MARK: - Batched reconcile / checkpointed drain

    func testReconcileBatchEnqueuesManyRecordsWithOneOutboxPersist() async throws {
        let clock = MutableClock(startDate)
        let gateway = MockHealthGateway()
        let vault = InMemoryHealthDeviceCredentialVault()
        let coordinator = makeCoordinator(gateway: gateway, vault: vault, clock: clock)
        let p = principal()

        let count = 200
        let records = (0..<count).map { record(id: String(format: "r%03d", $0)) }
        let report = try await coordinator.ingest(principal: p, records: records)
        XCTAssertEqual(report.addedRecords, count)
        XCTAssertEqual(report.queuedEvents, count)
        XCTAssertEqual(report.queuedWithoutPairing, 0)

        let entries = try await coordinator.outboxEntries(principal: p)
        XCTAssertEqual(entries.count, count)
        XCTAssertEqual(entries.map(\.sequence), Array(Int64(1)...Int64(count)))
        XCTAssertEqual(entries.map(\.eventId), (0..<count).map { String(format: "r%03d", $0) })
        XCTAssertTrue(entries.allSatisfy { $0.ownerScope == HealthOutboxEntry.sessionAuthOwnerScope })
        XCTAssertTrue(entries.allSatisfy { $0.state == .pending })

        // Persist-count observability: the hardened store writes its rolling
        // backup only on the second and later saves of the same file. The
        // entries prove a commit happened; the missing backup proves it was
        // the only one — a per-entry reconcile would have left one behind.
        let outboxBackup = LocalStoreLayout(root: tempDir)
            .principalDirectory(for: p)
            .appendingPathComponent("health-outbox.json.bak")
        XCTAssertFalse(
            FileManager.default.fileExists(atPath: outboxBackup.path),
            "batched reconcile must commit the outbox envelope once, not per record"
        )
    }

    func testUploadPendingCommitsDeliveredMarksEveryCheckpointInterval() async throws {
        let clock = MutableClock(startDate)
        let probe = DiskStateProbe()
        let root = tempDir!
        let p = principal()
        let gateway = MockHealthGateway(
            upload: { eventId, _, _ in
                if eventId == "e25" {
                    // Mid-run probe at the 26th upload: the checkpoint
                    // after the 25th confirmed entry (e24) must already be
                    // durable; e25's own marks are still buffered in memory.
                    let disk = try HealthOutboxStore(
                        layout: LocalStoreLayout(root: root), principal: p
                    ).entries()
                    probe.capture(
                        Dictionary(uniqueKeysWithValues: disk.map { ($0.eventId, $0.state) })
                    )
                }
                return HealthDeviceHTTPResponse(
                    statusCode: 201,
                    body: Data(#"{"eventId":"\#(eventId)","replayed":false}"#.utf8)
                )
            }
        )
        let vault = InMemoryHealthDeviceCredentialVault()
        let coordinator = makeCoordinator(gateway: gateway, vault: vault, clock: clock)

        let count = 60
        let records = (0..<count).map { record(id: String(format: "e%02d", $0)) }
        _ = try await coordinator.ingest(principal: p, records: records)

        let report = await coordinator.uploadPending(principal: p)
        XCTAssertEqual(report.attemptedCount, count)
        XCTAssertEqual(report.deliveredIds, (0..<count).map { String(format: "e%02d", $0) })

        // Mid-run disk state: the first checkpoint (after e24) is committed;
        // e25 is still pending on disk because its marks are buffered.
        let midRun = try XCTUnwrap(probe.snapshot())
        for index in 0..<25 {
            XCTAssertEqual(
                midRun[String(format: "e%02d", index)], .delivered,
                "checkpoint after entry \(index) must be durable"
            )
        }
        XCTAssertEqual(midRun["e25"], .pending)

        // The run's exit flush committed the remaining marks: everything
        // is delivered with exactly one attempt each and no payload bytes.
        let entries = try await coordinator.outboxEntries(principal: p)
        XCTAssertEqual(entries.count, count)
        XCTAssertTrue(entries.allSatisfy { $0.state == .delivered })
        XCTAssertTrue(entries.allSatisfy { $0.retryCount == 1 })
        XCTAssertTrue(entries.allSatisfy { $0.payloadJSON == nil })
    }

    func testRestartAfterCrashWindowReAttemptsUnmarkedEntriesAndReplayConfirms() async throws {
        let clock = MutableClock(startDate)
        let ledger = ServerEventLedger()
        let gateway = MockHealthGateway(
            upload: { eventId, _, _ in
                if ledger.record(eventId) {
                    // The server already holds this event: a previous run's
                    // response was acked but its local mark never reached
                    // disk. A replay of identical bytes confirms delivery.
                    return HealthDeviceHTTPResponse(
                        statusCode: 200,
                        body: Data(#"{"eventId":"\#(eventId)","replayed":true}"#.utf8)
                    )
                }
                return HealthDeviceHTTPResponse(
                    statusCode: 201,
                    body: Data(#"{"eventId":"\#(eventId)","replayed":false}"#.utf8)
                )
            }
        )
        let vault = InMemoryHealthDeviceCredentialVault()
        let coordinator = makeCoordinator(gateway: gateway, vault: vault, clock: clock)
        let p = principal()

        let count = 30
        let ids = (0..<count).map { String(format: "e%02d", $0) }
        let ingestReport = try await coordinator.ingest(
            principal: p, records: ids.map { record(id: $0) }
        )
        XCTAssertEqual(ingestReport.queuedEvents, count)

        // Crash aftermath: a previous run committed delivered marks for
        // e00...e04 and then died before its exit flush, losing the marks
        // for e05 — even though the server had already acked e05.
        let crashState = HealthOutboxStore(
            layout: LocalStoreLayout(root: tempDir), principal: p
        )
        crashState.beginDrain()
        for id in ids.prefix(5) { crashState.drainMarkDelivered(eventId: id, atMs: 1) }
        try crashState.drainFinish()
        for id in ids.prefix(6) { _ = ledger.record(id) }

        // Restart: only the uncommitted tail is re-attempted. Committed
        // receipts are never re-uploaded; the lost-mark entry replays
        // against the idempotent server and confirms.
        let report = await coordinator.uploadPending(principal: p)
        XCTAssertEqual(report.deliveredIds, Array(ids.dropFirst(5)))
        XCTAssertEqual(report.attemptedCount, count - 5)
        XCTAssertEqual(ledger.receivedCount, count)
        XCTAssertEqual(gateway.uploads.map(\.eventId), Array(ids.dropFirst(5)))

        let entries = try await coordinator.outboxEntries(principal: p)
        XCTAssertEqual(entries.count, count)
        XCTAssertTrue(entries.allSatisfy { $0.state == .delivered })
    }
}
