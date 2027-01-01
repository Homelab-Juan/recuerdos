# Recuerdos for iOS (xtool / SwiftPM)

A native iOS client of the same Recuerdos Go API, built with
[xtool](https://github.com/xtool-org/xtool) 2.0-beta on Linux. It is a
first-class client (ADR 0033): opaque server-side sessions transported as
`Authorization: Bearer`, the same finance/health resource endpoints and
error taxonomy, and Apple HealthKit local-first synchronization (ADR 0034,
ADR 0035). The PWA remains fully functional; no iOS-specific domain logic
lives on the server.

## Layout

- `Sources/RecuerdosCore` — pure-Swift, Foundation-only client core:
  - JSON/HTTP support, RFC3339, Base64URL, SHA-256, UUIDv5, error mapping.
  - Session/identity DTOs, `APIClient` actor with bearer transport, rotation
    token capture (`X-Recuerdos-Session-Token`), own-session management.
  - Finance read-only working-set DTOs and `FinanceAPI` bounded refetch.
  - Hardened versioned JSON envelope stores (atomic verify-before-commit,
    rolling backup, quarantine, migration hook) scoped per principal.
  - Durable finance outbox (immutable body fingerprint, ordered
    single-flight, retries/park/conflict/auth-pause, explicit reapply/discard).
  - `FinanceSyncCoordinator` (working-set refresh + outbox drain + retry).
  - Health events v2 contract model/builder/validator/encoder and device
    API seam (pairing exchange + authenticated upload).
  - Durable health outbox bound to captured owner scope and
    `HealthSyncCoordinator` (local-first archive, reconciliation, upload).
- `Sources/Recuerdos` — SwiftUI/HealthKit/Keychain app shell
  (`#if canImport(SwiftUI)` guarded for Linux test builds):
  - `KeychainSessionStore` (`AfterFirstUnlockThisDeviceOnly`, one atomic item
    storing the token and owner metadata together), URLSession transport
    that refuses redirects.
  - `AppleHealthService` HealthKit read adapter (`#if canImport(HealthKit)`).
  - `AppModel` (`ObservableObject`/`@Published`) and SwiftUI views.
- `Tests/RecuerdosCoreTests` — pure-Swift tests run with `swift test` on
  Linux (and on macOS).

## Build & test

Prerequisites on this Linux machine (same verified xtool toolchain as the
reference app):

- **xtool 2.0.0-beta.2** with the Darwin SDK installed.
- **Swift 6.4.3** unpacked under `~/opt/swift-6.4.3`.
- On CachyOS/Arch, Swift's Ubuntu binaries need `libncurses.so.6` and
  `libxml2.so.2` compatibility symlinks (see the reference notes); without
  them Swift's build service cannot link.

Unit tests (Foundation-only, no hardware):

```sh
cd ios/Recuerdos
PATH="$HOME/opt/swift-6.4.3/usr/bin:$PATH" swift test
```

App sources are guarded with `#if canImport(SwiftUI)`/`#if canImport(HealthKit)`
so the package builds and tests on the Linux host; xtool enables the iOS app.

Build the iOS app:

```sh
cd ios/Recuerdos
PATH="$HOME/opt/swift-6.4.3/usr/bin:$PATH" xtool dev build
# unsigned sideload artifact:
PATH="$HOME/opt/swift-6.4.3/usr/bin:$PATH" xtool dev build --ipa
# signed sideload IPA (requires Apple signing identity / Personal Team):
PATH="$HOME/opt/swift-6.4.3/usr/bin:$PATH" xtool dev build --sign --ipa
```

App icon: `.xcassets` is unsupported by xtool 2.0-beta on Linux, so loose
PNGs are shipped in `Resources/` and declared through `CFBundleIcons` in
`Info.plist` (`iconPath:` names the 1024 master).

## Security and privacy behavior

- Session token stored only in the Keychain (`AfterFirstUnlockThisDeviceOnly`,
  device-only, no shared access group, never in `UserDefaults` or logs). The
  same atomic item carries expiry + user/household identity so token and
  principal cannot drift.
- No cookies, no CSRF token for bearer requests; redirects are never followed
  so credentials cannot be forwarded to another origin.
- Logout deletes the Keychain session. When pending local work exists the
  owner explicitly chooses sync-now or a counted discard; pending work is
  never replayed under another principal.
- Local stores are namespaced by server-established household/user ids;
  corruption is surfaced and blocks silent overwrite until explicit
  quarantine/restore.
- Health events are captured locally first (append-only archive with
  immutable payload bytes) and uploaded through the per-device write-only
  credential seam with `Idempotency-Key`. A queued event is bound to the
  owner scope captured at pairing; pairing another account parks mismatched
  entries instead of delivering across principals.

## HealthKit read adapter

Requests read access for steps, active energy, walking/running distance,
cycling distance, sleep analysis, workouts and body mass. Collection uses
`HKAnchoredObjectQuery` with persisted anchors plus daily statistics
aggregates for completed days, sleep stage spans grouped into sessions, and
workout mapping to the closed activity token set. Local display never waits
for the network or for device pairing. iOS does not disclose read
authorization status to apps; if data appears missing, check Health → Apps →
Recuerdos permissions.

Background collection/sync (`BGTaskScheduler`
`com.juanr.recuerdos.refresh`, `HKObserverQuery` where the OS grants
background delivery) is best-effort; foreground catch-up plus idempotent
upload closes any gap.

## Verification status (2027-01-01)

Verified on this Linux host (xtool 2.0.0-beta.2, Swift 6.4.3):

- `swift test` → **101 tests, 0 failures** (Foundation core only: session/
  bearer transport, finance sync coordinators, durable outbox, hardened
  stores, health outbox owner-scope binding, and 41 health-events v2
  contract tests — registry, builders, validator mirror, canonical encoder,
  fingerprints, server response decoding).
- `xtool dev build` → **exit 0**, `xtool/Recuerdos.app` produced (unsigned
  simulator-device build; `--ipa` produces the sideload artifact).
- Server-side counterpart: `CGO_ENABLED=0 go test ./...` green including
  the health v2 suite; Linux amd64/arm64 cross-builds OK.

Two client defects found and fixed by the v2 contract tests (2027-01-01):
`validatedScaledInteger` passed the registry multiplier where the fractional
-digit count was required (blocked every scale-1000 metric), and
`validateWorkout` rejected nil metrics where the server admits 0–3. Both
now carry regression tests (`testBodyMassBuilder`,
`testScale1000BuildersAdmitFractionalValues`, `testValidatedScaledInteger`).

Not verified (evidence boundary — do not exceed in claims):

- **Signed IPA: blocked.** `xtool dev build --sign --ipa` exits 1 at Apple
  Developer API authentication (`DeveloperAPIXcodeAuthMiddleware`: missing
  `X-Apple-I-MD-M`, `certificates_getCollection`). A Personal Team signing
  identity / Apple-account auth (owner-only step) is required.
- **Physical device: NOT RUN.** Keychain `AfterFirstUnlockThisDeviceOnly`
  behaviour, HealthKit authorization/read/anchor queries, background
  delivery and refresh, and real-device ingestion are unverified.
- iOS-only SwiftUI/HealthKit/Keychain code paths compile for the device
  target but have no simulator/device test run here.
