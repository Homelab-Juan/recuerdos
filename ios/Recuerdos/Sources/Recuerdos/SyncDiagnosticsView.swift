#if canImport(SwiftUI)
import SwiftUI
import RecuerdosCore
#if canImport(UIKit)
import UIKit
#endif

/// Read-only diagnostics panel for device support sessions.
///
/// The user cannot easily pull logs off their iPhone, so this panel is the
/// primary instrument: they read the on-screen state aloud. Every row is
/// derived live from existing `AppModel` published state — there are no
/// retry/discard actions here (those live in Health, Scale and Settings; do
/// not duplicate them). The only action is the sanitized diagnostics-journal
/// export ("Copy diagnostics"): counts/statuses/durations only, copied to the
/// pasteboard for pasting into a support conversation.
///
/// Companion instrument: the app logs count/status-only events under the
/// unified-logging subsystem `party.juancasa.recuerdos` (categories
/// `health-sync`, `finance-sync`, `scale-sync`, `storage`) for Mac-assisted
/// capture — see the footer section.
struct SyncDiagnosticsView: View {
    @EnvironmentObject private var model: AppModel

    /// Snapshot of the diagnostics journal taken on appear / after copy
    /// (the journal is a plain singleton, not an observable — the panel
    /// reads it when it opens and refreshes the snapshot after exporting).
    @State private var journalEventCount = 0
    @State private var journalLastEvent: String?
    @State private var copyMessage: String?

