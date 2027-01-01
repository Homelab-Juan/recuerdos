import Foundation
import XCTest
@testable import RecuerdosCore

final class HealthOutboxTests: XCTestCase {
    private var tempDir: URL!
    private let nowMs: Int64 = 1_700_000_000_000
    private let ownerScope = "hscope_owner-a"

    override func setUpWithError() throws {
        tempDir = FileManager.default.temporaryDirectory
            .appendingPathComponent("recuerdos-health-outbox-tests-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(at: tempDir, withIntermediateDirectories: true)
    }

    override func tearDownWithError() throws {
        try? FileManager.default.removeItem(at: tempDir)
    }

    private func principal(user: String = "u1", household: String = "h1") -> Principal {
        Principal(userId: user, loginName: "alice", householdId: household, householdName: "Home", role: "owner")
    }

    private func store(user: String = "u1") -> HealthOutboxStore {
        HealthOutboxStore(layout: LocalStoreLayout(root: tempDir), principal: principal(user: user))
    }

    private func payload(_ id: String) -> Data {
        Data(#"{"contractVersion":"2.0","eventId":"\#(id)","kind":"activity_sample"}"#.utf8)
    }

    func testEnqueuePersistsBytesAndDeduplicatesIdenticalReplay() throws {
        let outbox = store()
        XCTAssertEqual(
            try outbox.enqueue(eventId: "e1", ownerScope: ownerScope, payloadData: payload("e1"), nowMs: nowMs),
            .enqueued(sequence: 1)
        )
        XCTAssertEqual(
            try outbox.enqueue(eventId: "e1", ownerScope: ownerScope, payloadData: payload("e1"), nowMs: nowMs + 1),
            .alreadyQueuedSamePayload
        )
        let entries = try outbox.entries()
        XCTAssertEqual(entries.count, 1)
        XCTAssertEqual(entries[0].payloadJSON, String(decoding: payload("e1"), as: UTF8.self))
        XCTAssertEqual(entries[0].payloadFingerprint, SHA256.hexDigest(of: payload("e1")))
        XCTAssertEqual(entries[0].ownerScope, ownerScope)
    }

    func testSameEventDifferentBytesOrScopeParksFailClosed() throws {
        let outbox = store()
        _ = try outbox.enqueue(eventId: "e1", ownerScope: ownerScope, payloadData: payload("e1"), nowMs: nowMs)
        XCTAssertEqual(
            try outbox.enqueue(
                eventId: "e1", ownerScope: ownerScope,
                payloadData: Data(#"{"contractVersion":"2.0","eventId":"e1","kind":"workout"}"#.utf8),
                nowMs: nowMs
            ),
            .collisionParked
        )
        let parked = try XCTUnwrap(try outbox.entries().first)
        XCTAssertEqual(parked.state, .parked)
        XCTAssertEqual(parked.lastErrorCategory, HealthOutboxCategory.contractMismatch)

        let second = store()
        _ = try second.enqueue(eventId: "e2", ownerScope: ownerScope, payloadData: payload("e2"), nowMs: nowMs)
        XCTAssertEqual(
            try second.enqueue(
                eventId: "e2", ownerScope: "hscope_owner-b", payloadData: payload("e2"), nowMs: nowMs
            ),
            .collisionParked
        )
        let e2 = try XCTUnwrap(try second.entries().first { $0.eventId == "e2" })
        XCTAssertEqual(e2.lastErrorCategory, HealthOutboxCategory.ownerScopeMismatch)
    }

    func testOwnerScopeMismatchParksHeadAndNeverSendsAcrossPrincipals() throws {
        let outbox = store()
        _ = try outbox.enqueue(eventId: "e1", ownerScope: ownerScope, payloadData: payload("e1"), nowMs: nowMs)
        XCTAssertNil(try outbox.nextReady(nowMs: nowMs, currentOwnerScope: "hscope_owner-b"))
        XCTAssertEqual(try outbox.entries().first?.state, .parked)
        XCTAssertEqual(try outbox.entries().first?.lastErrorCategory, HealthOutboxCategory.ownerScopeMismatch)
        XCTAssertNil(try outbox.nextReady(nowMs: nowMs, currentOwnerScope: ownerScope))
    }

    func testRetryBackoffRespectsHeadOfLineAndReceiptDropsPayload() throws {
        let outbox = store()
        _ = try outbox.enqueue(eventId: "e1", ownerScope: ownerScope, payloadData: payload("e1"), nowMs: nowMs)
        _ = try outbox.enqueue(eventId: "e2", ownerScope: ownerScope, payloadData: payload("e2"), nowMs: nowMs)
        try outbox.markAttempt(eventId: "e1", atMs: nowMs)
        try outbox.markRetry(eventId: "e1", atMs: nowMs, nextAttemptAtMs: nowMs + 5_000, category: HealthOutboxCategory.serverError)
        XCTAssertNil(try outbox.nextReady(nowMs: nowMs + 1_000, currentOwnerScope: ownerScope))
        XCTAssertEqual(try outbox.nextReady(nowMs: nowMs + 5_000, currentOwnerScope: ownerScope)?.eventId, "e1")

        try outbox.markDelivered(eventId: "e1", atMs: nowMs + 5_000)
        let receipt = try XCTUnwrap(try outbox.receipt(eventId: "e1"))
        XCTAssertEqual(receipt.state, .delivered)
        XCTAssertNil(receipt.payloadJSON)
        XCTAssertNil(receipt.payloadFingerprint)
        XCTAssertEqual(
            try outbox.enqueue(eventId: "e1", ownerScope: ownerScope, payloadData: payload("e1"), nowMs: nowMs + 6_000),
            .alreadyReceipted
        )
        XCTAssertEqual(try outbox.nextReady(nowMs: nowMs + 6_000, currentOwnerScope: ownerScope)?.eventId, "e2")
    }

    func testPausedAuthResumesOnlySameOwnerScope() throws {
        let outbox = store()
        _ = try outbox.enqueue(eventId: "e1", ownerScope: ownerScope, payloadData: payload("e1"), nowMs: nowMs)
        _ = try outbox.enqueue(eventId: "e2", ownerScope: "hscope_owner-b", payloadData: payload("e2"), nowMs: nowMs)
        try outbox.markPausedAuth(eventId: "e1")
        try outbox.markPausedAuth(eventId: "e2")
        XCTAssertEqual(try outbox.resumePausedAfterPairing(ownerScope: ownerScope), 1)
        let entries = try outbox.entries()
        XCTAssertEqual(entries[0].state, .pending)
        XCTAssertEqual(entries[1].state, .parked)
        XCTAssertEqual(entries[1].lastErrorCategory, HealthOutboxCategory.ownerScopeMismatch)
        XCTAssertEqual(
            try outbox.nextReady(nowMs: nowMs + 1, currentOwnerScope: ownerScope)?.eventId,
            "e1"
        )
    }

    func testDiscardAllPendingKeepsReceiptsAndDropsPayloads() throws {
        let outbox = store()
        _ = try outbox.enqueue(eventId: "e1", ownerScope: ownerScope, payloadData: payload("e1"), nowMs: nowMs)
        _ = try outbox.enqueue(eventId: "e2", ownerScope: ownerScope, payloadData: payload("e2"), nowMs: nowMs)
        try outbox.markDelivered(eventId: "e1", atMs: nowMs)
        XCTAssertEqual(try outbox.discardAllPending(), 1)
        let entries = try outbox.entries()
        XCTAssertEqual(entries.map(\.state), [.delivered, .discarded])
        XCTAssertNil(entries[1].payloadJSON)
        XCTAssertNil(try outbox.oldestActive())
    }

    func testCrossPrincipalOutboxIsolation() throws {
        let alice = store(user: "alice")
        let bob = store(user: "bob")
        _ = try alice.enqueue(eventId: "e1", ownerScope: ownerScope, payloadData: payload("e1"), nowMs: nowMs)
        XCTAssertEqual(try bob.entries().count, 0)
        XCTAssertNil(try bob.oldestActive())
    }

    // MARK: - Session-attributed entries (ADR 0036 §1)

    func testSessionReadyQueueIsScopedToSessionEntries() throws {
        let outbox = store()
        let session = HealthOutboxEntry.sessionAuthOwnerScope
        _ = try outbox.enqueue(eventId: "s1", ownerScope: session, payloadData: payload("s1"), nowMs: nowMs)
        _ = try outbox.enqueue(eventId: "d1", ownerScope: ownerScope, payloadData: payload("d1"), nowMs: nowMs)

        // The session queue sees only session entries.
        XCTAssertEqual(try outbox.nextSessionReady(nowMs: nowMs)?.eventId, "s1")
        // The device queue skips session entries entirely (never parks them).
        XCTAssertEqual(try outbox.nextReady(nowMs: nowMs, currentOwnerScope: ownerScope)?.eventId, "d1")
        let entries = try outbox.entries()
        XCTAssertEqual(
            entries.first { $0.eventId == "s1" }?.state, .pending,
            "device drain must not park session entries"
        )

        // A backing-off session head blocks only the session queue.
        try outbox.markRetry(
            eventId: "s1", atMs: nowMs, nextAttemptAtMs: nowMs + 5_000,
            category: HealthOutboxCategory.networkUnavailable
        )
        XCTAssertNil(try outbox.nextSessionReady(nowMs: nowMs + 1_000))
        XCTAssertEqual(try outbox.nextSessionReady(nowMs: nowMs + 5_000)?.eventId, "s1")
    }

    func testSessionPauseResumeIsIndependentOfPairing() throws {
        let outbox = store()
        let session = HealthOutboxEntry.sessionAuthOwnerScope
        _ = try outbox.enqueue(eventId: "s1", ownerScope: session, payloadData: payload("s1"), nowMs: nowMs)
        _ = try outbox.enqueue(eventId: "d1", ownerScope: ownerScope, payloadData: payload("d1"), nowMs: nowMs)
        try outbox.markPausedAuth(eventId: "s1")
        try outbox.markPausedAuth(eventId: "d1")

        // Re-pairing resumes the scoped entry and leaves the session entry alone.
        XCTAssertEqual(try outbox.resumePausedAfterPairing(ownerScope: ownerScope), 1)
        XCTAssertEqual(try outbox.entries().first { $0.eventId == "s1" }?.state, .pausedAuth)
        XCTAssertEqual(try outbox.entries().first { $0.eventId == "d1" }?.state, .pending)

        // Re-authentication resumes the session entry.
        XCTAssertEqual(try outbox.resumePausedForSessionAuth(), 1)
        XCTAssertEqual(try outbox.entries().first { $0.eventId == "s1" }?.state, .pending)

        // Nothing paused remains: both resumes are no-ops, and a foreign
        // re-pair cannot touch the (now pending) entries.
        XCTAssertEqual(try outbox.resumePausedForSessionAuth(), 0)
        XCTAssertEqual(try outbox.resumePausedAfterPairing(ownerScope: "hscope_other"), 0)
    }
}
