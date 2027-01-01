#if canImport(SwiftUI)
import Foundation
import SwiftUI
import RecuerdosCore

enum LogoutStrategy {
    case syncThenLogout
    case discardAndLogout
}

struct LogoutPrompt: Equatable {
    var pendingCount: Int
}

struct HealthBindingSummary: Equatable {
    var deviceName: String
    var ownerScope: String
    var pairedAt: String?
}

enum HealthAuthorizationViewState: Equatable {
    case unavailable
    case needsRequest
    case requested
}

/// App-level state and orchestration over the reusable client core.
/// Every published synchronization state is truthful: local saves are never
/// labelled synchronized until the server acknowledged them (ADR 0034 D8).
@MainActor
final class AppModel: ObservableObject {
    static let backgroundRefreshIdentifier = "com.juanr.recuerdos.refresh"
    private static let serverURLKey = "recuerdos.serverBaseURL"

    // MARK: Auth / configuration

    @Published var serverURLText: String {
        didSet {
            defaults.set(serverURLText, forKey: Self.serverURLKey)
        }
    }
    @Published var isAuthenticated = false
    @Published var isAuthenticating = false
    @Published var authError: String?
    @Published var principal: Principal?
    @Published var sessionExpiresAt: String?

    // MARK: Finance

    @Published var isLoadingFinance = false
    @Published var financeSnapshot: StoredFinanceWorkingSet?
    @Published var financePhase: SyncPhase = .idle
    @Published var financePending = OutboxPendingSummary()
    @Published var financeError: String?

    // MARK: Health

    @Published var healthRecords: [LocalHealthRecord] = []
    @Published var healthPhase: HealthSyncPhase = .idle
    @Published var healthPending = HealthPendingSummary()
    @Published var healthOutboxById: [String: HealthOutboxEntry] = [:]
    @Published var healthBindingSummary: HealthBindingSummary?
    @Published var healthAuthorization: HealthAuthorizationViewState = .needsRequest
    @Published var healthBusy = false
    @Published var healthError: String?
    @Published var healthLastCollectionAt: String?

    // MARK: Sessions / settings

    @Published var sessions: [ManagedSession] = []
    @Published var sessionsLoading = false
    @Published var settingsError: String?
    @Published var passwordChangeError: String?
    @Published var isChangingPassword = false
    @Published var logoutPrompt: LogoutPrompt?

    // MARK: Private dependencies

    private let defaults = UserDefaults.standard
    private let transport = URLSessionTransport()
    private let sessionStore = KeychainSessionStore()
    private let deviceVault = KeychainDeviceCredentialVault()
    private let healthService = AppleHealthService()
    private let layout: LocalStoreLayout

    private var apiClient: APIClient?
    private var financeCoordinator: FinanceSyncCoordinator?
    private var healthCoordinator: HealthSyncCoordinator?
    private var activeSession: StoredSession?
    private var healthArchiveAnchors: [String: Data] = [:]
    private var didBootstrap = false
    private var observersStarted = false

    init() {
        self.serverURLText = UserDefaults.standard.string(forKey: Self.serverURLKey) ?? ""
        let root = FileManager.default
            .urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("Recuerdos", isDirectory: true)
        self.layout = LocalStoreLayout(root: root)
        self.healthAuthorization = AppleHealthService.isAvailable ? .needsRequest : .unavailable
    }

    // MARK: Bootstrap

    func bootstrap() async {
        guard !didBootstrap else { return }
        didBootstrap = true
        guard let url = RecuerdosServerURL.validatedBaseURL(from: serverURLText) else { return }
        serverURLText = url.absoluteString
        guard configure(baseURL: url) else { return }
        do {
            guard let session = try await apiClient?.restoreSession() else { return }
            activeSession = session
            principal = session.principal
            sessionExpiresAt = session.expiresAt
            isAuthenticated = true
            await loadLocalState()
        } catch {
            authError = userMessage(for: error)
        }
    }

    /// Creates the API client and actors for a validated server origin.
    /// Rebuilds them when the server URL changes; local stores stay
    /// principal-scoped on disk.
    @discardableResult
    private func configure(baseURL: URL) -> Bool {
        let client = APIClient(
            baseURL: baseURL,
            transport: transport,
            credentialStore: sessionStore
        )
        apiClient = client
        financeCoordinator = FinanceSyncCoordinator(apiClient: client, layout: layout)
        healthCoordinator = HealthSyncCoordinator(
            apiClient: client,
            layout: layout,
            vault: deviceVault,
            gateway: URLSessionHealthDeviceGateway(transport: transport)
        )
        return true
    }

