import Foundation

// New fixture file (ADR 0036 §3 port). Replaces the excluded
// OkOkScale `PairingTests.canonicalScope` / `canonicalCredential`
// helpers: the ported core treats bearer tokens and owner scopes
// as opaque strings with no format validation, so synthetic
// deterministic values exercise identical behavior without baking
// pairing credential formats into Recuerdos tests.

enum ScaleTestTokens {
    /// Opaque synthetic owner scope, derived deterministically from `byte`.
    static func scope(_ byte: UInt8) -> String {
        "scale_scope_test_" + String(repeating: String(byte, radix: 16, uppercase: true), count: 64)
    }

    /// Opaque synthetic session bearer token, derived deterministically from `byte`.
    static func bearerToken(_ byte: UInt8) -> String {
        "scale_bearer_test_" + String(repeating: String(byte, radix: 16, uppercase: true), count: 64)
    }
}