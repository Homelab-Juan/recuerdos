import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif
import XCTest
@testable import RecuerdosCore

// Ported from OkOkScale `OkOkCoreTests/HealthSyncE2ETests.swift`
// (ADR 0036 §3), renamed `HealthSyncE2ETests` → `ScaleSyncE2ETests`.
// Auth-seam adaptation: the real pairing exchange (excluded
// `PairingClient`/`PairedIdentity`) is replaced by the harness
// supplying the session bearer token + owner scope directly via
// env (ADR 0036 §1); the transport speaks the module's
// `HTTPRequest`/`HTTPResponse` vocabulary. The scenario itself —
// finalize → durable enqueue → lost-response replay → delivered —
// and every assertion are preserved.

/// M10.8 Slice 12: cross-repository end-to-end harness against a
/// REAL Recuerdos server (session-authenticated ingestion handler,
/// temporary SQLite database). Env-gated: skipped unless the harness
/// script provides:
///
/// - `HEALTH_E2E_BASE_URL`       e.g. http://127.0.0.1:18099
/// - `HEALTH_E2E_SESSION_TOKEN`  bearer token minted for the
///   synthetic E2E owner via the session API (script-side)
/// - `HEALTH_E2E_OWNER_SCOPE`    owner scope the token belongs to
/// - `HEALTH_E2E_SLOT`           client device-slot UUID
/// - `HEALTH_E2E_EVENT_ID_FILE`  path the minted event ID is written
///   to, for the script's server-side exactly-once assertion
///
/// Scenario: session identity (bearer + ownerScope) → finalize a
/// synthetic C0 weigh-in through the real finalizer/history store
/// → durable enqueue → first upload reaches the server and commits
/// but the response is dropped by the wrapping transport → sender
/// restart (new instances, same files) retries the identical bytes
/// → server replay acknowledgement → delivered receipt. The script
/// then asserts the server database lists the event exactly once.
final class ScaleSyncE2ETests: XCTestCase {

    private struct Env: Sendable {
        var baseURL: URL
        var sessionToken: String
        var ownerScope: String
        var slot: String
        var eventIdFile: String
    }

    private func envOrSkip() throws -> Env {
        let environment = ProcessInfo.processInfo.environment
        guard let rawBase = environment["HEALTH_E2E_BASE_URL"],
              let base = RecuerdosServerURL.validatedBaseURL(from: rawBase),
              let token = environment["HEALTH_E2E_SESSION_TOKEN"], !token.isEmpty,
              let scope = environment["HEALTH_E2E_OWNER_SCOPE"], !scope.isEmpty,
              let slot = environment["HEALTH_E2E_SLOT"],
              let eventIdFile = environment["HEALTH_E2E_EVENT_ID_FILE"]
        else {
            throw XCTSkip("HEALTH_E2E_* env not set — run the real-server harness script")
        }
        return Env(baseURL: base, sessionToken: token, ownerScope: scope,
                   slot: slot, eventIdFile: eventIdFile)
    }

    /// Fixed session identity for the E2E run (replaces the excluded
    /// real pairing exchange): the harness mints token + scope.
    private struct FixedScaleIdentityProvider: ScaleSyncIdentityProviding {
        let identity: ScaleSyncIdentity
        func loadSyncIdentity() throws -> ScaleSyncIdentity? { identity }
    }

    /// Test-local URLSession transport speaking the module's
    /// `HTTPRequest`/`HTTPResponse` vocabulary (the app-target
    /// transport is not linkable from the core test target).
    private final class URLSessionScaleTransport: HTTPTransport, @unchecked Sendable {
        private let session: URLSession

        init() {
            let configuration = URLSessionConfiguration.ephemeral
            configuration.httpShouldSetCookies = false
            configuration.httpCookieStorage = nil
            configuration.urlCache = nil
            configuration.requestCachePolicy = .reloadIgnoringLocalAndRemoteCacheData
            configuration.timeoutIntervalForRequest = 30
            configuration.timeoutIntervalForResource = 60
            session = URLSession(
                configuration: configuration,
                delegate: NoRedirectDelegate(),
                delegateQueue: nil)
        }