    // MARK: Auth actions

    func login(loginName: String, password: String) async {
        authError = nil
        guard let url = RecuerdosServerURL.validatedBaseURL(from: serverURLText) else {
            authError = "Enter a valid HTTPS server URL (plain HTTP is allowed only for localhost)."
            return
        }
        serverURLText = url.absoluteString
        guard configure(baseURL: url) else { return }
        guard let client = apiClient else { return }
        isAuthenticating = true
        defer { isAuthenticating = false }
        do {
            let session = try await client.login(
                loginName: loginName.trimmingCharacters(in: .whitespacesAndNewlines),
                password: password
            )
            activeSession = session
            principal = session.principal
            sessionExpiresAt = session.expiresAt
            isAuthenticated = true
            authError = nil
            await loadLocalState()
            await resumePausedWorkIfAny()
            await handleForegroundActivation()
        } catch {
            authError = userMessage(for: error)
        }
    }

    func clearAuthError() {
        authError = nil
    }

    private func resumePausedWorkIfAny() async {
        guard let principal else { return }
        if let coordinator = financeCoordinator {
            let summary = await coordinator.pendingSummary(principal: principal)
            if summary.pausedAuthCount > 0 {
                _ = try? await coordinator.resumeAfterReauthentication(principal: principal)
            }
        }
        if let coordinator = healthCoordinator {
            // ADR 0036 §1: session-attributed health entries paused on a
            // rejected authentication resume with the fresh session.
            // Device-scoped entries stay with the pairing path.
            _ = try? await coordinator.resumeSessionPaused(principal: principal)
        }
        await loadLocalState()
    }

    // MARK: Foreground / background lifecycle

    func handleForegroundActivation() async {
        guard isAuthenticated else { return }
        startBackgroundObserversIfNeeded()
        await refreshSessionIfPossible()
        guard isAuthenticated else { return }
        await loadLocalState()
        if let coordinator = healthCoordinator, let principal {
            // Resume session-paused health entries now that the session is
            // validated (relaunch/foreground after a rejected auth).
            _ = try? await coordinator.resumeSessionPaused(principal: principal)
        }
        await collectHealthInternal(manageBusy: true)
        await syncFinance()
        await uploadHealthInternal()
    }

    func handleBackgroundRefresh() async {
        guard isAuthenticated else { return }
        await refreshSessionIfPossible()
        guard isAuthenticated else { return }
        await collectHealthInternal(manageBusy: false)
        await syncFinance()
        await uploadHealthInternal()
    }

    func persistState() {
        // Local stores persist each mutation atomically; UserDefaults holds
        // only the non-secret server URL. Nothing else is buffered here.
    }

    private func startBackgroundObserversIfNeeded() {
        guard !observersStarted else { return }
        observersStarted = true
        healthService.startBackgroundObservers { [weak self] in
            Task { @MainActor [weak self] in
                guard let self, self.isAuthenticated, !self.healthBusy else { return }
                await self.collectHealth()
            }
        }
    }

    private func refreshSessionIfPossible() async {
        guard let client = apiClient else { return }
        do {
            let dto = try await client.refreshSession()
            if !dto.authenticated {
                await handleSessionInvalidation(message: "Your session ended. Sign in again.")
                return
            }
            if let refreshed = try? await client.restoreSession() {
                activeSession = refreshed
                principal = refreshed.principal
                sessionExpiresAt = refreshed.expiresAt
            }
        } catch let error as ClientError where error.requiresReauthentication {
            await handleSessionInvalidation(message: "Your session expired. Sign in again.")
        } catch {
            // Offline: keep the local session and cached data; sync phases
            // will surface the stale/offline condition truthfully.
        }
    }

    private func handleSessionInvalidation(message: String) async {
        try? await apiClient?.clearLocalSession()
        activeSession = nil
        principal = nil
        sessionExpiresAt = nil
        isAuthenticated = false
        authError = message
        financePhase = .authPaused
        settingsError = nil
        logoutPrompt = nil
        sessions = []
        healthPhase = .idle
    }

    // MARK: Local state

