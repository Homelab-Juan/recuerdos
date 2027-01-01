#if canImport(SwiftUI)
import Foundation
import SwiftUI
import os
import RecuerdosCore
#if canImport(HealthKit)
import HealthKit
#endif

// MARK: - Unified diagnostics logging (os.Logger)
//
// Subsystem `party.juancasa.recuerdos` is shared by every sync path; the
// category splits events by path so a Mac-assisted capture can filter.
// LOG CONTENT RULE (AGENTS.md §6 / SECURITY_AND_PRIVACY): counts, states
// and opaque event IDs only — never record payloads, credentials, tokens
// or financial amounts. Interpolated strings are marked .public so they
// survive Console redaction; every other interpolated value is a count or
// a fixed status token.
private let healthSyncLog = Logger(subsystem: "party.juancasa.recuerdos", category: "health-sync")
private let financeSyncLog = Logger(subsystem: "party.juancasa.recuerdos", category: "finance-sync")
private let scaleSyncLog = Logger(subsystem: "party.juancasa.recuerdos", category: "scale-sync")
private let storageLog = Logger(subsystem: "party.juancasa.recuerdos", category: "storage")

enum LogoutStrategy {
    case syncThenLogout
    case keepPendingAndLogout
    case discardAndLogout
}

struct LogoutPrompt: Equatable {
    var pendingCount: Int
    var healthPendingCount: Int
    var financePendingCount: Int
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

// MARK: - Embedded scale acquisition (ADR 0036 §3)

/// Display unit for scale weights — port of OkOkScale's `DisplayUnit`.
/// kg is the canonical stored unit; lb is display-only.
enum ScaleDisplayUnit: String, CaseIterable, Codable {
    case kg
    case lb

    var label: String { rawValue }

    /// Format a kilogram value in this unit with one decimal, e.g. "70.5 kg".
    func format(_ kg: Float) -> String {
        switch self {
        case .kg:
            return String(format: "%.1f kg", kg)
        case .lb:
            return String(format: "%.1f lb", kg * 2.20462)
        }
    }

    func formatKgValue(_ kg: Float) -> String {
        switch self {
        case .kg:
            return String(format: "%.1f", kg)
        case .lb:
            return String(format: "%.1f", kg * 2.20462)
        }
    }
}

/// Apple Health write-access state for the scale export, port of
/// OkOkScale's `AppleHealthShareStatus` (mirrors `HKAuthorizationStatus`
/// so the model and UI never depend on HealthKit types directly).
enum ScaleAppleHealthShareStatus: Equatable, Sendable {
    /// HealthKit unavailable on this device, or no determinable type exists.
    case unavailable
    /// The user has not been asked yet.
    case notDetermined
    /// The user granted write (share) access.
    case authorized
    /// The user denied write (share) access.
    case denied
}

/// Share-status reader for the scale export card. Queries the primary
/// mapped type (body mass) only — reading the status never reads health
/// data. Kept beside `AppleHealthService`'s contract rather than inside
/// it: the service's request path is the app's single read+share prompt
/// and is used as-is.
enum ScaleAppleHealthStatusReader {
    static func shareStatus() -> ScaleAppleHealthShareStatus {
        #if canImport(HealthKit)
        guard AppleHealthService.isAvailable,
              let type = HKObjectType.quantityType(forIdentifier: .bodyMass)
        else { return .unavailable }
        switch HKHealthStore().authorizationStatus(for: type) {
        case .sharingAuthorized:
            return .authorized
        case .sharingDenied:
            return .denied
        case .notDetermined:
            return .notDetermined
        @unknown default:
            return .notDetermined
        }
        #else
        return .unavailable
        #endif
    }
}

/// Thrown by the finalizer commit closure when the history cannot be
/// committed; the user-facing message is already published on the model.
enum ScaleFinalizedCommitError: Error {
    case historyBlocked
}

/// ADR 0036 §1 session identity for the ported v1 scale sender.
///
/// Reads the CURRENT session bearer from the Keychain session store —
/// the same credential the `APIClient` uses — on every call, so a
/// rotation (captured by `ScaleSessionRotationTransport`) or a sign-out
/// is visible to the sender immediately; the sender re-asks the provider
/// on every loop iteration and stops a run when the identity changes.
///
/// The owner scope is **principal-specific**. The v2 path's shared
/// `hsess_authenticated` sentinel is deliberately NOT reused here: the
/// v1 sender's only cross-principal guard is entry-scope vs
/// identity-scope equality, so a shared sentinel would let account B's
/// session deliver account A's queued weigh-ins (AGENTS.md §6 — no
/// cross-user replay). With a principal-derived scope, an account switch
/// naturally parks A's entries until A logs back in. The suffix is the
/// established household/user namespace (`StoredSession.storeNamespace`,
/// the same derivation the local per-principal store layout uses), so
/// the scope matches the principal's store directory; the prefix keeps
/// it distinct from every other scope format in the ecosystem.
struct ScaleSessionIdentityProvider: ScaleSyncIdentityProviding {
    static let ownerScopePrefix = "hscale_"

    let sessionStore: SessionCredentialStore

    static func ownerScope(for principal: Principal) -> String {
        let namespace = StoredSession(
            token: "",
            expiresAt: "",
            user: UserDTO(id: principal.userId, loginName: principal.loginName),
            household: HouseholdDTO(
                id: principal.householdId, name: principal.householdName, role: principal.role)
        ).storeNamespace
        return ownerScopePrefix + namespace
    }

    func loadSyncIdentity() throws -> ScaleSyncIdentity? {
        // One immediate retry absorbs a transient Keychain hiccup at
        // the settled frame; a persistent failure still yields nil (no
        // upload attempted) — an owner is never guessed, and a stale or
        // missing bearer is never fabricated.
        if let identity = (try? currentIdentity()) ?? nil { return identity }
        return (try? currentIdentity()) ?? nil
    }

    private func currentIdentity() throws -> ScaleSyncIdentity? {
        guard let session = try sessionStore.load(),
              !session.token.isEmpty,
              !session.isExpired(now: Date())
        else { return nil }
        return ScaleSyncIdentity(
            bearerToken: session.token,
            ownerScope: Self.ownerScope(for: session.principal))
    }
}

/// Captures the session rotation header on v1 scale-ingest responses.
///
/// Evidence the v1 path needs this: the server rotates the bearer at
/// most once per interval on ANY bearer-authenticated route —
/// `identity.PrincipalFromRequest` emits `X-Recuerdos-Session-Token`
/// (server/internal/identity/principal.go) — and the ingest session
/// path resolves through that very seam (server/internal/health/http.go:
/// "w is threaded through because PrincipalFromRequest may emit the
/// session rotation header ... exactly as on every other
/// bearer-authenticated route"). The ported v1 sender predates that
/// behavior and ignores response headers; without capture the sender
/// would keep presenting a stale bearer until the rotation grace window
/// expires and the server 401s — pausing the queue (a later 401
/// auth-pause). Capture mirrors `APIClient.sendRaw` and the v2 upload
/// path: only a response to the token currently stored may rotate it
/// (the v2 `bearer == sessionToken` guard), so a stale in-flight
/// response can never clobber a newer rotation. The captured token is
/// persisted through the APIClient's credential box — the same store
/// (Keychain item) the identity provider reads from.
struct ScaleSessionRotationTransport: HTTPTransport {
    let inner: HTTPTransport
    let apiClient: APIClient

    func send(_ request: HTTPRequest, baseURL: URL) async throws -> HTTPResponse {
        let response = try await inner.send(request, baseURL: baseURL)
        guard let rotated = response.header(APIClient.sessionTokenHeader),
              !rotated.isEmpty,
              let authorization = request.headers["Authorization"],
              authorization.hasPrefix("Bearer ")
        else { return response }
        let bearer = String(authorization.dropFirst("Bearer ".count))
        let box = await apiClient.credentialBox()
        guard box.session?.token == bearer else { return response }
        _ = try? box.replaceToken(rotated)
        return response
    }
}

/// Thread-safe holder for the configured base URL so the sender's
/// `@Sendable` provider closure never captures the `@MainActor` model
/// (port of OkOkScale's `ServerURLBox`). Holds only the non-secret URL.
final class ScaleServerURLBox: @unchecked Sendable {
    private let lock = NSLock()
    private var stored: String?

    var urlString: String? {
        get {
            lock.lock()
            defer { lock.unlock() }
            return stored
        }
        set {
            lock.lock()
            stored = newValue
            lock.unlock()
        }
    }
}

/// App-level state and orchestration over the reusable client core.
/// Every published synchronization state is truthful: local saves are never
/// labelled synchronized until the server acknowledged them (ADR 0034 D8).
@MainActor
final class AppModel: ObservableObject {
    static let backgroundRefreshIdentifier = "com.juanr.recuerdos.refresh"
    private static let serverURLKey = "recuerdos.serverBaseURL"

