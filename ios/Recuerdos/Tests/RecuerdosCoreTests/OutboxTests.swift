import Foundation
import XCTest
@testable import RecuerdosCore

final class OutboxTests: XCTestCase {
    private var tempDir: URL!
    private let nowMs: Int64 = 1_700_000_000_000

    override func setUpWithError() throws {
        tempDir = FileManager.default.temporaryDirectory
            .appendingPathComponent("recuerdos-outbox-tests-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(at: tempDir, withIntermediateDirectories: true)
    }

    override func tearDownWithError() throws {
        try? FileManager.default.removeItem(at: tempDir)
    }

    private func principal(user: String = "u1", household: String = "h1") -> Principal {
        Principal(userId: user, loginName: "alice", householdId: household, householdName: "Home", role: "owner")
    }

    private func store(_ p: Principal? = nil) -> OutboxStore {
        OutboxStore(layout: LocalStoreLayout(root: tempDir), principal: p ?? principal())
    }

    func testEnqueuePersistsExactBytesAndOrder() throws {
        let outbox = store()
        let body = Data(#"{"id":"tx1","amountMinor":-1234}"#.utf8)
        XCTAssertEqual(
            try outbox.enqueue(
                id: "m1", operation: "create_transaction", method: "POST",
                path: "/api/v1/finance/transactions", body: body,
                idempotencyKey: "idem-1", nowMs: nowMs
            ),
            .enqueued(sequence: 1)
        )
        let second = Data(#"{"id":"tx2","amountMinor":-500}"#.utf8)
        XCTAssertEqual(
            try outbox.enqueue(
                id: "m2", operation: "create_transaction", method: "POST",
                path: "/api/v1/finance/transactions", body: second,
                idempotencyKey: "idem-2", nowMs: nowMs + 1
            ),
            .enqueued(sequence: 2)
        )

        // Durable across reopening the store.
        let reopened = store()
        let entries = try reopened.entries()
        XCTAssertEqual(entries.map(\.id), ["m1", "m2"])
        XCTAssertEqual(entries[0].body, body)
        XCTAssertEqual(entries[0].bodyFingerprint, SHA256.hexDigest(of: body))
        XCTAssertEqual(entries[0].idempotencyKey, "idem-1")
        XCTAssertEqual(entries[1].sequence, 2)
        XCTAssertEqual(try reopened.oldestActive()?.id, "m1")
    }

    func testDuplicateEnqueueSamePayloadIsIdempotentDifferentPayloadFails() throws {
        let outbox = store()
        let body = Data("one".utf8)
        _ = try outbox.enqueue(
            id: "m1", operation: "op", method: "POST", path: "/p",
            body: body, idempotencyKey: "k1", nowMs: nowMs
        )
        XCTAssertEqual(
            try outbox.enqueue(
                id: "m1", operation: "op", method: "POST", path: "/p",
                body: body, idempotencyKey: "k1", nowMs: nowMs
            ),
            .alreadyQueuedSamePayload
        )
        XCTAssertThrowsError(
            try outbox.enqueue(
                id: "m1", operation: "op", method: "POST", path: "/p",
                body: Data("two".utf8), idempotencyKey: "k1", nowMs: nowMs
            )
        ) { error in
            XCTAssertEqual(error as? OutboxError, .duplicateIdWithDifferentPayload)
        }
    }

    func testHeadOfLineBlockingRetryAndConflict() throws {
        let outbox = store()
        for index in 1...2 {
            _ = try outbox.enqueue(
                id: "m\(index)", operation: "op", method: "POST", path: "/p",
                body: Data("body\(index)".utf8), idempotencyKey: "k\(index)", nowMs: nowMs
            )
        }
        try outbox.markAttempt(id: "m1", atMs: nowMs)
        try outbox.markRetry(id: "m1", atMs: nowMs, nextAttemptAtMs: nowMs + 10_000, category: "server_error")
        XCTAssertNil(try outbox.nextReady(nowMs: nowMs + 5_000), "later entries must not overtake scheduled head")
        XCTAssertEqual(try outbox.nextReady(nowMs: nowMs + 10_000)?.id, "m1")

        try outbox.markConflict(id: "m1", details: "record_conflict")
        XCTAssertNil(try outbox.nextReady(nowMs: nowMs + 100_000))
        let summaryEntries = try outbox.entries()
        XCTAssertEqual(summaryEntries[0].state, .conflict)
        XCTAssertEqual(summaryEntries[0].conflictDetails, "record_conflict")
        XCTAssertEqual(summaryEntries[1].state, .pending)
    }

    func testReapplyReplacesBodyAndKeyOnlyForConflictOrParked() throws {
        let outbox = store()
        _ = try outbox.enqueue(
            id: "m1", operation: "op", method: "PATCH", path: "/p",
            body: Data("old".utf8), idempotencyKey: "k1", expectedRevision: 1, nowMs: nowMs
        )
        XCTAssertThrowsError(
            try outbox.reapply(
                id: "m1", body: Data("new".utf8), idempotencyKey: "k2",
                expectedRevision: 2, nowMs: nowMs
            )
        ) { error in
            XCTAssertEqual(error as? OutboxError, .invalidState)
        }
        try outbox.markConflict(id: "m1", details: "record_conflict")
        try outbox.reapply(
            id: "m1", body: Data("new".utf8), idempotencyKey: "k2",
            expectedRevision: 2, nowMs: nowMs + 1
        )
        let entry = try outbox.entry(id: "m1")
        XCTAssertEqual(entry?.state, .pending)
        XCTAssertEqual(entry?.body, Data("new".utf8))
        XCTAssertEqual(entry?.bodyFingerprint, SHA256.hexDigest(of: Data("new".utf8)))
        XCTAssertEqual(entry?.idempotencyKey, "k2")
        XCTAssertEqual(entry?.expectedRevision, 2)
        XCTAssertEqual(entry?.attemptCount, 0)
        XCTAssertNil(entry?.conflictDetails)
    }

    func testDeliveredReceiptPreventsReenqueueAndCannotBeDiscarded() throws {
        let outbox = store()
        _ = try outbox.enqueue(
            id: "m1", operation: "op", method: "POST", path: "/p",
            body: Data("one".utf8), idempotencyKey: "k1", nowMs: nowMs
        )
        try outbox.markDelivered(id: "m1", atMs: nowMs + 100, responseSummary: "ok")
        XCTAssertEqual(try outbox.activeEntries().count, 0)
        XCTAssertEqual(try outbox.entries().count, 1, "terminal receipt is retained")
        XCTAssertEqual(
            try outbox.enqueue(
                id: "m1", operation: "op", method: "POST", path: "/p",
                body: Data("one".utf8), idempotencyKey: "k1", nowMs: nowMs
            ),
            .alreadyTerminal
        )
        XCTAssertThrowsError(try outbox.discard(id: "m1")) { error in
            XCTAssertEqual(error as? OutboxError, .invalidState)
        }
    }

    func testAuthPauseResumeAndLogoutDiscard() throws {
        let outbox = store()
        for index in 1...3 {
            _ = try outbox.enqueue(
                id: "m\(index)", operation: "op", method: "POST", path: "/p",
                body: Data("b\(index)".utf8), idempotencyKey: "k\(index)", nowMs: nowMs
            )
        }
        try outbox.markPausedAuth(id: "m1")
        try outbox.markPausedAuth(id: "m2")
        XCTAssertNil(try outbox.nextReady(nowMs: nowMs + 999_999))
        XCTAssertEqual(try outbox.resumePausedAuth(), 2)
        XCTAssertEqual(try outbox.nextReady(nowMs: nowMs + 999_999)?.id, "m1")

        XCTAssertEqual(try outbox.discardAllPending(), 3)
        let entries = try outbox.entries()
        XCTAssertTrue(entries.allSatisfy { $0.state == .discarded })
        XCTAssertNil(try outbox.oldestActive())
    }

    func testCrossPrincipalIsolation() throws {
        let alice = store(principal(user: "alice", household: "home"))
        let bob = store(principal(user: "bob", household: "home"))
        _ = try alice.enqueue(
            id: "m1", operation: "op", method: "POST", path: "/p",
            body: Data("alice".utf8), idempotencyKey: "k1", nowMs: nowMs
        )
        XCTAssertEqual(try bob.entries().count, 0)
        XCTAssertNil(try bob.oldestActive())
        _ = try bob.enqueue(
            id: "m1", operation: "op", method: "POST", path: "/p",
            body: Data("bob".utf8), idempotencyKey: "k1", nowMs: nowMs
        )
        XCTAssertEqual(try alice.entries().first?.body, Data("alice".utf8))
        XCTAssertEqual(try bob.entries().first?.body, Data("bob".utf8))
    }

    func testCorruptOutboxFailsClosed() throws {
        let outbox = store()
        _ = try outbox.enqueue(
            id: "m1", operation: "op", method: "POST", path: "/p",
            body: Data("one".utf8), idempotencyKey: "k1", nowMs: nowMs
        )
        let dir = LocalStoreLayout(root: tempDir).principalDirectory(for: principal())
        try Data("corrupt".utf8).write(to: dir.appendingPathComponent("finance-outbox.json"))
        XCTAssertThrowsError(try outbox.entries())
        XCTAssertThrowsError(
            try outbox.enqueue(
                id: "m2", operation: "op", method: "POST", path: "/p",
                body: Data("two".utf8), idempotencyKey: "k2", nowMs: nowMs
            )
        ) { error in
            XCTAssertEqual(error as? OutboxError, .storage("store_unavailable"))
        }
    }
}
