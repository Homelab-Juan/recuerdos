#if canImport(SwiftUI)
import Foundation
import Security
import RecuerdosCore

/// Keychain vault for the single health device credential installed by this
/// app. The credential, its opaque owner scope, server origin and device
/// slot are stored as one generic-password item so they can never drift.
///
/// Accessibility is `AfterFirstUnlockThisDeviceOnly`: background sync can
/// read the credential while the device is locked, and the item never
/// leaves this device or appears in backups. Replacement is add-or-update.
final class KeychainDeviceCredentialVault: HealthDeviceCredentialVault, @unchecked Sendable {
    private let service: String
    private let account: String

    init(service: String = "com.juanr.recuerdos", account: String = "health-device-credential") {
        self.service = service
        self.account = account
    }

    private var baseQuery: [CFString: Any] {
        [
            kSecClass: kSecClassGenericPassword,
            kSecAttrService: service,
            kSecAttrAccount: account,
        ]
    }

    func loadCredential() throws -> StoredHealthDeviceCredential? {
        var query = baseQuery
        query[kSecReturnData] = true
        query[kSecMatchLimit] = kSecMatchLimitOne
        var item: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &item)
        if status == errSecItemNotFound { return nil }
        guard status == errSecSuccess, let data = item as? Data else {
            throw ClientError.storage("device_keychain_load_\(status)")
        }
        do {
            return try JSONCoding.decoder().decode(StoredHealthDeviceCredential.self, from: data)
        } catch {
            throw ClientError.storage("device_keychain_decode")
        }
    }

    func saveCredential(_ credential: StoredHealthDeviceCredential) throws {
        let data: Data
        do {
            data = try JSONCoding.encoder(sortedKeys: true).encode(credential)
        } catch {
            throw ClientError.encoding
        }
        var attributes = baseQuery
        attributes[kSecValueData] = data
        attributes[kSecAttrAccessible] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly

        var status = SecItemAdd(attributes as CFDictionary, nil)
        if status == errSecDuplicateItem {
            status = SecItemUpdate(
                baseQuery as CFDictionary,
                [
                    kSecValueData: data,
                    kSecAttrAccessible: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
                ] as CFDictionary
            )
        }
        guard status == errSecSuccess else {
            throw ClientError.storage("device_keychain_save_\(status)")
        }
    }

    func clearCredential() throws {
        let status = SecItemDelete(baseQuery as CFDictionary)
        guard status == errSecSuccess || status == errSecItemNotFound else {
            throw ClientError.storage("device_keychain_clear_\(status)")
        }
    }
}
#endif