    func loadLocalState() async {
        guard let principal else { return }
        if let financeCoordinator {
            if let cached = try? await financeCoordinator.cachedWorkingSet(principal: principal) {
                financeSnapshot = cached
            }
            financePending = await financeCoordinator.pendingSummary(principal: principal)
            if financePhase == .idle { financePhase = .idle }
        }
        await loadLocalHealthState(updatePhase: true)
    }

    private func loadLocalHealthState(updatePhase: Bool) async {
        guard let principal, let coordinator = healthCoordinator else { return }
        do {
            if let archive = try await coordinator.loadArchive(principal: principal) {
                healthRecords = archive.records.sorted { lhs, rhs in
                    if lhs.startAtUtc != rhs.startAtUtc { return lhs.startAtUtc > rhs.startAtUtc }
                    return lhs.id < rhs.id
                }
                healthArchiveAnchors = archive.anchors
            } else {
                healthRecords = []
                healthArchiveAnchors = [:]
            }
            let entries = try await coordinator.outboxEntries(principal: principal)
            healthOutboxById = Dictionary(uniqueKeysWithValues: entries.map { ($0.eventId, $0) })
            healthPending = await coordinator.pendingSummary(principal: principal)
            let validation = try await coordinator.pairingValidation(principal: principal)
            switch validation {
            case .paired(let binding):
                healthBindingSummary = HealthBindingSummary(
                    deviceName: binding.deviceName,
                    ownerScope: binding.ownerScope,
                    pairedAt: binding.pairedAt
                )
            case .unpaired:
                healthBindingSummary = nil
            case .credentialMissing(let binding):
                healthBindingSummary = HealthBindingSummary(
                    deviceName: binding.deviceName,
                    ownerScope: binding.ownerScope,
                    pairedAt: binding.pairedAt
                )
            case .credentialMismatch(let binding, _):
                healthBindingSummary = HealthBindingSummary(
                    deviceName: binding.deviceName,
                    ownerScope: binding.ownerScope,
                    pairedAt: binding.pairedAt
                )
            case .serverMismatch(let binding):
                healthBindingSummary = HealthBindingSummary(
                    deviceName: binding.deviceName,
                    ownerScope: binding.ownerScope,
                    pairedAt: binding.pairedAt
                )
            }
            if updatePhase {
                let sessionAvailable = activeSession.map { !$0.isExpired(now: Date()) } ?? false
                healthPhase = derivedHealthPhase(validation: validation, sessionAvailable: sessionAvailable)
            }
        } catch {
            healthError = userMessage(for: error)
        }
    }

    private func derivedHealthPhase(
        validation: HealthPairingValidation,
        sessionAvailable: Bool
    ) -> HealthSyncPhase {
        if healthPending.parkedCount > 0 { return .parked(healthPending.parkedCount) }
        switch validation {
        case .paired:
            if healthPending.pausedAuthCount > 0 {
                return .failed("Sync paused — sign in again and retry.")
            }
            if healthPending.totalActive == 0 {
                if healthPending.deliveredCount > 0 { return .synchronized }
                return healthRecords.isEmpty ? .idle : .localOnly
            }
            if healthPending.retryCount > 0 {
                return .failed("Waiting to retry (offline or server unavailable).")
            }
            return .localOnly
        case .unpaired, .credentialMissing:
            if healthPending.totalActive > 0 || !healthRecords.isEmpty {
                // ADR 0036 §1: an unpaired install is normal — the session
                // bearer uploads. Pairing is only a legacy recovery path.
                return sessionAvailable ? .localOnly : .awaitingPairing
            }
            return .idle
        case .credentialMismatch(_, let reason):
            return sessionAvailable
                ? .localOnly
                : .pairingMismatch("Credential mismatch (\(reason)). Pair this device again.")
        case .serverMismatch:
            return sessionAvailable
                ? .localOnly
                : .pairingMismatch("Pairing belongs to another server. Pair this device again.")
        }
    }

    // MARK: Finance

