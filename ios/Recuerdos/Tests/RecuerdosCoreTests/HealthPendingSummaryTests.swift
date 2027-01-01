import Foundation
import XCTest
@testable import RecuerdosCore

/// Unit coverage for the entries-derived pending summary used by the UI
/// state loader (perf: the summary must come from already-decoded entries,
/// never a second full outbox load).
final class HealthPendingSummaryTests: XCTestCase {
    private func entry(_ id: String, _ state: HealthOutboxState) -> HealthOutboxEntry {
        HealthOutboxEntry(
            eventId: id,
            ownerScope: "scope",
            payloadJSON: nil,
            payloadFingerprint: nil,
            sequence: 1,
            createdAtMs: 0,
            state: state
        )
    }

    func testInitFromEntriesCountsEveryState() {
        let entries = [
            entry("a", .pending),
            entry("b", .retryScheduled),
            entry("c", .pausedAuth),
            entry("d", .parked),
            entry("e", .delivered),
            entry("f", .discarded),
            entry("g", .pending),
        ]
        let summary = HealthPendingSummary(entries: entries)
        XCTAssertEqual(summary.pendingCount, 2)
        XCTAssertEqual(summary.retryCount, 1)
        XCTAssertEqual(summary.pausedAuthCount, 1)
        XCTAssertEqual(summary.parkedCount, 1)
        XCTAssertEqual(summary.deliveredCount, 1)
        XCTAssertEqual(summary.discardedCount, 1)
        // totalActive excludes terminal receipts (delivered/discarded).
        XCTAssertEqual(summary.totalActive, 5)
    }

    func testInitFromEmptyEntriesEqualsDefault() {
        XCTAssertEqual(HealthPendingSummary(entries: []), HealthPendingSummary())
    }
}