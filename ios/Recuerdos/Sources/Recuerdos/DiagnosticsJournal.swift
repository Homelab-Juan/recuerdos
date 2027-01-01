#if canImport(SwiftUI)
import Foundation
import os
import RecuerdosCore

// MARK: - Sanitized diagnostics journal
//
// The owner-side instrument for remote debugging without a Mac: a capped
// ring buffer plus a capped append-only file, exportable as text from the
// Sync diagnostics panel ("Copy diagnostics") so it can be pasted into a
// support conversation.
//
// PRIVACY (AGENTS.md §6 / SECURITY_AND_PRIVACY): sanitization is
// structural. DiagnosticsEvent can only carry a timestamp, a fixed event
// token, and optional count / duration / status values. Record payloads,
// credentials, tokens, financial amounts and health metric values cannot
// be represented in the type at all — the same content rule as the
// os.Logger sites in AppModel.

/// One journal event (see the privacy note above).
struct DiagnosticsEvent: Codable, Equatable, Sendable {
    var ts: String
    var event: String
    var count: Int?
    var durationMs: Int?
    var status: String?
}

/// Capped, thread-safe diagnostics journal.
///
/// Cost: O(1) in-memory append per event; disk writes are batched (every
/// 50 events, on background flush, and on app backgrounding) and run on a
/// utility queue — negligible against the sync work being measured. The
/// file is disposable: over the size cap it is dropped entirely (the
/// in-memory ring still feeds the export).
final class DiagnosticsJournal: @unchecked Sendable {
    static let shared = DiagnosticsJournal()

    private let lock = NSLock()
    private var events: [DiagnosticsEvent] = []
    private var pendingLines: [String] = []
    private let maxEvents = 2000
    private let flushThreshold = 50
    private let maxFileBytes = 512 * 1024
    private let fileURL: URL
    private let writerQueue = DispatchQueue(label: "party.juancasa.recuerdos.journal", qos: .utility)

    init() {
        let root = FileManager.default
            .urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("diagnostics", isDirectory: true)
        fileURL = root.appendingPathComponent("journal.jsonl")
        try? FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
    }

    // MARK: Recording

    func record(
        _ event: String,
        count: Int? = nil,
        durationMs: Int? = nil,
        status: String? = nil
    ) {
        let entry = DiagnosticsEvent(
            ts: RFC3339.formatUTC(Date()),
            event: event,
            count: count,
            durationMs: durationMs,
            status: status
        )
        lock.lock()
        events.append(entry)
        if events.count > maxEvents { events.removeFirst(events.count - maxEvents) }
        pendingLines.append(Self.line(for: entry))
        var batch: [String] = []
        if pendingLines.count >= flushThreshold {
            batch = pendingLines
            pendingLines.removeAll(keepingCapacity: true)
        }
        lock.unlock()
        if !batch.isEmpty { append(batch) }
    }

    /// Flushes pending lines synchronously (app backgrounding).
    func flushNow() {
        lock.lock()
        let batch = pendingLines
        pendingLines.removeAll(keepingCapacity: true)
        lock.unlock()
        guard !batch.isEmpty else { return }
        let payload = Self.payload(batch)
        appendToFile(payload)
    }

    var eventCount: Int {
        lock.lock(); defer { lock.unlock() }
        return events.count
    }

    var lastEventAt: String? {
        lock.lock(); defer { lock.unlock() }
        return events.last?.ts
    }

    // MARK: Export

    /// Text export for the panel's Copy button — the most recent `limit`
    /// events, one per line, counts/durations/statuses only.
    func exportText(limit: Int = 600) -> String {
        lock.lock()
        let snapshot = Array(events.suffix(limit))
        let total = events.count
        lock.unlock()
        var lines = [
            "Recuerdos diagnostics — \(total) event(s) in memory, showing last \(snapshot.count)",
            "Generated \(RFC3339.formatUTC(Date()))",
            "",
        ]
        lines.append(contentsOf: snapshot.map(Self.line(for:)))
        return lines.joined(separator: "\n")
    }