    func syncFinance() async {
        guard let principal, let coordinator = financeCoordinator else { return }
        if isLoadingFinance { return }
        isLoadingFinance = true
        financePhase = .syncing
        defer { isLoadingFinance = false }

        guard let session = (try? await apiClient?.restoreSession()) ?? activeSession else { return }
        activeSession = session
        let result = await coordinator.syncFinance(session: session)
        financePhase = result.phase
        financePending = result.pending
        if result.phase == .synchronized || result.phase == .offlineStale {
            if let cached = try? await coordinator.cachedWorkingSet(principal: principal) {
                financeSnapshot = cached
            }
        }
        if result.phase == .authPaused {
            await handleSessionInvalidation(message: "Your session expired. Sign in again.")
            return
        }
        if let category = result.errorCategory {
            financeError = category == "storage_unavailable"
                ? "Local storage unavailable: could not save the refreshed data."
                : loginOrSyncErrorText(category)
        } else {
            financeError = nil
        }
        if result.phase == .synchronized {
            await refreshFinancePending(coordinator: coordinator, principal: principal)
        }
    }

    private func refreshFinancePending(coordinator: FinanceSyncCoordinator, principal: Principal) async {
        financePending = await coordinator.pendingSummary(principal: principal)
    }

    private func loginOrSyncErrorText(_ category: String) -> String {
        switch category {
        case "network_unavailable": return "Offline — showing saved data."
        case "request_timeout": return "Server timed out."
        case "tls_failure": return "Secure connection failed."
        case "server_error": return "Server unavailable."
        default: return "Not synchronized (\(category))."
        }
    }

    var financeBanner: BannerInfo? {
        let stamp = financeSnapshot?.metadata.lastSuccessfulRefreshAt
        let refreshedDetail = stamp.map { "Last refreshed \(DisplayDate.shortDateTime($0))" }
        switch financePhase {
        case .syncing:
            return BannerInfo(title: "Syncing…", detail: refreshedDetail, tint: .blue, systemImage: "arrow.triangle.2.circlepath")
        case .synchronized:
            return BannerInfo(title: "Up to date", detail: refreshedDetail, tint: .green, systemImage: "checkmark.circle")
        case .offlineStale:
            return BannerInfo(
                title: "Showing saved data (stale)",
                detail: stamp.map { "Not refreshed since \(DisplayDate.shortDateTime($0))" } ?? "Never refreshed on this device",
                tint: .orange,
                systemImage: "wifi.slash"
            )
        case .authPaused:
            return BannerInfo(title: "Sign in required", detail: "Pending changes are paused.", tint: .red, systemImage: "lock")
        case .storageUnavailable:
            return BannerInfo(title: "Local storage unavailable", detail: "Refreshed data was not saved.", tint: .red, systemImage: "externaldrive.badge.xmark")
        case .failed(let category):
            return BannerInfo(title: "Not synchronized", detail: loginOrSyncErrorText(category), tint: .red, systemImage: "exclamationmark.triangle")
        case .idle:
            guard let stamp else { return nil }
            return BannerInfo(title: "Saved data", detail: "Last refreshed \(DisplayDate.shortDateTime(stamp))", tint: .gray, systemImage: "internaldrive")
        }
    }

    var financePendingText: String? {
        let summary = financePending
        guard summary.activeCount > 0 else { return nil }
        var parts = ["\(summary.activeCount) pending"]
        if summary.conflictCount > 0 { parts.append("\(summary.conflictCount) conflict(s)") }
        if summary.parkedCount > 0 { parts.append("\(summary.parkedCount) failed") }
        if summary.retryCount > 0 { parts.append("\(summary.retryCount) retrying") }
        if summary.pausedAuthCount > 0 { parts.append("\(summary.pausedAuthCount) paused (sign-in)") }
        return parts.joined(separator: " · ")
    }

    // MARK: Health local capture

    var isHealthKitAvailable: Bool {
        AppleHealthService.isAvailable
    }

    var healthAuthorizationText: String {
        switch healthAuthorization {
        case .unavailable:
            return "Apple Health is not available on this device."
        case .needsRequest:
            return "Grant read access to steps, active energy, distance, sleep, workouts and body mass. iOS never discloses read permission; if data is missing, check Health → Data Access & Devices → Recuerdos."
        case .requested:
            return "Read access was requested. iOS does not report whether it was granted; if records are missing, check Health → Data Access & Devices → Recuerdos."
        }
    }

    func requestHealthAccess() async {
        guard !healthBusy else { return }
        healthBusy = true
        defer { healthBusy = false }
        let completed = await healthService.requestReadAuthorization()
        healthAuthorization = AppleHealthService.isAvailable ? .requested : .unavailable
        if completed {
            await collectHealthInternal(manageBusy: false)
            await uploadHealthInternal()
        }
    }

