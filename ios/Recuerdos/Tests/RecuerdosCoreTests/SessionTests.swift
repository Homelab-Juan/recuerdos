import Foundation
import XCTest
@testable import RecuerdosCore

final class MockHTTPTransport: HTTPTransport, @unchecked Sendable {
    private let lock = NSLock()
    private var recorded: [HTTPRequest] = []
    private let handler: @Sendable (HTTPRequest) throws -> HTTPResponse

    init(handler: @escaping @Sendable (HTTPRequest) throws -> HTTPResponse) {
        self.handler = handler
    }

    var requests: [HTTPRequest] {
        lock.lock(); defer { lock.unlock() }
        return recorded
    }

    func send(_ request: HTTPRequest, baseURL: URL) async throws -> HTTPResponse {
        lock.withLock { recorded.append(request) }
        return try handler(request)
    }
}

final class SessionTests: XCTestCase, @unchecked Sendable {
    private let baseURL = URL(string: "https://recuerdos.test")!
    private let futureExpiry = "2030-01-01T00:00:00Z"

    private func loginJSON(token: String = "tok_1") -> Data {
        Data("""
        {"authenticated":true,
         "user":{"id":"user-1","loginName":"alice"},
         "household":{"id":"house-1","name":"Home","role":"owner"},
         "sessionToken":"\(token)","expiresAt":"\(futureExpiry)"}
        """.utf8)
    }

    func testLoginUsesBearerTransportAndPersistsSession() async throws {
        let transport = MockHTTPTransport { _ in
            HTTPResponse(statusCode: 200, headers: ["Content-Type": "application/json"], body: self.loginJSON())
        }
        let store = InMemorySessionCredentialStore()
        let client = APIClient(
            baseURL: baseURL, transport: transport, credentialStore: store,
            now: { Date(timeIntervalSince1970: 1_700_000_000) }
        )
        let session = try await client.login(loginName: "alice", password: "secret-password")
        XCTAssertEqual(session.token, "tok_1")
        XCTAssertEqual(session.principal.userId, "user-1")
        XCTAssertEqual(session.principal.householdId, "house-1")
        XCTAssertEqual(session.expiresAt, futureExpiry)

        let request = try XCTUnwrap(transport.requests.first)
        XCTAssertEqual(request.method, "POST")
        XCTAssertEqual(request.path, "/api/v1/auth/login")
        XCTAssertNil(request.headers["X-CSRF-Token"])
        let body = try XCTUnwrap(request.body)
        let object = try XCTUnwrap(JSONSerialization.jsonObject(with: body) as? [String: Any])
        XCTAssertEqual(object["transport"] as? String, "bearer")
        XCTAssertEqual(object["loginName"] as? String, "alice")
        XCTAssertEqual(try store.load()?.token, "tok_1")
    }