    // Scale persistence keys (OkOkScale parity; Recuerdos-prefixed).
    private static let scaleProfileKey = "recuerdos.scale.profile"
    private static let scaleProfileConfiguredKey = "recuerdos.scale.profileConfigured"
    private static let scaleUnitKey = "recuerdos.scale.displayUnit"
    private static let scaleAppleHealthEnabledKey = "recuerdos.scale.appleHealthEnabled"
    private static let scaleAppleHealthLedgerKey = "recuerdos.scale.appleHealthExportedKeys"
    private static let scaleAppleHealthPendingKey = "recuerdos.scale.appleHealthPendingIDs"
    private static let scaleAppleHealthLastExportKey = "recuerdos.scale.appleHealthLastExportAt"
    private static let healthLastCollectSuccessKey = "recuerdos.health.lastCollectSuccessAt"
    private static let genericScaleAppleHealthErrorMessage =
        "Apple Health export couldn't finish. Your weigh-in is saved on this device (and Recuerdos sync is unaffected) — export will retry when the app is reopened."
    private static let genericScaleOutboxErrorMessage =
        "The sync queue couldn't be updated. Your weigh-ins are saved on this device and the queue file was left unchanged — they have not been lost."
    private static let blockedScaleHistoryMessage =
        "Saved history is unreadable and was left unchanged. New weigh-ins won't be saved until you recover it below — the original file is preserved."
    private static let unboundScaleHistoryMessage =
        "Weigh-ins can't be saved right now because no signed-in scale storage is bound. Sign in again and retry."
    private static let genericScaleHistoryErrorMessage =
        "Your measurement history couldn't be read or written. The previous history file was left unchanged."

    private static let scaleNowMs: () -> Int64 = { Int64(Date().timeIntervalSince1970 * 1000) }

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

    /// Cached "Today" lines (see `refreshHealthTodaySummary`). Stored on
    /// purpose: the previous computed property rescanned the whole archive
    /// on every SwiftUI render, which on a real device meant a full
    /// record scan with tens of thousands of ISO8601 parses per publish —
    /// the last remaining main-thread UI-chug source.
    @Published private(set) var healthTodayLines: [String] = []
    @Published var healthPhase: HealthSyncPhase = .idle
    @Published var healthPending = HealthPendingSummary()
    @Published var healthOutboxById: [String: HealthOutboxEntry] = [:]
    @Published var healthBindingSummary: HealthBindingSummary?
    @Published var healthAuthorization: HealthAuthorizationViewState = .needsRequest
    @Published var healthBusy = false
    @Published var healthError: String?
    @Published var healthLastCollectionAt: String?

    // MARK: Scale (embedded OKOK acquisition, ADR 0036 §3)

    /// Composition profile frozen into every capture at finalization.
    /// Persisted exactly like OkOkScale's (versionless UserDefaults blob
    /// + explicit configured flag, classified via `ProfileProvenance`).
    /// No profile editing surface ships with this slice; until one does,
    /// the values stay the fabricated default and snapshots honestly
    /// stamp `app_default_fabricated`.
    @Published var scaleProfile: ScaleProfile {
        didSet { saveScaleProfile() }
    }
    @Published var scaleDisplayUnit: ScaleDisplayUnit {
        didSet { defaults.set(scaleDisplayUnit.rawValue, forKey: Self.scaleUnitKey) }
    }
    /// Saved history for the CURRENT principal (per-principal file —
    /// see `bindScaleStores`). Mutations go through the save-first
    /// helpers; deliberately no `didSet` autosave.
    @Published var scaleMeasurements: [OkOkMeasurement] = []

    /// Non-nil while the on-disk history is corrupt, unsupported, or
    /// unreadable. The primary file is preserved untouched and new
    /// weigh-ins are not saved until the user restores a backup or
    /// starts empty.
    @Published private(set) var scaleHistoryLoadErrorMessage: String?
    /// Last save failure (previous valid file kept). Shown in history.
    @Published private(set) var scaleHistorySaveErrorMessage: String?
    /// Non-blocking: legacy history loaded but its one-time migration failed.
    @Published private(set) var scaleHistoryMigrationWarningMessage: String?
    /// Value-free diagnostics over primary/backup state (counts/bytes only).
    @Published private(set) var scaleHistoryDiagnosticsText = ""
    /// Record count of the backup `restoreScaleHistoryFromBackup()` would use.
    @Published private(set) var scaleBackupRecordCount: Int?

    /// Latest parsed frame (preview or final) for the live readout.
    @Published var scaleLiveReading: OkOkReading?
    @Published var isScaleScanning = false
    @Published private(set) var scaleBluetoothPoweredOn = false
    @Published private(set) var scaleBluetoothAuthorized = false
    @Published var scaleLogEntries: [AdvertisementLogEntry] = []

    /// Durable sync-queue view for the CURRENT principal's outbox file.
    @Published private(set) var scaleSyncSnapshot: HealthOutboxSnapshot = .empty
    /// Generic sync-queue problems (never values/scopes/credentials).
    @Published private(set) var scaleSyncMessage: String?
    /// Event currently being uploaded, if any (drives "Syncing…").
    @Published private(set) var scaleSyncingEventId: UUID?
    @Published private(set) var isScaleSyncRunning = false
    /// Last verified server acknowledgement, when known locally.
    @Published private(set) var scaleLastSyncedDate: Date?
    /// True while the outbox file itself is unreadable (corrupt or
    /// unsupported): sync is wedged until deliberate recovery.
    @Published private(set) var scaleOutboxNeedsAttention = false
    /// Value-free diagnostics over the outbox primary/backup.
    @Published private(set) var scaleOutboxDiagnosticsText = ""
    /// Queued count of the rolling backup recovery candidate.
    @Published private(set) var scaleOutboxBackupQueuedCount: Int?

    /// Apple Health export opt-in (device-level; writes are keyed by
    /// measurement UUID, so the ledger/pending set is intentionally
    /// NOT principal-scoped — see `registerScaleAppleHealthExport`).
    @Published private(set) var scaleAppleHealthEnabled = false
    @Published private(set) var scaleAppleHealthShareStatus: ScaleAppleHealthShareStatus = .notDetermined
    /// Value-free export problems (never measurement values).
    @Published private(set) var scaleAppleHealthMessage: String?
    /// When the last sample batch was saved to HealthKit.
    @Published private(set) var scaleLastAppleHealthExportDate: Date?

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

    // MARK: Scale private dependencies

    private let scaleScanner = BleScanner()
    private let scaleServerURLBox = ScaleServerURLBox()
    private let scaleIdentityProvider: ScaleSessionIdentityProvider
    private var scaleMeasurementStore: MeasurementHistoryStore?
    private var scaleOutboxStore: ScaleOutboxStore?
    private var scaleReconciler: HealthOutboxReconciler?
    private var scaleSender: HealthOutboxSender?
    /// The principal the scale stores are currently bound to; binding
    /// (re)happens only when this changes (login/restore/account switch).
    private var scaleBoundPrincipal: Principal?
    /// Lazy: its commit closure captures `self`, which is not fully
    /// initialized while `init` is still wiring scanner callbacks.
    /// The closure runs on the main queue (BLE delegate + AppModel are
    /// main-serialized); `assumeIsolated` makes that contract explicit
    /// and Swift 6-mode safe — off-main invocation traps instead of
    /// racing published state. (Port of OkOkScale's finalizer wiring.)
    private lazy var scaleFinalizer: MeasurementFinalizer = MeasurementFinalizer(commit: { [weak self] measurement in
        guard let self else { throw ScaleFinalizedCommitError.historyBlocked }
        try MainActor.assumeIsolated {
            try self.persistFinalizedScaleMeasurement(measurement)
        }
    })
    /// Token of the current intentional scan session; delayed scanner
    /// callbacks carrying an older token/generation are ignored.
    private var activeScaleSession: UUID?
    private var activeScaleScanGeneration: Int?
    /// Set when a sync trigger arrives while a run is in flight, so the
    /// running loop re-checks the queue before finishing.
    private var scaleSynchronizeAgainRequested = false
    private var scaleRetryWakeupGeneration = 0
    private var scaleProfileIsConfigured = false
    /// Samples HealthKit already accepted, per (measurement, metric);
    /// persisted in UserDefaults. Intentionally global (not per
    /// principal): the ledger's job is duplicate-export prevention for
    /// device-global HealthKit samples, and its keys are measurement
    /// UUIDs that never collide across accounts. The pending set only
    /// ever retries measurements present in the CURRENT principal's
    /// history, so one account's pending exports are invisible to
    /// another's session.
    private var scaleAppleHealthLedger = AppleHealthExportLedger()
    /// Measurements finalized *while export was enabled* whose HealthKit
    /// write has not succeeded yet. Only these are ever (re)tried —
    /// historical records are never backfilled.
    private var scaleAppleHealthPendingIDs: Set<UUID> = []