    // MARK: Internals

    private func append(_ batch: [String]) {
        let payload = Self.payload(batch)
        writerQueue.async { [weak self] in
            self?.appendToFile(payload)
        }
    }

    private func appendToFile(_ payload: String) {
        // Disposable file policy: over the cap, drop the old history.
        if let size = (try? fileURL.resourceValues(forKeys: [.fileSizeKey]))?.fileSize,
           size > maxFileBytes {
            try? FileManager.default.removeItem(at: fileURL)
        }
        if let handle = try? FileHandle(forWritingTo: fileURL) {
            defer { try? handle.close() }
            handle.seekToEndOfFile()
            if let data = payload.data(using: .utf8) { handle.write(data) }
        } else {
            try? payload.data(using: .utf8)?.write(to: fileURL)
        }
    }

    private static func payload(_ lines: [String]) -> String {
        lines.joined(separator: "\n") + "\n"
    }

    private static func line(for e: DiagnosticsEvent) -> String {
        var parts = [e.ts, e.event]
        if let count = e.count { parts.append("count=\(count)") }
        if let ms = e.durationMs { parts.append("durationMs=\(ms)") }
        if let status = e.status { parts.append("status=\(status)") }
        return parts.joined(separator: " ")
    }
}

// MARK: - MetricKit corroboration
//
// Subscribes to the system's daily diagnostics and folds them into the
// journal as count/duration-only records: crash/hang/CPU-exception/
// disk-write/memory-exception diagnostics plus daily metric reports.
// Hangs are the ones that matter for sync-lag forensics ("the system
// saw a 2.3 s main-thread stall during health.upload"). Delivery is
// system-paced (typically daily) and nothing leaves the device except
// via the panel's Copy export. Kept count/duration-only on purpose:
// the journal's phase durations are the primary instrument; hang
// call-stack serialization stays deferred until verified.
//
// SDK evidence (2027-01-01, Xcode 27.3 / iOS 27 SDK): the legacy
// MXMetricManager / MXMetricManagerSubscriber API is deprecated here
// ("Use MetricManager instead") and its Swift `didReceive` requirements
// no longer exist, so the subscriber uses the new async MetricManager
// API behind an iOS 27 availability guard. On older systems the
// subscriber is a no-op — the journal stands alone.
#if canImport(MetricKit) && os(iOS)
import MetricKit

actor DiagnosticsMetricKitSubscriber {
    static let shared = DiagnosticsMetricKitSubscriber()

    private var started = false

    func start() {
        guard !started else { return }
        started = true
        guard #available(iOS 27.0, *) else { return }
        let manager = MetricManager()
        Task.detached(priority: .utility) {
            for await report in manager.diagnosticReports {
                Self.record(report.result)
            }
        }
        Task.detached(priority: .utility) {
            for await _ in manager.metricReports {
                DiagnosticsJournal.shared.record("metrickit.metricReport", count: 1)
            }
        }
    }

    /// Count/duration-only mapping of one diagnostic — no payload content
    /// can be represented (AGENTS.md §6).
    @available(iOS 27.0, *)
    private static func record(_ result: DiagnosticResult) {
        switch result {
        case .hang(let hang):
            let ms = Int(hang.hangDuration.converted(to: .milliseconds).value)
            DiagnosticsJournal.shared.record("metrickit.hang", count: 1, durationMs: ms)
        case .crash:
            DiagnosticsJournal.shared.record("metrickit.crash", count: 1)
        case .cpuException:
            DiagnosticsJournal.shared.record("metrickit.cpuException", count: 1)
        case .diskWriteException:
            DiagnosticsJournal.shared.record("metrickit.diskWriteException", count: 1)
        case .appLaunch:
            DiagnosticsJournal.shared.record("metrickit.appLaunchDiagnostic", count: 1)
        case .memoryException:
            DiagnosticsJournal.shared.record("metrickit.memoryException", count: 1)
        @unknown default:
            DiagnosticsJournal.shared.record("metrickit.diagnostic", count: 1)
        }
    }
}
#endif
#endif