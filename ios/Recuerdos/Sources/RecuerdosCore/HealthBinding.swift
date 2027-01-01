import Foundation

/// Pairing a health device credential to exactly one Recuerdos principal.
///
/// The credential itself is a secret and lives only in the Keychain
/// (through `HealthDeviceCredentialVault`); this record lives in the
/// principal's local store and binds the credential digest and the
/// server-minted opaque `ownerScope` to the server-established principal
/// and server origin. It contains no secret material.

public struct StoredHealthDeviceCredential: Codable, Equatable, Sendable {
    public var credential: String
    public var ownerScope: String
    public var serverBaseURL: String
    public var deviceSlot: String
    public var savedAt: String

    public init(
        credential: String,
        ownerScope: String,
        serverBaseURL: String,
        deviceSlot: String,
        savedAt: String
    ) {
        self.credential = credential
        self.ownerScope = ownerScope
        self.serverBaseURL = serverBaseURL
        self.deviceSlot = deviceSlot
        self.savedAt = savedAt
    }
}

/// Keychain seam for the one device credential installed on this device.
public protocol HealthDeviceCredentialVault: Sendable {
    func loadCredential() throws -> StoredHealthDeviceCredential?
    func saveCredential(_ credential: StoredHealthDeviceCredential) throws
    func clearCredential() throws
}

public final class InMemoryHealthDeviceCredentialVault: HealthDeviceCredentialVault, @unchecked Sendable {
    private let lock = NSLock()
    private var credential: StoredHealthDeviceCredential?

    public init(credential: StoredHealthDeviceCredential? = nil) {
        self.credential = credential
    }

    public func loadCredential() throws -> StoredHealthDeviceCredential? {
        lock.lock(); defer { lock.unlock() }
        return credential
    }

    public func saveCredential(_ credential: StoredHealthDeviceCredential) throws {
        lock.lock(); defer { lock.unlock() }
        self.credential = credential
    }

    public func clearCredential() throws {
        lock.lock(); defer { lock.unlock() }
        credential = nil
    }
}

/// Per-principal persisted pairing binding (hardened JSON envelope).
public struct HealthPairingBinding: Codable, Equatable, Sendable {
    public var principalUserId: String
    public var principalHouseholdId: String
    public var serverBaseURL: String
    public var ownerScope: String
    public var credentialFingerprint: String
    public var deviceSlot: String
    public var deviceName: String
    public var pairedAt: String

    public init(
        principalUserId: String,
        principalHouseholdId: String,
        serverBaseURL: String,
        ownerScope: String,
        credentialFingerprint: String,
        deviceSlot: String,
        deviceName: String,
        pairedAt: String
    ) {
        self.principalUserId = principalUserId
        self.principalHouseholdId = principalHouseholdId
        self.serverBaseURL = serverBaseURL
        self.ownerScope = ownerScope
        self.credentialFingerprint = credentialFingerprint
        self.deviceSlot = deviceSlot
        self.deviceName = deviceName
        self.pairedAt = pairedAt
    }
}

public enum HealthPairingValidation: Equatable, Sendable {
    /// No binding record exists for this principal.
    case unpaired
    /// Binding, vault credential, owner scope, digest and server origin agree.
    case paired(HealthPairingBinding)
    /// The binding exists but the vault credential is missing.
    case credentialMissing(HealthPairingBinding)
    /// The vault credential belongs to another owner/server or was replaced.
    case credentialMismatch(HealthPairingBinding, reason: String)
    /// The binding was created for a different server origin than the current one.
    case serverMismatch(HealthPairingBinding)
}

/// Hardened per-principal store for the pairing binding (no secrets).
public final class HealthPairingStore: @unchecked Sendable {
    public let principal: Principal
    public let store: HardenedJSONStore<HealthPairingBinding>

    public init(layout: LocalStoreLayout, principal: Principal) {
        self.principal = principal
        self.store = HardenedJSONStore(
            directory: layout.principalDirectory(for: principal),
            name: "health-pairing",
            schemaVersion: 1
        )
    }

    public func load() throws -> HealthPairingBinding? {
        switch try store.load() {
        case .notFound:
            return nil
        case .loaded(let binding):
            guard binding.principalUserId == principal.userId,
                  binding.principalHouseholdId == principal.householdId
            else { throw HealthPairingStoreError.scopeMismatch }
            return binding
        }
    }

    public func save(_ binding: HealthPairingBinding) throws {
        guard binding.principalUserId == principal.userId,
              binding.principalHouseholdId == principal.householdId
        else { throw HealthPairingStoreError.scopeMismatch }
        try store.save(binding)
    }

    public func clear() throws {
        let fm = FileManager.default
        for url in [store.primaryURL, store.backupURL] where fm.fileExists(atPath: url.path) {
            try fm.removeItem(at: url)
        }
    }

    /// Verifies the persisted binding against the vault credential and the
    /// current server origin. Never returns a credential; callers that
    /// upload must separately load the secret from the vault after this
    /// check passes.
    public func validate(
        vault: HealthDeviceCredentialVault,
        currentServerBaseURL: String
    ) throws -> HealthPairingValidation {
        guard let binding = try load() else { return .unpaired }
        guard binding.serverBaseURL == currentServerBaseURL else {
            return .serverMismatch(binding)
        }
        guard let credential = try vault.loadCredential() else {
            return .credentialMissing(binding)
        }
        if credential.serverBaseURL != binding.serverBaseURL {
            return .credentialMismatch(binding, reason: "server_mismatch")
        }
        if credential.ownerScope != binding.ownerScope {
            return .credentialMismatch(binding, reason: "owner_scope_mismatch")
        }
        if credential.deviceSlot != binding.deviceSlot {
            return .credentialMismatch(binding, reason: "device_slot_mismatch")
        }
        let fingerprint = SHA256.hexDigest(of: Data(credential.credential.utf8))
        if fingerprint != binding.credentialFingerprint {
            return .credentialMismatch(binding, reason: "credential_fingerprint_mismatch")
        }
        if !credential.credential.hasPrefix("hdev_") || credential.ownerScope.isEmpty {
            return .credentialMismatch(binding, reason: "malformed_credential")
        }
        return .paired(binding)
    }
}

public enum HealthPairingStoreError: Error, Equatable, Sendable {
    case scopeMismatch
}
