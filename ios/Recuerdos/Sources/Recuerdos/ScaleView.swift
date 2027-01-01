#if canImport(SwiftUI)
import SwiftUI
import RecuerdosCore

/// Embedded OKOK scale acquisition (ADR 0036 §3). Content ported from
/// OkOkScale's ContentView cards — scan controls + live reading, history
/// with per-row sync diagnostics, durable sync-queue status with
/// retry/restore/discard recovery, Apple Health export, and the debug
/// advertisement log — re-hosted in the app's List idiom (HealthView/
/// FinanceView conventions).
///
/// Deliberately absent: the server-URL card and the standalone app's
/// device-registration card. Login is the only authentication
/// (ADR 0036 §1): the session bearer ingests, and the per-principal
/// scope parks another account's queue until that account signs in.
///
/// Also absent in this slice: per-row deletion. OkOkScale deleted the
/// Apple Health samples FIRST and refused the local delete when removal
/// could not be verified; `AppleHealthService` exposes no delete path
/// and this slice must not add one, so rows stay (discard-from-upload
/// still cancels queued uploads).
struct ScaleView: View {
    @EnvironmentObject private var model: AppModel
    @State private var showDebug = false
    @State private var showHistoryRestoreConfirmation = false
    @State private var showHistoryDiscardConfirmation = false
    @State private var discardUploadCandidate: OkOkMeasurement?
    @State private var showOutboxRestoreConfirmation = false
    @State private var showOutboxDiscardConfirmation = false

    var body: some View {
        NavigationStack {
            List {
                scanSection
                readingSection
                historyErrorSection
                historySection
                syncSection
                appleHealthSection
                debugSection
            }
            .navigationTitle("Scale")
        }
    }

    // MARK: - Scan controls