    func collectHealth() async {
        guard !healthBusy else { return }
        healthBusy = true
        defer { healthBusy = false }
        await collectHealthInternal(manageBusy: false)
        await uploadHealthInternal()
    }

    private func collectHealthInternal(manageBusy: Bool) async {
        guard let principal, let coordinator = healthCoordinator else { return }
        guard AppleHealthService.isAvailable else {
            healthAuthorization = .unavailable
            return
        }
        if manageBusy {
            if healthBusy { return }
            healthBusy = true
        }
        defer { if manageBusy { healthBusy = false } }
        let existingIds = Set(healthRecords.map(\.id))
        let result = await healthService.collect(
            anchors: healthArchiveAnchors,
            existingEventIds: existingIds
        )
        do {
            let report = try await coordinator.ingest(
                principal: principal,
                records: result.records,
                anchors: result.anchors
            )
            healthLastCollectionAt = RFC3339.formatUTC(Date())
            healthError = nil
            if report.addedRecords > 0 || !result.anchors.isEmpty {
                await loadLocalHealthState(updatePhase: false)
            }
            if !result.errors.isEmpty {
                healthError = result.errors.prefix(2).joined(separator: " · ")
            }
        } catch {
            healthError = userMessage(for: error)
        }
    }

    func refreshHealth() async {
        guard !healthBusy else { return }
        healthBusy = true
        defer { healthBusy = false }
        await loadLocalState()
        await uploadHealthInternal()
    }

    // MARK: Health pairing and upload

    func pairHealth(code: String, deviceName: String?) async {
        guard let principal, let coordinator = healthCoordinator else { return }
        guard !healthBusy else { return }
        healthBusy = true
        defer { healthBusy = false }
        healthError = nil
        do {
            let binding = try await coordinator.pairDevice(
                principal: principal,
                code: code,
                deviceName: deviceName
            )
            healthBindingSummary = HealthBindingSummary(
                deviceName: binding.deviceName,
                ownerScope: binding.ownerScope,
                pairedAt: binding.pairedAt
            )
            await loadLocalHealthState(updatePhase: false)
            await uploadHealthInternal()
        } catch {
            healthError = userMessage(for: error)
            await loadLocalHealthState(updatePhase: true)
        }
    }

    func unpairHealth() {
        guard let principal, let coordinator = healthCoordinator else { return }
        Task { @MainActor in
            do {
                try await coordinator.unpair(principal: principal)
                await loadLocalHealthState(updatePhase: true)
                healthError = "Device pairing forgotten on this iPhone. Pending uploads stay bound to their original owner scope."
            } catch {
                healthError = userMessage(for: error)
            }
        }
    }

    func uploadHealth() async {
        guard !healthBusy else { return }
        healthBusy = true
        defer { healthBusy = false }
        await uploadHealthInternal()
    }

    private func uploadHealthInternal() async {
        guard let principal, let coordinator = healthCoordinator else { return }
        healthPhase = .syncing
        let report = await coordinator.uploadPending(principal: principal)
        if report.stoppedReason == "already_running" {
            await loadLocalHealthState(updatePhase: true)
            return
        }
        await loadLocalHealthState(updatePhase: false)
        healthPending = await coordinator.pendingSummary(principal: principal)
        if report.pausedAuthEventId != nil {
            healthPhase = .failed("Sync paused — the server rejected authentication. Sign in again and retry.")
        } else if report.stoppedReason == "sign_in_required" {
            healthPhase = .failed("Sign in to synchronize health events.")
        } else if report.stoppedReason == "pairing_required" {
            healthPhase = healthBindingSummary == nil
                ? (healthPending.totalActive > 0 || !healthRecords.isEmpty ? .awaitingPairing : .idle)
                : .pairingMismatch("Device credential missing; pair this device again.")
        } else if let reason = report.stoppedReason, reason.hasPrefix("pairing_mismatch") || reason == "server_mismatch" {
            healthPhase = .pairingMismatch("Pairing mismatch; pair this device again.")
        } else if healthPending.parkedCount > 0 {
            healthPhase = .parked(healthPending.parkedCount)
        } else if !report.retriedIds.isEmpty || report.stoppedReason == "retry_scheduled" {
            healthPhase = .failed("Waiting to retry (offline or server unavailable).")
        } else if healthPending.pausedAuthCount > 0 {
            healthPhase = .failed("Sync paused — sign in again and retry.")
        } else if healthPending.totalActive == 0 {
            healthPhase = healthPending.deliveredCount > 0 && !healthRecords.isEmpty
                ? .synchronized
                : (healthRecords.isEmpty ? .idle : .localOnly)
        } else {
            healthPhase = .localOnly
        }
    }

