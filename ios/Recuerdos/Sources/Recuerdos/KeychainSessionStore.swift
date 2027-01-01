#if canImport(SwiftUI)
import Foundation
import Security
import RecuerdosCore

/// Keychain-backed session credential store.
///
/// The whole `StoredSession` (raw bearer token + expiry + server-established
/// user/household) is one generic-password item so token and owner can never
/// drift through partial writes. Accessibility is
/// `AfterFirstUnlockThisDeviceOnly` so background refresh can run while the
/// device is locked, and the item never leaves this device or appears in
/// backups. Replacement is add-or-update (never delete-then-add).
final class KeychainSessionStore: SessionCredentialStore, @unchecked Sendable {
    private let service: String
    private let account: String

    init(service: String = "com.juanr.recuerdos", account: String = "session") {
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

    func load() throws -> StoredSession? {
        var query = baseQuery
        query[kSecReturnData] = true
        query[kSecMatchLimit] = kSecMatchLimitOne
        var item: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &item)
        if status == errSecItemNotFound { return nil }
        guard status == errSecSuccess, let data = item as? Data else {
            throw ClientError.storage("keychain_load_\(status)")
        }
        do {
            return try JSONCoding.decoder().decode(StoredSession.self, from: data)
        } catch {
            throw ClientError.storage("keychain_decode")
        }
    }

    func save(_ session: StoredSession) throws {
        let data: Data
        do {
            data = try JSONCoding.encoder(sortedKeys: true).encode(session)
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
            throw ClientError.storage("keychain_save_\(status)")
        }
    }

    func clear() throws {
        let status = SecItemDelete(baseQuery as CFDictionary)
        guard status == errSecSuccess || status == errSecItemNotFound else {
            throw ClientError.storage("keychain_clear_\(status)")
        }
    }
}
#endif
