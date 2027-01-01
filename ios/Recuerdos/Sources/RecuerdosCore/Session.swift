import Foundation

// MARK: - Identity DTOs

public struct UserDTO: Codable, Equatable, Sendable {
    public var id: String
    public var loginName: String

    public init(id: String, loginName: String) {
        self.id = id
        self.loginName = loginName
    }
}

public struct HouseholdDTO: Codable, Equatable, Sendable {
    public var id: String
    public var name: String
    public var role: String

    public init(id: String, name: String, role: String) {
        self.id = id
        self.name = name
        self.role = role
    }
}

public struct SessionDTO: Codable, Equatable, Sendable {
    public var authenticated: Bool
    public var user: UserDTO?
    public var household: HouseholdDTO?
    public var csrfToken: String?
    public var sessionToken: String?
    public var expiresAt: String?
    public var pocDevMode: Bool?

    public init(
        authenticated: Bool,
        user: UserDTO? = nil,
        household: HouseholdDTO? = nil,
        csrfToken: String? = nil,
        sessionToken: String? = nil,
        expiresAt: String? = nil,
        pocDevMode: Bool? = nil
    ) {
        self.authenticated = authenticated
        self.user = user
        self.household = household
        self.csrfToken = csrfToken
        self.sessionToken = sessionToken
        self.expiresAt = expiresAt
        self.pocDevMode = pocDevMode
    }
}

public struct ManagedSession: Codable, Equatable, Identifiable, Sendable {
    public var id: String
    public var userAgent: String
    public var ipAddress: String
    public var createdAt: String
    public var lastSeenAt: String
    public var idleExpiresAt: String
    public var absoluteExpiresAt: String
    public var current: Bool

    public init(
        id: String,
        userAgent: String,
        ipAddress: String,
        createdAt: String,
        lastSeenAt: String,
        idleExpiresAt: String,
        absoluteExpiresAt: String,
        current: Bool
    ) {
        self.id = id
        self.userAgent = userAgent
        self.ipAddress = ipAddress
        self.createdAt = createdAt
        self.lastSeenAt = lastSeenAt
        self.idleExpiresAt = idleExpiresAt
        self.absoluteExpiresAt = absoluteExpiresAt
        self.current = current
    }
}

struct ManagedSessionsResponse: Codable, Sendable {
    var sessions: [ManagedSession]
}

public struct Principal: Equatable, Sendable {
    public var userId: String
    public var loginName: String
    public var householdId: String
    public var householdName: String
    public var role: String

    public init(userId: String, loginName: String, householdId: String, householdName: String, role: String) {
        self.userId = userId
        self.loginName = loginName
        self.householdId = householdId
        self.householdName = householdName
        self.role = role
    }
}

// MARK: - Stored credential bundle

/// Non-secret metadata persisted beside the raw bearer token in the
/// Keychain item (one atomic item so token and owner can never drift).
public struct StoredSession: Codable, Equatable, Sendable {
    public var token: String
    public var expiresAt: String
    public var user: UserDTO
    public var household: HouseholdDTO

    public init(token: String, expiresAt: String, user: UserDTO, household: HouseholdDTO) {
        self.token = token
        self.expiresAt = expiresAt
        self.user = user
        self.household = household
    }

    public var principal: Principal {
        Principal(
            userId: user.id,
            loginName: user.loginName,
            householdId: household.id,
            householdName: household.name,
            role: household.role
        )
    }

    public var expiresAtDate: Date? {
        RFC3339.parse(expiresAt)
    }

    public func isExpired(now: Date) -> Bool {
        guard let expiry = expiresAtDate else { return true }
        return now >= expiry
    }

    /// Namespace key derived from server-established identities only.
    public var storeNamespace: String {
        let safeUser = user.id.filter { $0.isLetter || $0.isNumber || $0 == "-" || $0 == "_" }
        let safeHousehold = household.id.filter { $0.isLetter || $0.isNumber || $0 == "-" || $0 == "_" }
        return "\(safeHousehold)-\(safeUser)"
    }
}

public protocol SessionCredentialStore: Sendable {
    func load() throws -> StoredSession?
    func save(_ session: StoredSession) throws
    func clear() throws
}

public final class InMemorySessionCredentialStore: SessionCredentialStore, @unchecked Sendable {
    private let lock = NSLock()
    private var value: StoredSession?

    public init(session: StoredSession? = nil) {
        self.value = session
    }

    public func load() throws -> StoredSession? {
        lock.lock(); defer { lock.unlock() }
        return value
    }

    public func save(_ session: StoredSession) throws {
        lock.lock(); defer { lock.unlock() }
        value = session
    }

    public func clear() throws {
        lock.lock(); defer { lock.unlock() }
        value = nil
    }
}

// MARK: - Mutable credential reference used by the API client

/// Thread-safe holder so background refresh and foreground UI share one
/// credential and rotation updates are visible to both.
public final class SessionCredentialBox: @unchecked Sendable {
    private let lock = NSLock()
    private let store: SessionCredentialStore
    private var current: StoredSession?

