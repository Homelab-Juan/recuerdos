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

    // MARK: - Batched reconcile enqueue (single-commit)

    func testEnqueueBatchCommitsAllEntriesWithOnePersist() throws {
        let outbox = store()
        let count = 200
        let items = (0..<count).map { index in
            (eventId: "e\(index)", ownerScope: ownerScope, payloadData: payload("e\(index)"))
        }

        let result = try outbox.enqueueBatch(items, nowMs: nowMs)
        XCTAssertEqual(result.queued, count)
        XCTAssertEqual(result.parked, 0)

        let persisted = try outbox.load()
        XCTAssertEqual(persisted.nextSequence, Int64(count) + 1)
        let entries = try outbox.entries()
        XCTAssertEqual(entries.count, count)
        XCTAssertEqual(entries.map(\.sequence), Array(Int64(1)...Int64(count)))
        XCTAssertEqual(entries.map(\.eventId), (0..<count).map { "e\($0)" })
        XCTAssertTrue(entries.allSatisfy { $0.state == .pending })
        XCTAssertTrue(entries.allSatisfy { $0.ownerScope == ownerScope })
        XCTAssertTrue(entries.allSatisfy {
            $0.payloadFingerprint == SHA256.hexDigest(of: payload($0.eventId))
        })

        // Persist-count observability: HardenedJSONStore writes its rolling
        // backup only on the second and later saves of the same file. The
        // entries above prove a commit happened, and the absence of a
        // backup proves it was the only one — per-entry persistence would
        // have left a backup behind.
        let outboxBackup = LocalStoreLayout(root: tempDir)
            .principalDirectory(for: principal())
            .appendingPathComponent("health-outbox.json.bak")
        XCTAssertFalse(
            FileManager.default.fileExists(atPath: outboxBackup.path),
            "batch enqueue must commit the envelope once, not per entry"
        )

        // The batch is idempotent: replaying the same items changes nothing.
        let replay = try outbox.enqueueBatch(items, nowMs: nowMs + 1)
        XCTAssertEqual(replay.queued, 0)
        XCTAssertEqual(replay.parked, 0)
        XCTAssertEqual(try outbox.entries().count, count)
    }

    func testEnqueueBatchPreservesPerEntryCollisionAndScopeSemantics() throws {
        let outbox = store()
        _ = try outbox.enqueue(eventId: "e1", ownerScope: ownerScope, payloadData: payload("e1"), nowMs: nowMs)
        _ = try outbox.enqueue(eventId: "e2", ownerScope: ownerScope, payloadData: payload("e2"), nowMs: nowMs)
        _ = try outbox.enqueue(eventId: "receipt", ownerScope: ownerScope, payloadData: payload("receipt"), nowMs: nowMs)
        try outbox.markDelivered(eventId: "receipt", atMs: nowMs)

        let items: [(eventId: String, ownerScope: String, payloadData: Data)] = [
            // Existing non-terminal, same scope, different bytes →
            // contract-mismatch park.
            (
                eventId: "e1", ownerScope: ownerScope,
                payloadData: Data(#"{"contractVersion":"2.0","eventId":"e1","kind":"workout"}"#.utf8)
            ),
            // Duplicate id inside the batch: e1 is now parked (non-terminal);
            // same scope + original fingerprint meets it as already-queued.
            (eventId: "e1", ownerScope: ownerScope, payloadData: payload("e1")),
            // Existing non-terminal under another scope → owner-scope park.
            (eventId: "e2", ownerScope: "hscope_owner-b", payloadData: payload("e2")),
            // Brand new → queued with owner-scope stamping + fingerprint.
            (eventId: "e9", ownerScope: ownerScope, payloadData: payload("e9")),
            // Terminal receipt, same scope → receipted skip, no mutation.
            (eventId: "receipt", ownerScope: ownerScope, payloadData: payload("receipt")),
            // Terminal receipt, different scope → collision outcome counted,
            // but the terminal entry itself is never rewritten.
            (eventId: "receipt", ownerScope: "hscope_owner-b", payloadData: payload("receipt")),
        ]

        let result = try outbox.enqueueBatch(items, nowMs: nowMs)
        XCTAssertEqual(result.queued, 1)
        XCTAssertEqual(result.parked, 3)

        let entries = try outbox.entries()
        let e1 = try XCTUnwrap(entries.first { $0.eventId == "e1" })
        XCTAssertEqual(e1.state, .parked)
        XCTAssertEqual(e1.lastErrorCategory, HealthOutboxCategory.contractMismatch)
        let e2 = try XCTUnwrap(entries.first { $0.eventId == "e2" })
        XCTAssertEqual(e2.state, .parked)
        XCTAssertEqual(e2.lastErrorCategory, HealthOutboxCategory.ownerScopeMismatch)
        let receipt = try XCTUnwrap(entries.first { $0.eventId == "receipt" })
        XCTAssertEqual(receipt.state, .delivered, "terminal receipts are never rewritten by a batch")
        XCTAssertNil(receipt.payloadJSON)
        XCTAssertNil(receipt.payloadFingerprint)
        let e9 = try XCTUnwrap(entries.first { $0.eventId == "e9" })
        XCTAssertEqual(e9.state, .pending)
        XCTAssertEqual(e9.ownerScope, ownerScope)
        XCTAssertEqual(e9.payloadFingerprint, SHA256.hexDigest(of: payload("e9")))
        XCTAssertEqual(e9.nextAttemptAtMs, nowMs, "enqueue stamping seeds nextAttempt like the single API")
    }

    func testEnqueueBatchRejectsInvalidItemAtomically() throws {
        let outbox = store()
        _ = try outbox.enqueue(eventId: "e1", ownerScope: ownerScope, payloadData: payload("e1"), nowMs: nowMs)

        XCTAssertThrowsError(
            try outbox.enqueueBatch([
                (eventId: "e2", ownerScope: ownerScope, payloadData: payload("e2")),
                (eventId: "", ownerScope: ownerScope, payloadData: payload("e3")),
            ], nowMs: nowMs)
        ) { error in
            XCTAssertEqual(error as? HealthOutboxError, .invalidState)
        }

        // The batch failed before touching the envelope: nothing committed.
        let entries = try outbox.entries()
        XCTAssertEqual(entries.count, 1)
        XCTAssertEqual(entries.first?.eventId, "e1")
    }

    func testEnqueueBatchKeepsCrossPrincipalIsolation() throws {
        let alice = store(user: "alice")
        let bob = store(user: "bob")

        let result = try alice.enqueueBatch([
            (eventId: "e1", ownerScope: ownerScope, payloadData: payload("e1")),
            (eventId: "e2", ownerScope: ownerScope, payloadData: payload("e2")),
        ], nowMs: nowMs)
        XCTAssertEqual(result.queued, 2)
        XCTAssertEqual(try alice.entries().count, 2)

        // Bob's namespace is untouched, including for the new selection API.
        XCTAssertEqual(try bob.entries(), [])
        let bobSnapshot = try bob.deliverableSnapshot(
            nowMs: nowMs, hasSessionAuth: true, currentDeviceOwnerScope: ownerScope
        )
        XCTAssertTrue(bobSnapshot.sessionEntries.isEmpty)
        XCTAssertTrue(bobSnapshot.deviceEntries.isEmpty)
        XCTAssertNil(bobSnapshot.deviceScopeMismatchHead)
    }

    // MARK: - Batched drain selection (snapshot)

    func testDeliverableSnapshotSplitsClassesOldestFirstAndBlocksPerClass() throws {
        let outbox = store()
        let session = HealthOutboxEntry.sessionAuthOwnerScope
        _ = try outbox.enqueue(eventId: "s1", ownerScope: session, payloadData: payload("s1"), nowMs: nowMs)
        _ = try outbox.enqueue(eventId: "s2", ownerScope: session, payloadData: payload("s2"), nowMs: nowMs)
        _ = try outbox.enqueue(eventId: "d1", ownerScope: ownerScope, payloadData: payload("d1"), nowMs: nowMs)

        let snapshot = try outbox.deliverableSnapshot(
            nowMs: nowMs, hasSessionAuth: true, currentDeviceOwnerScope: ownerScope
        )
        XCTAssertEqual(snapshot.sessionEntries.map(\.eventId), ["s1", "s2"])
        XCTAssertEqual(snapshot.deviceEntries.map(\.eventId), ["d1"])
        XCTAssertNil(snapshot.deviceScopeMismatchHead)

        // A backing-off session head blocks only the session class; the
        // device class still drains, and no skip-ahead happens.
        try outbox.markRetry(
            eventId: "s1", atMs: nowMs, nextAttemptAtMs: nowMs + 5_000,
            category: HealthOutboxCategory.networkUnavailable
        )
        let blocked = try outbox.deliverableSnapshot(
            nowMs: nowMs, hasSessionAuth: true, currentDeviceOwnerScope: ownerScope
        )
        XCTAssertTrue(blocked.sessionEntries.isEmpty, "a backing-off head must not skip ahead")
        XCTAssertEqual(blocked.deviceEntries.map(\.eventId), ["d1"])

        // No session auth → the session class is never selected (stale
        // session entries stay queued, exactly as in the per-entry loop).
        let noSession = try outbox.deliverableSnapshot(
            nowMs: nowMs, hasSessionAuth: false, currentDeviceOwnerScope: ownerScope
        )
        XCTAssertTrue(noSession.sessionEntries.isEmpty)
        XCTAssertEqual(noSession.deviceEntries.map(\.eventId), ["d1"])

        // No device credential → the device class is never selected.
        let noDevice = try outbox.deliverableSnapshot(
            nowMs: nowMs, hasSessionAuth: true, currentDeviceOwnerScope: nil
        )
        XCTAssertTrue(noDevice.deviceEntries.isEmpty)
        XCTAssertNil(noDevice.deviceScopeMismatchHead)
        XCTAssertTrue(noDevice.sessionEntries.isEmpty, "s1 still blocks the session prefix")
    }

    func testDeliverableSnapshotReportsForeignScopeHeadWithoutParking() throws {
        let outbox = store()
        _ = try outbox.enqueue(eventId: "d1", ownerScope: ownerScope, payloadData: payload("d1"), nowMs: nowMs)
        _ = try outbox.enqueue(eventId: "d2", ownerScope: "hscope_owner-b", payloadData: payload("d2"), nowMs: nowMs)

        // The deliverable prefix stops at the foreign head, which is reported
        // but NOT parked by the snapshot: the park belongs to the drain that
        // actually reaches the device class (mirroring nextReady, which only
        // ran when the session class produced nothing).
        let snapshot = try outbox.deliverableSnapshot(
            nowMs: nowMs, hasSessionAuth: true, currentDeviceOwnerScope: ownerScope
        )
        XCTAssertEqual(snapshot.deviceEntries.map(\.eventId), ["d1"])
        XCTAssertEqual(snapshot.deviceScopeMismatchHead?.eventId, "d2")
        XCTAssertEqual(
            try outbox.entries().first { $0.eventId == "d2" }?.state, .pending,
            "the snapshot must not mutate"
        )

        // The single-entry API keeps its own park behavior (unchanged).
        try outbox.markDelivered(eventId: "d1", atMs: nowMs)
        XCTAssertNil(try outbox.nextReady(nowMs: nowMs, currentOwnerScope: ownerScope))
        let parked = try XCTUnwrap(try outbox.entries().first { $0.eventId == "d2" })
        XCTAssertEqual(parked.state, .parked)
        XCTAssertEqual(parked.lastErrorCategory, HealthOutboxCategory.ownerScopeMismatch)
    }

    // MARK: - Checkpointed drain marks

    func testDrainBatchCheckpointsEveryIntervalAndCommitsAtFinish() throws {
        let outbox = store()
        let count = 60
        let items = (0..<count).map { index in
            (eventId: "e\(index)", ownerScope: ownerScope, payloadData: payload("e\(index)"))
        }
        _ = try outbox.enqueueBatch(items, nowMs: nowMs)
        outbox.beginDrain(checkpointInterval: 25)

        // Simulate a drain run: attempt + delivered per entry, checkpointed
        // every 25 state-changing entries, committed at run end.
        for index in 0..<count {
            let id = "e\(index)"
            outbox.drainMarkAttempt(eventId: id, atMs: nowMs)
            outbox.drainMarkDelivered(eventId: id, atMs: nowMs)
            try outbox.drainCheckpointAfterEntry()
        }
        try outbox.drainFinish()

        let entries = try outbox.entries()
        XCTAssertEqual(entries.count, count)
        XCTAssertTrue(entries.allSatisfy { $0.state == .delivered })
        XCTAssertTrue(entries.allSatisfy { $0.retryCount == 1 })
        XCTAssertTrue(entries.allSatisfy { $0.payloadJSON == nil },
                      "terminal receipts carry no payload bytes")
    }

    func testDrainBatchCrashWindowLosesOnlyUncheckpointedMarks() throws {
        let count = 60
        let items = (0..<count).map { index in
            (eventId: "e\(index)", ownerScope: ownerScope, payloadData: payload("e\(index)"))
        }

        // First "run": entries 0...24 are processed and checkpointed
        // (durable). Entries 25...48 are then marked, but the process dies
        // before the next checkpoint (interval 25) and before the exit
        // flush — losing at most interval - 1 entries' worth of marks,
        // exactly the documented crash window.
        do {
            let outbox = store()
            _ = try outbox.enqueueBatch(items, nowMs: nowMs)
            outbox.beginDrain(checkpointInterval: 25)
            for index in 0..<25 {
                let id = "e\(index)"
                outbox.drainMarkAttempt(eventId: id, atMs: nowMs)
                outbox.drainMarkDelivered(eventId: id, atMs: nowMs)
                // Checkpointed: durable.
                try outbox.drainCheckpointAfterEntry()
            }
            for index in 25..<50 {
                let id = "e\(index)"
                outbox.drainMarkAttempt(eventId: id, atMs: nowMs)
                outbox.drainMarkDelivered(eventId: id, atMs: nowMs)
                // No checkpoint: the crash happens before the next interval
                // boundary and before the exit flush.
            }
        }

        // Restart: the checkpointed marks survived; the uncommitted ones did
        // not, so entries 25...59 are still queued and re-attemptable.
        let reopened = store()
        let entries = try reopened.entries()
        for index in 0..<25 {
            XCTAssertEqual(entries[index].state, .delivered, "e\(index) must be durably delivered")
            XCTAssertEqual(entries[index].retryCount, 1)
        }
        for index in 25..<count {
            XCTAssertEqual(entries[index].state, .pending, "e\(index) lost its uncommitted marks")
            XCTAssertEqual(entries[index].retryCount, 0)
            XCTAssertNotNil(entries[index].payloadJSON, "lost-mark entries keep their payload")
        }

        // The re-attempt run commits the survivors; delivery finishes clean.
        reopened.beginDrain(checkpointInterval: 25)
        for index in 25..<count {
            let id = "e\(index)"
            reopened.drainMarkAttempt(eventId: id, atMs: nowMs)
            reopened.drainMarkDelivered(eventId: id, atMs: nowMs)
            try reopened.drainCheckpointAfterEntry()
        }
        try reopened.drainFinish()
        let final = try reopened.entries()
        XCTAssertTrue(final.allSatisfy { $0.state == .delivered })
    }
}