        func send(_ request: HTTPRequest, baseURL: URL) async throws -> HTTPResponse {
            guard let url = request.url(baseURL: baseURL) else {
                throw TransportFailure.invalidURL
            }
            var urlRequest = URLRequest(url: url, timeoutInterval: 30)
            urlRequest.httpMethod = request.method
            for (name, value) in request.headers {
                urlRequest.setValue(value, forHTTPHeaderField: name)
            }
            urlRequest.httpBody = request.body

            let (data, urlResponse): (Data, URLResponse) = try await withCheckedThrowingContinuation { continuation in
                let task = session.dataTask(with: urlRequest) { data, response, error in
                    if let error {
                        continuation.resume(throwing: error)
                        return
                    }
                    guard let response else {
                        continuation.resume(throwing: TransportFailure.other)
                        return
                    }
                    continuation.resume(returning: (data ?? Data(), response))
                }
                task.resume()
            }
            guard let http = urlResponse as? HTTPURLResponse else {
                throw TransportFailure.other
            }
            var headers: [String: String] = [:]
            for (key, value) in http.allHeaderFields {
                headers[String(describing: key)] = String(describing: value)
            }
            return HTTPResponse(statusCode: http.statusCode, headers: headers, body: data)
        }
    }

    /// Never follows a redirect (returns nil), so the token-bearing
    /// request cannot be replayed against a different URL; a 3xx
    /// surfaces to the sender's classifier instead.
    private final class NoRedirectDelegate: NSObject, URLSessionTaskDelegate {
        func urlSession(
            _ session: URLSession,
            task: URLSessionTask,
            willPerformHTTPRedirection response: HTTPURLResponse,
            newRequest request: URLRequest,
            completionHandler: @escaping (URLRequest?) -> Void
        ) {
            completionHandler(nil)
        }
    }

    /// Forwards to the real server but drops the first response
    /// after the request reached it (lost-response fault).
    private final class ResponseLosingTransport: HTTPTransport, @unchecked Sendable {
        private let inner: HTTPTransport
        private let lock = NSLock()
        private var loseNext = true
        private(set) var forwardedBodies: [String] = []

        init(inner: HTTPTransport) { self.inner = inner }

        func send(_ request: HTTPRequest, baseURL: URL) async throws -> HTTPResponse {
            let result = try await inner.send(request, baseURL: baseURL) // server commits here
            if noteForwarded(String(decoding: request.body ?? Data(), as: UTF8.self)) {
                throw TransportFailure.timeout // response lost on the wire
            }
            return result
        }

        /// Records the forwarded body; returns true when this
        /// response must be dropped (first forward only).
        private func noteForwarded(_ body: String) -> Bool {
            lock.lock()
            defer { lock.unlock() }
            forwardedBodies.append(body)
            let lose = loseNext
            loseNext = false
            return lose
        }
    }

    private final class MutableClock: @unchecked Sendable {
        private let lock = NSLock()
        var nowMs: Int64
        init(_ nowMs: Int64) { self.nowMs = nowMs }
        func read() -> Int64 { lock.lock(); defer { lock.unlock() }; return nowMs }
        func advance(to ms: Int64) { lock.lock(); nowMs = ms; lock.unlock() }
    }