    func testAuthenticatedRequestUsesBearerAndCapturesRotationHeader() async throws {
        let transport = MockHTTPTransport { request in
            if request.headers["Authorization"] == "Bearer tok_1" {
                return HTTPResponse(
                    statusCode: 200,
                    headers: [
                        "Content-Type": "application/json",
                        "X-Recuerdos-Session-Token": "tok_2",
                    ],
                    body: Data(#"{"ok":true}"#.utf8)
                )
            }
            return HTTPResponse(statusCode: 401, body: Data())
        }
        let store = InMemorySessionCredentialStore(session: StoredSession(
            token: "tok_1", expiresAt: futureExpiry,
            user: UserDTO(id: "user-1", loginName: "alice"),
            household: HouseholdDTO(id: "house-1", name: "Home", role: "owner")
        ))
        let client = APIClient(
            baseURL: baseURL, transport: transport, credentialStore: store,
            now: { Date(timeIntervalSince1970: 1_700_000_000) }
        )
        struct Ok: Decodable, Equatable { var ok: Bool }
        let result: Ok = try await client.request("GET", path: "/api/v1/auth/session")
        XCTAssertEqual(result, Ok(ok: true))
        XCTAssertEqual(transport.requests.first?.headers["Authorization"], "Bearer tok_1")
        XCTAssertNil(transport.requests.first?.headers["X-CSRF-Token"])
        XCTAssertEqual(try store.load()?.token, "tok_2")
        let box = await client.credentialBox()
        XCTAssertEqual(box.session?.token, "tok_2")
    }

    func testRotationCapturePersistsEvenWhenBodyFailsToDecode() async throws {
        let transport = MockHTTPTransport { _ in
            HTTPResponse(
                statusCode: 200,
                headers: ["X-Recuerdos-Session-Token": "tok_rotated"],
                body: Data("not-json".utf8)
            )
        }
        let store = InMemorySessionCredentialStore(session: StoredSession(
            token: "tok_old", expiresAt: futureExpiry,
            user: UserDTO(id: "u", loginName: "a"),
            household: HouseholdDTO(id: "h", name: "H", role: "owner")
        ))
        let client = APIClient(baseURL: baseURL, transport: transport, credentialStore: store)
        struct Ok: Decodable { var ok: Bool }
        do {
            let _: Ok = try await client.request("GET", path: "/x")
            XCTFail("expected decoding failure")
        } catch {
            XCTAssertEqual(error as? ClientError, .decoding)
        }
        XCTAssertEqual(try store.load()?.token, "tok_rotated")
    }

    func test401IsUnauthenticatedAndMissingCredentialNeverSends() async throws {
        let transport = MockHTTPTransport { _ in
            HTTPResponse(statusCode: 401, body: Data())
        }
        let store = InMemorySessionCredentialStore(session: StoredSession(
            token: "tok_1", expiresAt: futureExpiry,
            user: UserDTO(id: "u", loginName: "a"),
            household: HouseholdDTO(id: "h", name: "H", role: "owner")
        ))
        let client = APIClient(baseURL: baseURL, transport: transport, credentialStore: store)
        do {
            let _: EmptyResponse = try await client.request("POST", path: "/api/v1/auth/logout")
            XCTFail("expected unauthenticated")
        } catch {
            XCTAssertEqual(error as? ClientError, .unauthenticated)
        }

        let emptyClient = APIClient(
            baseURL: baseURL,
            transport: MockHTTPTransport { _ in XCTFail("no request expected"); return HTTPResponse(statusCode: 500) },
            credentialStore: InMemorySessionCredentialStore()
        )
        do {
            let _: EmptyResponse = try await emptyClient.request("GET", path: "/api/v1/auth/session")
            XCTFail("expected missingCredential")
        } catch {
            XCTAssertEqual(error as? ClientError, .missingCredential)
        }
    }

    func testRefreshSessionClearsLocalCredentialsOn401() async throws {
        let transport = MockHTTPTransport { _ in HTTPResponse(statusCode: 401, body: Data()) }
        let store = InMemorySessionCredentialStore(session: StoredSession(
            token: "tok_1", expiresAt: futureExpiry,
            user: UserDTO(id: "u", loginName: "a"),
            household: HouseholdDTO(id: "h", name: "H", role: "owner")
        ))
        let client = APIClient(baseURL: baseURL, transport: transport, credentialStore: store)
        do {
            _ = try await client.refreshSession()
            XCTFail("expected unauthenticated")
        } catch {
            XCTAssertEqual(error as? ClientError, .unauthenticated)
        }
        XCTAssertNil(try store.load())
    }

    func testRestoreSessionDropsExpiredSession() async throws {
        let expired = StoredSession(
            token: "tok", expiresAt: "2020-01-01T00:00:00Z",
            user: UserDTO(id: "u", loginName: "a"),
            household: HouseholdDTO(id: "h", name: "H", role: "owner")
        )
        let store = InMemorySessionCredentialStore(session: expired)
        let client = APIClient(
            baseURL: baseURL,
            transport: MockHTTPTransport { _ in HTTPResponse(statusCode: 500) },
            credentialStore: store,
            now: { Date(timeIntervalSince1970: 1_700_000_000) }
        )
        let restored = try await client.restoreSession()
        XCTAssertNil(restored)
        XCTAssertNil(try store.load())
    }

    func testLogoutClearsCredentials() async throws {
        let transport = MockHTTPTransport { _ in
            HTTPResponse(statusCode: 200, headers: ["Content-Type": "application/json"], body: Data("{}".utf8))
        }
        let store = InMemorySessionCredentialStore(session: StoredSession(
            token: "tok_1", expiresAt: futureExpiry,
            user: UserDTO(id: "u", loginName: "a"),
            household: HouseholdDTO(id: "h", name: "H", role: "owner")
        ))
        let client = APIClient(baseURL: baseURL, transport: transport, credentialStore: store)
        try await client.logout()
        XCTAssertNil(try store.load())
        XCTAssertEqual(transport.requests.first?.headers["Authorization"], "Bearer tok_1")
        XCTAssertNil(transport.requests.first?.headers["X-CSRF-Token"])
    }

    func testListSessionsAndRevokeCurrentClearsSession() async throws {
        let sessionsJSON = Data("""
        {"sessions":[
          {"id":"s1","userAgent":"Recuerdos-iOS","ipAddress":"127.0.0.1",
           "createdAt":"2026-01-01T00:00:00Z","lastSeenAt":"2026-01-01T00:00:00Z",
           "idleExpiresAt":"2026-01-02T00:00:00Z","absoluteExpiresAt":"2026-02-01T00:00:00Z",
           "current":true},
          {"id":"s2","userAgent":"Browser","ipAddress":"127.0.0.1",
           "createdAt":"2026-01-01T00:00:00Z","lastSeenAt":"2026-01-01T00:00:00Z",
           "idleExpiresAt":"2026-01-02T00:00:00Z","absoluteExpiresAt":"2026-02-01T00:00:00Z",
           "current":false}
        ]}
        """.utf8)
        let transport = MockHTTPTransport { request in
            if request.method == "GET" {
                return HTTPResponse(statusCode: 200, body: sessionsJSON)
            }
            return HTTPResponse(statusCode: 204, body: Data())
        }
        let store = InMemorySessionCredentialStore(session: StoredSession(
            token: "tok_1", expiresAt: futureExpiry,
            user: UserDTO(id: "u", loginName: "a"),
            household: HouseholdDTO(id: "h", name: "H", role: "owner")
        ))
        let client = APIClient(baseURL: baseURL, transport: transport, credentialStore: store)
        let sessions = try await client.listSessions()
        XCTAssertEqual(sessions.count, 2)
        XCTAssertTrue(sessions[0].current)

        try await client.revokeSession(id: "s2")
        XCTAssertNotNil(try store.load(), "revoking another session keeps current credentials")
        try await client.revokeSession(id: "s1")
        XCTAssertNil(try store.load(), "revoking current session clears local credentials")
        XCTAssertEqual(transport.requests.map(\.path), [
            "/api/v1/me/sessions", "/api/v1/me/sessions/s2", "/api/v1/me/sessions/s1",
        ])
    }

    func testChangePasswordStoresRotatedToken() async throws {
        let transport = MockHTTPTransport { _ in
            HTTPResponse(statusCode: 200, body: self.loginJSON(token: "tok_pw"))
        }
        let store = InMemorySessionCredentialStore(session: StoredSession(
            token: "tok_1", expiresAt: futureExpiry,
            user: UserDTO(id: "user-1", loginName: "alice"),
            household: HouseholdDTO(id: "house-1", name: "Home", role: "owner")
        ))
        let client = APIClient(baseURL: baseURL, transport: transport, credentialStore: store)
        try await client.changePassword(currentPassword: "old", newPassword: "new")
        XCTAssertEqual(try store.load()?.token, "tok_pw")
        XCTAssertEqual(transport.requests.first?.path, "/api/v1/auth/password")
        let body = try XCTUnwrap(transport.requests.first?.body)
        let object = try XCTUnwrap(JSONSerialization.jsonObject(with: body) as? [String: Any])
        XCTAssertEqual(object["currentPassword"] as? String, "old")
        XCTAssertEqual(object["newPassword"] as? String, "new")
    }

    func testErrorMapperScopedToTransportFailure() async throws {
        let transport = MockHTTPTransport { _ in throw TransportFailure.offline }
        let store = InMemorySessionCredentialStore()
        let client = APIClient(baseURL: baseURL, transport: transport, credentialStore: store)
        do {
            _ = try await client.login(loginName: "a", password: "b")
            XCTFail("expected transport error")
        } catch {
            XCTAssertEqual(error as? ClientError, .transport(.offline))
        }
    }
}
