#if canImport(SwiftUI)
import Foundation
import RecuerdosCore

/// Production HTTP transport over `URLSession`.
///
/// Redirects are never followed: bearer session tokens, device credentials
/// and one-time pairing tokens must not be forwarded to another origin or
/// downgraded to plaintext. A blocked redirect surfaces as the original 3xx
/// response so the client taxonomy can park/retry it explicitly.
final class URLSessionTransport: HTTPTransport, @unchecked Sendable {
    private static let session: URLSession = {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.httpShouldSetCookies = false
        configuration.httpCookieStorage = nil
        configuration.urlCache = nil
        configuration.requestCachePolicy = .reloadIgnoringLocalAndRemoteCacheData
        configuration.timeoutIntervalForRequest = 30
        configuration.timeoutIntervalForResource = 60
        return URLSession(
            configuration: configuration,
            delegate: NoRedirectDelegate(),
            delegateQueue: nil
        )
    }()

    func send(_ request: HTTPRequest, baseURL: URL) async throws -> HTTPResponse {
        guard let url = request.url(baseURL: baseURL) else {
            throw TransportFailure.invalidURL
        }
        var urlRequest = URLRequest(url: url, timeoutInterval: 30)
        urlRequest.httpMethod = request.method
        urlRequest.cachePolicy = .reloadIgnoringLocalAndRemoteCacheData
        for (name, value) in request.headers {
            urlRequest.setValue(value, forHTTPHeaderField: name)
        }
        urlRequest.httpBody = request.body

        let data: Data
        let urlResponse: URLResponse
        do {
            (data, urlResponse) = try await Self.session.data(for: urlRequest)
        } catch let error as URLError {
            throw Self.map(error)
        } catch is CancellationError {
            throw TransportFailure.cancelled
        } catch {
            throw TransportFailure.other
        }
        guard let http = urlResponse as? HTTPURLResponse else {
            throw TransportFailure.other
        }
        var headers: [String: String] = [:]
        for (key, value) in http.allHeaderFields {
            headers[String(describing: key)] = String(describing: value)
        }
        return HTTPResponse(statusCode: http.statusCode, headers: headers, body: data)
    }

    static func map(_ error: URLError) -> TransportFailure {
        switch error.code {
        case .notConnectedToInternet, .networkConnectionLost, .dataNotAllowed,
             .internationalRoamingOff, .callIsActive:
            return .offline
        case .timedOut:
            return .timeout
        case .cancelled:
            return .cancelled
        case .secureConnectionFailed, .serverCertificateUntrusted,
             .serverCertificateHasBadDate, .serverCertificateNotYetValid,
             .serverCertificateHasUnknownRoot, .clientCertificateRejected:
            return .tls
        case .badURL, .unsupportedURL:
            return .invalidURL
        default:
            return .other
        }
    }
}

/// Never follows a redirect (returns nil), so a credential-bearing request
/// cannot be replayed against a different URL.
private final class NoRedirectDelegate: NSObject, URLSessionTaskDelegate {
    func urlSession(
        _ session: URLSession,
        task: URLSessionTask,
        willPerformHTTPRedirection response: HTTPURLResponse,
        newRequest request: URLRequest,
        completionHandler: @escaping (URLRequest?) -> Void
    ) {
        completionHandler(nil)
    }
}
#endif
