import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

// MARK: - JSON value

/// Minimal JSON value used for error details and forward-compatible blobs.
public enum JSONValue: Codable, Equatable, Sendable {
    case null
    case bool(Bool)
    case number(Double)
    case string(String)
    case array([JSONValue])
    case object([String: JSONValue])

    public init(from decoder: Decoder) throws {
        let container = try decoder.singleValueContainer()
        if container.decodeNil() { self = .null }
        else if let v = try? container.decode(Bool.self) { self = .bool(v) }
        else if let v = try? container.decode(Double.self) { self = .number(v) }
        else if let v = try? container.decode(String.self) { self = .string(v) }
        else if let v = try? container.decode([JSONValue].self) { self = .array(v) }
        else if let v = try? container.decode([String: JSONValue].self) { self = .object(v) }
        else {
            throw DecodingError.dataCorruptedError(in: container, debugDescription: "unsupported JSON value")
        }
    }

    public func encode(to encoder: Encoder) throws {
        var container = encoder.singleValueContainer()
        switch self {
        case .null: try container.encodeNil()
        case .bool(let v): try container.encode(v)
        case .number(let v): try container.encode(v)
        case .string(let v): try container.encode(v)
        case .array(let v): try container.encode(v)
        case .object(let v): try container.encode(v)
        }
    }
}

// MARK: - HTTP abstractions

public struct HTTPRequest: Sendable {
    public var method: String
    public var path: String
    public var query: [URLQueryItem]
    public var headers: [String: String]
    public var body: Data?

    public init(
        method: String,
        path: String,
        query: [URLQueryItem] = [],
        headers: [String: String] = [:],
        body: Data? = nil
    ) {
        self.method = method
        self.path = path
        self.query = query
        self.headers = headers
        self.body = body
    }
}

public struct HTTPResponse: Sendable {
    public var statusCode: Int
    /// Headers keyed by lower-cased name.
    public var headers: [String: String]
    public var body: Data

    public init(statusCode: Int, headers: [String: String] = [:], body: Data = Data()) {
        self.statusCode = statusCode
        self.headers = headers.reduce(into: [:]) { acc, item in
            acc[item.key.lowercased()] = item.value
        }
        self.body = body
    }

    public func header(_ name: String) -> String? {
        headers[name.lowercased()]
    }
}

public enum TransportFailure: Error, Equatable, Sendable {
    case invalidURL
    case offline
    case timeout
    case cancelled
    case tls
    case other
}

public protocol HTTPTransport: Sendable {
    func send(_ request: HTTPRequest, baseURL: URL) async throws -> HTTPResponse
}

public extension HTTPRequest {
    func url(baseURL: URL) -> URL? {
        let base = baseURL.absoluteString.hasSuffix("/")
            ? String(baseURL.absoluteString.dropLast())
            : baseURL.absoluteString
        let suffix = path.hasPrefix("/") ? path : "/" + path
        guard var components = URLComponents(string: base + suffix) else { return nil }
        if !query.isEmpty {
            components.queryItems = (components.queryItems ?? []) + query
        }
        return components.url
    }
}

// MARK: - API errors

public struct APIErrorBody: Codable, Equatable, Sendable {
    public var code: String
    public var message: String
    public var details: [String: JSONValue]?
}

public enum ClientError: Error, Equatable, Sendable {
    case transport(TransportFailure)
    case unauthenticated
    case rateLimited(retryAfterSeconds: Int?)
    case conflict(code: String, message: String, details: [String: JSONValue]?)
    case validation(code: String, message: String, status: Int)
    case server(status: Int, code: String, message: String)
    case decoding
    case encoding
    case storage(String)
    case missingCredential
    case unavailable(String)
    case invalidState(String)

    public var isTransient: Bool {
        switch self {
        case .transport:
            return true
        case .rateLimited:
            return true
        case .server(let status, _, _):
            return status == 408 || status >= 500
        default:
            return false
        }
    }

    public var requiresReauthentication: Bool {
        if case .unauthenticated = self { return true }
        if case .missingCredential = self { return true }
        return false
    }

    public var retryAfterSeconds: Int? {
        if case .rateLimited(let value) = self { return value }
        return nil
    }
}

public enum ErrorMapper {
    /// Parses non-2xx responses into the stable client taxonomy. Never
    /// surfaces server internals or credentials in descriptions.
    public static func map(status: Int, body: Data, retryAfter: String?) -> ClientError {
        let parsed = try? JSONDecoder().decode(APIErrorBody.self, from: body)
        let code = parsed?.code ?? "http_\(status)"
        let message = parsed?.message ?? "request failed"
        let retryAfterSeconds = retryAfter.flatMap { Int($0.trimmingCharacters(in: .whitespaces)) }

        switch status {
        case 401:
            return .unauthenticated
        case 408:
            return .server(status: status, code: code, message: message)
        case 409:
            return .conflict(code: code, message: message, details: parsed?.details)
        case 429:
            return .rateLimited(retryAfterSeconds: retryAfterSeconds)
        case 400..<500:
            return .validation(code: code, message: message, status: status)
        default:
            return .server(status: status, code: code, message: message)
        }
    }
}

// MARK: - Coding helpers