    var body: some View {
        List {
            Section("Server & session") {
                LabeledContent(
                    "Server",
                    value: model.serverURLText.isEmpty ? "Not configured" : model.serverURLText
                )
                if let principal = model.principal {
                    LabeledContent("Signed in as", value: principal.loginName)
                    LabeledContent("Household", value: principal.householdName)
                    LabeledContent("Role", value: principal.role)
                } else {
                    LabeledContent("Signed in as", value: "Not signed in")
                }
                LabeledContent(
                    "Session expires",
                    value: model.sessionExpiresAt.map { DisplayDate.shortDateTime($0) } ?? "—"
                )
            }

            Section("Pending local work") {
                LabeledContent("Total (Settings count)", value: "\(model.pendingWorkCount)")
                LabeledContent("Finance (active)", value: "\(model.financePending.activeCount)")
                LabeledContent("Health (queued)", value: "\(model.healthPending.totalActive)")
                if let summary = model.pendingWorkSummary {
                    Text(summary)
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
            }

            Section("Health") {
                LabeledContent("Archived records", value: "\(model.healthRecords.count)")
                LabeledContent("HealthKit access", value: healthAuthorizationShortText)
                LabeledContent(
                    "Last collection",
                    value: model.healthLastCollectionAt.map { DisplayDate.shortDateTime($0) } ?? "Never"
                )
                LabeledContent("Collection in progress", value: model.healthBusy ? "Yes" : "No")
                LabeledContent("Status", value: model.healthBanner.title)
                if let detail = model.healthBanner.detail, !detail.isEmpty {
                    Text(detail)
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
                LabeledContent("Queued (active)", value: "\(model.healthPending.totalActive)")
                LabeledContent("— pending", value: "\(model.healthPending.pendingCount)")
                LabeledContent("— retry scheduled", value: "\(model.healthPending.retryCount)")
                LabeledContent("— paused (auth)", value: "\(model.healthPending.pausedAuthCount)")
                LabeledContent("— parked", value: "\(model.healthPending.parkedCount)")
                LabeledContent("Delivered (acknowledged)", value: "\(model.healthPending.deliveredCount)")
                LabeledContent("Discarded", value: "\(model.healthPending.discardedCount)")
            }

            Section("Finance") {
                LabeledContent("Phase", value: model.diagnosticsFinancePhaseText)
                LabeledContent("Pending (active)", value: "\(model.financePending.activeCount)")
                LabeledContent("— retry scheduled", value: "\(model.financePending.retryCount)")
                LabeledContent("— paused (auth)", value: "\(model.financePending.pausedAuthCount)")
                LabeledContent("— parked", value: "\(model.financePending.parkedCount)")
            }

            Section("Scale") {
                LabeledContent("Saved weigh-ins", value: "\(model.scaleMeasurements.count)")
                LabeledContent("Scanning", value: model.isScaleScanning ? "Yes" : "No")
                LabeledContent("Queue (pending + retry)", value: "\(model.diagnosticsScaleQueuedCount)")
                LabeledContent("Queue (parked)", value: "\(model.scaleSyncSnapshot.parkedCount)")
                LabeledContent("Sync running", value: model.isScaleSyncRunning ? "Yes" : "No")
                LabeledContent(
                    "Auth paused",
                    value: model.scaleSyncSnapshot.authenticationPaused ? "Yes" : "No"
                )
                LabeledContent(
                    "Queue file needs attention",
                    value: model.scaleOutboxNeedsAttention ? "Yes" : "No"
                )
                LabeledContent(
                    "Last delivered",
                    value: model.scaleLastSyncedDate.map {
                        $0.formatted(date: .abbreviated, time: .shortened)
                    } ?? "Never"
                )
            }

            Section("Last reported problems") {
                if let error = model.healthError {
                    LabeledContent("Health", value: error)
                }
                if let error = model.financeError {
                    LabeledContent("Finance", value: error)
                }
                if let message = model.scaleSyncMessage {
                    LabeledContent("Scale sync", value: message)
                }
                if let message = model.scaleHistoryLoadErrorMessage {
                    LabeledContent("Scale history", value: message)
                }
                if model.healthError == nil, model.financeError == nil,
                   model.scaleSyncMessage == nil, model.scaleHistoryLoadErrorMessage == nil {
                    Text("None reported right now.")
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                }
            }

            Section("Diagnostics journal") {
                LabeledContent("Events recorded", value: "\(journalEventCount)")
                LabeledContent("Last event", value: journalLastEvent ?? "—")
                #if canImport(UIKit)
                Button("Copy diagnostics") {
                    copyDiagnostics()
                }
                if let copyMessage {
                    Text(copyMessage)
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
                #endif
                Text("Sanitized event journal: timestamps, fixed event names, counts, durations and statuses only — never record contents, credentials, amounts or health values. Copy it and paste it into your support conversation.")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }

            Section("How to capture logs") {
                Text("1. Connect the iPhone to a Mac, then open Xcode → Window → Devices and Simulators → select the device → View Device Logs.")
                    .font(.caption)
                Text("2. Filter by subsystem party.juancasa.recuerdos (categories: health-sync, finance-sync, scale-sync, storage). Alternatively use Console.app on the Mac and select the device.")
                    .font(.caption)
                Text("Logs contain counts and statuses only — never record contents, credentials or amounts.")
                    .font(.caption2)
                    .foregroundStyle(.secondary)
            }
        }
        .navigationTitle("Sync diagnostics")
        .onAppear {
            refreshJournalSnapshot()
        }
    }

    private func refreshJournalSnapshot() {
        journalEventCount = DiagnosticsJournal.shared.eventCount
        journalLastEvent = DiagnosticsJournal.shared.lastEventAt
    }

    #if canImport(UIKit)
    /// Exports the sanitized journal to the pasteboard. The export text is
    /// built by `DiagnosticsJournal.exportText()` from the same
    /// count/duration/status-only event vocabulary as the on-device logs —
    /// nothing else can be represented (AGENTS.md §6).
    private func copyDiagnostics() {
        UIPasteboard.general.string = DiagnosticsJournal.shared.exportText()
        refreshJournalSnapshot()
        copyMessage = "Copied to clipboard — paste it into your support conversation."
        Task {
            try? await Task.sleep(nanoseconds: 3_500_000_000)
            copyMessage = nil
        }
    }
    #endif

    /// Short HealthKit authorization state for the panel (the full
    /// instructional text lives in `model.healthAuthorizationText` and the
    /// Health tab).
    private var healthAuthorizationShortText: String {
        switch model.healthAuthorization {
        case .unavailable:
            return "Not available on this device"
        case .needsRequest:
            return "Access not granted yet"
        case .requested:
            return "Access requested (iOS does not confirm grant)"
        }
    }
}
#endif