    private var scanSection: some View {
        Section("Bluetooth scale") {
            HStack(spacing: 8) {
                Circle()
                    .fill(model.scaleBluetoothPoweredOn ? Color.green : Color.secondary)
                    .frame(width: 10, height: 10)
                Text(bluetoothStatusText)
                    .font(.subheadline)
                Spacer()
                if model.isScaleScanning {
                    ProgressView()
                }
            }
            Button(model.isScaleScanning ? "Stop scanning" : "Start scanning — step on the scale") {
                model.toggleScaleScan()
            }
            .buttonStyle(.borderedProminent)
            .controlSize(.large)
            .tint(model.isScaleScanning ? .red : .blue)
            if !model.scaleBluetoothAuthorized {
                Text("Bluetooth permission is required. If prompted, please allow it — or enable it in Settings → Privacy & Security → Bluetooth.")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
            Text("Your scale only broadcasts — nothing is connected or written to it. Weigh-ins are saved on this iPhone first, then upload automatically while you use the app.")
                .font(.caption)
                .foregroundStyle(.secondary)
        }
    }

    private var bluetoothStatusText: String {
        if !model.scaleBluetoothAuthorized { return "Bluetooth permission needed" }
        return model.scaleBluetoothPoweredOn ? "Bluetooth on" : "Bluetooth off"
    }

    // MARK: - Live reading

    @ViewBuilder
    private var readingSection: some View {
        Section("Reading") {
            if let reading = model.scaleLiveReading {
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Text(model.scaleDisplayUnit.formatKgValue(reading.weightKg))
                        .font(.system(size: 48, weight: .bold, design: .rounded))
                    Text(model.scaleDisplayUnit.label)
                        .font(.title3)
                        .foregroundStyle(.secondary)
                }
                HStack(spacing: 8) {
                    Text(reading.variant.rawValue).font(.caption).foregroundStyle(.secondary)
                    if reading.isFinal {
                        Label("Stable", systemImage: "checkmark.circle.fill")
                            .font(.caption)
                            .foregroundStyle(.green)
                    }
                    if let imp = reading.impedanceOhm {
                        Text(String(format: "%.0f Ω", imp)).font(.caption).foregroundStyle(.secondary)
                    }
                }
                if let composition = model.scaleLiveComposition {
                    compositionGrid(composition)
                } else if reading.impedanceOhm == nil {
                    Text("This scale variant broadcasts weight only — no body-composition data.")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
            } else {
                Text("No reading yet")
                    .font(.title3)
                    .foregroundStyle(.secondary)
                Text(model.isScaleScanning ? "Waiting for the scale to broadcast…" : "Tap Start scanning, then step on the scale.")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
        }
    }

    private func compositionGrid(_ composition: OkOkComposition) -> some View {
        LazyVGrid(columns: [GridItem(.flexible()), GridItem(.flexible()), GridItem(.flexible())], spacing: 10) {
            tile("Body fat", composition.bodyFatPercent.map { String(format: "%.1f%%", $0) })
            tile("Water", composition.waterPercent.map { String(format: "%.1f%%", $0) })
            tile("Muscle", composition.musclePercent.map { String(format: "%.1f%%", $0) })
            tile("Visceral fat", composition.visceralFat.map { String(format: "%.1f", $0) })
            tile("Protein", composition.proteinPercent.map { String(format: "%.1f%%", $0) })
            tile("Bone", composition.boneKg.map { model.scaleDisplayUnit.format($0) })
            tile("LBM", composition.lbmKg.map { model.scaleDisplayUnit.format($0) })
            tile("BMR", composition.bmrKcal.map { String(format: "%.0f kcal", $0) })
            tile("Metabolic age", composition.metabolicAge.map { "\($0)" })
        }
    }

    private func tile(_ label: String, _ value: String?) -> some View {
        VStack(spacing: 2) {
            Text(value ?? "—")
                .font(.headline)
                .lineLimit(1)
                .minimumScaleFactor(0.7)
            Text(label)
                .font(.caption2)
                .foregroundStyle(.secondary)
        }
        .padding(.vertical, 6)
        .frame(maxWidth: .infinity)
        .background(Color(.tertiarySystemBackground))
        .clipShape(RoundedRectangle(cornerRadius: 8))
    }

    // MARK: - History recovery

    /// Shown only while the on-disk history is unreadable. The original
    /// file is preserved untouched; recovery is always an explicit,
    /// confirmed user choice (restore a backup, or quarantine + start
    /// empty).
    @ViewBuilder
    private var historyErrorSection: some View {
        if let message = model.scaleHistoryLoadErrorMessage {
            Section {
                Label("Saved history needs attention", systemImage: "exclamationmark.triangle.fill")
                    .foregroundStyle(.orange)
                Text(message)
                    .font(.subheadline)
                Text(model.scaleHistoryDiagnosticsText)
                    .font(.system(.caption2, design: .monospaced))
                    .foregroundStyle(.secondary)
                if let backupCount = model.scaleBackupRecordCount {
                    Button("Restore \(backupCount) weigh-in\(backupCount == 1 ? "" : "s") from backup") {
                        showHistoryRestoreConfirmation = true
                    }
                    .buttonStyle(.borderedProminent)
                }
                Button(role: .destructive) {
                    showHistoryDiscardConfirmation = true
                } label: {
                    Label("Start empty (keep damaged file as quarantine)", systemImage: "trash")
                }
                ShareLink(item: model.scaleHistoryDiagnosticsText) {
                    Label("Share diagnostics", systemImage: "square.and.arrow.up")
                }
            } header: {
                Text("History")
            }
            .confirmationDialog(
                "Restore from backup?",
                isPresented: $showHistoryRestoreConfirmation,
                titleVisibility: .visible
            ) {
                Button("Restore backup") { model.restoreScaleHistoryFromBackup() }
                Button("Cancel", role: .cancel) {}
            } message: {
                Text("Your backup becomes your history. The damaged file is kept unchanged as a quarantine copy, and nothing is overwritten silently.")
            }
            .confirmationDialog(
                "Start empty?",
                isPresented: $showHistoryDiscardConfirmation,
                titleVisibility: .visible
            ) {
                Button("Start empty", role: .destructive) { model.discardUnreadableScaleHistory() }
                Button("Cancel", role: .cancel) {}
            } message: {
                Text("The damaged file is kept unchanged as a quarantine copy and removed from use. Your history then starts empty; backups are retained.")
            }
        }
    }

    // MARK: - History

    @ViewBuilder
    private var historySection: some View {
        Section("History") {
            if let saveError = model.scaleHistorySaveErrorMessage {
                Text(saveError)
                    .font(.caption)
                    .foregroundStyle(.orange)
            }
            if let migrationWarning = model.scaleHistoryMigrationWarningMessage {
                Text(migrationWarning)
                    .font(.caption)
                    .foregroundStyle(.orange)
            }
            if model.scaleMeasurements.isEmpty {
                Text(model.scaleHistoryLoadErrorMessage != nil
                    ? "History is unavailable until it is recovered above."
                    : "No saved measurements yet. Settled weigh-ins appear here automatically.")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            } else {
                ForEach(model.scaleMeasurements) { measurement in
                    let status = model.scaleSyncStatus(for: measurement)
                    HStack(alignment: .top) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(measurement.date, style: .date)
                                .font(.subheadline)
                            Text(measurement.date, style: .time)
                                .font(.caption)
                                .foregroundStyle(.secondary)
                            Text(status.displayText)
                                .font(.caption2)
                                .foregroundStyle(scaleSyncStatusColor(status))
                            if status.isParked {
                                Button("Discard from upload", role: .destructive) {
                                    discardUploadCandidate = measurement
                                }
                                .font(.caption2)
                                .buttonStyle(.borderless)
                            }
                        }
                        Spacer()
                        if let bodyFat = measurement.composition?.bodyFatPercent {
                            Text(String(format: "%.1f%% fat", bodyFat))
                                .font(.subheadline)
                                .foregroundStyle(.secondary)
                        }
                        VStack(alignment: .trailing, spacing: 4) {
                            Text(model.scaleDisplayUnit.format(measurement.weightKg))
                                .font(.headline)
                            if status == .synced {
                                Image(systemName: "checkmark.circle.fill")
                                    .foregroundStyle(.green)
                                    .accessibilityLabel("Synced to Recuerdos")
                            }
                        }
                    }
                    .padding(.vertical, 2)
                }
            }
        }
        .confirmationDialog(
            "Discard this upload?",
            isPresented: Binding(
                get: { discardUploadCandidate != nil },
                set: { if !$0 { discardUploadCandidate = nil } }
            ),
            presenting: discardUploadCandidate
        ) { measurement in
            Button("Discard from upload", role: .destructive) {
                model.discardScaleFromUpload(measurement)
                discardUploadCandidate = nil
            }
            Button("Cancel", role: .cancel) { discardUploadCandidate = nil }
        } message: { _ in
            Text("The weigh-in stays saved on this device and will never be sent to Recuerdos. This can't be undone.")
        }
    }