    func discardHealthPending() {
        guard let principal, let coordinator = healthCoordinator else { return }
        Task { @MainActor in
            do {
                let count = try await coordinator.discardAllPending(principal: principal)
                await loadLocalHealthState(updatePhase: true)
                healthError = "Discarded \(count) pending health upload(s). Local health records remain on this iPhone."
            } catch {
                healthError = userMessage(for: error)
            }
        }
    }

    var healthBanner: BannerInfo {
        switch healthPhase {
        case .syncing:
            return BannerInfo(title: "Syncing health events…", detail: nil, tint: .blue, systemImage: "arrow.triangle.2.circlepath")
        case .synchronized:
            return BannerInfo(title: "Synchronized", detail: "Captured events were acknowledged by the server.", tint: .green, systemImage: "checkmark.circle")
        case .localOnly:
            if healthPending.totalActive > 0 {
                return BannerInfo(
                    title: "Saved locally · queued for upload",
                    detail: "\(healthPending.totalActive) event(s) waiting",
                    tint: .orange,
                    systemImage: "tray.and.arrow.up"
                )
            }
            return BannerInfo(
                title: "Saved on this iPhone",
                detail: nil,
                tint: .gray,
                systemImage: "iphone"
            )
        case .awaitingPairing:
            return BannerInfo(
                title: "Saved on this iPhone only",
                detail: "Pair this device to upload \(healthPending.totalActive) queued event(s).",
                tint: .gray,
                systemImage: "link.badge.plus"
            )
        case .pairingMismatch(let reason):
            return BannerInfo(title: "Uploads blocked", detail: reason, tint: .red, systemImage: "exclamationmark.triangle")
        case .parked(let count):
            return BannerInfo(
                title: "\(count) upload(s) need attention",
                detail: "Parked events are not retried automatically. Review and discard below.",
                tint: .red,
                systemImage: "exclamationmark.octagon"
            )
        case .failed(let category):
            return BannerInfo(title: "Not synchronized", detail: category, tint: .orange, systemImage: "wifi.exclamationmark")
        case .idle:
            return BannerInfo(
                title: "No health data yet",
                detail: "Allow Apple Health access to import steps, sleep, workouts and body mass.",
                tint: .gray,
                systemImage: "heart"
            )
        }
    }

    var healthPendingText: String? {
        let summary = healthPending
        guard summary.totalActive > 0 || summary.deliveredCount > 0 else { return nil }
        var parts: [String] = []
        if summary.pendingCount > 0 { parts.append("\(summary.pendingCount) queued") }
        if summary.retryCount > 0 { parts.append("\(summary.retryCount) retrying") }
        if summary.pausedAuthCount > 0 { parts.append("\(summary.pausedAuthCount) paused — auth needed") }
        if summary.parkedCount > 0 { parts.append("\(summary.parkedCount) parked") }
        if summary.deliveredCount > 0 { parts.append("\(summary.deliveredCount) uploaded") }
        return parts.isEmpty ? nil : parts.joined(separator: " · ")
    }

    var healthRecordsSorted: [LocalHealthRecord] { healthRecords }

    var healthTodaySummary: [String] {
        HealthRecordFormatter.todayLines(records: healthRecords, now: Date())
    }

    func healthRecordSummary(_ record: LocalHealthRecord) -> String {
        HealthRecordFormatter.summary(for: record)
    }

    func healthDeliveryLabel(for recordId: String) -> String {
        guard let entry = healthOutboxById[recordId] else {
            let record = healthRecords.first(where: { $0.id == recordId })
            return record?.eventJSON == nil ? "Local only" : "Saved locally"
        }
        switch entry.state {
        case .pending: return "Queued"
        case .retryScheduled: return "Retry pending"
        case .pausedAuth: return "Auth needed"
        case .parked: return "Needs attention"
        case .delivered: return "Uploaded"
        case .discarded: return "Discarded"
        }
    }

