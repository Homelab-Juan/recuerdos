# Recuerdos for iOS (xtool / SwiftPM)

A native iOS client of the same Recuerdos Go API, built with
[xtool](https://github.com/xtool-org/xtool) 2.0-beta on Linux. It is a
first-class client (ADR 0033): opaque server-side sessions transported as
`Authorization: Bearer`, the same finance/health resource endpoints and
error taxonomy, Apple HealthKit local-first synchronization (ADR 0034,
ADR 0035), and embedded OKOK scale acquisition (ADR 0036: session-authenticated
ingest with no pairing ceremony; the former OkOkScale app is retired as a
product and its acquisition core lives here). The PWA remains fully
functional; no iOS-specific domain logic lives on the server.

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
  - Health events v2 contract model/builder/validator/encoder and the
    dual-auth ingest API seam (ADR 0036 §1: first-party session bearer
    primary; legacy `hdev_` pairing exchange retained for session-less
    devices).
  - Durable health outbox bound to captured owner scope (device pairings)
    or the synthetic session scope (logged-in captures) and
    `HealthSyncCoordinator` (local-first archive, reconciliation,
    session-preferring dual-auth upload).
  - Embedded scale acquisition core (ported from the retired OkOkScale
    app, ADR 0036 §3): OKOK frame parser (`OkOkParser`/`OkOkReading`),
    frozen client-side composition math (`OkOkV2Lib`, audited — the
    server never recalculates), exactly-once finalization latch
    (`MeasurementFinalizer`/`CaptureContext`), stable-reading capture
    (`HealthCapture`), frozen v1 wire payload builder (`HealthPayload`),
    hardened local weigh-in history (`MeasurementHistoryStore`), durable
    scale outbox (`ScaleOutbox`) and session-auth sync orchestration
    (`ScaleSync`: injectable `ScaleSyncIdentityProviding`, strict ack
    classification, backoff, auth pause).
  - `AppleHealthMapping` — scale → Apple Health export mapping
    (bodyMass/bodyFatPercentage/leanBodyMass with plausibility gates,
    percent→fraction conversion, stable sync identifiers, duplicate-export
    ledger).
- `Sources/Recuerdos` — SwiftUI/HealthKit/Keychain/CoreBluetooth app shell
  (`#if canImport(SwiftUI)` guarded for Linux test builds):
  - `KeychainSessionStore` (`AfterFirstUnlockThisDeviceOnly`, one atomic item
    storing the token and owner metadata together), URLSession transport
    that refuses redirects.
  - `AppleHealthService` HealthKit read+write adapter (`#if
    canImport(HealthKit)`): reads steps/energy/distance/sleep/workouts/body
    mass; writes scale weigh-ins (one combined authorization prompt).
  - `ScaleScanner` — broadcast-only CBCentralManager scan of OKOK scales
    (never connected or paired), advertisement MAC masking, scan-generation
    guard.
  - `ScaleView` — the Scale tab: scan controls, live reading, history with
    per-row sync status, queue recovery dialogs, Apple Health export toggle,
    debug advertisement log.
  - `AppModel` (`ObservableObject`/`@Published`), SwiftUI views, and the
    scale orchestration (principal-scoped stores, session-bearer identity
    provider, rotation-capturing transport, finalization → history →
    outbox → Apple Health ledger → sender flow).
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
  immutable payload bytes) and uploaded with `Idempotency-Key` under the
  authenticated session bearer (ADR 0036 §1 — login is the only ceremony;
  the coordinator verifies the session belongs to the same principal as
  the local store before using it). Device-credential pairing remains a
  legacy path: those queued events stay bound to their captured owner
  scope, and pairing another account parks mismatched entries instead of
  delivering across principals.
- Scale weigh-ins follow the same rule with a stricter scope design: the
  queue and history live in per-principal files, entries are stamped with
  a principal-derived owner scope the sender must match on every delivery
  attempt, and an account switch unbinds the stores and clears scale state
  — queued weigh-ins are never replayed under another user's session.
  Captures taken while signed out stay local-only and are never adopted by
  a later sign-in.
- Bluetooth scanning is broadcast-only (the scale is never connected or
  paired) and the scale MAC is masked in the on-device debug log.

## HealthKit adapter