    private func scaleSyncStatusColor(_ status: MeasurementSyncStatus) -> Color {
        switch status {
        case .synced:
            return .green
        case .parked, .authenticationPaused:
            return .orange
        default:
            return .secondary
        }
    }

    // MARK: - Sync status

    /// Counts and attention states from the durable outbox. No payload
    /// values, owner-scope identifiers, or credentials are ever shown.
    @ViewBuilder
    private var syncSection: some View {
        Section("Recuerdos sync") {
            if model.isScaleSyncRunning {
                ProgressView("Syncing…")
            }
            if let lastSynced = model.scaleLastSyncedDate {
                syncRow("Last synced", lastSynced.formatted(date: .abbreviated, time: .shortened))
            } else {
                syncRow("Last synced", "not yet on this device")
            }
            syncRow("Waiting to upload", "\(model.scaleWaitingSyncCount)")
            if model.scaleRetryingSyncCount > 0 {
                syncRow("Retrying (scheduled)", "\(model.scaleRetryingSyncCount)")
            }
            if model.scaleParkedSyncCount > 0 {
                syncRow("Needs attention", "\(model.scaleParkedSyncCount)")
            }
            if model.isScaleAuthenticationPaused {
                Text("Sync paused — the server rejected the session. Sign in again and use Retry now, or wait for the next sign-in. Queued weigh-ins are retained on this device.")
                    .font(.caption).foregroundStyle(.orange)
            }
            if model.hasScaleOwnerScopeMismatch {
                Text("Some queued weigh-ins belong to a different Recuerdos account and will not be sent. Discard them from History below to clear them.")
                    .font(.caption).foregroundStyle(.orange)
            }
            if let message = model.scaleSyncMessage {
                Text(message).font(.caption).foregroundStyle(.orange)
            }
            if model.scaleOutboxNeedsAttention {
                Text(model.scaleOutboxDiagnosticsText)
                    .font(.system(.caption2, design: .monospaced))
                    .foregroundStyle(.secondary)
                if let backupCount = model.scaleOutboxBackupQueuedCount {
                    Button("Restore sync queue from backup (\(backupCount) queued)") {
                        showOutboxRestoreConfirmation = true
                    }
                    .buttonStyle(.borderedProminent)
                }
                Button(role: .destructive) {
                    showOutboxDiscardConfirmation = true
                } label: {
                    Label("Discard damaged sync queue (keep quarantine copy)", systemImage: "trash")
                }
                Text("Your weigh-ins themselves are saved in History and are not affected either way.")
                    .font(.caption).foregroundStyle(.secondary)
            }
            Button("Retry now") {
                model.retryScaleSyncNow()
            }
            .buttonStyle(.bordered)
            .disabled(model.isScaleSyncRunning)
            Text("New weigh-ins are saved on this device first, then upload automatically when a connection is available. Uploads happen while the app is used or reopened — saving locally works offline either way.")
                .font(.caption)
                .foregroundStyle(.secondary)
        }
        .confirmationDialog(
            "Restore sync queue from backup?",
            isPresented: $showOutboxRestoreConfirmation,
            titleVisibility: .visible
        ) {
            Button("Restore backup queue") { model.restoreScaleOutboxFromBackup() }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("The damaged queue file is kept unchanged as a quarantine copy, and the backup queue takes its place. Nothing already synced is sent again.")
        }
        .confirmationDialog(
            "Discard damaged sync queue?",
            isPresented: $showOutboxDiscardConfirmation,
            titleVisibility: .visible
        ) {
            Button("Discard damaged queue", role: .destructive) { model.discardUnreadableScaleOutbox() }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("The damaged queue file is kept unchanged as a quarantine copy and removed from use. Pending uploads ONLY in that damaged file will not be sent; your History weigh-ins stay saved on this device.")
        }
    }