    func testRealServerResponseLossReplayDeliversExactlyOnce() async throws {
        let env = try envOrSkip()
        let clock = MutableClock(1_700_000_000_000)

        let dir = URL(fileURLWithPath: NSTemporaryDirectory())
            .appendingPathComponent("ScaleSyncE2E-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        addTeardownBlock { try? FileManager.default.removeItem(at: dir) }

        // 1. Session identity from the harness (replaces the real
        // pairing exchange): bearer token + owner scope.
        let identityProvider = FixedScaleIdentityProvider(
            identity: ScaleSyncIdentity(bearerToken: env.sessionToken, ownerScope: env.ownerScope))
        XCTAssertFalse(env.ownerScope.isEmpty, "harness must supply a non-empty owner scope")

        // 2. Finalize a synthetic weigh-in through the real
        // finalizer + history store, scope frozen at capture.
        let historyStore = MeasurementHistoryStore(fileURL: dir.appendingPathComponent("measurements.json"))
        var history: [OkOkMeasurement] = []
        let finalizer = MeasurementFinalizer(
            commit: { measurement in
                var copy = history
                copy.insert(measurement, at: 0)
                try historyStore.save(copy)
                history = copy
            },
            now: { Date(timeIntervalSince1970: 1768479000) },
            timeZone: { TimeZone(identifier: "Europe/Madrid")! }
        )
        let session = finalizer.beginSession()
        let reading = OkOkReading(variant: .c0, companyID: 0x4AC0, weightKg: 70.5,
                                  impedanceOhm: 450, isFinal: true, sourceUnit: .kg)
        let context = CaptureContext(
            profile: ScaleProfile(age: 41, isMale: false, heightCm: 167),
            profileConfigStatus: .userConfigured,
            unitPreferencesReported: nil,
            deviceSlot: env.slot,
            ownerScope: env.ownerScope)
        guard case .finalized(let measurement) = finalizer.finalize(reading: reading, session: session, context: context) else {
            return XCTFail("synthetic weigh-in must finalize")
        }
        try measurement.id.uuidString.write(toFile: env.eventIdFile, atomically: true, encoding: .utf8)

        // 3. Durable enqueue from the committed history record.
        let outboxFile = dir.appendingPathComponent("health-outbox.json")
        let reconciler = HealthOutboxReconciler(outbox: ScaleOutboxStore(fileURL: outboxFile))
        XCTAssertEqual(try reconciler.enqueue(measurement, atMs: clock.read()), .enqueued)
        let persistedBody = try XCTUnwrap(ScaleOutboxStore(fileURL: outboxFile).load().entries.first?.payloadJSON)

        // 4. First delivery: server commits, response is lost.
        let losing = ResponseLosingTransport(inner: URLSessionScaleTransport())
        let sender1 = HealthOutboxSender(
            transport: losing,
            outbox: ScaleOutboxStore(fileURL: outboxFile),
            identityProvider: identityProvider,
            baseURLProvider: { env.baseURL },
            nowMsProvider: { clock.read() },
            jitterProvider: { 0 },
            backoff: HealthBackoffPolicy(baseDelaySeconds: 1, maxDelaySeconds: 60))
        let first = await sender1.deliverEligible()
        XCTAssertEqual(first.deliveredEventIds, [], "lost response must not mark delivered")
        XCTAssertEqual(first.retryScheduledEventIds, [measurement.id.uuidString])

        // 5. Restart (new store/sender instances, same files) and
        // retry the identical persisted bytes at the due time.
        let pending = try XCTUnwrap(ScaleOutboxStore(fileURL: outboxFile).load().entry(eventId: measurement.id.uuidString))
        clock.advance(to: pending.nextAttemptAtMs)
        let sender2 = HealthOutboxSender(
            transport: losing,
            outbox: ScaleOutboxStore(fileURL: outboxFile),
            identityProvider: identityProvider,
            baseURLProvider: { env.baseURL },
            nowMsProvider: { clock.read() },
            jitterProvider: { 0 },
            backoff: HealthBackoffPolicy(baseDelaySeconds: 1, maxDelaySeconds: 60))
        let second = await sender2.deliverEligible()
        XCTAssertEqual(second.deliveredEventIds, [measurement.id.uuidString], "exact server replay must acknowledge")

        XCTAssertEqual(losing.forwardedBodies.count, 2)
        XCTAssertEqual(losing.forwardedBodies[0], persistedBody)
        XCTAssertEqual(losing.forwardedBodies[1], persistedBody, "retry is byte-identical")
        let snapshot = try ScaleOutboxStore(fileURL: outboxFile).load()
        XCTAssertTrue(snapshot.entries.isEmpty)
        XCTAssertEqual(snapshot.receipts.first?.terminalState, .delivered)
    }
}