    public init(store: SessionCredentialStore) {
        self.store = store
        self.current = try? store.load()
    }

    public func restore() throws -> StoredSession? {
        lock.lock(); defer { lock.unlock() }
        let loaded = try store.load()
        current = loaded
        return loaded
    }

    public var session: StoredSession? {
        lock.lock(); defer { lock.unlock() }
        return current
    }

    public func set(_ session: StoredSession?) throws {
        lock.lock(); defer { lock.unlock() }
        if let session {
            try store.save(session)
            current = session
        } else {
            try store.clear()
            current = nil
        }
    }

    /// Persists a rotated token before the caller continues. Never logs
    /// or exposes the token.
    public func replaceToken(_ newToken: String, now: Date = Date()) throws -> StoredSession? {
        lock.lock(); defer { lock.unlock() }
        guard var existing = current else { return nil }
        guard !newToken.isEmpty, newToken != existing.token else { return existing }
        existing.token = newToken
        try store.save(existing)
        current = existing
        return existing
    }
}

// MARK: - API client

public actor APIClient {
    public static let sessionTokenHeader = "X-Recuerdos-Session-Token"

    public let baseURL: URL
    public let transport: HTTPTransport
    private let credentials: SessionCredentialBox
    private let now: @Sendable () -> Date
    private var currentSessionId: String?

    public init(
        baseURL: URL,
        transport: HTTPTransport,
        credentialStore: SessionCredentialStore,
        now: @escaping @Sendable () -> Date = { Date() }
    ) {
        self.baseURL = baseURL
        self.transport = transport
        self.credentials = SessionCredentialBox(store: credentialStore)
        self.now = now
    }

    public func credentialBox() -> SessionCredentialBox { credentials }

    /// Loads the persisted session without a network call. Returns nil
    /// and clears storage when the session is expired or unreadable.
    public func restoreSession() throws -> StoredSession? {
        let stored = try credentials.restore()
        guard let stored else { return nil }
        if stored.isExpired(now: now()) {
            try credentials.set(nil)
            return nil
        }
        return stored
    }

    public func login(loginName: String, password: String) async throws -> StoredSession {
        struct Body: Encodable {
            var loginName: String
            var password: String
            var transport: String
        }
        let data: Data
        do {
            data = try JSONCoding.encoder().encode(
                Body(loginName: loginName, password: password, transport: "bearer")
            )
        } catch {
            throw ClientError.encoding
        }
        let response = try await sendRaw(HTTPRequest(
            method: "POST",
            path: "/api/v1/auth/login",
            headers: ["Content-Type": "application/json", "Accept": "application/json"],
            body: data
        ), authenticated: false)
        if response.statusCode == 401 {
            throw ClientError.unauthenticated
        }
        let dto = try decodeOrThrow(SessionDTO.self, from: response)
        guard dto.authenticated,
              let token = dto.sessionToken, !token.isEmpty,
              let expiresAt = dto.expiresAt, !expiresAt.isEmpty,
              let user = dto.user,
              let household = dto.household
        else { throw ClientError.invalidState("login response missing session fields") }
        let stored = StoredSession(token: token, expiresAt: expiresAt, user: user, household: household)
        try credentials.set(stored)
        return stored
    }

    public func logout() async throws {
        let response = try await sendRaw(HTTPRequest(
            method: "POST",
            path: "/api/v1/auth/logout",
            headers: ["Accept": "application/json"]
        ), authenticated: true)
        if response.statusCode == 401 || (200..<300).contains(response.statusCode) {
            try credentials.set(nil)
            currentSessionId = nil
            return
        }
        throw ErrorMapper.map(
            status: response.statusCode,
            body: response.body,
            retryAfter: response.header("retry-after")
        )
    }

    /// Clears local credentials only. Used after an explicit offline
    /// logout decision; never called implicitly on a network failure.
    public func clearLocalSession() throws {
        try credentials.set(nil)
        currentSessionId = nil
    }

    /// Validates the stored bearer token against the server and returns
    /// the current principal. A 401 clears local credentials.
    @discardableResult
    public func refreshSession() async throws -> SessionDTO {
        let response = try await sendRaw(HTTPRequest(
            method: "GET",
            path: "/api/v1/auth/session",
            headers: ["Accept": "application/json"]
        ), authenticated: true)
        if response.statusCode == 401 {
            try? credentials.set(nil)
            throw ClientError.unauthenticated
        }
        let dto = try decodeOrThrow(SessionDTO.self, from: response)
        if dto.authenticated, let existing = credentials.session,
           let user = dto.user, let household = dto.household {
            var updated = existing
            updated.user = user
            updated.household = household
            try? credentials.set(updated)
        }
        return dto
    }

    public func listSessions() async throws -> [ManagedSession] {
        let response = try await sendRaw(HTTPRequest(
            method: "GET",
            path: "/api/v1/me/sessions",
            headers: ["Accept": "application/json"]
        ), authenticated: true)
        let decoded = try decodeOrThrow(ManagedSessionsResponse.self, from: response)
        if let current = decoded.sessions.first(where: { $0.current }) {
            currentSessionId = current.id
        }
        return decoded.sessions
    }

    public func revokeSession(id: String) async throws {
        let encoded = id.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? id
        let response = try await sendRaw(HTTPRequest(
            method: "DELETE",
            path: "/api/v1/me/sessions/\(encoded)",
            headers: ["Accept": "application/json"]
        ), authenticated: true)
        guard (200..<300).contains(response.statusCode) else {
            throw ErrorMapper.map(
                status: response.statusCode,
                body: response.body,
                retryAfter: response.header("retry-after")
            )
        }
        if currentSessionId == id {
            try? credentials.set(nil)
            currentSessionId = nil
        }
    }

    public func changePassword(currentPassword: String, newPassword: String) async throws {
        struct Body: Encodable {
            var currentPassword: String
            var newPassword: String
        }
        let data: Data
        do {
            data = try JSONCoding.encoder().encode(
                Body(currentPassword: currentPassword, newPassword: newPassword)
            )
        } catch {
            throw ClientError.encoding
        }
        let response = try await sendRaw(HTTPRequest(
            method: "POST",
            path: "/api/v1/auth/password",
            headers: ["Content-Type": "application/json", "Accept": "application/json"],
            body: data
        ), authenticated: true)
        let dto = try decodeOrThrow(SessionDTO.self, from: response)
        if let token = dto.sessionToken, !token.isEmpty {
            _ = try credentials.replaceToken(token, now: now())
        }
        if let existing = credentials.session, var updated = Optional(existing) {
            if let user = dto.user { updated.user = user }
            if let household = dto.household { updated.household = household }
            if let expiresAt = dto.expiresAt, !expiresAt.isEmpty { updated.expiresAt = expiresAt }
            try? credentials.set(updated)
        }
    }

    public func sendRaw(_ request: HTTPRequest, authenticated: Bool = true) async throws -> HTTPResponse {
        var request = request
        request.headers["X-Requested-With"] = "Recuerdos-iOS"
        if authenticated {
            guard let token = credentials.session?.token, !token.isEmpty else {
                throw ClientError.missingCredential
            }
            request.headers["Authorization"] = "Bearer \(token)"
        }
        let response: HTTPResponse
        do {
            response = try await transport.send(request, baseURL: baseURL)
        } catch let failure as TransportFailure {
            throw ClientError.transport(failure)
        } catch {
            throw ClientError.transport(.other)
        }

        // A winning rotation response carries the replacement token. It
        // is persisted before any decoding/return so the next request uses
        // it, even if the response body fails to decode.
        if authenticated, let rotated = response.header(APIClient.sessionTokenHeader),
           !rotated.isEmpty {
            _ = try credentials.replaceToken(rotated, now: now())
        }
        return response
    }

    /// Sends an authenticated request and decodes a JSON response,
    /// mapping the standard error envelope.
    public func request<T: Decodable & Sendable>(
        _ method: String,
        path: String,
        query: [URLQueryItem] = [],
        body: Data? = nil,
        authenticated: Bool = true,
        as type: T.Type = T.self
    ) async throws -> T {
        var headers = ["Accept": "application/json"]
        if body != nil { headers["Content-Type"] = "application/json" }
        let response = try await sendRaw(HTTPRequest(
            method: method, path: path, query: query, headers: headers, body: body
        ), authenticated: authenticated)
        if !(200..<300).contains(response.statusCode) {
            throw ErrorMapper.map(
                status: response.statusCode,
                body: response.body,
                retryAfter: response.header("retry-after")
            )
        }
        if response.body.isEmpty, let empty = EmptyResponse() as? T {
            return empty
        }
        return try decodeOrThrow(T.self, from: response)
    }

    public func requestData(
        _ method: String,
        path: String,
        query: [URLQueryItem] = [],
        body: Data? = nil,
        authenticated: Bool = true
    ) async throws -> HTTPResponse {
        var headers = ["Accept": "application/json"]
        if body != nil { headers["Content-Type"] = "application/json" }
        let response = try await sendRaw(HTTPRequest(
            method: method, path: path, query: query, headers: headers, body: body
        ), authenticated: authenticated)
        if !(200..<300).contains(response.statusCode) {
            throw ErrorMapper.map(
                status: response.statusCode,
                body: response.body,
                retryAfter: response.header("retry-after")
            )
        }
        return response
    }

    private func decodeOrThrow<T: Decodable>(_ type: T.Type, from response: HTTPResponse) throws -> T {
        do {
            return try JSONCoding.decoder().decode(type, from: response.body)
        } catch {
            throw ClientError.decoding
        }
    }
}

public struct EmptyResponse: Codable, Equatable, Sendable {
    public init() {}
    public init(from decoder: Decoder) throws {}
    public func encode(to encoder: Encoder) throws {}
}

// MARK: - HTTP error helper for raw responses

enum ResponseValidator {
    static func requireSuccess(_ response: HTTPResponse) throws {
        guard (200..<300).contains(response.statusCode) else {
            throw ErrorMapper.map(
                status: response.statusCode,
                body: response.body,
                retryAfter: response.header("retry-after")
            )
        }
    }
}