    func healthDeliveryColor(for recordId: String) -> Color {
        guard let entry = healthOutboxById[recordId] else { return .secondary }
        switch entry.state {
        case .pending, .retryScheduled: return .orange
        case .pausedAuth, .parked: return .red
        case .delivered: return .green
        case .discarded: return .secondary
        }
    }

    // MARK: Sessions / password

    func loadSessions() async {
        guard isAuthenticated, let client = apiClient else { return }
        guard !sessionsLoading else { return }
        sessionsLoading = true
        defer { sessionsLoading = false }
        do {
            sessions = try await client.listSessions()
            settingsError = nil
        } catch let error as ClientError where error.requiresReauthentication {
            await handleSessionInvalidation(message: "Your session expired. Sign in again.")
        } catch {
            settingsError = userMessage(for: error)
        }
    }

    func revokeSession(_ id: String) async {
        guard let client = apiClient else { return }
        do {
            try await client.revokeSession(id: id)
            await loadSessions()
        } catch let error as ClientError where error.requiresReauthentication {
            await handleSessionInvalidation(message: "Your session expired. Sign in again.")
        } catch {
            settingsError = userMessage(for: error)
        }
    }

    func changePassword(currentPassword: String, newPassword: String, confirmPassword: String) async -> Bool {
        guard isAuthenticated, let client = apiClient else { return false }
        guard newPassword == confirmPassword else {
            passwordChangeError = "New passwords do not match."
            return false
        }
        guard !newPassword.isEmpty else {
            passwordChangeError = "New password is required."
            return false
        }
        isChangingPassword = true
        defer { isChangingPassword = false }
        do {
            try await client.changePassword(currentPassword: currentPassword, newPassword: newPassword)
            activeSession = try? await client.restoreSession()
            if let activeSession { sessionExpiresAt = activeSession.expiresAt }
            passwordChangeError = nil
            settingsError = nil
            await loadSessions()
            return true
        } catch {
            passwordChangeError = userMessage(for: error)
            return false
        }
    }

    func clearPasswordChangeError() {
        passwordChangeError = nil
    }

    // MARK: Logout

    var pendingWorkCount: Int {
        financePending.activeCount + healthPending.totalActive
    }

    var pendingWorkSummary: String? {
        let total = pendingWorkCount
        guard total > 0 else { return nil }
        var parts: [String] = []
        if financePending.activeCount > 0 { parts.append("\(financePending.activeCount) finance") }
        if healthPending.totalActive > 0 { parts.append("\(healthPending.totalActive) health upload(s)") }
        return "\(total) pending local item(s): " + parts.joined(separator: ", ")
    }

    func requestLogout() {
        settingsError = nil
        if pendingWorkCount > 0 {
            logoutPrompt = LogoutPrompt(pendingCount: pendingWorkCount)
            return
        }
        Task { @MainActor in
            await performLogout()
        }
    }

    func cancelLogout() {
        logoutPrompt = nil
    }

    func confirmLogout(strategy: LogoutStrategy) async {
        logoutPrompt = nil
        switch strategy {
        case .syncThenLogout:
            await syncEverything()
            if pendingWorkCount > 0 {
                settingsError = "Still \(pendingWorkCount) pending item(s) after sync. Choose discard to sign out."
                return
            }
            await performLogout()
        case .discardAndLogout:
            if let principal {
                if let coordinator = financeCoordinator {
                    _ = try? await coordinator.discardAllPending(principal: principal)
                }
                if let coordinator = healthCoordinator {
                    _ = try? await coordinator.discardAllPending(principal: principal)
                }
            }
            await performLogout()
        }
    }

    func syncEverything() async {
        await syncFinance()
        await collectHealthInternal(manageBusy: true)
        await uploadHealthInternal()
    }

    private func performLogout() async {
        if let client = apiClient {
            do {
                try await client.logout()
            } catch {
                // Explicit sign-out after sync/discard: the local bearer is
                // cleared even if the server is unreachable; the server
                // session expires on its own.
                try? await client.clearLocalSession()
            }
        } else {
            try? sessionStore.clear()
        }
        resetSessionState()
    }

    private func resetSessionState() {
        activeSession = nil
        principal = nil
        sessionExpiresAt = nil
        isAuthenticated = false
        authError = nil
        financeSnapshot = nil
        financePhase = .idle
        financePending = OutboxPendingSummary()
        financeError = nil
        healthRecords = []
        healthArchiveAnchors = [:]
        healthOutboxById = [:]
        healthBindingSummary = nil
        healthPending = HealthPendingSummary()
        healthPhase = .idle
        healthError = nil
        healthLastCollectionAt = nil
        sessions = []
        settingsError = nil
        passwordChangeError = nil
        logoutPrompt = nil
    }