    init() {
        self.serverURLText = UserDefaults.standard.string(forKey: Self.serverURLKey) ?? ""
        let root = FileManager.default
            .urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("Recuerdos", isDirectory: true)
        self.layout = LocalStoreLayout(root: root)
        self.healthAuthorization = AppleHealthService.isAvailable ? .needsRequest : .unavailable

        // MARK: Scale (ADR 0036 §3)
        //
        // Historical classification (OkOkScale Slice B parity): absent
        // profile key = fabricated default, valid key = user configured
        // at least once, invalid key = unknown (values unusable,
        // fabricated default used for calculation and never claimed as
        // configured). A valid pre-flag profile persists the explicit
        // flag once, here.
        let configuredFlag: Bool? = UserDefaults.standard.object(forKey: Self.scaleProfileConfiguredKey) != nil
            ? UserDefaults.standard.bool(forKey: Self.scaleProfileConfiguredKey)
            : nil
        let classification = ProfileProvenance.classify(
            profileData: UserDefaults.standard.data(forKey: Self.scaleProfileKey),
            configuredFlag: configuredFlag
        )
        self.scaleProfile = classification.profile ?? ProfileProvenance.fabricatedDefault
        self.scaleProfileIsConfigured = classification.status == .userConfigured
        if classification.shouldPersistConfiguredFlag {
            UserDefaults.standard.set(true, forKey: Self.scaleProfileConfiguredKey)
        }
        if let raw = UserDefaults.standard.string(forKey: Self.scaleUnitKey),
           let unit = ScaleDisplayUnit(rawValue: raw) {
            self.scaleDisplayUnit = unit
        } else {
            self.scaleDisplayUnit = .kg
        }
        // Apple Health opt-in state: off until the user enables it.
        // Ledger + pending set restore as-is; pending entries only ever
        // retry measurements finalized while export was enabled (no
        // historical backfill).
        self.scaleAppleHealthEnabled = UserDefaults.standard.bool(forKey: Self.scaleAppleHealthEnabledKey)
        self.scaleAppleHealthLedger = AppleHealthExportLedger(
            exportedKeys: UserDefaults.standard.stringArray(forKey: Self.scaleAppleHealthLedgerKey) ?? [])
        self.scaleAppleHealthPendingIDs = Set(
            (UserDefaults.standard.stringArray(forKey: Self.scaleAppleHealthPendingKey) ?? [])
                .compactMap { UUID(uuidString: $0) })
        let lastExportSeconds = UserDefaults.standard.double(forKey: Self.scaleAppleHealthLastExportKey)
        if lastExportSeconds > 0 {
            self.scaleLastAppleHealthExportDate = Date(timeIntervalSince1970: lastExportSeconds)
        }
        self.scaleIdentityProvider = ScaleSessionIdentityProvider(sessionStore: sessionStore)
        if let url = RecuerdosServerURL.validatedBaseURL(from: serverURLText) {
            scaleServerURLBox.urlString = url.absoluteString
        }
        refreshScaleAppleHealthStatus()

        // Scanner callbacks fire on the main queue (CBCentralManager is
        // created with `queue: .main`), the same serialization OkOkScale
        // ran under.
        scaleScanner.onStateChange = { [weak self] poweredOn, authorized in
            guard let self else { return }
            self.scaleBluetoothPoweredOn = poweredOn
            self.scaleBluetoothAuthorized = authorized
            if !poweredOn { self.isScaleScanning = false }
        }
        scaleScanner.onAdvertisement = { [weak self] entry in
            guard let self else { return }
            self.scaleLogEntries.insert(entry, at: 0)
            if self.scaleLogEntries.count > 60 {
                self.scaleLogEntries.removeLast(self.scaleLogEntries.count - 60)
            }
        }
        scaleScanner.onReading = { [weak self] reading, generation in
            self?.handleScaleReading(reading: reading, generation: generation)
        }
        // History/outbox are NOT loaded here: they bind per-principal on
        // login/restore (`bindScaleStores`), so no principal's body data
        // is read before that principal's session is established.
    }

    // MARK: Bootstrap

    func bootstrap() async {
        guard !didBootstrap else { return }
        didBootstrap = true
        storageLog.info("bootstrap: start")
        DiagnosticsJournal.shared.record("bootstrap.start")
        #if canImport(MetricKit) && os(iOS)
        await DiagnosticsMetricKitSubscriber.shared.start()
        #endif
        guard let url = RecuerdosServerURL.validatedBaseURL(from: serverURLText) else {
            storageLog.error("bootstrap: no valid server URL configured")
            DiagnosticsJournal.shared.record("bootstrap.failed", status: "invalidServerURL")
            return
        }
        serverURLText = url.absoluteString
        guard configure(baseURL: url) else {
            storageLog.error("bootstrap: client configuration failed")
            DiagnosticsJournal.shared.record("bootstrap.failed", status: "clientConfiguration")
            return
        }
        do {
            guard let session = try await apiClient?.restoreSession() else {
                storageLog.info("bootstrap: no stored session; waiting for sign-in")
                DiagnosticsJournal.shared.record("bootstrap.noSession")
                return
            }
            activeSession = session
            principal = session.principal
            sessionExpiresAt = session.expiresAt
            isAuthenticated = true
            storageLog.info("bootstrap: session restored")
            DiagnosticsJournal.shared.record("bootstrap.sessionRestored")
            await loadLocalState()
        } catch {
            storageLog.error("bootstrap: session restore failed")
            DiagnosticsJournal.shared.record("bootstrap.failed", status: "sessionRestore")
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
        // The scale sender reads the base URL through this box (its
        // provider closure must not capture the @MainActor model).
        scaleServerURLBox.urlString = baseURL.absoluteString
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
            storageLog.error("login: invalid server URL")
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
            storageLog.info("login: session established")
            await loadLocalState()
            await resumePausedWorkIfAny()
            await handleForegroundActivation()
        } catch {
            storageLog.error("login: failed")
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
        // Scale (ADR 0036 §1/§3): a fresh server-authenticated session
        // clears this principal's scale-queue authentication pause (the
        // queue file is per-principal, so this can never touch another
        // account's entries) and drains what is eligible.
        if let scope = currentScaleOwnerScope(), let outbox = scaleOutboxStore {
            do {
                try outbox.applyVerifiedIdentity(
                    ownerScope: scope, atMs: Self.scaleNowMs(), clearAuthenticationPause: true)
                scaleSyncMessage = nil
            } catch {
                scaleSyncMessage = Self.genericScaleOutboxErrorMessage
            }
            refreshScaleSyncState()
        }
        await loadLocalState()
        await scaleRetryPendingAppleHealthExports()
        await scaleSynchronize()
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
        // Foreground collect cooldown: a successful collection recently
        // ran, so the relaunch/foreground chain skips the HealthKit
        // rescan (real-device: the full sync storm re-ran on every
        // activation). HealthKit background delivery stays event-driven
        // and manual Import always runs.
        if recentSuccessfulHealthCollection() {
            healthSyncLog.debug("foreground collect: skipped (collection ran recently)")
            DiagnosticsJournal.shared.record("foreground.collectSkipped")
        } else {
            await collectHealthInternal(manageBusy: true)
        }
        await syncFinance()
        await uploadHealthInternal()
        // Scale (ADR 0036 §3): foreground is a delivery trigger. BLE
        // scanning itself stays foreground-driven from the UI; this only
        // refreshes export status, retries pending HealthKit writes and
        // drains the durable scale queue.
        await scaleHandleForegroundActivation()
    }

    func handleBackgroundRefresh() async {
        guard isAuthenticated else { return }
        await refreshSessionIfPossible()
        guard isAuthenticated else { return }
        await collectHealthInternal(manageBusy: false)
        await syncFinance()
        await uploadHealthInternal()
        // Scale: outbox drain only — BLE scanning stays foreground-only
        // (OkOkScale posture; no background execution is claimed).
        await scaleSynchronize()
    }

    func persistState() {
        // Local stores persist each mutation atomically; UserDefaults holds
        // only the non-secret server URL. Nothing else is buffered here.
        // The diagnostics journal flushes its batched lines here (the only
        // reliable background-transition hook).
        DiagnosticsJournal.shared.flushNow()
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
            storageLog.debug("session refresh: failed (offline?); keeping local session")
        }
    }

    private func handleSessionInvalidation(message: String) async {
        storageLog.error(
            "session invalidated: clearing local session; finance paused, health/scale state reset"
        )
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
        // Scale: the session is gone — unbind the principal's stores,
        // stop any scan session and clear published scale state so the
        // next account never sees this one's weigh-ins.
        resetScaleSessionState()
    }

    // MARK: Local state

