import Foundation

/// Pure policy seam for the inverse source filter on HealthKit workout
/// ingestion (owner decision 2027-01-02; ADR 0035 addendum).
///
/// The Speediance app mirrors its machine sessions into Apple Health, so
/// the HealthKit workout store holds both the Apple-side activities that
/// should be ingested (walking, running, …) and the machine sessions the
/// Speediance bridge already owns. This policy skips workouts whose
/// HealthKit source identifies the Speediance app — the inverse of the
/// Speediance sync's skip of non-machine (Apple-origin) records.
///
/// Matching is a case-insensitive substring over the source's bundle
/// identifier OR display name, so it holds regardless of the vendor's
/// iOS bundle id (the Android package is
/// `com.speediance.speediance_mobile`; the iOS one may differ) and
/// against names such as "Speediance+".
///
/// Foundation only — no HealthKit — so the rule is unit-testable from
/// `RecuerdosCoreTests` on Linux; the app-target `AppleHealthService`
/// owns the query mechanics and calls into this seam.
public enum WorkoutSourcePolicy {

    /// Source fragments that identify the Speediance app.
    public static let excludedSourceFragments = ["speediance"]

    /// True when a workout's HealthKit source must not be ingested.
    /// Nil identifiers pass through (only positive matches exclude);
    /// an empty string never matches a non-empty fragment.
    public static func isExcluded(bundleIdentifier: String?, sourceName: String?) -> Bool {
        let candidates = [bundleIdentifier, sourceName].compactMap { $0 }
        return candidates.contains { candidate in
            let lowered = candidate.lowercased()
            return excludedSourceFragments.contains { lowered.contains($0) }
        }
    }
}