    // MARK: Error text

    func userMessage(for error: Error) -> String {
        if let healthError = error as? HealthSyncError {
            switch healthError {
            case .scopeMismatch:
                return "Local store belongs to another account."
            case .invalidPairingCode:
                return "Enter the pairing code shown in Recuerdos."
            case .invalidPairingResponse:
                return "The server returned an unexpected pairing response."
            case .pairingRejected:
                return "Pairing code is invalid or expired."
            case .rateLimited:
                return "Too many pairing attempts. Try again shortly."
            case .storage:
                return "Local storage unavailable."
            case .transport(let failure):
                return userMessage(for: ClientError.transport(failure))
            }
        }
        guard let clientError = error as? ClientError else {
            return "Something went wrong."
        }
        switch clientError {
        case .transport(let failure):
            switch failure {
            case .offline: return "You appear to be offline."
            case .timeout: return "The server timed out."
            case .cancelled: return "Request cancelled."
            case .tls: return "Secure connection to the server failed."
            case .invalidURL: return "Invalid server URL."
            case .other: return "Cannot reach the server."
            }
        case .unauthenticated, .missingCredential:
            return "Invalid login name or password, or the session expired."
        case .rateLimited:
            return "Too many attempts. Try again shortly."
        case .conflict(let code, let message, _):
            return message.isEmpty ? "Conflict (\(code))." : message
        case .validation(let code, let message, let status):
            if status >= 300 && status < 400 {
                return "The server tried to redirect this request; it was blocked for your security."
            }
            return message.isEmpty ? "Request failed (\(code))." : message
        case .server(let status, _, _):
            return "Server error (\(status)). Try again later."
        case .decoding:
            return "Unexpected server response."
        case .encoding:
            return "Could not encode the request."
        case .storage:
            return "Local storage unavailable."
        case .unavailable(let reason):
            return "Unavailable: \(reason)"
        case .invalidState(let reason):
            return "Invalid state: \(reason)"
        }
    }
}

/// Health device gateway over the shared redirect-refusing URLSession
/// transport. Pairing exchange carries no session credential; upload uses
/// the write-only `hdev_` credential and the stable event id as the
/// `Idempotency-Key`.
struct URLSessionHealthDeviceGateway: HealthDeviceGateway, @unchecked Sendable {
    let transport: HTTPTransport

    func exchangePairing(
        baseURL: URL,
        pairingToken: String,
        deviceSlot: String
    ) async throws -> HealthDeviceHTTPResponse {
        struct Body: Encodable {
            var pairingToken: String
            var deviceSlot: String
        }
        let data: Data
        do {
            data = try JSONCoding.encoder().encode(
                Body(pairingToken: pairingToken, deviceSlot: deviceSlot)
            )
        } catch {
            throw TransportFailure.other
        }
        return try await send(
            baseURL: baseURL,
            method: "POST",
            path: "/api/v1/health/pairing-tokens/exchange",
            headers: ["Content-Type": "application/json", "Accept": "application/json"],
            body: data
        )
    }

    func uploadEvent(
        baseURL: URL,
        credential: String,
        eventId: String,
        payload: Data
    ) async throws -> HealthDeviceHTTPResponse {
        try await send(
            baseURL: baseURL,
            method: "POST",
            path: "/api/v1/health/events",
            headers: [
                "Authorization": "Bearer \(credential)",
                "Idempotency-Key": eventId,
                "Content-Type": "application/json",
                "Accept": "application/json",
            ],
            body: payload
        )
    }

    private func send(
        baseURL: URL,
        method: String,
        path: String,
        headers: [String: String],
        body: Data
    ) async throws -> HealthDeviceHTTPResponse {
        let request = HTTPRequest(method: method, path: path, headers: headers, body: body)
        do {
            let response = try await transport.send(request, baseURL: baseURL)
            return HealthDeviceHTTPResponse(
                statusCode: response.statusCode,
                headers: response.headers,
                body: response.body
            )
        } catch let failure as TransportFailure {
            throw failure
        } catch {
            throw TransportFailure.other
        }
    }
}
#endif
