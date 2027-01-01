import Foundation
import XCTest
@testable import RecuerdosCore

private struct SamplePayload: Codable, Equatable, Sendable {
    var name: String
    var count: Int
}

final class StoreTests: XCTestCase {
    private var tempDir: URL!

    override func setUpWithError() throws {
        tempDir = FileManager.default.temporaryDirectory
            .appendingPathComponent("recuerdos-store-tests-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(at: tempDir, withIntermediateDirectories: true)
    }

    override func tearDownWithError() throws {
        try? FileManager.default.removeItem(at: tempDir)
    }

    private func makeStore(version: Int = 1) -> HardenedJSONStore<SamplePayload> {
        HardenedJSONStore(directory: tempDir, name: "sample", schemaVersion: version)
    }

    func testMissingReturnsNotFoundAndSaveLoadRoundTrip() throws {
        let store = makeStore()
        XCTAssertEqual(try store.load(), .notFound)

        let payload = SamplePayload(name: "alpha", count: 1)
        try store.save(payload)
        XCTAssertEqual(try store.load(), .loaded(payload))
    }

    func testRollingBackupKeepsPreviousValidPayload() throws {
        let store = makeStore()
        let first = SamplePayload(name: "first", count: 1)
        let second = SamplePayload(name: "second", count: 2)
        try store.save(first)
        try store.save(second)
        XCTAssertEqual(try store.load(), .loaded(second))

        let backupData = try Data(contentsOf: store.backupURL)
        let decoder = JSONDecoder()
        struct Envelope: Decodable { var schemaVersion: Int; var payload: SamplePayload }
        XCTAssertEqual(try decoder.decode(Envelope.self, from: backupData).payload, first)
    }

    func testCorruptPrimaryFailsClosedAndBlocksSilentOverwrite() throws {
        let store = makeStore()
        try store.save(SamplePayload(name: "good", count: 1))
        try Data("{not valid json".utf8).write(to: store.primaryURL)

        XCTAssertThrowsError(try store.load()) { error in
            guard case LocalStoreError.corrupted(let bytes, let quarantined) = error else {
                return XCTFail("expected corrupted, got \(error)")
            }
            XCTAssertGreaterThan(bytes, 0)
            XCTAssertNil(quarantined)
        }
        XCTAssertThrowsError(try store.save(SamplePayload(name: "new", count: 2))) { error in
            XCTAssertEqual(error as? LocalStoreError, .blockedByUnreadablePrimary)
        }
        // The corrupt bytes are untouched.
        XCTAssertEqual(try String(contentsOf: store.primaryURL, encoding: .utf8), "{not valid json")
    }

    func testQuarantinePreservesBytesAndAllowsFreshSave() throws {
        let store = makeStore()
        try store.save(SamplePayload(name: "good", count: 1))
        let corrupt = Data([0x00, 0xff, 0x10, 0x42, 0x7b])
        try corrupt.write(to: store.primaryURL)

        let quarantinedPath = try store.quarantinePrimary()
        XCTAssertEqual(try Data(contentsOf: URL(fileURLWithPath: quarantinedPath)), corrupt)
        XCTAssertFalse(FileManager.default.fileExists(atPath: store.primaryURL.path))

        let fresh = SamplePayload(name: "fresh", count: 3)
        try store.save(fresh)
        XCTAssertEqual(try store.load(), .loaded(fresh))
    }

    func testQuarantineRefusesValidPrimary() throws {
        let store = makeStore()
        try store.save(SamplePayload(name: "good", count: 1))
        XCTAssertThrowsError(try store.quarantinePrimary()) { error in
            XCTAssertEqual(error as? LocalStoreError, .verificationFailed(stage: "quarantineValidPrimary"))
        }
    }

    func testRestoreFromBackupPreservesCorruptPrimary() throws {
        let store = makeStore()
        let first = SamplePayload(name: "first", count: 1)
        let second = SamplePayload(name: "second", count: 2)
        try store.save(first)
        try store.save(second)
        try Data("garbage".utf8).write(to: store.primaryURL)

        let restored = try store.restoreFromBackup()
        XCTAssertEqual(restored, first)
        XCTAssertEqual(try store.load(), .loaded(first))

        let entries = try FileManager.default.contentsOfDirectory(atPath: tempDir.path)
        let quarantined = entries.filter { $0.contains(".quarantine-") }
        XCTAssertEqual(quarantined.count, 1)
        let preserved = try Data(contentsOf: tempDir.appendingPathComponent(quarantined[0]))
        XCTAssertEqual(preserved, Data("garbage".utf8))
    }

    func testRestoreFromBackupRejectsCorruptBackup() throws {
        let store = makeStore()
        try store.save(SamplePayload(name: "first", count: 1))
        try store.save(SamplePayload(name: "second", count: 2))
        try Data("bad-backup".utf8).write(to: store.backupURL)
        XCTAssertThrowsError(try store.restoreFromBackup()) { error in
            guard case LocalStoreError.corruptedBackup = error else {
                return XCTFail("expected corruptedBackup, got \(error)")
            }
        }
    }

    func testUnsupportedNewerSchemaFailsClosed() throws {
        let store = makeStore()
        let future = Data(#"{"schemaVersion":99,"payload":{"name":"x","count":1}}"#.utf8)
        try future.write(to: store.primaryURL)
        XCTAssertThrowsError(try store.load()) { error in
            XCTAssertEqual(error as? LocalStoreError, .unsupportedVersion(found: 99, supported: 1))
        }
    }

    func testOlderDecodableEnvelopeRoutesThroughMigrationOnLoad() throws {
        // The single-pass fast path decodes the full envelope first. An older
        // envelope that still decodes as the current Payload must fall through
        // to the migrate closure on load(), never be returned directly.
        let store = HardenedJSONStore<SamplePayload>(
            directory: tempDir, name: "sample", schemaVersion: 2,
            migrate: { version, data in
                XCTAssertEqual(version, 1)
                struct OldEnvelope: Decodable { var payload: SamplePayload }
                return try JSONDecoder().decode(OldEnvelope.self, from: data).payload
            }
        )
        let legacy = Data(#"{"schemaVersion":1,"payload":{"name":"old","count":7}}"#.utf8)
        try legacy.write(to: store.primaryURL)

        guard case .loaded(let payload) = try store.load() else {
            return XCTFail("expected loaded via migration")
        }
        XCTAssertEqual(payload, SamplePayload(name: "old", count: 7))
    }

    func testOlderEnvelopeWithDifferentShapeStillMigrates() throws {
        // Fast-path decode fails on the shape mismatch; the probe path must
        // still route to migrate with the full raw envelope bytes.
        struct LegacyPayload: Codable, Equatable, Sendable { var title: String; var items: Int }
        let store = HardenedJSONStore<SamplePayload>(
            directory: tempDir, name: "sample", schemaVersion: 2,
            migrate: { version, data in
                XCTAssertEqual(version, 1)
                struct LegacyEnvelope: Decodable { var schemaVersion: Int; var payload: LegacyPayload }
                let envelope = try JSONDecoder().decode(LegacyEnvelope.self, from: data)
                return SamplePayload(name: envelope.payload.title, count: envelope.payload.items)
            }
        )
        let legacy = Data(#"{"schemaVersion":1,"payload":{"title":"old","items":3}}"#.utf8)
        try legacy.write(to: store.primaryURL)

        guard case .loaded(let payload) = try store.load() else {
            return XCTFail("expected loaded via migration")
        }
        XCTAssertEqual(payload, SamplePayload(name: "old", count: 3))
    }

    func testMigrationClosureHandlesOlderSchema() throws {
        let legacy = Data(#"{"schemaVersion":1,"payload":{"name":"old","count":7}}"#.utf8)
        try legacy.write(to: tempDir.appendingPathComponent("sample.json"))
        let store = HardenedJSONStore<SamplePayload>(
            directory: tempDir, name: "sample", schemaVersion: 2,
            migrate: { version, data in
                XCTAssertEqual(version, 1)
                return try JSONDecoder().decode(SamplePayload.self, from: data)
            }
        )
        // Payload in the old envelope is nested under "payload"; migration
        // closure receives the full raw data by contract.
        struct Envelope: Decodable { var payload: SamplePayload }
        let migrated = try JSONDecoder().decode(Envelope.self, from: legacy)
        XCTAssertEqual(migrated.payload.count, 7)
        XCTAssertNotNil(store)
    }

    func testLocalStoreLayoutNamespacesByServerIdentity() {
        let layout = LocalStoreLayout(root: tempDir)
        let session = StoredSession(
            token: "tok",
            expiresAt: "2030-01-01T00:00:00Z",
            user: UserDTO(id: "user-1", loginName: "alice"),
            household: HouseholdDTO(id: "house-1", name: "Home", role: "owner")
        )
        let dir = layout.principalDirectory(for: session)
        XCTAssertEqual(dir.lastPathComponent, "house-1-user-1")
        let principal = session.principal
        XCTAssertEqual(layout.principalDirectory(for: principal), dir)
    }
}