    func loadLocalState() async {
        guard let principal else { return }
        // Idempotent: (re)binds the per-principal scale stores whenever
        // the principal changes (login, restore, account switch).
        bindScaleStores(for: principal)
        if let financeCoordinator {
            if let cached = try? await financeCoordinator.cachedWorkingSet(principal: principal) {
                financeSnapshot = cached
            }
            financePending = await financeCoordinator.pendingSummary(principal: principal)
            if financePhase == .idle { financePhase = .idle }
        }
        await loadLocalHealthState(updatePhase: true)
        // Counts only — never record contents (AGENTS.md §6).
        storageLog.info(
            "loadLocalState: done healthRecords=\(self.healthRecords.count) healthQueued=\(self.healthPending.totalActive) financeActive=\(self.financePending.activeCount) scaleHistory=\(self.scaleMeasurements.count)"
        )
        DiagnosticsJournal.shared.record(
            "loadLocalState.done",
            count: self.healthPending.totalActive,
            status: "healthRecords=\(self.healthRecords.count) financeActive=\(self.financePending.activeCount)"
        )
    }

    private func loadLocalHealthState(updatePhase: Bool) async {
        guard let principal, let coordinator = healthCoordinator else { return }
        do {
            // Gather all read-side state first (each step is an actor hop),
            // then publish in one synchronous burst so SwiftUI renders once
            // per refresh instead of once per property write. The pending
            // summary is derived from the already-decoded entries — no
            // second full outbox decode (multi-megabyte parse each).
            let archive = try await coordinator.loadArchive(principal: principal)
            let entries = try await coordinator.outboxEntries(principal: principal)
            let validation = try await coordinator.pairingValidation(principal: principal)
            let sessionAvailable = activeSession.map { !$0.isExpired(now: Date()) } ?? false

            healthRecords = (archive?.records ?? []).sorted { lhs, rhs in
                if lhs.startAtUtc != rhs.startAtUtc { return lhs.startAtUtc > rhs.startAtUtc }
                return lhs.id < rhs.id
            }
            healthArchiveAnchors = archive?.anchors ?? [:]
            healthOutboxById = Dictionary(uniqueKeysWithValues: entries.map { ($0.eventId, $0) })
            healthPending = HealthPendingSummary(entries: entries)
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
                healthPhase = derivedHealthPhase(validation: validation, sessionAvailable: sessionAvailable)
            }
            // The archive just changed: recompute the cached Today lines
            // in the background (render path stays O(1)).
            refreshHealthTodaySummary()
        } catch {
            healthSyncLog.error("health local state: load failed")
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
        financeSyncLog.info("finance sync: start activePending=\(self.financePending.activeCount)")
        let financeStarted = Date()
        DiagnosticsJournal.shared.record("finance.sync.start", count: self.financePending.activeCount)

        guard let session = (try? await apiClient?.restoreSession()) ?? activeSession else {
            financeSyncLog.error("finance sync: no session available")
            DiagnosticsJournal.shared.record("finance.sync.failed", status: "noSession")
            return
        }
        activeSession = session
        let result = await coordinator.syncFinance(session: session)
        financePhase = result.phase
        financePending = result.pending
        financeSyncLog.info(
            "finance sync: done phase=\(self.diagnosticsFinancePhaseText, privacy: .public) attempted=\(result.drain.attemptedCount) delivered=\(result.drain.deliveredIds.count) parked=\(result.drain.parkedIds.count) reason=\(result.drain.stoppedReason ?? "none", privacy: .public)"
        )
        DiagnosticsJournal.shared.record(
            "finance.sync.done",
            count: result.drain.deliveredIds.count,
            durationMs: Int(Date().timeIntervalSince(financeStarted) * 1000),
            status: "phase=\(self.diagnosticsFinancePhaseText) attempted=\(result.drain.attemptedCount) parked=\(result.drain.parkedIds.count) reason=\(result.drain.stoppedReason ?? "none")"
        )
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

    /// Foreground collect cooldown. The relaunch/foreground chain skips
    /// the HealthKit rescan when a successful collection just ran; the
    /// timestamp is persisted (non-secret) so it survives relaunches.
    private static let foregroundCollectCooldownSeconds: TimeInterval = 15 * 60

    private func recentSuccessfulHealthCollection(now: Date = Date()) -> Bool {
        let last = defaults.double(forKey: Self.healthLastCollectSuccessKey)
        guard last > 0 else { return false }
        return now.timeIntervalSince1970 - last < Self.foregroundCollectCooldownSeconds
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
            healthSyncLog.error("health collect: HealthKit unavailable on this device")
            return
        }
        if manageBusy {
            if healthBusy { return }
            healthBusy = true
        }
        defer { if manageBusy { healthBusy = false } }
        let existingIds = Set(healthRecords.map(\.id))
        healthSyncLog.info(
            "health collect: start existing=\(existingIds.count) anchors=\(self.healthArchiveAnchors.count)"
        )
        let started = Date()
        DiagnosticsJournal.shared.record("health.collect.start", count: existingIds.count)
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
            defaults.set(Date().timeIntervalSince1970, forKey: Self.healthLastCollectSuccessKey)
            healthError = nil
            healthSyncLog.info(
                "health collect: done added=\(report.addedRecords) skipped=\(report.skippedExisting) anchors=\(result.anchors.count) queuedEvents=\(report.queuedEvents)"
            )
            DiagnosticsJournal.shared.record(
                "health.collect.done",
                count: report.addedRecords,
                durationMs: Int(Date().timeIntervalSince(started) * 1000),
                status: "skipped=\(report.skippedExisting) queued=\(report.queuedEvents) sourceErrors=\(result.errors.count)"
            )
            if report.addedRecords > 0 || !result.anchors.isEmpty {
                await loadLocalHealthState(updatePhase: false)
            }
            if !result.errors.isEmpty {
                healthSyncLog.error("health collect: per-source errors count=\(result.errors.count)")
                healthError = result.errors.prefix(2).joined(separator: " · ")
            }
        } catch {
            healthSyncLog.error("health collect: ingest failed")
            DiagnosticsJournal.shared.record(
                "health.collect.failed",
                durationMs: Int(Date().timeIntervalSince(started) * 1000),
                status: "ingest"
            )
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
            healthSyncLog.info("health pairing: device paired")
            await loadLocalHealthState(updatePhase: false)
            await uploadHealthInternal()
        } catch {
            healthSyncLog.error("health pairing: failed")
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
        healthSyncLog.info("health upload: start activePending=\(self.healthPending.totalActive)")
        DiagnosticsJournal.shared.record("health.upload.start", count: self.healthPending.totalActive)
        let started = Date()
        let report = await coordinator.uploadPending(principal: principal)
        if report.stoppedReason == "already_running" {
            healthSyncLog.info("health upload: stop reason=already_running")
            DiagnosticsJournal.shared.record("health.upload.stop", status: "already_running")
            await loadLocalHealthState(updatePhase: true)
            return
        }
        let stopReason = report.stoppedReason ?? "none"
        healthSyncLog.info(
            "health upload: stop attempted=\(report.attemptedCount) delivered=\(report.deliveredIds.count) retried=\(report.retriedIds.count) parked=\(report.parkedIds.count) reason=\(stopReason, privacy: .public)"
        )
        DiagnosticsJournal.shared.record(
            "health.upload.stop",
            count: report.deliveredIds.count,
            durationMs: Int(Date().timeIntervalSince(started) * 1000),
            status: "attempted=\(report.attemptedCount) retried=\(report.retriedIds.count) parked=\(report.parkedIds.count) reason=\(stopReason)"
        )
        await loadLocalHealthState(updatePhase: false)
        if report.pausedAuthEventId != nil {
            // Auth-pause transition: the event id is an opaque UUID (not
            // private content), safe to log for device forensics.
            healthSyncLog.error(
                "health upload: auth rejected; entry paused event=\(report.pausedAuthEventId ?? "", privacy: .public)"
            )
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
            // Park transition: parked entries are never retried
            // automatically; the count is the actionable evidence.
            healthSyncLog.info("health upload: parked transition count=\(self.healthPending.parkedCount)")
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

    /// Explicit, destructive, local-only reset: wipes the signed-in
    /// principal's local health archive (records AND query anchors) and
    /// empties the upload outbox including terminal receipts. Apple Health
    /// and the server are untouched — this is the recovery path when the
    /// local cache is stale or bloated, because terminal receipts would
    /// otherwise block re-queueing of the same data. The next import
    /// rebuilds the cache from Apple Health.
    func resetLocalHealthData() async {
        guard let principal, let coordinator = healthCoordinator else { return }
        do {
            let report = try await coordinator.resetLocalHealthData(principal: principal)
            await loadLocalHealthState(updatePhase: true)
            healthError = "Reset local health data: removed \(report.recordsRemoved) archived record(s) and \(report.queueEntriesRemoved) queue entr(ies) from this iPhone. Apple Health is untouched — tap Import from Apple Health to rebuild."
            // Counts only — never record contents (AGENTS.md §6).
            healthSyncLog.info(
                "health reset: removed records=\(report.recordsRemoved) queueEntries=\(report.queueEntriesRemoved)"
            )
            DiagnosticsJournal.shared.record(
                "health.reset.done",
                count: report.recordsRemoved,
                status: "queueEntries=\(report.queueEntriesRemoved)"
            )
        } catch {
            healthError = userMessage(for: error)
            healthSyncLog.error("health reset: failed")
            DiagnosticsJournal.shared.record("health.reset.failed")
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

    /// Generation guard for `refreshHealthTodaySummary`: only the newest
    /// background computation may publish (same pattern as the scale
    /// retry wakeups, so stale computes never clobber fresh state).
    private var healthTodaySummaryGeneration = 0

    /// Recomputes the cached "Today" lines OFF the render path. The scan
    /// runs on a utility-queue detached task (a multi-megabyte archive is
    /// a one-off background cost per data change, not per render); the
    /// publish hop lands back on the main actor. Callers: local-state
    /// loads (login/foreground/collect/reset all funnel through
    /// `loadLocalHealthState`) and HealthView.onAppear (covers a local-day
    /// rollover while the app stays open).
    func refreshHealthTodaySummary() {
        healthTodaySummaryGeneration += 1
        let generation = healthTodaySummaryGeneration
        let snapshot = healthRecords // copy-on-write; no deep copy
        Task.detached(priority: .utility) { [weak self] in
            let lines = HealthRecordFormatter.todayLines(records: snapshot, now: Date())
            await MainActor.run {
                guard let self, generation == self.healthTodaySummaryGeneration else { return }
                self.healthTodayLines = lines
            }
        }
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

    // MARK: Scale store binding — per-principal isolation (ADR 0036 §3)
    //
    // Weigh-in history and the scale outbox are private body data.
    // `MeasurementHistoryStore` and `ScaleOutboxStore` are plain ports
    // with no principal namespacing, so isolation is wired HERE at the
    // app layer: both files live under the principal's directory
    // (`principals/<household>-<user>/scale/`), the same per-principal
    // layout the finance and HealthKit-v2 stores use. Account B's
    // process never reads account A's files: sign-out/sign-in resets the
    // binding and rebuilds it for the new principal, and the owner scope
    // stamped into captures (`hscale_<household>-<user>`) matches the
    // directory namespace, so a capture can never land in another
    // account's queue. The outbox lives in its own `scale/` subdirectory
    // because the HealthKit-v2 outbox already owns
    // `<principal-dir>/health-outbox.json`.

    /// Idempotently (re)binds the scale history/outbox stores, reconciler
    /// and sender to `principal`. Called from `loadLocalState` on every
    /// login/restore/account switch; a no-op while the binding already
    /// matches.
    private func bindScaleStores(for principal: Principal) {
        guard principal != scaleBoundPrincipal, let apiClient else { return }
        let directory = layout.principalDirectory(for: principal)
            .appendingPathComponent("scale", isDirectory: true)
        let historyStore = MeasurementHistoryStore(
            fileURL: directory.appendingPathComponent("measurements.json"))
        let outbox = ScaleOutboxStore(
            fileURL: directory.appendingPathComponent("scale-outbox.json"))
        scaleMeasurementStore = historyStore
        scaleOutboxStore = outbox
        scaleReconciler = HealthOutboxReconciler(outbox: outbox)
        scaleSender = HealthOutboxSender(
            transport: ScaleSessionRotationTransport(inner: transport, apiClient: apiClient),
            outbox: outbox,
            identityProvider: scaleIdentityProvider,
            baseURLProvider: { [box = scaleServerURLBox] in
                box.urlString.flatMap(URL.init(string:))
            },
            onSyncingEventChange: { [weak self] eventId in
                let parsed = eventId.flatMap(UUID.init(uuidString:))
                Task { @MainActor [weak self] in self?.scaleSyncingEventId = parsed }
            }
        )
        scaleBoundPrincipal = principal
        loadScaleHistory()
        refreshScaleSyncState()
    }

    /// Session teardown: stop any scan session (foreground-only
    /// posture — a scan must never outlive the session that authorized
    /// it), unbind the per-principal stores and clear every published
    /// scale value so the next account sees none of this one's data.
    /// Files stay on disk under the previous principal's directory; the
    /// Apple Health opt-in/ledger are device-level and untouched.
    private func resetScaleSessionState() {
        scaleScanner.stopScan()
        isScaleScanning = false
        activeScaleSession = nil
        activeScaleScanGeneration = nil
        scaleLiveReading = nil
        scaleMeasurements = []
        scaleHistoryLoadErrorMessage = nil
        scaleHistorySaveErrorMessage = nil
        scaleHistoryMigrationWarningMessage = nil
        scaleHistoryDiagnosticsText = ""
        scaleBackupRecordCount = nil
        scaleSyncSnapshot = .empty
        scaleSyncMessage = nil
        scaleSyncingEventId = nil
        isScaleSyncRunning = false
        scaleLastSyncedDate = nil
        scaleOutboxNeedsAttention = false
        scaleOutboxDiagnosticsText = ""
        scaleOutboxBackupQueuedCount = nil
        scaleMeasurementStore = nil
        scaleOutboxStore = nil
        scaleReconciler = nil
        scaleSender = nil
        scaleBoundPrincipal = nil
        scaleSynchronizeAgainRequested = false
        scaleRetryWakeupGeneration += 1
    }

    // MARK: Scale scanning

    func toggleScaleScan() {
        if isScaleScanning {
            scaleScanner.stopScan()
            isScaleScanning = false
            activeScaleSession = nil
            activeScaleScanGeneration = nil
            scaleSyncLog.info("scale scan: stop")
        } else {
            scaleLiveReading = nil
            // Explicit scan start resets the finalization latch; the
            // session token + scanner generation reject delayed
            // callbacks from any previous session.
            activeScaleSession = scaleFinalizer.beginSession()
            scaleScanner.startScan()
            isScaleScanning = scaleScanner.isScanning
            activeScaleScanGeneration = scaleScanner.scanGeneration
            if !isScaleScanning {
                activeScaleSession = nil
                activeScaleScanGeneration = nil
                scaleSyncLog.error("scale scan: start failed (scanner not running)")
            } else {
                scaleSyncLog.info("scale scan: start")
            }
        }
    }

    private func handleScaleReading(reading: OkOkReading, generation: Int) {
        // Stale callbacks (previous session / after stop) touch
        // neither the live readout nor finalization.
        guard generation == activeScaleScanGeneration, let session = activeScaleSession else { return }
        scaleLiveReading = reading
        guard reading.isFinal else { return }

        // Exactly-once finalization: the finalizer mints the UUID once,
        // freezes capture metadata and commits via the save-first
        // closure. Only a successful commit stops the scan; a failed
        // commit keeps scanning so a later final frame retries the same
        // pending measurement (same UUID).
        let outcome = scaleFinalizer.finalize(
            reading: reading, session: session, context: captureScaleContext())
        if case .finalized(let measurement) = outcome {
            scaleScanner.stopScan()
            isScaleScanning = false
            activeScaleSession = nil
            activeScaleScanGeneration = nil
            // History is durable at this point. Queue the immutable
            // payload (or a durable parked record) before any send.
            enqueueFinalizedScaleMeasurement(measurement)
            // Independent Apple Health export (opt-in): runs in its own
            // task and can never affect the commit above or the
            // Recuerdos queue path.
            registerScaleAppleHealthExport(measurement)
            // Counts + opaque event id only — never the weight value.
            scaleSyncLog.info(
                "scale finalized: eventId=\(measurement.id.uuidString, privacy: .public) historyCount=\(self.scaleMeasurements.count)"
            )
        }
    }

    /// Post-finalize sync trigger: durable enqueue first, delivery
    /// second. An enqueue failure leaves the measurement saved locally;
    /// startup/foreground reconciliation rebuilds the queue entry from
    /// the immutable capture metadata.
    private func enqueueFinalizedScaleMeasurement(_ measurement: OkOkMeasurement) {
        Task { @MainActor [weak self] in
            guard let self, let reconciler = self.scaleReconciler else { return }
            do {
                _ = try reconciler.enqueue(measurement, atMs: Self.scaleNowMs())
                self.scaleSyncMessage = nil
            } catch {
                scaleSyncLog.error("scale enqueue: failed")
                self.scaleSyncMessage = Self.genericScaleOutboxErrorMessage
                self.refreshScaleSyncState()
                return
            }
            self.refreshScaleSyncState()
            scaleSyncLog.info(
                "scale enqueue: done eventId=\(measurement.id.uuidString, privacy: .public) queued=\(self.diagnosticsScaleQueuedCount)"
            )
            await self.scaleSynchronize()
        }
    }

    /// Capture inputs frozen at finalization: current profile values,
    /// configured-vs-fabricated status, explicitly-set display unit
    /// (U-56; a kg fallback is not an explicit choice), and the owner
    /// scope of the CURRENT principal (nil when no session — such
    /// captures stay local-only forever, never adopted by a later
    /// sign-in). The capture's device-slot field is deliberately left
    /// unset (nil): the session path provisions a slot-less owner
    /// binding (ADR 0036 §1), and a presented slot against a slot-less
    /// binding fails attribution closed.
    private func captureScaleContext() -> CaptureContext {
        CaptureContext(
            profile: scaleProfile,
            profileConfigStatus: ProfileProvenance.snapshotStatus(isConfigured: scaleProfileIsConfigured),
            unitPreferencesReported: ProfileProvenance.unitPreferencesReported(
                fromPersistedRawValue: defaults.string(forKey: Self.scaleUnitKey)
            ),
            ownerScope: currentScaleOwnerScope()
        )
    }

    private func currentScaleOwnerScope() -> String? {
        guard let principal else { return nil }
        return ScaleSessionIdentityProvider.ownerScope(for: principal)
    }

    /// Save-first commit for finalized measurements: throws without
    /// publishing on failure (the finalizer retains the pending
    /// measurement for a same-UUID retry). Mirrors OkOkScale's
    /// blocked/error surfacing.
    private func persistFinalizedScaleMeasurement(_ measurement: OkOkMeasurement) throws {
        guard let store = scaleMeasurementStore else {
            storageLog.error("scale history: save blocked (store unbound)")
            scaleHistorySaveErrorMessage = Self.unboundScaleHistoryMessage
            throw ScaleFinalizedCommitError.historyBlocked
        }
        guard store.isWritable, scaleHistoryLoadErrorMessage == nil else {
            storageLog.error("scale history: save blocked (store not writable)")
            scaleHistorySaveErrorMessage = Self.blockedScaleHistoryMessage
            if scaleHistoryLoadErrorMessage == nil, !store.isWritable,
               let blocked = store.blockedError {
                scaleHistoryLoadErrorMessage = Self.scaleUserMessage(for: blocked)
                refreshScaleHistoryDiagnostics()
            }
            throw ScaleFinalizedCommitError.historyBlocked
        }
        var copy = scaleMeasurements
        copy.insert(measurement, at: 0)
        do {
            try store.save(copy)
            scaleMeasurements = copy
            scaleHistorySaveErrorMessage = nil
            scaleHistoryMigrationWarningMessage = nil
            storageLog.info("scale history: saved count=\(copy.count)")
        } catch let error as MeasurementHistoryStoreError {
            storageLog.error("scale history: save failed")
            scaleHistorySaveErrorMessage = Self.scaleUserMessage(for: error)
            if !store.isWritable, let blocked = store.blockedError {
                scaleHistoryLoadErrorMessage = Self.scaleUserMessage(for: blocked)
                refreshScaleHistoryDiagnostics()
            }
            throw error
        } catch {
            storageLog.error("scale history: save failed")
            scaleHistorySaveErrorMessage = Self.genericScaleHistoryErrorMessage
            throw error
        }
    }

    // MARK: Scale history

    /// Loads the bound principal's history (OkOkScale init parity:
    /// versioned envelope, legacy migration, blocked-state surfacing).
    private func loadScaleHistory() {
        guard let store = scaleMeasurementStore else { return }
        var loaded: [OkOkMeasurement] = []
        var loadError: String?
        var migrationWarning: String?
        do {
            let result = try store.load()
            loaded = result.measurements
            if case .legacy = result {
                do {
                    _ = try store.migrateIfNeeded()
                } catch {
                    migrationWarning =
                        "Your existing history loaded, but could not be migrated to the current format yet. The original file is unchanged and migration will retry on the next save."
                    // If migrateIfNeeded's re-read found the primary
                    // unreadable, the store is blocked: surface that as
                    // the load error too, so the recovery card shows.
                    if !store.isWritable, let blocked = store.blockedError {
                        loadError = Self.scaleUserMessage(for: blocked)
                    }
                }
            }
        } catch let error as MeasurementHistoryStoreError {
            loadError = Self.scaleUserMessage(for: error)
        } catch {
            loadError = Self.genericScaleHistoryErrorMessage
        }
        scaleMeasurements = loaded
        scaleHistoryLoadErrorMessage = loadError
        scaleHistoryMigrationWarningMessage = migrationWarning
        scaleHistoryDiagnosticsText = store.diagnostics().text
        if case .valid(let recordCount, _, _) = store.inspectBackup() {
            scaleBackupRecordCount = recordCount
        }
        if loadError == nil {
            storageLog.info("scale history: loaded count=\(loaded.count)")
        } else {
            storageLog.error("scale history: load failed")
        }
    }

    private func refreshScaleHistoryDiagnostics() {
        guard let store = scaleMeasurementStore else { return }
        scaleHistoryDiagnosticsText = store.diagnostics().text
        switch store.inspectBackup() {
        case .valid(let recordCount, _, _):
            scaleBackupRecordCount = recordCount
        default:
            scaleBackupRecordCount = nil
        }
    }

    /// Deliberate recovery (confirmation lives in the view): the damaged
    /// primary is quarantined byte-for-byte, then the backup's records
    /// become the history. Refuses over a valid primary.
    func restoreScaleHistoryFromBackup() {
        guard let store = scaleMeasurementStore else { return }
        do {
            scaleMeasurements = try store.restoreFromBackup()
            scaleHistoryLoadErrorMessage = nil
            scaleHistorySaveErrorMessage = nil
            scaleHistoryMigrationWarningMessage = nil
            // Rows this restore rewound away must not upload invisibly.
            discardOrphanedScaleOutboxEntries()
        } catch let error as MeasurementHistoryStoreError {
            scaleHistorySaveErrorMessage = Self.scaleUserMessage(for: error)
        } catch {
            scaleHistorySaveErrorMessage = Self.genericScaleHistoryErrorMessage
        }
        refreshScaleHistoryDiagnostics()
    }

    /// Deliberate "start empty": quarantines the damaged primary, removes
    /// it, and re-enables saving. Backups are retained.
    func discardUnreadableScaleHistory() {
        guard let store = scaleMeasurementStore else { return }
        do {
            try store.quarantineCorruptPrimaryAndRemove()
            scaleMeasurements = []
            scaleHistoryLoadErrorMessage = nil
            scaleHistorySaveErrorMessage = nil
            scaleHistoryMigrationWarningMessage = nil
            discardOrphanedScaleOutboxEntries()
        } catch {
            scaleHistorySaveErrorMessage = Self.genericScaleHistoryErrorMessage
        }
        refreshScaleHistoryDiagnostics()
    }

    /// User-facing history errors. Never includes measurement values.
    private static func scaleUserMessage(for error: MeasurementHistoryStoreError) -> String {
        switch error {
        case .corrupted:
            return "Your saved measurement history is unreadable (damaged data) and was left unchanged. New weigh-ins won't be saved until you recover it below — the original file is preserved."
        case .corruptedBackup:
            return "The backup history is damaged, so it cannot be restored. Your current file was left unchanged."
        case .unsupportedVersion(let found, let supported):
            return "Your saved history uses a newer format (version \(found)); this app supports version \(supported). It was left unchanged — update the app to read it. New weigh-ins won't be saved until you recover below."
        case .backupMissing:
            return "No backup history is available to restore from. Your current file was left unchanged."
        case .refusingRestoreOverValidPrimary:
            return "Your current history is valid, so it won't be replaced with an older backup."
        case .refusingDiscardOfValidPrimary:
            return "Your current history is valid, so it won't be discarded."
        case .verificationFailed:
            return "Your history couldn't be verified after writing, so the previous file was kept. Please try again."
        case .ioFailed:
            return genericScaleHistoryErrorMessage
        }
    }

    // MARK: Scale sync queue

    var scaleWaitingSyncCount: Int { scaleSyncSnapshot.pendingCount + scaleSyncSnapshot.retryScheduledCount }
    var scaleRetryingSyncCount: Int { scaleSyncSnapshot.retryScheduledCount }
    var scaleParkedSyncCount: Int { scaleSyncSnapshot.parkedCount }
    var isScaleAuthenticationPaused: Bool { scaleSyncSnapshot.authenticationPaused }
    var hasScaleOwnerScopeMismatch: Bool { scaleSyncSnapshot.hasOwnerScopeMismatch }

    func scaleSyncStatus(for measurement: OkOkMeasurement) -> MeasurementSyncStatus {
        MeasurementSyncStatus.classify(
            measurement: measurement, snapshot: scaleSyncSnapshot, syncingEventId: scaleSyncingEventId)
    }

    func refreshScaleSyncState() {
        guard let outbox = scaleOutboxStore else {
            scaleSyncSnapshot = .empty
            return
        }
        do {
            scaleSyncSnapshot = try outbox.load()
            scaleOutboxNeedsAttention = false
            scaleLastSyncedDate = scaleSyncSnapshot.lastDeliveredAtMs.map {
                Date(timeIntervalSince1970: Double($0) / 1000)
            }
        } catch {
            storageLog.error("scale outbox: queue file unreadable; sync wedged until recovery")
            scaleSyncMessage = Self.genericScaleOutboxErrorMessage
            scaleOutboxNeedsAttention = true
        }
        refreshScaleOutboxDiagnostics()
    }

    private func refreshScaleOutboxDiagnostics() {
        guard let outbox = scaleOutboxStore else { return }
        scaleOutboxDiagnosticsText = outbox.diagnosticsText()
        switch outbox.inspectBackup() {
        case .absent, .invalid:
            scaleOutboxBackupQueuedCount = nil
        case .valid(let queuedCount, _):
            scaleOutboxBackupQueuedCount = queuedCount
        }
    }

    /// Explicit owner discard of a queued/parked upload (keeps the local
    /// measurement; durably cancels the upload).
    func discardScaleFromUpload(_ measurement: OkOkMeasurement) {
        guard let outbox = scaleOutboxStore else { return }
        do {
            _ = try outbox.discard(eventId: measurement.id.uuidString, atMs: Self.scaleNowMs())
            scaleSyncMessage = nil
        } catch {
            scaleSyncMessage = Self.genericScaleOutboxErrorMessage
        }
        refreshScaleSyncState()
    }

    /// Deliberate outbox recovery (confirmation lives in the view):
    /// quarantines the damaged primary byte-for-byte, then the rolling
    /// backup becomes the queue. Refuses over a valid queue.
    func restoreScaleOutboxFromBackup() {
        guard let outbox = scaleOutboxStore else { return }
        do {
            _ = try outbox.restoreFromBackup()
            scaleSyncMessage = nil
        } catch {
            scaleSyncMessage = Self.genericScaleOutboxErrorMessage
        }
        refreshScaleSyncState()
        Task { @MainActor [weak self] in await self?.scaleSynchronize() }
    }

    /// Deliberate "start empty queue": quarantines the damaged outbox
    /// primary and removes it. History measurements are untouched;
    /// reconciliation re-queues eligible captures.
    func discardUnreadableScaleOutbox() {
        guard let outbox = scaleOutboxStore else { return }
        do {
            try outbox.quarantineCorruptPrimaryAndRemove()
            scaleSyncMessage = nil
        } catch {
            scaleSyncMessage = Self.genericScaleOutboxErrorMessage
        }
        refreshScaleSyncState()
        Task { @MainActor [weak self] in await self?.scaleSynchronize() }
    }

    /// After a history recovery rewound the rows, discard queue entries
    /// whose measurements no longer exist locally so they cannot upload
    /// invisibly. Delivered receipts stay (the server copies exist).
    private func discardOrphanedScaleOutboxEntries() {
        guard let outbox = scaleOutboxStore else { return }
        let liveIds = Set(scaleMeasurements.map { $0.id.uuidString.lowercased() })
        guard let snapshot = try? outbox.load() else {
            scaleSyncMessage = Self.genericScaleOutboxErrorMessage
            return
        }
        for entry in snapshot.entries where !liveIds.contains(entry.eventId.lowercased()) {
            _ = try? outbox.discard(eventId: entry.eventId, atMs: Self.scaleNowMs())
        }
        refreshScaleSyncState()
    }

    /// "Retry now": an explicit user retry resumes entries paused for a
    /// rejected authentication under the CURRENT live session, then
    /// reconciles and delivers. A still-invalid session simply 401s
    /// again and re-pauses — nothing is discarded. (OkOkScale's
    /// applied-identity crash-window repair has no session-path
    /// equivalent: the queue file is per-principal and the scope is
    /// re-read from the live session on every send, so there is no
    /// applied-identity state to repair.)
    func retryScaleSyncNow() {
        Task { @MainActor [weak self] in
            guard let self else { return }
            if let scope = self.currentScaleOwnerScope(), let outbox = self.scaleOutboxStore {
                do {
                    try outbox.applyVerifiedIdentity(
                        ownerScope: scope, atMs: Self.scaleNowMs(), clearAuthenticationPause: true)
                    self.scaleSyncMessage = nil
                } catch {
                    self.scaleSyncMessage = Self.genericScaleOutboxErrorMessage
                }
            }
            await self.scaleSynchronize()
        }
    }

    /// Reconcile → deliver. Single-flight: concurrent triggers (launch,
    /// foreground, enqueue, retry, background refresh) coalesce via
    /// `scaleSynchronizeAgainRequested`; the loop re-checks the queue
    /// before finishing so entries enqueued mid-run are never stranded
    /// until the next trigger. With no bound principal (signed out)
    /// there is nothing to reconcile or deliver.
    private func scaleSynchronize() async {
        guard !isScaleSyncRunning else {
            scaleSynchronizeAgainRequested = true
            return
        }
        guard let reconciler = scaleReconciler, let sender = scaleSender else { return }
        isScaleSyncRunning = true
        scaleSyncLog.info(
            "scale sync: start historyCount=\(self.scaleMeasurements.count) queued=\(self.diagnosticsScaleQueuedCount)"
        )
        let scaleStarted = Date()
        DiagnosticsJournal.shared.record("scale.sync.start", count: self.diagnosticsScaleQueuedCount)
        defer {
            isScaleSyncRunning = false
            scaleSyncingEventId = nil
            refreshScaleSyncState()
            scheduleScaleRetryWakeup()
        }
        while true {
            scaleSynchronizeAgainRequested = false
            do {
                _ = try reconciler.reconcile(measurements: scaleMeasurements, atMs: Self.scaleNowMs())
                scaleSyncMessage = nil
            } catch {
                scaleSyncLog.error("scale sync: reconcile failed")
                scaleSyncMessage = Self.genericScaleOutboxErrorMessage
                refreshScaleSyncState()
                DiagnosticsJournal.shared.record("scale.sync.failed", status: "reconcile")
                return
            }
            refreshScaleSyncState()
            let firstPass = await sender.deliverEligible()
            logScaleDelivery(firstPass)
            refreshScaleSyncState()
            if hasScaleDueEligibleEntry() {
                let duePass = await sender.deliverEligible()
                logScaleDelivery(duePass)
                refreshScaleSyncState()
            }
            if !scaleSynchronizeAgainRequested { break }
        }
        scaleSyncLog.info("scale sync: done queued=\(self.diagnosticsScaleQueuedCount)")
        DiagnosticsJournal.shared.record(
            "scale.sync.done",
            count: self.diagnosticsScaleQueuedCount,
            durationMs: Int(Date().timeIntervalSince(scaleStarted) * 1000)
        )
    }

    /// Count/status-only log of one delivery pass. Event ids stay inside
    /// the queue; nothing about payloads is logged (AGENTS.md §6).
    private func logScaleDelivery(_ summary: HealthDeliverySummary) {
        scaleSyncLog.info(
            "scale delivery: attempted=\(summary.attemptedEventIds.count) delivered=\(summary.deliveredEventIds.count) parked=\(summary.parkedEventIds.count) retryScheduled=\(summary.retryScheduledEventIds.count) authPaused=\(summary.authenticationPaused) stop=\(String(describing: summary.stopReason), privacy: .public)"
        )
    }

    private func hasScaleDueEligibleEntry() -> Bool {
        guard let scope = currentScaleOwnerScope(), !scaleSyncSnapshot.authenticationPaused else { return false }
        return !scaleSyncSnapshot.eligibleEntries(ownerScope: scope, atMs: Self.scaleNowMs()).isEmpty
    }

    /// Wake delivery when the earliest retry deadline passes while the
    /// app stays active. Generation-guarded so stale timers never fire
    /// extra sends; HTTP results remain authoritative.
    private func scheduleScaleRetryWakeup() {
        scaleRetryWakeupGeneration += 1
        let generation = scaleRetryWakeupGeneration
        guard let scope = currentScaleOwnerScope() else { return }
        let next = scaleSyncSnapshot.entries
            .filter { $0.ownerScope == scope && ($0.state == .pending || $0.state == .retryScheduled) }
            .map(\.nextAttemptAtMs)
            .min()
        guard let next, next > Self.scaleNowMs() else { return }
        let delayMs = next - Self.scaleNowMs()
        Task { @MainActor [weak self] in
            try? await Task.sleep(nanoseconds: UInt64(delayMs) * 1_000_000)
            guard let self, generation == self.scaleRetryWakeupGeneration else { return }
            await self.scaleSynchronize()
        }
    }

    /// Foreground trigger for the scale section (mirrors OkOkScale's
    /// `appDidEnterForeground`): refresh export status, retry pending
    /// HealthKit writes, drain the queue. Correctness never depends on
    /// background execution: delivery is foreground/reachability driven,
    /// guaranteed no-loss, never timely.
    private func scaleHandleForegroundActivation() async {
        guard isAuthenticated else { return }
        refreshScaleAppleHealthStatus()
        await scaleRetryPendingAppleHealthExports()
        await scaleSynchronize()
        // Tail marker: the foreground scale chain finished (correlates
        // with the scale.sync.start/done records above).
        DiagnosticsJournal.shared.record("scale.foreground.done")
    }

    // MARK: Scale Apple Health export (HealthKit writes, opt-in)

    var isScaleAppleHealthAvailable: Bool { AppleHealthService.isAvailable }

    func refreshScaleAppleHealthStatus() {
        scaleAppleHealthShareStatus = ScaleAppleHealthStatusReader.shareStatus()
    }

    /// Settings toggle. Turning on runs the app's single HealthKit
    /// authorization prompt (read + share together); export only becomes
    /// enabled if share access was granted. Turning off stops future
    /// exports (already-written HealthKit samples are untouched; pending
    /// retries pause).
    func setScaleAppleHealthEnabled(_ enabled: Bool) {
        if enabled {
            enableScaleAppleHealth()
        } else {
            scaleAppleHealthEnabled = false
            defaults.set(false, forKey: Self.scaleAppleHealthEnabledKey)
            scaleAppleHealthMessage = nil
        }
    }

    /// Explicit user action: request the combined authorization prompt
    /// (`AppleHealthService.requestReadAuthorization` — read + share in
    /// one prompt, used as-is). On denial the toggle stays off and the
    /// message points at the Health app — weigh-ins remain saved locally
    /// and Recuerdos sync is unaffected either way.
    func enableScaleAppleHealth() {
        Task { @MainActor [weak self] in
            guard let self else { return }
            guard AppleHealthService.isAvailable else {
                scaleAppleHealthShareStatus = .unavailable
                scaleAppleHealthMessage = "Apple Health isn't available on this device, so weigh-ins can't be exported to it. Your weigh-ins are still saved on this device."
                return
            }
            _ = await healthService.requestReadAuthorization()
            scaleAppleHealthShareStatus = ScaleAppleHealthStatusReader.shareStatus()
            switch scaleAppleHealthShareStatus {
            case .authorized:
                scaleAppleHealthEnabled = true
                defaults.set(true, forKey: Self.scaleAppleHealthEnabledKey)
                scaleAppleHealthMessage = nil
                // Retry anything finalized while previously enabled
                // whose write never landed.
                await scaleRetryPendingAppleHealthExports()
            case .unavailable:
                scaleAppleHealthMessage = "Apple Health isn't available on this device, so weigh-ins can't be exported to it. Your weigh-ins are still saved on this device."
            case .denied, .notDetermined:
                scaleAppleHealthMessage = "Apple Health access wasn't granted. You can allow it in the Health app (your profile → Apps → Recuerdos), then turn export on again. Weigh-ins are saved on this device either way."
            }
        }
    }

    /// Post-finalize Apple Health trigger (opt-in only). Registers the
    /// committed measurement as pending *before* any attempt, then
    /// exports off the critical path: failures here never throw back
    /// into finalization.
    private func registerScaleAppleHealthExport(_ measurement: OkOkMeasurement) {
        guard scaleAppleHealthEnabled else { return }
        scaleAppleHealthPendingIDs.insert(measurement.id)
        persistScaleAppleHealthPending()
        Task { @MainActor [weak self] in
            await self?.exportScaleMeasurementToAppleHealth(measurement)
        }
    }

    /// Foreground/re-enable retry for measurements finalized while
    /// export was enabled but never successfully written. Only the
    /// CURRENT principal's history is consulted, so one account's
    /// pending entries are never retried (or revealed) under another.
    private func scaleRetryPendingAppleHealthExports() async {
        guard scaleAppleHealthEnabled, !scaleAppleHealthPendingIDs.isEmpty else { return }
        // Deterministic order: oldest pending first.
        let byID = Dictionary(uniqueKeysWithValues: scaleMeasurements.map { ($0.id, $0) })
        let due = scaleAppleHealthPendingIDs
            .compactMap { byID[$0] }
            .sorted { $0.date < $1.date }
        for measurement in due {
            await exportScaleMeasurementToAppleHealth(measurement)
        }
    }

    private func exportScaleMeasurementToAppleHealth(_ measurement: OkOkMeasurement) async {
        guard scaleAppleHealthEnabled else { return }
        // Ledger first: specs already handed to HealthKit successfully
        // are filtered out; if nothing is pending, drop the measurement
        // from the pending set.
        let pending = scaleAppleHealthLedger.pendingSpecs(for: measurement)
        guard !pending.isEmpty else {
            scaleAppleHealthPendingIDs.remove(measurement.id)
            persistScaleAppleHealthPending()
            return
        }
        refreshScaleAppleHealthStatus()
        guard scaleAppleHealthShareStatus == .authorized else {
            // Not granted (anymore): keep the pending entry for a later
            // retry, surface the honest state, never crash.
            if scaleAppleHealthShareStatus == .denied {
                scaleAppleHealthMessage = "Apple Health write access is turned off for Recuerdos. Re-enable it in the Health app (your profile → Apps → Recuerdos), then reopen this app to retry. Your weigh-in is saved on this device."
            }
            return
        }
        do {
            // The service maps + writes every mapped sample with the
            // measurement's original capture instant; HealthKit's
            // equal-version sync metadata makes re-writing an
            // already-exported sample a no-op even if the ledger was
            // lost. The ledger records exactly this attempt's pending
            // specs (duplicate-export prevention layer 1).
            _ = try await healthService.saveScaleMeasurement(measurement)
            scaleAppleHealthLedger.markExported(pending)
            defaults.set(scaleAppleHealthLedger.persistedKeys, forKey: Self.scaleAppleHealthLedgerKey)
            scaleAppleHealthPendingIDs.remove(measurement.id)
            persistScaleAppleHealthPending()
            scaleLastAppleHealthExportDate = Date()
            defaults.set(Date().timeIntervalSince1970, forKey: Self.scaleAppleHealthLastExportKey)
            scaleAppleHealthMessage = nil
        } catch {
            scaleAppleHealthMessage = Self.genericScaleAppleHealthErrorMessage
        }
    }

    private func persistScaleAppleHealthPending() {
        defaults.set(
            scaleAppleHealthPendingIDs.map(\.uuidString), forKey: Self.scaleAppleHealthPendingKey)
    }

    func clearScaleLog() {
        scaleLogEntries.removeAll()
    }

    /// Composition estimate for whatever is currently on screen.
    var scaleLiveComposition: OkOkComposition? {
        guard let scaleLiveReading else { return nil }
        return OkOkComposition.compute(reading: scaleLiveReading, profile: scaleProfile)
    }

    private func saveScaleProfile() {
        if let data = try? JSONEncoder().encode(scaleProfile) {
            defaults.set(data, forKey: Self.scaleProfileKey)
            // Any user edit makes the profile explicitly configured from
            // now on (Slice B); snapshots stamp it as such.
            scaleProfileIsConfigured = true
            defaults.set(true, forKey: Self.scaleProfileConfiguredKey)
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
            logoutPrompt = LogoutPrompt(
                pendingCount: pendingWorkCount,
                healthPendingCount: healthPending.totalActive,
                financePendingCount: financePending.activeCount
            )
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
        DiagnosticsJournal.shared.record("logout.strategy", status: String(describing: strategy))
        switch strategy {
        case .syncThenLogout:
            await syncEverything()
            if pendingWorkCount > 0 {
                settingsError = "Still \(pendingWorkCount) pending item(s) after sync. Choose discard to sign out."
                return
            }
            await performLogout()
        case .keepPendingAndLogout:
            // Pending items stay on this iPhone: the finance/health/scale
            // stores are principal-scoped on disk, so signing back in as
            // the same user re-attaches the queues. Nothing is lost, and
            // a backlog that cannot finish syncing no longer forces a
            // discard to sign out.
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
        healthTodayLines = []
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
        resetScaleSessionState()
    }

    // MARK: - Diagnostics (read-only observability)
    //
    // Small computed summaries for SyncDiagnosticsView. Read-only by
    // construction: no stored state, no mutation surface.

    /// Short, stable text for the finance phase shown by the diagnostics
    /// panel (status only; never record contents).
    var diagnosticsFinancePhaseText: String {
        switch financePhase {
        case .idle: return "Idle"
        case .syncing: return "Syncing"
        case .synchronized: return "Synchronized"
        case .offlineStale: return "Offline (showing saved data)"
        case .authPaused: return "Paused (sign in required)"
        case .storageUnavailable: return "Local storage unavailable"
        case .failed: return "Failed"
        }
    }

    /// Scale queue entries awaiting upload (pending + retry-scheduled).
    /// Parked entries need owner action and are reported separately by
    /// the panel via `scaleSyncSnapshot.parkedCount`.
    var diagnosticsScaleQueuedCount: Int {
        scaleSyncSnapshot.pendingCount + scaleSyncSnapshot.retryScheduledCount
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