public enum JSONCoding {
    public static func encoder(pretty: Bool = false, sortedKeys: Bool = false) -> JSONEncoder {
        let encoder = JSONEncoder()
        if pretty { encoder.outputFormatting.insert(.prettyPrinted) }
        if sortedKeys { encoder.outputFormatting.insert(.sortedKeys) }
        return encoder
    }

    public static func decoder() -> JSONDecoder {
        JSONDecoder()
    }
}

public enum RFC3339 {
    // Cached formatters. Foundation date formatters with a fixed
    // configuration are safe to use from multiple threads (Apple
    // documents DateFormatter/ISO8601DateFormatter as thread-safe for
    // use); neither instance is ever mutated after construction, so the
    // shared state is read-only. Allocating an ISO8601DateFormatter per
    // call is a real-device hotspot: the health summary and record
    // formatters parse thousands of timestamps per render. Parse tries
    // the fractional form first, then the whole-second form, exactly as
    // before. `nonisolated(unsafe)` silences the conservative Sendable
    // check for these two read-only-after-init instances.
    nonisolated(unsafe) private static let fractionalFormatter: ISO8601DateFormatter = {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        f.timeZone = TimeZone(secondsFromGMT: 0)
        return f
    }()

    nonisolated(unsafe) private static let plainFormatter: ISO8601DateFormatter = {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime]
        f.timeZone = TimeZone(secondsFromGMT: 0)
        return f
    }()

    public static func parse(_ string: String) -> Date? {
        if let date = fractionalFormatter.date(from: string) { return date }
        return plainFormatter.date(from: string)
    }

    public static func format(_ date: Date, fractional: Bool = true) -> String {
        (fractional ? fractionalFormatter : plainFormatter).string(from: date)
    }

    /// Canonical UTC RFC3339 form used in newly built health payloads.
    public static func formatUTC(_ date: Date) -> String {
        fractionalFormatter.string(from: date)
    }
}

public enum DateCoding {
    public static func encodeISO8601(_ date: Date) -> String {
        RFC3339.formatUTC(date)
    }
}

public enum Base64URL {
    public static func encode(_ data: Data) -> String {
        data.base64EncodedString()
            .replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
    }

    public static func decode(_ string: String) -> Data? {
        var value = string
            .replacingOccurrences(of: "-", with: "+")
            .replacingOccurrences(of: "_", with: "/")
        let remainder = value.count % 4
        if remainder > 0 {
            value += String(repeating: "=", count: 4 - remainder)
        }
        return Data(base64Encoded: value)
    }
}

public enum DecimalMath {
    /// Scales a non-negative decimal string with at most `scale`
    /// fractional digits into integer minor units using string
    /// arithmetic only (no floating point).
    public static func scaledInteger(fromDecimal string: String, scale: Int) -> Int64? {
        guard scale >= 0 else { return nil }
        let parts = string.split(separator: ".", omittingEmptySubsequences: false)
        guard parts.count == 1 || parts.count == 2 else { return nil }
        let whole = String(parts[0])
        let fraction = parts.count == 2 ? String(parts[1]) : ""
        guard !whole.isEmpty, whole.allSatisfy({ $0.isNumber }) else { return nil }
        guard fraction.allSatisfy({ $0.isNumber }) else { return nil }
        guard fraction.count <= scale else { return nil }
        if scale > 18 { return nil }
        let padded = fraction + String(repeating: "0", count: scale - fraction.count)
        guard let wholeValue = Int64(whole), let fractionValue = Int64(padded.isEmpty ? "0" : padded) else {
            return nil
        }
        guard let multiplier = pow10(scale) else { return nil }
        let (product, multiplyOverflow) = wholeValue.multipliedReportingOverflow(by: multiplier)
        guard !multiplyOverflow else { return nil }
        let (sum, addOverflow) = product.addingReportingOverflow(fractionValue)
        return addOverflow ? nil : sum
    }

    public static func pow10(_ exponent: Int) -> Int64? {
        guard exponent >= 0 else { return nil }
        var result: Int64 = 1
        for _ in 0..<exponent {
            let (next, overflow) = result.multipliedReportingOverflow(by: 10)
            if overflow { return nil }
            result = next
        }
        return result
    }

    public static func canonicalDecimal(_ string: String) -> String? {
        // Accepts integer or decimal grammar with optional sign; health
        // values are checked for non-negativity by their builders.
        let parts = string.split(separator: ".", omittingEmptySubsequences: false)
        guard parts.count == 1 || parts.count == 2 else { return nil }
        var whole = String(parts[0])
        var sign = ""
        if whole.hasPrefix("-") {
            sign = "-"
            whole.removeFirst()
        } else if whole.hasPrefix("+") {
            whole.removeFirst()
        }
        guard !whole.isEmpty, whole.allSatisfy({ $0.isNumber }) else { return nil }
        var fraction = parts.count == 2 ? String(parts[1]) : ""
        guard fraction.allSatisfy({ $0.isNumber }) else { return nil }
        while fraction.hasSuffix("0") { fraction.removeLast() }
        let normalizedWhole = String(whole.drop(while: { $0 == "0" }))
        let finalWhole = normalizedWhole.isEmpty ? "0" : normalizedWhole
        if fraction.isEmpty {
            return (sign == "-" && finalWhole != "0" ? "-" : "") + finalWhole
        }
        return (sign == "-" && (finalWhole != "0" || fraction.contains(where: { $0 != "0" })) ? "-" : "")
            + finalWhole + "." + fraction
    }
}
