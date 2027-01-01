// swift-tools-version: 6.0

import PackageDescription

let package = Package(
    name: "Recuerdos",
    platforms: [
        .iOS(.v17),
        .macOS(.v14),
    ],
    products: [
        // xtool expects exactly one library product representing the app.
        .library(
            name: "Recuerdos",
            targets: ["Recuerdos"]
        ),
    ],
    targets: [
        // Pure-Swift client core: DTOs, coding, session transport,
        // hardened JSON stores, outbox, sync coordinator and health
        // contract mapping. Foundation only, testable on Linux.
        .target(
            name: "RecuerdosCore"
        ),
        // SwiftUI/HealthKit/Keychain app shell. Guarded with
        // `#if canImport(SwiftUI)` so Linux builds/tests compile.
        .target(
            name: "Recuerdos",
            dependencies: ["RecuerdosCore"]
        ),
        .testTarget(
            name: "RecuerdosCoreTests",
            dependencies: ["RecuerdosCore"]
        ),
    ]
)
