import Foundation

/// Recuerdos base-URL validation for the native client.
///
/// The base URL is non-secret configuration; credentials never travel in
/// it. HTTPS is required except for explicitly local development addresses
/// over HTTP. URLs carrying userinfo, query, or fragment are rejected and
/// trailing slashes are stripped so endpoint appending is stable.
public enum RecuerdosServerURL {
    public static func validatedBaseURL(from raw: String) -> URL? {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty,
              trimmed.rangeOfCharacter(from: .whitespacesAndNewlines) == nil,
              var components = URLComponents(string: trimmed),
              let scheme = components.scheme?.lowercased(),
              let host = components.host, !host.isEmpty
        else { return nil }

        guard components.user == nil, components.password == nil,
              components.query == nil, components.fragment == nil
        else { return nil }

        let normalizedHost = host.lowercased().trimmingCharacters(in: CharacterSet(charactersIn: "[]"))
        let isLocalhost = ["localhost", "127.0.0.1", "::1"].contains(normalizedHost)
        switch scheme {
        case "https":
            break
        case "http":
            guard isLocalhost else { return nil }
        default:
            return nil
        }

        components.scheme = scheme
        while components.path.hasSuffix("/") { components.path.removeLast() }
        return components.url
    }

    public static func pairingExchangeURL(base: URL) -> URL {
        base.appendingPathComponent("api/v1/health/pairing-tokens/exchange", isDirectory: false)
    }

    public static func healthEventsURL(base: URL) -> URL {
        base.appendingPathComponent("api/v1/health/events", isDirectory: false)
    }
}