    private func syncRow(_ label: String, _ value: String) -> some View {
        HStack {
            Text(label).font(.caption).foregroundStyle(.secondary)
            Spacer()
            Text(value).font(.caption)
        }
    }

    // MARK: - Apple Health

    /// Apple Health export (opt-in, write-only from the scale's point of
    /// view). The toggle runs the app's single HealthKit prompt (read +
    /// share). Exports happen after a weigh-in is saved on this device;
    /// failures retry on the next launch/foreground and never affect the
    /// saved weigh-in or the Recuerdos sync above.
    @ViewBuilder
    private var appleHealthSection: some View {
        Section("Apple Health") {
            HStack(spacing: 8) {
                Text("Export weigh-ins")
                    .font(.subheadline)
                Spacer()
                Label(scaleAppleHealthStatusText,
                      systemImage: model.scaleAppleHealthShareStatus == .authorized ? "checkmark.circle.fill" : "circle")
                    .font(.caption)
                    .foregroundStyle(model.scaleAppleHealthShareStatus == .authorized ? Color.green : Color.secondary)
            }
            if !model.isScaleAppleHealthAvailable {
                Text("Apple Health isn't available on this device, so weigh-ins can't be exported to it. Weigh-ins are still saved on this device.")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            } else {
                Toggle("Export weigh-ins to Apple Health", isOn: Binding(
                    get: { model.scaleAppleHealthEnabled },
                    set: { model.setScaleAppleHealthEnabled($0) }
                ))
                .tint(.green)
                if model.scaleAppleHealthShareStatus == .denied {
                    Text("Write access was denied. You can allow it in the Health app (your profile → Apps → Recuerdos), then turn export on again.")
                        .font(.caption)
                        .foregroundStyle(.orange)
                }
                if let lastExported = model.scaleLastAppleHealthExportDate {
                    syncRow("Last exported", lastExported.formatted(date: .abbreviated, time: .shortened))
                }
                if let message = model.scaleAppleHealthMessage {
                    Text(message).font(.caption).foregroundStyle(.orange)
                }
                Text("Writes each new weigh-in to Apple Health with its original time: weight, body-fat percentage (when measured) and lean body mass. Existing history is not backfilled, and weigh-ins are always saved on this device first. This is separate from Recuerdos sync above.")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
        }
        .onAppear { model.refreshScaleAppleHealthStatus() }
    }

    private var scaleAppleHealthStatusText: String {
        switch model.scaleAppleHealthShareStatus {
        case .unavailable: return "Not available"
        case .notDetermined: return "Not enabled"
        case .authorized: return "Exporting"
        case .denied: return "Access denied"
        }
    }

    // MARK: - Debug advertisement log

    private var debugSection: some View {
        Section("Debug — advertisements") {
            HStack {
                Button(showDebug ? "Hide" : "Show") { showDebug.toggle() }
                if showDebug && !model.scaleLogEntries.isEmpty {
                    Button("Clear") { model.clearScaleLog() }
                }
            }
            if showDebug {
                Text("First run on your scale: step on it and check that a company id below matches a known variant (0x20CA, 0x11CA, 0xF0FF, or low byte 0xC0) and the weight parses. Send the top rows if it doesn't.")
                    .font(.caption)
                    .foregroundStyle(.secondary)
                if model.scaleLogEntries.isEmpty {
                    Text("Nothing captured yet.")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                } else {
                    ForEach(model.scaleLogEntries) { entry in
                        VStack(alignment: .leading, spacing: 2) {
                            HStack {
                                Text(String(format: "0x%04X", entry.companyID))
                                    .font(.caption2.weight(.bold))
                                Text(entry.variant?.rawValue ?? "unknown variant")
                                    .font(.caption2)
                                    .foregroundStyle(.secondary)
                                Spacer()
                                Text(entry.date, style: .time)
                                    .font(.caption2)
                                    .foregroundStyle(.secondary)
                            }
                            Text(entry.payloadHex)
                                .font(.system(.caption2, design: .monospaced))
                                .lineLimit(2)
                            if let kg = entry.weightKg {
                                Text("\(model.scaleDisplayUnit.format(kg))\(entry.isFinal ? " · final" : " · live")")
                                    .font(.caption2)
                                    .foregroundStyle(.secondary)
                            }
                        }
                        .padding(.vertical, 4)
                    }
                }
            }
        }
    }
}

private extension MeasurementSyncStatus {
    var isParked: Bool {
        if case .parked = self { return true }
        return false
    }
}
#endif
