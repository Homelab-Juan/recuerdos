#if canImport(SwiftUI)
import SwiftUI
import RecuerdosCore

struct HealthView: View {
    @EnvironmentObject private var model: AppModel
    @State private var pairingCode = ""
    @State private var deviceName = ""
    @State private var showHealthResetConfirmation = false

    var body: some View {
        NavigationStack {
            List {
                Section {
                    SyncStatusBanner(
                        title: model.healthBanner.title,
                        detail: model.healthBanner.detail,
                        tint: model.healthBanner.tint,
                        systemImage: model.healthBanner.systemImage
                    )
                    .listRowInsets(EdgeInsets(top: 8, leading: 16, bottom: 8, trailing: 16))
                }
                .listRowBackground(Color.clear)

                if let error = model.healthError {
                    Section {
                        Text(error).foregroundStyle(.red).font(.subheadline)
                    }
                }

                Section("Apple Health") {
                    Text(model.healthAuthorizationText)
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                    Button {
                        Task { await model.requestHealthAccess() }
                    } label: {
                        Label("Allow Apple Health access", systemImage: "heart.circle")
                    }
                    .disabled(!model.isHealthKitAvailable)
                    Button {
                        Task { await model.collectHealth() }
                    } label: {
                        HStack {
                            Label("Import from Apple Health", systemImage: "arrow.down.heart")
                            if model.healthBusy { Spacer(); ProgressView() }
                        }
                    }
                    .disabled(model.healthBusy)
                    Text("Imported records are saved on this iPhone first. Uploading never blocks local capture.")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }

                Section("Device pairing") {
                    if let binding = model.healthBindingSummary {
                        LabeledContent("Paired device", value: binding.deviceName)
                        LabeledContent("Owner scope", value: binding.ownerScope)
                        if let pairedAt = binding.pairedAt {
                            LabeledContent("Paired", value: DisplayDate.shortDateTime(pairedAt))
                        }
                        Button(role: .destructive) {
                            model.unpairHealth()
                        } label: {
                            Text("Forget device pairing")
                        }
                        Text("Forgetting the pairing stops uploads from this device. It does not revoke the server-side credential.")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                    } else {
                        Text("Pair this iPhone with a one-time code from Recuerdos to upload health events.")
                            .font(.subheadline)
                            .foregroundStyle(.secondary)
                        TextField("Pairing code", text: $pairingCode)
                            .textInputAutocapitalization(.characters)
                            .autocorrectionDisabled()
                        TextField("Device name (optional)", text: $deviceName)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                        Button {
                            let code = pairingCode
                            let name = deviceName
                            pairingCode = ""
                            Task {
                                await model.pairHealth(code: code, deviceName: name.isEmpty ? nil : name)
                                if model.healthBindingSummary != nil { deviceName = "" }
                            }
                        } label: {
                            Label("Pair device", systemImage: "link.badge.plus")
                        }
                        .disabled(pairingCode.trimmingCharacters(in: .whitespaces).isEmpty || model.healthBusy)
                    }
                }

                if model.healthPending.totalActive > 0 || model.healthPhase == .awaitingPairing {
                    Section("Upload queue") {
                        if let pending = model.healthPendingText {
                            Text(pending).font(.subheadline)
                        }
                        Button {
                            Task { await model.uploadHealth() }
                        } label: {
                            Label("Upload pending events", systemImage: "arrow.up.circle")
                        }
                        .disabled(model.healthBusy || model.healthBindingSummary == nil)
                        if model.healthPending.parkedCount > 0 || model.healthPending.pausedAuthCount > 0 {
                            Button(role: .destructive) {
                                model.discardHealthPending()
                            } label: {
                                Text("Discard pending health uploads (\(model.healthPending.totalActive))")
                            }
                        }
                    }
                }

                Section("Saved on this iPhone") {
                    if model.healthRecords.isEmpty {
                        Text("No health records yet. Allow access and import to capture steps, active energy, distance, sleep, workouts and body mass.")
                            .font(.subheadline)
                            .foregroundStyle(.secondary)
                    } else {
                        let today = model.healthTodayLines
                        if !today.isEmpty {
                            VStack(alignment: .leading, spacing: 4) {
                                Text("Today").font(.headline)
                                ForEach(today, id: \.self) { line in
                                    Text(line).font(.subheadline)
                                }
                            }
                            .padding(.vertical, 4)
                        }
                        ForEach(model.healthRecords.prefix(60)) { record in
                            VStack(alignment: .leading, spacing: 3) {
                                HStack {
                                    Text(record.label).font(.subheadline.weight(.medium))
                                    Spacer()
                                    Text(model.healthDeliveryLabel(for: record.id))
                                        .font(.caption2)
                                        .foregroundStyle(model.healthDeliveryColor(for: record.id))
                                }
                                Text(model.healthRecordSummary(record))
                                    .font(.caption)
                                    .foregroundStyle(.secondary)
                                Text("\(DisplayDate.shortDateTime(record.startAtUtc))\(record.endAtUtc != nil ? " – \(DisplayDate.time(record.endAtUtc))" : "")")
                                    .font(.caption2)
                                    .foregroundStyle(.tertiary)
                            }
                        }
                    }
                    if !model.healthRecords.isEmpty || model.healthPending.totalActive > 0 {
                        Button(role: .destructive) {
                            showHealthResetConfirmation = true
                        } label: {
                            Text("Reset local health data…")
                        }
                    }
                }
            }
            .confirmationDialog(
                "Reset local health data?",
                isPresented: $showHealthResetConfirmation,
                titleVisibility: .visible
            ) {
                Button("Reset and re-import from Apple Health", role: .destructive) {
                    Task { await model.resetLocalHealthData() }
                }
                Button("Cancel", role: .cancel) {}
            } message: {
                Text("Removes the local copy of health records (\(model.healthRecords.count)) and the upload queue (\(model.healthPending.totalActive) queued) from this iPhone. Apple Health itself is untouched. Afterwards, tap Import from Apple Health to rebuild the local copy.")
            }
            .navigationTitle("Health")
            .refreshable { await model.refreshHealth() }
            .onAppear { model.refreshHealthTodaySummary() }
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button {
                        Task { await model.collectHealth() }
                    } label: {
                        Image(systemName: "arrow.clockwise")
                    }
                    .disabled(model.healthBusy)
                }
            }
        }
    }
}
#endif
