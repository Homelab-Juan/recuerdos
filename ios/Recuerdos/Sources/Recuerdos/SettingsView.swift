#if canImport(SwiftUI)
import SwiftUI
import RecuerdosCore

struct SettingsView: View {
    @EnvironmentObject private var model: AppModel
    @State private var showPasswordSheet = false
    @State private var currentPassword = ""
    @State private var newPassword = ""
    @State private var confirmPassword = ""

    var body: some View {
        NavigationStack {
            List {
                if let principal = model.principal {
                    Section("Account") {
                        LabeledContent("Signed in as", value: principal.loginName)
                        LabeledContent("Household", value: principal.householdName)
                        LabeledContent("Role", value: principal.role)
                        LabeledContent("Server", value: model.serverURLText)
                        if let expires = model.sessionExpiresAt {
                            LabeledContent("Session expires", value: DisplayDate.shortDateTime(expires))
                        }
                    }
                }

                if let pending = model.pendingWorkSummary {
                    Section("Pending local work") {
                        Text(pending).font(.subheadline)
                        Button {
                            Task { await model.syncEverything() }
                        } label: {
                            Label("Sync now", systemImage: "arrow.triangle.2.circlepath")
                        }
                    }
                }

                if let error = model.settingsError {
                    Section {
                        Text(error).foregroundStyle(.red).font(.subheadline)
                    }
                }

                Section("Sessions") {
                    if model.sessionsLoading {
                        HStack { ProgressView(); Text("Loading sessions…") }
                    } else if model.sessions.isEmpty {
                        Text("No active sessions listed. Tap refresh.")
                            .foregroundStyle(.secondary)
                    } else {
                        ForEach(model.sessions) { session in
                            VStack(alignment: .leading, spacing: 4) {
                                HStack {
                                    Text(session.current ? "This device" : (session.userAgent.isEmpty ? "Session" : session.userAgent))
                                        .font(.subheadline.weight(.semibold))
                                        .lineLimit(1)
                                    Spacer()
                                    if session.current {
                                        Text("Current")
                                            .font(.caption)
                                            .padding(.horizontal, 6)
                                            .padding(.vertical, 2)
                                            .background(Color.accentColor.opacity(0.15), in: Capsule())
                                    }
                                }
                                if !session.ipAddress.isEmpty {
                                    Text(session.ipAddress).font(.caption).foregroundStyle(.secondary)
                                }
                                Text("Created \(DisplayDate.shortDateTime(session.createdAt)) · Last seen \(DisplayDate.shortDateTime(session.lastSeenAt))")
                                    .font(.caption2)
                                    .foregroundStyle(.secondary)
                                if !session.current {
                                    Button(role: .destructive) {
                                        Task { await model.revokeSession(session.id) }
                                    } label: {
                                        Text("Revoke").font(.caption)
                                    }
                                    .buttonStyle(.borderless)
                                }
                            }
                            .padding(.vertical, 2)
                        }
                    }
                    Button {
                        Task { await model.loadSessions() }
                    } label: {
                        Label("Refresh sessions", systemImage: "arrow.clockwise")
                    }
                    .disabled(model.sessionsLoading)
                }

                Section("Security") {
                    Button {
                        showPasswordSheet = true
                    } label: {
                        Label("Change password", systemImage: "key")
                    }
                    Text("Changing your password signs out your other sessions and rotates this device's session token.")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }

                Section("Diagnostics") {
                    NavigationLink {
                        SyncDiagnosticsView()
                    } label: {
                        Label("Sync diagnostics", systemImage: "stethoscope")
                    }
                    Text("Read-only sync status for support sessions. Nothing here changes or deletes data.")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }

                Section("Sign out") {
                    Button(role: .destructive) {
                        model.requestLogout()
                    } label: {
                        Text("Sign out")
                    }
                    Text("If pending local work exists, you choose whether to sync it or discard it (counted) before signing out.")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
            }
            .navigationTitle("Settings")
            .task { await model.loadSessions() }
            .refreshable { await model.loadSessions() }
            .sheet(isPresented: $showPasswordSheet) {
                NavigationStack {
                    Form {
                        SecureField("Current password", text: $currentPassword)
                            .textContentType(.password)
                        SecureField("New password", text: $newPassword)
                            .textContentType(.newPassword)
                        SecureField("Confirm new password", text: $confirmPassword)
                            .textContentType(.newPassword)
                        if let error = model.passwordChangeError {
                            Text(error).foregroundStyle(.red)
                        }
                        Button("Change password") {
                            let new = newPassword
                            let current = currentPassword
                            Task {
                                let ok = await model.changePassword(
                                    currentPassword: current,
                                    newPassword: new,
                                    confirmPassword: confirmPassword
                                )
                                if ok {
                                    currentPassword = ""
                                    newPassword = ""
                                    confirmPassword = ""
                                    showPasswordSheet = false
                                }
                            }
                        }
                        .disabled(currentPassword.isEmpty || newPassword.isEmpty || model.isChangingPassword)
                    }
                    .navigationTitle("Change password")
                    .toolbar {
                        ToolbarItem(placement: .cancellationAction) {
                            Button("Cancel") {
                                model.clearPasswordChangeError()
                                showPasswordSheet = false
                            }
                        }
                    }
                }
            }
            .confirmationDialog(
                "Sign out with pending work?",
                isPresented: Binding(
                    get: { model.logoutPrompt != nil },
                    set: { if !$0 { model.cancelLogout() } }
                ),
                titleVisibility: .visible
            ) {
                if let prompt = model.logoutPrompt {
                    Button("Sync now, then sign out") {
                        Task { await model.confirmLogout(strategy: .syncThenLogout) }
                    }
                    Button("Sign out and keep \(prompt.pendingCount) pending on this iPhone") {
                        Task { await model.confirmLogout(strategy: .keepPendingAndLogout) }
                    }
                    Button("Discard \(prompt.pendingCount) pending and sign out", role: .destructive) {
                        Task { await model.confirmLogout(strategy: .discardAndLogout) }
                    }
                }
                Button("Cancel", role: .cancel) { model.cancelLogout() }
            } message: {
                if let prompt = model.logoutPrompt {
                    Text("\(prompt.pendingCount) local change(s) have not been acknowledged by the server (\(prompt.healthPendingCount) health, \(prompt.financePendingCount) finance). Keep pending: they stay on this iPhone and resume when you sign back in. Discarding is permanent — those events are never sent.")
                }
            }
        }
    }
}
#endif
