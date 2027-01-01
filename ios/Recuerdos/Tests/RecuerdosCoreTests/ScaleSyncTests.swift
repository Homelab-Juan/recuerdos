import Foundation
import XCTest
@testable import RecuerdosCore

// Ported from OkOkScale `OkOkCoreTests/HealthSyncTests.swift`
// (ADR 0036 §3), renamed `HealthSyncTests` → `ScaleSyncTests`.
// Auth-seam adaptation: the excluded pairing identity store is
// replaced by the injectable `ScaleSyncIdentityProviding` fake,
// and transports speak the module's `HTTPRequest`/`HTTPResponse`
// /`TransportFailure` vocabulary. Every assertion is preserved.

/// M10.8 Slices E+F: queue-before-send, crash reconciliation,
/// response-loss replay, retry taxonomy, 401 pause/re-auth,
/// cross-owner isolation. All synthetic; no personal data.
final class ScaleSyncTests: XCTestCase {

    private let slot = "3f2a1b0c-9d8e-4f5a-9b8c-7d6e5f4a3b2c"
    private let scopeA = ScaleTestTokens.scope(0x64)
    private let scopeB = ScaleTestTokens.scope(0x66)
    private let bearerA = ScaleTestTokens.bearerToken(0x62)
    private let bearerA2 = ScaleTestTokens.bearerToken(0x67)
    private let bearerB = ScaleTestTokens.bearerToken(0x68)
    private let base = URL(string: "https://recuerdos.example.com")!

    // MARK: - Fixtures

    private func utcDate(_ day: Int = 15, _ hour: Int = 7) -> Date {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(secondsFromGMT: 0)!
        var c = DateComponents()
        c.year = 2026; c.month = 1; c.day = day; c.hour = hour; c.minute = 30; c.second = 0
        c.nanosecond = 123_000_000
        return calendar.date(from: c)!
    }

    private func measurement(
        id: UUID = UUID(),
        ownerScope: String?,
        date: Date? = nil,
        weight: Float = 70.5,
        withSnapshot: Bool = true,
        capture: Bool = true
    ) -> OkOkMeasurement {
        let snapshot = HealthProfileSnapshot.capture(
            profile: ScaleProfile(age: 41, isMale: false, heightCm: 167),
            status: .userConfigured,
            unitPreferencesReported: nil)
        let captureMeta = capture ? HealthCaptureMetadata.capture(
            profileSnapshot: withSnapshot ? snapshot : nil,
            deviceSlot: slot,
            sourceWeightUnit: .kg,
            from: date ?? utcDate(),
            timeZone: TimeZone(identifier: "Europe/Madrid")!,
            ownerScope: ownerScope
        ) : nil
        return OkOkMeasurement(
            id: id,
            date: date ?? utcDate(),
            reading: OkOkReading(variant: .c0, companyID: 0x4AC0, weightKg: weight,
                                 impedanceOhm: 450, isFinal: true, sourceUnit: .kg),
            composition: OkOkComposition(
                bodyFatPercent: 17.5, waterPercent: 56.5, musclePercent: 44.5,
                visceralFat: 6.5, lbmKg: 57.5, boneKg: 2.5, bmrKcal: 1696,
                proteinPercent: 21.5, metabolicAge: 23),
            capture: captureMeta
        )
    }

    private final class TestClock: @unchecked Sendable {
        private let lock = NSLock()
        var nowMs: Int64
        init(_ nowMs: Int64 = 1_700_000_000_000) { self.nowMs = nowMs }
        func advance(to ms: Int64) { lock.lock(); nowMs = ms; lock.unlock() }
        func read() -> Int64 { lock.lock(); defer { lock.unlock() }; return nowMs }
    }