Requests read access for steps, active energy, walking/running distance,
cycling distance, sleep analysis, workouts and body mass, and share access
for the scale write types (body mass, body fat percentage, lean body mass)
in the same single iOS authorization prompt. Collection uses
`HKAnchoredObjectQuery` with persisted anchors plus daily statistics
aggregates for completed days, sleep stage spans grouped into sessions, and
workout mapping to the closed activity token set. Local display never waits
for the network or for device pairing. iOS does not disclose read
authorization status to apps; if data appears missing, check Health → Apps →
Recuerdos permissions. Scale weigh-ins are written back to Apple Health
(see below) with stable sync identifiers, so equal-version retries cannot
duplicate samples.

Background collection/sync (`BGTaskScheduler`
`com.juanr.recuerdos.refresh`, `HKObserverQuery` where the OS grants
background delivery) is best-effort; foreground catch-up plus idempotent
upload closes any gap.

## Scale acquisition (embedded OkOkScale, ADR 0036 §3)

The former OkOkScale app is retired as a product (owner decision,
2027-01-01); its acquisition core was ported into this client from a
read-only source repository and the separate app is no longer maintained.
Login is the only ceremony — there is no pairing step and no device
credential on the scale path.

- **Scanning is broadcast-only.** OKOK scales only advertise; the scanner
  never connects, never writes to the scale, and masks the scale MAC in its
  debug log. Bluetooth permission (`NSBluetoothAlwaysUsageDescription`) is
  requested on first scan.
- **Frozen client-side math.** Composition outputs (body fat, lean mass,
  bone mass…) are calculated on-device by the ported, audited `OkOkV2Lib`
  and frozen into the v1 wire payload at finalization; the server never
  recalculates them. Only weight/impedance are direct readings.
- **Exactly-once finalization.** A scan session produces at most one
  measurement (stable-reading latch); an explicit stop/start is a new
  weigh-in attempt.
- **Session-authenticated ingest.** Finalized weigh-ins queue in a durable
  per-principal outbox and upload to the frozen v1
  `POST /api/v1/health/measurement-events` route under the session bearer;
  the server idempotently provisions the owner's `okok` binding on first
  session ingest (NULL slot, `bound_profile_asserted` attribution).
  Rotated session tokens in ingest responses are captured with the same
  stale-response guard as the rest of the client.
- **Cross-account isolation.** Queue entries are stamped with a
  principal-derived owner scope (`hscale_` + household/user namespace);
  history and queue files live under the principal's directory. Signing in
  as another account never displays or delivers the first account's
  weigh-ins; session-less captures stay local-only forever.
- **Apple Health write-back.** When enabled, each finalized measurement is
  exported to Apple Health (body mass, body fat percentage as an HK
  fraction, lean body mass) behind a plausibility-gated mapping and a
  duplicate-export ledger; export failures never affect the saved weigh-in
  or the server queue path.

## Verification status (2027-01-01, ADR 0036 Phases 1–3)

Verified on this Linux host (xtool 2.0.0-beta.2, Swift 6.4.3):

- `swift test` → **265 tests, 0 failures** (1 env-gated real-server E2E
  skipped by design). Foundation core only: session/bearer transport,
  finance sync coordinators, durable outbox, hardened stores, health
  outbox owner-scope binding, session-authenticated upload paths
  (session ingest without pairing, foreign/expired session fail-closed,
  paused-session resume, mixed session+device queues, session rotation
  capture), 41 health-events v2 contract tests, the 12 Apple Health
  mapping tests (percent→fraction conversion, plausibility gates, ledger),
  and 144 ported scale-acquisition tests (parser/V2/composition,
  exactly-once finalization, stable-reading capture, frozen v1 payload
  incl. canonical-mirror SHA-256 vectors, hardened history store,
  scale outbox, session-auth sync orchestration with nil/throwing
  identity fail-closed and strict ack classification).
- `xtool dev build --ipa` → **exit 0** (type-checks the SwiftUI/CoreBluetooth/HealthKit
  app target, including the scale scan→finalize→outbox→Apple Health wiring;
  unsigned).
- Server-side counterpart (ADR 0036 Phase 1, committed): session-authenticated
  ingest on both v1/v2 routes with idempotent subject-binding provisioning;
  `CGO_ENABLED=0 go test ./...` green (16 additive session-ingest tests);
  Linux amd64/arm64 cross-builds OK.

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
  behaviour, HealthKit authorization/read/anchor queries and scale
  write-back, BLE scanning against a real OKOK scale, background delivery
  and refresh, and real-device ingestion are unverified. The ported
  real-server E2E test exists but its harness has not been run against a
  live deployment.
- iOS-only SwiftUI/HealthKit/Keychain/CoreBluetooth code paths compile for
  the device target but have no simulator/device test run here.
