import XCTest
@testable import RecuerdosCore

final class FoundationTests: XCTestCase {
    func testServerURLValidation() {
        XCTAssertEqual(
            RecuerdosServerURL.validatedBaseURL(from: "https://recuerdos.example.com/")?.absoluteString,
            "https://recuerdos.example.com"
        )
        XCTAssertEqual(
            RecuerdosServerURL.validatedBaseURL(from: "https://recuerdos.example.com/base/")?.absoluteString,
            "https://recuerdos.example.com/base"
        )
        XCTAssertNotNil(RecuerdosServerURL.validatedBaseURL(from: "http://localhost:8080"))
        XCTAssertNotNil(RecuerdosServerURL.validatedBaseURL(from: "http://127.0.0.1:8080"))
        XCTAssertNotNil(RecuerdosServerURL.validatedBaseURL(from: "http://[::1]:8080"))
        XCTAssertNil(RecuerdosServerURL.validatedBaseURL(from: "http://recuerdos.example.com"))
        XCTAssertNil(RecuerdosServerURL.validatedBaseURL(from: "https://user:pass@example.com"))
        XCTAssertNil(RecuerdosServerURL.validatedBaseURL(from: "https://example.com?x=1"))
        XCTAssertNil(RecuerdosServerURL.validatedBaseURL(from: "https://example.com#frag"))
        XCTAssertNil(RecuerdosServerURL.validatedBaseURL(from: "ftp://example.com"))
        XCTAssertNil(RecuerdosServerURL.validatedBaseURL(from: "  "))
        XCTAssertNil(RecuerdosServerURL.validatedBaseURL(from: "https://example.com with space"))
    }

    func testRFC3339ParseAndFormat() {
        let date = Date(timeIntervalSince1970: 1_700_000_000)
        let formatted = RFC3339.formatUTC(date)
        XCTAssertEqual(RFC3339.parse(formatted)?.timeIntervalSince1970, 1_700_000_000)
        XCTAssertEqual(RFC3339.parse("2023-11-14T22:13:20Z")?.timeIntervalSince1970, 1_700_000_000)
        XCTAssertNil(RFC3339.parse("not-a-date"))
    }

    func testBase64URLRoundTrip() {
        let data = Data([0xff, 0xfe, 0xfd, 0x00, 0x01, 0x02])
        let encoded = Base64URL.encode(data)
        XCTAssertFalse(encoded.contains("+"))
        XCTAssertFalse(encoded.contains("/"))
        XCTAssertFalse(encoded.contains("="))
        XCTAssertEqual(Base64URL.decode(encoded), data)
    }

    func testDecimalMathUsesIntegerArithmetic() {
        XCTAssertEqual(DecimalMath.scaledInteger(fromDecimal: "12.345", scale: 3), 12345)
        XCTAssertEqual(DecimalMath.scaledInteger(fromDecimal: "12", scale: 3), 12000)
        XCTAssertEqual(DecimalMath.scaledInteger(fromDecimal: "0.5", scale: 2), 50)
        XCTAssertNil(DecimalMath.scaledInteger(fromDecimal: "1.234", scale: 2))
        XCTAssertNil(DecimalMath.scaledInteger(fromDecimal: "-1", scale: 2))
        XCTAssertEqual(DecimalMath.canonicalDecimal("0012.3400"), "12.34")
        XCTAssertEqual(DecimalMath.canonicalDecimal("0.0"), "0")
        XCTAssertNil(DecimalMath.canonicalDecimal("1e3"))
    }

    func testErrorMapperTaxonomy() {
        let body = Data(#"{"code":"validation_failed","message":"bad"}"#.utf8)
        XCTAssertEqual(ErrorMapper.map(status: 401, body: Data(), retryAfter: nil), .unauthenticated)
        XCTAssertEqual(ErrorMapper.map(status: 429, body: Data(), retryAfter: "7"), .rateLimited(retryAfterSeconds: 7))
        if case .conflict(let code, _, _) = ErrorMapper.map(status: 409, body: body, retryAfter: nil) {
            XCTAssertEqual(code, "validation_failed")
        } else {
            XCTFail("expected conflict")
        }
        if case .validation(let code, _, let status) = ErrorMapper.map(status: 422, body: body, retryAfter: nil) {
            XCTAssertEqual(code, "validation_failed")
            XCTAssertEqual(status, 422)
        } else {
            XCTFail("expected validation")
        }
        XCTAssertEqual(ErrorMapper.map(status: 500, body: Data(), retryAfter: nil).isTransient, true)
        XCTAssertEqual(ErrorMapper.map(status: 503, body: Data(), retryAfter: nil).isTransient, true)
        XCTAssertEqual(ErrorMapper.map(status: 422, body: body, retryAfter: nil).isTransient, false)
    }

    func testSHA256AndUUIDv5Deterministic() {
        XCTAssertEqual(
            SHA256.hexDigest(of: "abc"),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        )
        let a = UUIDv5.make(name: "recuerdos.healthkit:steps:1")
        let b = UUIDv5.make(name: "recuerdos.healthkit:steps:1")
        let c = UUIDv5.make(name: "recuerdos.healthkit:steps:2")
        XCTAssertEqual(a, b)
        XCTAssertNotEqual(a, c)
        XCTAssertEqual(a.uuidString.lowercased(), "76c814c1-dc08-560e-8738-b798d30ac26b")
    }
}