    private func tempDir() throws -> URL {
        let dir = URL(fileURLWithPath: NSTemporaryDirectory())
            .appendingPathComponent("ScaleSyncTests-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        addTeardownBlock { try? FileManager.default.removeItem(at: dir) }
        return dir
    }

    private func outboxStore(in dir: URL) -> ScaleOutboxStore {
        ScaleOutboxStore(fileURL: dir.appendingPathComponent("health-outbox.json"))
    }

    private func identityProvider(_ identity: ScaleSyncIdentity?) -> ScaleSyncIdentityProviding {
        InMemoryScaleIdentityProvider(storedIdentity: identity)
    }

    private func makeSender(
        transport: HTTPTransport,
        outbox: ScaleOutboxStore,
        identity: ScaleSyncIdentityProviding,
        clock: TestClock,
        baseURL: URL? = nil
    ) -> HealthOutboxSender {
        let fixedBase = baseURL ?? base
        return HealthOutboxSender(
            transport: transport,
            outbox: outbox,
            identityProvider: identity,
            baseURLProvider: { fixedBase },
            nowMsProvider: { clock.read() },
            jitterProvider: { 0 },
            backoff: HealthBackoffPolicy(baseDelaySeconds: 1, maxDelaySeconds: 3600)
        )
    }

    // MARK: - Identity fakes

    /// In-memory session identity provider (replaces the excluded
    /// `InMemoryPairedIdentityStore`). `nil` means no identity.
    private final class InMemoryScaleIdentityProvider: ScaleSyncIdentityProviding, @unchecked Sendable {
        private let lock = NSLock()
        private var stored: ScaleSyncIdentity?

        init(storedIdentity: ScaleSyncIdentity? = nil) {
            self.stored = storedIdentity
        }

        func loadSyncIdentity() throws -> ScaleSyncIdentity? {
            lock.lock()
            defer { lock.unlock() }
            return stored
        }

        func saveIdentity(_ identity: ScaleSyncIdentity) throws {
            lock.lock()
            defer { lock.unlock() }
            stored = identity
        }

        func deleteIdentity() throws {
            lock.lock()
            defer { lock.unlock() }
            stored = nil
        }
    }

    /// Provider whose load always fails: treated exactly like a
    /// missing identity (fail closed, nothing sent).
    private struct ThrowingIdentityProvider: ScaleSyncIdentityProviding {
        func loadSyncIdentity() throws -> ScaleSyncIdentity? {
            throw NSError(domain: "ThrowingIdentityProvider", code: 1, userInfo: nil)
        }
    }

    // MARK: - Fake transports

    private struct RecordedRequest {
        var request: HTTPRequest
        var baseURL: URL
    }

    private final class RecordingTransport: HTTPTransport, @unchecked Sendable {
        private let lock = NSLock()
        private(set) var requests: [RecordedRequest] = []
        var handler: (HTTPRequest) throws -> HTTPResponse

        init(handler: @escaping (HTTPRequest) throws -> HTTPResponse) {
            self.handler = handler
        }

        func send(_ request: HTTPRequest, baseURL: URL) async throws -> HTTPResponse {
            record(request, baseURL: baseURL)
            return try handler(request)
        }

        private func record(_ request: HTTPRequest, baseURL: URL) {
            lock.lock()
            requests.append(RecordedRequest(request: request, baseURL: baseURL))
            lock.unlock()
        }

        var callCount: Int {
            lock.lock()
            defer { lock.unlock() }
            return requests.count
        }

        func bodyText(at index: Int) -> String {
            lock.lock()
            defer { lock.unlock() }
            return String(decoding: requests[index].request.body ?? Data(), as: UTF8.self)
        }

        func lastAuthorizationHeader() -> String? {
            lock.lock()
            defer { lock.unlock() }
            return requests.last?.request.headers["Authorization"]
        }

        func eventIdsSent() -> [String] {
            lock.lock()
            let all = requests
            lock.unlock()
            return all.map { recorded in
                guard let body = recorded.request.body,
                      let object = try? JSONSerialization.jsonObject(with: body) as? [String: Any],
                      let eventId = object["eventId"] as? String else { return "<none>" }
                return eventId
            }
        }
    }

    private static func httpResponse(status: Int, headers: [String: String]? = nil) -> HTTPResponse {
        HTTPResponse(statusCode: status, headers: headers ?? [:])
    }

    private static func ackData(eventId: String, replayed: Bool) -> Data {
        Data("{\"eventId\":\"\(eventId)\",\"replayed\":\(replayed)}".utf8)
    }

    private static func requestEventId(_ request: HTTPRequest) -> String {
        let object = try! JSONSerialization.jsonObject(with: request.body!) as! [String: Any]
        return object["eventId"] as! String
    }

    /// Simulated server with commit-then-lose-response fault
    /// injection: acceptance is durable in `accepted`, the first
    /// response is dropped, identical retries replay.
    private final class FakeServerTransport: HTTPTransport, @unchecked Sendable {
        private let lock = NSLock()
        private(set) var accepted: [String: String] = [:]
        private(set) var bodies: [String] = []
        var loseNextResponse = false

        init() {}

        private func commit(body: String, eventId: String) -> (existing: String?, lose: Bool) {
            lock.lock()
            defer { lock.unlock() }
            bodies.append(body)
            let existing = accepted[eventId]
            if existing == nil { accepted[eventId] = body }
            let lose = loseNextResponse
            if lose { loseNextResponse = false }
            return (existing, lose)
        }

        func send(_ request: HTTPRequest, baseURL: URL) async throws -> HTTPResponse {
            let body = String(decoding: request.body ?? Data(), as: UTF8.self)
            let object = try! JSONSerialization.jsonObject(with: request.body!) as! [String: Any]
            let eventId = object["eventId"] as! String
            let (existing, lose) = commit(body: body, eventId: eventId)
            if lose { throw TransportFailure.timeout } // committed, response lost
            if let existing {
                precondition(existing == body)
                return HTTPResponse(
                    statusCode: 200,
                    headers: ["Idempotent-Replay": "true"],
                    body: Data("{\"eventId\":\"\(eventId)\",\"replayed\":true}".utf8))
            }
            return HTTPResponse(
                statusCode: 201,
                body: Data("{\"eventId\":\"\(eventId)\",\"replayed\":false}".utf8))
        }
    }

    // MARK: - Queue-before-send & exact bytes

    func testQueueBeforeSendExactBytesAuthAndDelivered() async throws {
        let dir = try tempDir()
        let outbox = outboxStore(in: dir)
        let clock = TestClock()
        let m = measurement(ownerScope: scopeA)
        let reconciler = HealthOutboxReconciler(outbox: outbox)
        XCTAssertEqual(try reconciler.enqueue(m, atMs: clock.read()), .enqueued)
        let persisted = try outbox.load().entries[0].payloadJSON!
        XCTAssertFalse(persisted.contains(bearerA))

        let transport = RecordingTransport { request in
            HTTPResponse(statusCode: 201, body: Self.ackData(eventId: Self.requestEventId(request), replayed: false))
        }
        let sender = makeSender(transport: transport, outbox: outbox,
                                identity: identityProvider(ScaleSyncIdentity(bearerToken: bearerA, ownerScope: scopeA)), clock: clock)
        let summary = await sender.deliverEligible()
        XCTAssertEqual(summary.deliveredEventIds, [m.id.uuidString])
        XCTAssertEqual(transport.callCount, 1)
        let recorded = transport.requests[0]
        XCTAssertEqual(recorded.request.method, "POST")
        XCTAssertEqual(
            recorded.request.url(baseURL: recorded.baseURL)?.absoluteString,
            "https://recuerdos.example.com/api/v1/health/measurement-events")
        XCTAssertEqual(recorded.request.headers["Authorization"], "Bearer \(self.bearerA)")
        XCTAssertEqual(recorded.request.headers["Idempotency-Key"], m.id.uuidString)
        XCTAssertEqual(recorded.request.headers["Content-Type"], "application/json")
        XCTAssertEqual(transport.bodyText(at: 0), persisted, "sent bytes are the persisted bytes")
        XCTAssertFalse(persisted.contains(scopeA), "owner scope is never in the ingestion body")
        let snapshot = try outbox.load()
        XCTAssertTrue(snapshot.entries.isEmpty)
        XCTAssertEqual(snapshot.receipts.first?.terminalState, .delivered)
    }

    func testResponseLossRestartAndExactReplayDeliveredExactlyOnce() async throws {
        let dir = try tempDir()
        let clock = TestClock()
        let m = measurement(ownerScope: scopeA)
        let reconciler = HealthOutboxReconciler(outbox: outboxStore(in: dir))
        _ = try reconciler.enqueue(m, atMs: clock.read())
        let persisted = try outboxStore(in: dir).load().entries[0].payloadJSON!

        let server = FakeServerTransport()
        server.loseNextResponse = true
        let identity = identityProvider(ScaleSyncIdentity(bearerToken: bearerA, ownerScope: scopeA))
        let sender1 = makeSender(transport: server, outbox: outboxStore(in: dir), identity: identity, clock: clock)
        let first = await sender1.deliverEligible()
        XCTAssertEqual(first.deliveredEventIds, [])
        XCTAssertEqual(first.retryScheduledEventIds, [m.id.uuidString])
        XCTAssertEqual(server.accepted.count, 1, "server committed despite lost response")

        // Restart: brand-new sender + store over the same files.
        let pending = try outboxStore(in: dir).load().entries[0]
        XCTAssertEqual(pending.retryCount, 1)
        clock.advance(to: pending.nextAttemptAtMs)
        let sender2 = makeSender(transport: server, outbox: outboxStore(in: dir), identity: identity, clock: clock)
        let second = await sender2.deliverEligible()
        XCTAssertEqual(second.deliveredEventIds, [m.id.uuidString])
        XCTAssertEqual(server.accepted.count, 1, "exactly one accepted event server-side")
        XCTAssertEqual(server.bodies.count, 2)
        XCTAssertEqual(server.bodies[0], persisted)
        XCTAssertEqual(server.bodies[1], persisted, "retry sends identical bytes")
        XCTAssertEqual(try outboxStore(in: dir).load().receipts.first?.terminalState, .delivered)
    }

    // MARK: - Reconciliation

    func testCrashBetweenHistoryAndOutboxReconciledAtStartup() async throws {
        let dir = try tempDir()
        let clock = TestClock()
        let m = measurement(ownerScope: scopeA)
        // History committed; crash before outbox enqueue. Only the
        // measurement exists at "startup".
        let reconciler = HealthOutboxReconciler(outbox: outboxStore(in: dir))
        let summary = try reconciler.reconcile(measurements: [m], atMs: clock.read())
        XCTAssertEqual(summary.enqueued, 1)
        // Rebuilding is deterministic: a second reconcile/launch
        // finds the same entry and changes nothing.
        let again = try reconciler.reconcile(measurements: [m], atMs: clock.read() + 1000)
        XCTAssertEqual(again.enqueued, 0)
        XCTAssertEqual(again.alreadyPresent, 1)
        XCTAssertEqual(try outboxStore(in: dir).load().entries.count, 1)
    }

    func testDuplicateFinalizationDoesNotDuplicateQueueEntries() throws {
        let dir = try tempDir()
        let clock = TestClock()
        let outbox = outboxStore(in: dir)
        let reconciler = HealthOutboxReconciler(outbox: outbox)
        var stored: [OkOkMeasurement] = []
        let finalizer = MeasurementFinalizer(
            commit: { stored.append($0) },
            now: { Date(timeIntervalSince1970: 1_700_000_000) },
            timeZone: { TimeZone(identifier: "Europe/Madrid")! }
        )
        let session = finalizer.beginSession()
        let reading = OkOkReading(variant: .c0, companyID: 0x4AC0, weightKg: 70.5,
                                  impedanceOhm: 450, isFinal: true, sourceUnit: .kg)
        let context = CaptureContext(
            profile: ScaleProfile(age: 41, isMale: false, heightCm: 167),
            profileConfigStatus: .userConfigured,
            unitPreferencesReported: nil,
            deviceSlot: slot,
            ownerScope: scopeA)
        guard case .finalized(let finalized) = finalizer.finalize(reading: reading, session: session, context: context) else {
            return XCTFail("must finalize")
        }
        XCTAssertEqual(finalized.capture?.ownerScope, scopeA, "finalizer freezes the scope at capture")
        _ = finalizer.finalize(reading: reading, session: session, context: context) // alreadyFinalized
        XCTAssertEqual(stored.count, 1)
        XCTAssertEqual(try reconciler.enqueue(finalized, atMs: clock.read()), .enqueued)
        XCTAssertEqual(try reconciler.enqueue(finalized, atMs: clock.read()), .alreadyQueued)
        XCTAssertEqual(try outbox.load().entries.count, 1)
    }

    func testBuilderFailureParksAndReconcileStaysParked() throws {
        let dir = try tempDir()
        let clock = TestClock()
        let outbox = outboxStore(in: dir)
        let m = measurement(ownerScope: scopeA, withSnapshot: false)
        let reconciler = HealthOutboxReconciler(outbox: outbox)
        XCTAssertEqual(try reconciler.enqueue(m, atMs: clock.read()),
                       .parkedBuilderFailure(category: HealthOutboxErrorCategory.provenanceIncomplete))
        let snapshot = try outbox.load()
        XCTAssertEqual(snapshot.entries.first?.state, .parked)
        XCTAssertEqual(snapshot.entries.first?.lastErrorCategory, "provenance_incomplete")
        XCTAssertNil(snapshot.entries.first?.payloadJSON)
        // Measurement intact locally; a later launch neither retries
        // the builder nor overwrites the recorded category.
        XCTAssertEqual(try reconciler.enqueue(m, atMs: clock.read() + 1000), .alreadyQueued)
        XCTAssertEqual(try outbox.load().entries.first?.lastErrorCategory, "provenance_incomplete")
    }

    func testSameEventDifferentPayloadCollisionParksFailClosed() throws {
        let dir = try tempDir()
        let clock = TestClock()
        let outbox = outboxStore(in: dir)
        let id = UUID()
        let original = measurement(id: id, ownerScope: scopeA, weight: 70.5)
        let changed = measurement(id: id, ownerScope: scopeA, weight: 80.5)
        let reconciler = HealthOutboxReconciler(outbox: outbox)
        _ = try reconciler.enqueue(original, atMs: clock.read())
        let originalPayload = try outbox.load().entries[0].payloadJSON
        XCTAssertEqual(try reconciler.enqueue(changed, atMs: clock.read()), .collisionParked)
        let snapshot = try outbox.load()
        XCTAssertEqual(snapshot.entries.first?.state, .parked)
        XCTAssertEqual(snapshot.entries.first?.lastErrorCategory, "contract_mismatch")
        XCTAssertEqual(snapshot.entries.first?.payloadJSON, originalPayload, "queued payload never overwritten")
    }

    func testReconcileSkipsLegacyAndUnscoped() throws {
        let dir = try tempDir()
        let clock = TestClock()
        let outbox = outboxStore(in: dir)
        let legacy = measurement(ownerScope: nil, capture: false)
        let unscoped = measurement(ownerScope: nil)
        let summary = try HealthOutboxReconciler(outbox: outbox).reconcile(measurements: [legacy, unscoped], atMs: clock.read())
        XCTAssertEqual(summary.skippedUnscoped, 2)
        XCTAssertEqual(summary.enqueued, 0)
        XCTAssertTrue(try outbox.load().entries.isEmpty)
        XCTAssertEqual(MeasurementSyncStatus.classify(measurement: legacy, snapshot: .empty), .legacyLocalOnly)
        XCTAssertEqual(MeasurementSyncStatus.classify(measurement: unscoped, snapshot: .empty), .localOnlyNotLinked)
    }

    // MARK: - Retry taxonomy

    func testBackoffPolicyPure() {
        let policy = HealthBackoffPolicy(baseDelaySeconds: 2, maxDelaySeconds: 3600)
        XCTAssertEqual(policy.delaySeconds(attempt: 1, jitter: 0), 2)
        XCTAssertEqual(policy.delaySeconds(attempt: 2, jitter: 0), 4)
        XCTAssertEqual(policy.delaySeconds(attempt: 3, jitter: 0), 8)
        XCTAssertEqual(policy.delaySeconds(attempt: 1, jitter: 1), 2.5)
        XCTAssertEqual(policy.delaySeconds(attempt: 30, jitter: 1), 3600, "capped")
    }

    func testNetworkLossAnd5xxRetryWithPersistedBackoffAndNoSkipAhead() async throws {
        let dir = try tempDir()
        let clock = TestClock()
        let outbox = outboxStore(in: dir)
        let first = measurement(ownerScope: scopeA)
        let second = measurement(ownerScope: scopeA, date: utcDate(16))
        let reconciler = HealthOutboxReconciler(outbox: outbox)
        _ = try reconciler.enqueue(first, atMs: clock.read())
        _ = try reconciler.enqueue(second, atMs: clock.read())

        var step = 0
        let transport = RecordingTransport { request in
            step += 1
            if step == 1 { throw TransportFailure.offline }
            return Self.httpResponse(status: 500)
        }
        let sender = makeSender(transport: transport, outbox: outbox,
                                identity: identityProvider(ScaleSyncIdentity(bearerToken: bearerA, ownerScope: scopeA)), clock: clock)
        let run1 = await sender.deliverEligible()
        XCTAssertEqual(run1.retryScheduledEventIds, [first.id.uuidString])
        XCTAssertEqual(run1.attemptedEventIds, [first.id.uuidString], "head blocks: second entry never attempted")
        var entry = try outbox.load().entry(eventId: first.id.uuidString)!
        XCTAssertEqual(entry.lastErrorCategory, "network_unavailable")
        XCTAssertEqual(entry.nextAttemptAtMs, clock.read() + 1000)
        XCTAssertEqual(entry.retryCount, 1)

        clock.advance(to: entry.nextAttemptAtMs)
        let run2 = await sender.deliverEligible()
        XCTAssertEqual(run2.retryScheduledEventIds, [first.id.uuidString])
        entry = try outbox.load().entry(eventId: first.id.uuidString)!
        XCTAssertEqual(entry.lastErrorCategory, "server_error")
        XCTAssertEqual(entry.nextAttemptAtMs, clock.read() + 2000, "exponential backoff persisted")
        XCTAssertEqual(transport.eventIdsSent(), [first.id.uuidString, first.id.uuidString])
    }

    func testRetryAfterHeaderHonored() async throws {
        let dir = try tempDir()
        let clock = TestClock()
        let outbox = outboxStore(in: dir)
        let m = measurement(ownerScope: scopeA)
        _ = try HealthOutboxReconciler(outbox: outbox).enqueue(m, atMs: clock.read())
        let transport = RecordingTransport { _ in
            Self.httpResponse(status: 429, headers: ["Retry-After": "120"])
        }
        let sender = makeSender(transport: transport, outbox: outbox,
                                identity: identityProvider(ScaleSyncIdentity(bearerToken: bearerA, ownerScope: scopeA)), clock: clock)
        let summary = await sender.deliverEligible()
        XCTAssertEqual(summary.retryScheduledEventIds, [m.id.uuidString])
        let entry = try outbox.load().entry(eventId: m.id.uuidString)!
        XCTAssertEqual(entry.lastErrorCategory, "rate_limited")
        XCTAssertEqual(entry.nextAttemptAtMs, clock.read() + 120_000)
    }

    func testPermanentRejectionsParkAndQueueContinues() async throws {
        let dir = try tempDir()
        let clock = TestClock()
        let outbox = outboxStore(in: dir)
        let measurements = (0..<5).map { measurement(ownerScope: scopeA, date: utcDate(15 + $0)) }
        let reconciler = HealthOutboxReconciler(outbox: outbox)
        for m in measurements { _ = try reconciler.enqueue(m, atMs: clock.read()) }
        let statuses = [400, 409, 413, 422, 404]
        var index = 0
        let transport = RecordingTransport { request in
            let status = statuses[index]
            index += 1
            return HTTPResponse(statusCode: status, body: Data("{\"code\":\"x\",\"message\":\"x\"}".utf8))
        }
        let sender = makeSender(transport: transport, outbox: outbox,
                                identity: identityProvider(ScaleSyncIdentity(bearerToken: bearerA, ownerScope: scopeA)), clock: clock)
        let summary = await sender.deliverEligible()
        XCTAssertEqual(summary.parkedEventIds.count, 5, "parked entries are skipped after durable parking")
        let snapshot = try outbox.load()
        let categories = snapshot.entries.map { $0.lastErrorCategory }
        XCTAssertEqual(categories, ["invalid_request", "conflict", "payload_too_large", "validation_failed", "server_rejected"])
        XCTAssertTrue(snapshot.entries.allSatisfy { $0.state == .parked && $0.payloadJSON != nil })
        XCTAssertEqual(index, 5)
    }

    func testMalformedMismatchedAndRedirectAcksNeverDeliver() async throws {
        let phases: [(String, (HTTPRequest) -> HTTPResponse)] = [
            ("201 wrong event", { _ in
                HTTPResponse(statusCode: 201, body: Self.ackData(eventId: UUID().uuidString, replayed: false))
            }),
            ("201 replayed true", { request in
                HTTPResponse(statusCode: 201, body: Self.ackData(eventId: Self.requestEventId(request), replayed: true))
            }),
            ("200 no replay header", { request in
                HTTPResponse(statusCode: 200, body: Self.ackData(eventId: Self.requestEventId(request), replayed: true))
            }),
            ("200 replayed false", { request in
                HTTPResponse(statusCode: 200, headers: ["Idempotent-Replay": "true"],
                             body: Self.ackData(eventId: Self.requestEventId(request), replayed: false))
            }),
            ("201 garbage body", { _ in HTTPResponse(statusCode: 201, body: Data("nope".utf8)) }),
            ("204 no ack", { _ in HTTPResponse(statusCode: 204) }),
            ("302 redirect", { _ in HTTPResponse(statusCode: 302, headers: ["Location": "https://elsewhere.example.com/"]) }),
        ]
        for (name, handler) in phases {
            let dir = try tempDir()
            let clock = TestClock()
            let outbox = outboxStore(in: dir)
            let m = measurement(ownerScope: scopeA)
            _ = try HealthOutboxReconciler(outbox: outbox).enqueue(m, atMs: clock.read())
            let transport = RecordingTransport(handler: handler)
            let sender = makeSender(transport: transport, outbox: outbox,
                                    identity: identityProvider(ScaleSyncIdentity(bearerToken: bearerA, ownerScope: scopeA)), clock: clock)
            let summary = await sender.deliverEligible()
            XCTAssertEqual(summary.deliveredEventIds, [], name)
            XCTAssertEqual(summary.retryScheduledEventIds, [m.id.uuidString], name)
            let entry = try outbox.load().entry(eventId: m.id.uuidString)
            XCTAssertEqual(entry?.state, .retryScheduled, name)
            XCTAssertTrue(try outbox.load().receipts.isEmpty, name)
        }
    }

    func test408RetriesAsTimeout() async throws {
        let dir = try tempDir()
        let clock = TestClock()
        let outbox = outboxStore(in: dir)
        let m = measurement(ownerScope: scopeA)
        _ = try HealthOutboxReconciler(outbox: outbox).enqueue(m, atMs: clock.read())
        let transport = RecordingTransport { _ in Self.httpResponse(status: 408) }
        let sender = makeSender(transport: transport, outbox: outbox,
                                identity: identityProvider(ScaleSyncIdentity(bearerToken: bearerA, ownerScope: scopeA)), clock: clock)
        _ = await sender.deliverEligible()
        XCTAssertEqual(try outbox.load().entry(eventId: m.id.uuidString)?.lastErrorCategory, "request_timeout")
    }

    // MARK: - 401 pause / re-authentication

    func test401PausesAndSameOwnerRepairResumesWithNewCredential() async throws {
        let dir = try tempDir()
        let clock = TestClock()
        let outbox = outboxStore(in: dir)
        let m = measurement(ownerScope: scopeA)
        _ = try HealthOutboxReconciler(outbox: outbox).enqueue(m, atMs: clock.read())
        let persisted = try outbox.load().entries[0].payloadJSON!

        let transport = RecordingTransport { request in
            if request.headers["Authorization"] == "Bearer \(self.bearerA)" {
                return HTTPResponse(statusCode: 401, body: Data("{\"code\":\"unauthenticated\",\"message\":\"authentication required\"}".utf8))
            }
            return HTTPResponse(statusCode: 201, body: Self.ackData(eventId: Self.requestEventId(request), replayed: false))
        }
        let identities = identityProvider(ScaleSyncIdentity(bearerToken: bearerA, ownerScope: scopeA))
        let sender = makeSender(transport: transport, outbox: outbox, identity: identities, clock: clock)
        let first = await sender.deliverEligible()
        XCTAssertTrue(first.authenticationPaused)
        XCTAssertEqual(first.stopReason, .authenticationPausedNow)
        var snapshot = try outbox.load()
        XCTAssertTrue(snapshot.authenticationPaused)
        XCTAssertEqual(snapshot.entry(eventId: m.id.uuidString)?.state, .pausedAuthentication)

        // While paused, the sender attempts nothing.
        let callsBefore = transport.callCount
        let blocked = await sender.deliverEligible()
        XCTAssertEqual(blocked.stopReason, .authenticationPausePersisted)
        XCTAssertEqual(transport.callCount, callsBefore)

        // Same-owner re-authentication: new bearer token, same scope
        // -> resume.
        try (identities as! InMemoryScaleIdentityProvider).saveIdentity(
            ScaleSyncIdentity(bearerToken: bearerA2, ownerScope: scopeA))
        try outbox.applyVerifiedIdentity(ownerScope: scopeA, atMs: clock.read(), clearAuthenticationPause: true)
        let resumed = await sender.deliverEligible()
        XCTAssertEqual(resumed.deliveredEventIds, [m.id.uuidString])
        XCTAssertEqual(transport.lastAuthorizationHeader(), "Bearer \(self.bearerA2)")
        XCTAssertEqual(transport.bodyText(at: transport.callCount - 1), persisted, "identical body after token rotation")
        snapshot = try outbox.load()
        XCTAssertFalse(snapshot.authenticationPaused)
        XCTAssertEqual(snapshot.receipts.first?.terminalState, .delivered)
    }

    func testDifferentOwnerRepairNeverSendsOldQueue() async throws {
        let dir = try tempDir()
        let clock = TestClock()
        let outbox = outboxStore(in: dir)
        let a1 = measurement(ownerScope: scopeA)
        let a2 = measurement(ownerScope: scopeA, date: utcDate(16))
        let reconciler = HealthOutboxReconciler(outbox: outbox)
        _ = try reconciler.enqueue(a1, atMs: clock.read())
        _ = try reconciler.enqueue(a2, atMs: clock.read())

        // Structural guard even before re-auth bookkeeping: a sender
        // holding B's identity cannot touch A's entries.
        let transport = RecordingTransport { request in
            HTTPResponse(statusCode: 201, body: Self.ackData(eventId: Self.requestEventId(request), replayed: false))
        }
        let identitiesB = identityProvider(ScaleSyncIdentity(bearerToken: bearerB, ownerScope: scopeB))
        let senderB = makeSender(transport: transport, outbox: outbox, identity: identitiesB, clock: clock)
        let blocked = await senderB.deliverEligible()
        XCTAssertEqual(transport.callCount, 0)
        XCTAssertEqual(blocked.deliveredEventIds, [])
        XCTAssertEqual(try outbox.load().entry(eventId: a1.id.uuidString)?.state, .pending)

        // Full re-auth flow parks A's queue; B's new capture sends.
        try outbox.applyVerifiedIdentity(ownerScope: scopeB, atMs: clock.read(), clearAuthenticationPause: true)
        let b1 = measurement(ownerScope: scopeB, date: utcDate(17))
        _ = try reconciler.enqueue(b1, atMs: clock.read())
        let delivered = await senderB.deliverEligible()
        XCTAssertEqual(delivered.deliveredEventIds, [b1.id.uuidString])
        XCTAssertEqual(transport.eventIdsSent(), [b1.id.uuidString], "A payloads never sent under B")
        let snapshot = try outbox.load()
        XCTAssertEqual(snapshot.entry(eventId: a1.id.uuidString)?.state, .parked)
        XCTAssertEqual(snapshot.entry(eventId: a1.id.uuidString)?.lastErrorCategory, "owner_scope_mismatch")
        XCTAssertEqual(snapshot.entry(eventId: a2.id.uuidString)?.state, .parked)
        XCTAssertTrue(snapshot.hasOwnerScopeMismatch)
    }

    func testUnverifiedOrMissingIdentitySendsNothing() async throws {
        let dir = try tempDir()
        let clock = TestClock()
        let outbox = outboxStore(in: dir)
        let m = measurement(ownerScope: scopeA)
        _ = try HealthOutboxReconciler(outbox: outbox).enqueue(m, atMs: clock.read())
        let transport = RecordingTransport { _ in Self.httpResponse(status: 201) }

        // Provider with no identity stored (signed out).
        let none = makeSender(transport: transport, outbox: outbox,
                              identity: InMemoryScaleIdentityProvider(), clock: clock)
        let noneSummary = await none.deliverEligible()
        XCTAssertEqual(noneSummary.stopReason, .noVerifiedIdentity)

        // Provider whose load fails (corrupt/expired store): same stop.
        let failing = makeSender(transport: transport, outbox: outbox,
                                 identity: ThrowingIdentityProvider(), clock: clock)
        let failingSummary = await failing.deliverEligible()
        XCTAssertEqual(failingSummary.stopReason, .noVerifiedIdentity)
        XCTAssertEqual(transport.callCount, 0)
    }

    func testInvalidServerURLSendsNothing() async throws {
        let dir = try tempDir()
        let clock = TestClock()
        let outbox = outboxStore(in: dir)
        let m = measurement(ownerScope: scopeA)
        _ = try HealthOutboxReconciler(outbox: outbox).enqueue(m, atMs: clock.read())
        let transport = RecordingTransport { _ in Self.httpResponse(status: 201) }
        let sender = makeSender(transport: transport, outbox: outbox,
                                identity: identityProvider(ScaleSyncIdentity(bearerToken: bearerA, ownerScope: scopeA)),
                                clock: clock, baseURL: URL(string: "http://example.com")!)
        let invalidSummary = await sender.deliverEligible()
        XCTAssertEqual(invalidSummary.stopReason, .invalidServerURL)
        XCTAssertEqual(transport.callCount, 0)
    }

    func testHeadOfLineNotYetDueBlocksLaterDueEntries() async throws {
        let dir = try tempDir()
        let clock = TestClock()
        let outbox = outboxStore(in: dir)
        let first = measurement(ownerScope: scopeA)
        let second = measurement(ownerScope: scopeA, date: utcDate(16))
        let reconciler = HealthOutboxReconciler(outbox: outbox)
        _ = try reconciler.enqueue(first, atMs: clock.read())
        _ = try reconciler.enqueue(second, atMs: clock.read())
        try outbox.markRetryScheduled(eventId: first.id.uuidString, nextAttemptAtMs: clock.read() + 60_000, category: "server_error")
        let transport = RecordingTransport { request in
            HTTPResponse(statusCode: 201, body: Self.ackData(eventId: Self.requestEventId(request), replayed: false))
        }
        let sender = makeSender(transport: transport, outbox: outbox,
                                identity: identityProvider(ScaleSyncIdentity(bearerToken: bearerA, ownerScope: scopeA)), clock: clock)
        let summary = await sender.deliverEligible()
        XCTAssertEqual(summary.attemptedEventIds, [])
        XCTAssertEqual(transport.callCount, 0, "creation order: due later entry must not skip the head")
    }

    func testDeliveryFollowsCreationOrder() async throws {
        let dir = try tempDir()
        let clock = TestClock()
        let outbox = outboxStore(in: dir)
        let ms = (0..<3).map { measurement(ownerScope: scopeA, date: utcDate(15 + $0)) }
        let reconciler = HealthOutboxReconciler(outbox: outbox)
        for m in ms { _ = try reconciler.enqueue(m, atMs: clock.read()) }
        let transport = RecordingTransport { request in
            HTTPResponse(statusCode: 201, body: Self.ackData(eventId: Self.requestEventId(request), replayed: false))
        }
        let sender = makeSender(transport: transport, outbox: outbox,
                                identity: identityProvider(ScaleSyncIdentity(bearerToken: bearerA, ownerScope: scopeA)), clock: clock)
        let summary = await sender.deliverEligible()
        XCTAssertEqual(summary.deliveredEventIds, ms.map { $0.id.uuidString })
        XCTAssertEqual(transport.eventIdsSent(), ms.map { $0.id.uuidString })
    }

    // MARK: - Status classification

    func testSyncStatusClassification() throws {
        let dir = try tempDir()
        let clock = TestClock()
        let outbox = outboxStore(in: dir)
        let waiting = measurement(ownerScope: scopeA)
        let synced = measurement(ownerScope: scopeA, date: utcDate(16))
        let discarded = measurement(ownerScope: scopeA, date: utcDate(17))
        let parked = measurement(ownerScope: scopeA, date: utcDate(18))
        let paused = measurement(ownerScope: scopeA, date: utcDate(19))
        let reconciler = HealthOutboxReconciler(outbox: outbox)
        for m in [waiting, synced, discarded, parked, paused] { _ = try reconciler.enqueue(m, atMs: clock.read()) }
        try outbox.markDelivered(eventId: synced.id.uuidString, atMs: clock.read())
        _ = try outbox.discard(eventId: discarded.id.uuidString, atMs: clock.read())
        try outbox.markParked(eventId: parked.id.uuidString, category: "validation_failed")
        try outbox.pauseAuthentication(eventId: paused.id.uuidString)
        try outbox.markRetryScheduled(eventId: waiting.id.uuidString, nextAttemptAtMs: clock.read() + 1000, category: "server_error")

        let snapshot = try outbox.load()
        XCTAssertEqual(MeasurementSyncStatus.classify(measurement: waiting, snapshot: snapshot), .retryScheduled)
        XCTAssertEqual(MeasurementSyncStatus.classify(measurement: synced, snapshot: snapshot), .synced)
        XCTAssertEqual(MeasurementSyncStatus.classify(measurement: discarded, snapshot: snapshot), .discarded)
        XCTAssertEqual(MeasurementSyncStatus.classify(measurement: parked, snapshot: snapshot), .parked(category: "validation_failed"))
        XCTAssertEqual(MeasurementSyncStatus.classify(measurement: paused, snapshot: snapshot), .authenticationPaused)
        XCTAssertEqual(MeasurementSyncStatus.classify(measurement: waiting, snapshot: snapshot, syncingEventId: waiting.id), .syncing)
        // Display text carries no identifiers.
        for status in [MeasurementSyncStatus.synced, .waiting, .parked(category: "validation_failed"), .discarded] {
            XCTAssertFalse(status.displayText.contains(scopeA))
            XCTAssertFalse(status.displayText.contains(bearerA))
        }
    }

    func testSameEventDifferentScopeCollisionParksFailClosed() throws {
        // Review M3: the scope is not in the payload, so identical
        // bytes under a different captured scope must still be a
        // collision — never attributed to the queued entry's owner.
        let dir = try tempDir()
        let clock = TestClock()
        let outbox = outboxStore(in: dir)
        let id = UUID()
        let a = measurement(id: id, ownerScope: scopeA)
        let b = measurement(id: id, ownerScope: scopeB)
        let reconciler = HealthOutboxReconciler(outbox: outbox)
        _ = try reconciler.enqueue(a, atMs: clock.read())
        XCTAssertEqual(try reconciler.enqueue(b, atMs: clock.read()), .collisionParked)
        let snapshot = try outbox.load()
        XCTAssertEqual(snapshot.entries.count, 1)
        XCTAssertEqual(snapshot.entries.first?.ownerScope, scopeA)
        XCTAssertEqual(snapshot.entries.first?.state, .parked)
        XCTAssertEqual(snapshot.entries.first?.lastErrorCategory, "contract_mismatch")
    }

    func testSenderStopsWhenIdentityRemovedMidRun() async throws {
        // Review M4: removing the session identity mid-run stops the
        // loop before the next entry — no stale-identity drain.
        let dir = try tempDir()
        let clock = TestClock()
        let outbox = outboxStore(in: dir)
        let first = measurement(ownerScope: scopeA)
        let second = measurement(ownerScope: scopeA, date: utcDate(16))
        let reconciler = HealthOutboxReconciler(outbox: outbox)
        _ = try reconciler.enqueue(first, atMs: clock.read())
        _ = try reconciler.enqueue(second, atMs: clock.read())
        let identities = identityProvider(ScaleSyncIdentity(bearerToken: bearerA, ownerScope: scopeA))
        let transport = RecordingTransport { request in
            // Simulate the user signing out right after the first
            // upload lands.
            _ = try? (identities as! InMemoryScaleIdentityProvider).deleteIdentity()
            return HTTPResponse(statusCode: 201, body: Self.ackData(eventId: Self.requestEventId(request), replayed: false))
        }
        let sender = makeSender(transport: transport, outbox: outbox, identity: identities, clock: clock)
        let summary = await sender.deliverEligible()
        XCTAssertEqual(summary.deliveredEventIds, [first.id.uuidString])
        XCTAssertEqual(summary.stopReason, .configurationChanged)
        XCTAssertEqual(transport.eventIdsSent(), [first.id.uuidString], "second entry not attempted after removal")
        XCTAssertEqual(try outbox.load().entry(eventId: second.id.uuidString)?.state, .pending)
    }

    func testReceiptPreventsReenqueueAfterHistoryRestore() throws {
        // A delivered/discarded measurement that reappears in
        // history (e.g. backup restore) must not be re-queued.
        let dir = try tempDir()
        let clock = TestClock()
        let outbox = outboxStore(in: dir)
        let m = measurement(ownerScope: scopeA)
        _ = try HealthOutboxReconciler(outbox: outbox).enqueue(m, atMs: clock.read())
        try outbox.markDelivered(eventId: m.id.uuidString, atMs: clock.read())
        let summary = try HealthOutboxReconciler(outbox: outbox).reconcile(measurements: [m], atMs: clock.read() + 5000)
        XCTAssertEqual(summary.enqueued, 0)
        XCTAssertEqual(summary.alreadyPresent, 1)
        XCTAssertTrue(try outbox.load().entries.isEmpty)
    }
}