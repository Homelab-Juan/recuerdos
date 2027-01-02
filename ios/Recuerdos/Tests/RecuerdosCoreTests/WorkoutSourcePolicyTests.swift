import Foundation
import XCTest
@testable import RecuerdosCore

/// Policy-seam tests for `WorkoutSourcePolicy`: the inverse source filter
/// on HealthKit workout ingestion (owner decision 2027-01-02 — workouts
/// written by the Speediance app are machine sessions owned by the
/// Speediance bridge and are never re-ingested from HealthKit). Synthetic
/// identifiers only; no HealthKit.
final class WorkoutSourcePolicyTests: XCTestCase {

    func testSpeedianceSourceExcludedByBundleIdentifier() {
        XCTAssertTrue(WorkoutSourcePolicy.isExcluded(
            bundleIdentifier: "com.speediance.speediance_mobile", sourceName: nil))
        XCTAssertTrue(WorkoutSourcePolicy.isExcluded(
            bundleIdentifier: "COM.SPEEDIANCE.MOBILE", sourceName: nil))
    }

    func testSpeedianceSourceExcludedByDisplayName() {
        XCTAssertTrue(WorkoutSourcePolicy.isExcluded(
            bundleIdentifier: nil, sourceName: "Speediance+"))
        XCTAssertTrue(WorkoutSourcePolicy.isExcluded(
            bundleIdentifier: nil, sourceName: "Speediance+ Home Workout"))
    }

    func testBundleIdentifierOrNameEitherIsEnough() {
        XCTAssertTrue(WorkoutSourcePolicy.isExcluded(
            bundleIdentifier: "com.speediance.speediance_mobile",
            sourceName: "Some Other App"))
    }

    func testAppleAndThirdPartySourcesPass() {
        XCTAssertFalse(WorkoutSourcePolicy.isExcluded(
            bundleIdentifier: "com.apple.health", sourceName: "Apple Watch"))
        XCTAssertFalse(WorkoutSourcePolicy.isExcluded(
            bundleIdentifier: "com.apple.HealthKit", sourceName: nil))
        XCTAssertFalse(WorkoutSourcePolicy.isExcluded(
            bundleIdentifier: "com.strava.app", sourceName: "Strava"))
    }

    func testNilSourcesPass() {
        XCTAssertFalse(WorkoutSourcePolicy.isExcluded(
            bundleIdentifier: nil, sourceName: nil))
    }
}