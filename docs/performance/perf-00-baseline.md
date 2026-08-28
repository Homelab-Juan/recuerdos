# perf-00 baseline report

**Status:** Accepted with limitations; coarse Android evidence recorded, no instrumented baseline claimed
**Date:** 2026-08-28
**Platform:** Android-only (no iOS or web conclusions)
**App version:** 1.0.0, version code 4

## Closure decision

This report is accepted with limitations. The coarse Android release-APK evidence
is sufficient only to close perf-00's limited documentation scope and to begin
architecture discovery; it is not a complete baseline. Android 10/API 29, runtime
instrumentation output, the full Finance variant matrix, and safe
offline/restore/logout validation remain follow-ups. Android 10/API 29 and runtime
evidence remain required before adopting or claiming any measured optimization.
No causal bottleneck ranking or optimization claim is made.

## Instrumentation

Added opt-in, in-memory boundary timing in `lib/performance/diagnostics.ts`.
It emits `[perf-baseline]` console records only when `EXPO_PUBLIC_RECUERDOS_PERF=1`
or a profiling harness sets `globalThis.__RECUERDOS_PERF__ = true`; it does not persist rows, alter query
results, scheduling, navigation, mounting, or concurrency. Covered boundaries:

- SQLite open and native migration pass; the SQLite method wrapper is Android-only;
- JS root first-frame and AppShell interactive boundaries;
- Finance screen readiness after successful, usable hook data resolution (not mount);
- Finance Transactions and Budget hook coordinated loads;
- Convex sync push and pull remote calls.

Missing boundaries are frame pacing/long tasks, memory/CPU/battery/thermal readings, restore, and
logout clearing. They require a release-run harness or additional boundaries;
this task did not widen scope to add production behavior or native/package
changes.

## Build and device metadata

| Item | Value |
|---|---|
| Build command | `./scripts/local-apk-release.sh` (defaults to `.env.prod`; no automatic install) |
| APK install command | `./scripts/local-apk-release.sh --install=<adb serial>` |
| EAS build | Not used; local release helper is the reproducible path |
| Physical device | ADB `7277b8e8`; Xiaomi Redmi Note 9S; Android 15 / API 35; 1080x2400; density 440; 3,684,464 kB RAM; 2,097,148 kB swap |
| Emulator | ADB `emulator-5554`; `sdk_gphone16k_x86_64`; Android 17 / API 37; 1080x2424; 8,131,116 KiB RAM |
| APK | `android/app/build/outputs/apk/release/app-release.apk`; 266,990,642 bytes; SHA-256 `8c092fdb2a31bcdc2132951dda0a603a43f347719b1a8a2fad9161267f1a3e61` |
| Storage/dataset | Not measured; no representative local dataset loaded; unauthenticated login screen |
| Runs | 1 attempted physical-device install; 1 emulator launch smoke run; Android 10/API 29 still unavailable |

The available emulator is API 37, so it cannot establish the required Android
10 baseline. This continuation reused the already-installed APK on physical
device `7277b8e8`; no build, reinstall, or application-code change was made.
Package verification resolved `com.recuerdos.app/.MainActivity`; the installed
package reported versionName `1.0.0`, versionCode `1` (targetSdk 36). No account
was used and no production data was mutated.

## Authenticated physical-device continuation

**Run ID:** `2026-08-28-7277b8e8-release-auth-01`
**APK policy:** Existing installed APK only; no build, reinstall, clear-data, logout, or application-code change.

The account was already signed in. Relaunch was usable: Home rendered the `Entreno`,
`Salud`, and `Finanzas` cards, with existing local data visible. The visible Home
content was captured approximately 2 seconds after the activity became resumed.
The app did not expose accessibility text for the decorative loading state, so
loading-flash duration and first meaningful frame were measured only approximately
from host-side sleeps and UIAutomator snapshots, not as internal app timings.

### Home and Finance navigation

| Flow | Outcome | Approximate observation |
|---|---|---:|
| Force-stop → Home relaunch | Passed; Home usable | `am start -W` 1,263 ms; visible Home after ~2 s post-launch |
| Warm relaunch → Home | Passed | `am start -W` 1,077 ms; visible Home after ~2 s |
| Home → Finance first visit | Passed; Resumen/Finance content visible | ~1 s after tapping menu item (host sleep; no internal boundary) |
| Finance warm revisit | Passed; content remained visible | ~1 s after repeat tap; no observable blank/crash |
| Finance → Transactions | Passed; Movimientos list visible | ~2 s after tap; 18 scheduled movements visible |
| Finance → Budget | Passed; Agosto budget visible | ~2 s after tap; Gastado/Presupuestado both 3,626.26 EUR |
| Finance → Wealth/Patrimonio | Passed; goals/assets view visible | ~2 s after tap; savings 2,313.17 EUR and emergency goal 6,000.00 EUR visible |
| Accounts | Not separately reachable from the read-only navigation used | No account route/control was exposed in the observed Finance tabs |
| Configuration | Not completed | Navigation was stopped rather than risking a write/settings action |

The first Finance visit showed no persistent loading flash in the sampled snapshots;
the transition/readiness uncertainty is approximately ±1 s because snapshots were
taken after fixed shell sleeps. The release binary has diagnostics disabled:
there were no `[perf-baseline]` internal timing records, repository SQL timings,
or SyncEngine push/pull records.

### Dataset and device observations

Only non-sensitive characteristics were recorded: Home showed 40 health records;
Finance showed 18 scheduled movements, 3 visible balance categories, and a populated
August budget. Transactions showed populated income/expense/transfer filters and a
date range ending 28 August. No IDs, credentials, descriptions beyond UI labels,
or user-entered content were copied into this report. No writes were initiated.

After the authenticated navigation sample, `dumpsys gfxinfo` reported 452 janky
frames of 1,062 (42.56%), legacy janky 907 (85.40%), p50/p90/p95/p99 frame times
44/57/65/97 ms, and 304 missed vsyncs. This is cumulative since the gfxinfo reset
shown in the command output and includes scrolling/navigation; it is not a clean
per-route sample. `dumpsys meminfo` reported total PSS 509,010 KiB, RSS 624,044
KiB, and swap PSS 262 KiB. Filtered logcat showed no crash or fatal exception.

Offline read-only was not exercised: changing connectivity on this signed-in
production account was not necessary to establish a safe baseline, and no
disposable account was available. Logout was intentionally not tested because it
clears the local database.

Commands used for this continuation:

```sh
adb -s 7277b8e8 shell am force-stop com.recuerdos.app
adb -s 7277b8e8 shell am start -W -n com.recuerdos.app/.MainActivity
adb -s 7277b8e8 shell uiautomator dump /sdcard/window.xml
adb -s 7277b8e8 shell dumpsys activity activities
adb -s 7277b8e8 shell dumpsys gfxinfo com.recuerdos.app
adb -s 7277b8e8 shell dumpsys meminfo com.recuerdos.app
adb -s 7277b8e8 logcat -d -v brief -t 1000
adb -s 7277b8e8 shell input tap <x> <y>
```

Host timestamps used `date -Iseconds`; UI snapshots followed fixed 1–2 second
sleeps, so transition timing uncertainty is approximately ±1 second.

## Instrumented capture procedure

Build the opt-in APK and explicitly install it on the accepted device:

```sh
./scripts/local-apk-release.sh --perf-baseline --install=7277b8e8
adb -s 7277b8e8 logcat -c
adb -s 7277b8e8 shell am force-stop com.recuerdos.app
adb -s 7277b8e8 shell am start -W -n com.recuerdos.app/.MainActivity
adb -s 7277b8e8 logcat -d -v brief | grep '\[perf-baseline\]'
```

Repeat cold/warm startup and the selected Finance routes, retaining run IDs and
device state. The default helper invocation explicitly builds with diagnostics
disabled; `--perf-baseline` is the only activation path. No internal timing
measurements are claimed below until this procedure is run.

## Measurements

The release binary does not enable the opt-in JS flag, so no `[perf-baseline]`
records were emitted. Physical-device run (`2026-08-28-7277b8e8-release-01`)
used the installed package. Cold launch returned `Status: ok`,
`LaunchState: COLD`, `TotalTime: 1612 ms`, but Google Play Services presented
its account setup/login UI (`com.google.android.gms/...MinuteMaidActivity`), so
the app's own `Entrar` screen could not be independently observed. Warm relaunch
returned `LaunchState: WARM`, `TotalTime: 1843 ms`; a second intent delivered
to the running activity returned `TotalTime: 0 ms`. After the cold launch and
15 seconds, physical-device `dumpsys gfxinfo` reported 67 frames, 8 janky
(11.94%), legacy janky 40 (59.70%), p50 30 ms, p90 42 ms, p95 73 ms, p99 121
ms, 2 missed vsync, 4 slow UI-thread frames, 1 slow bitmap upload, and 5 slow
draw-command frames. `dumpsys meminfo` reported total PSS 240,739 KiB, RSS
355,780 KiB, and swap PSS 313 KiB. Filtered logcat showed no crash or fatal
exception. One emulator smoke run (`2026-08-28-emulator-5554-release-smoke-01`)
installed successfully, launched `com.recuerdos.app/.MainActivity` with
`Status: ok`, `LaunchState: COLD`, and `TotalTime: 702 ms`, and showed the
unauthenticated `Entrar` screen (UIAutomator dump). `dumpsys gfxinfo` reported
82 frames, 4 janky (4.88%), p50 16ms, p90 16ms, p95 20ms, and p99 32ms.
`dumpsys meminfo` reported total PSS 293,113 KiB, RSS 436,708 KiB, and swap 0.
These are adb-level observations on the fallback emulator, not physical-device
or first-frame/interactive timings; uncertainty is one run. Filtered logcat
showed no crash or fatal exception.

## Diagnostic matrix

The authenticated sample covered populated Home, Overview, Transactions, August
Budget, and Wealth with goal data. Empty/minimal, long-range, few/many,
no-grants/representative-grants, Accounts, Configuration, offline/resume, restore,
and logout variants remain pending or intentionally blocked. Physical-device
battery was 41%; `dumpsys thermalservice` reported thermal status 0 (nominal),
with battery temperature 30.0C. Android 10/API 29 remains unavailable.

## Initial findings and follow-ups

No measured bottlenecks can be ranked because the required Android 10 profile,
authenticated dataset, and runtime instrumentation were unavailable. The three
diagnostic follow-ups are:

1. Acquire/build the preview APK and install it on a documented Android 10/API
   29 emulator, then capture startup, route, frame, memory, and write traces.
2. Populate the Finance query catalog with run IDs and non-sensitive result
   semantics/counts where applicable.
3. Repeat the Finance variant matrix with minimal and representative datasets,
   including offline/resume, restore, and logout isolation checks.

No follow-up optimization is implemented here.

## Activation-proof continuation (2026-08-28)

This continuation rebuilt the Release APK without installing first, then rebuilt
and installed it after the diagnostic-only change described below. No writes,
logout, clear-data, or connectivity-changing commands were used.

### Exact commands

```sh
./scripts/local-apk-release.sh --perf-baseline
./scripts/local-apk-release.sh --perf-baseline --install=7277b8e8
adb -s 7277b8e8 install -r android/app/build/outputs/apk/release/app-release.apk
adb -s 7277b8e8 logcat -c
adb -s 7277b8e8 shell am force-stop com.recuerdos.app
adb -s 7277b8e8 shell am start -W -n com.recuerdos.app/.MainActivity
adb -s 7277b8e8 logcat -b all -d -v threadtime -s ReactNativeJS:V '*:S'
adb -s 7277b8e8 logcat -b all -d -v threadtime | rg '\[perf-baseline\]|ReactNativeJS' || true
```

The first command completed successfully without installing. The second
completed successfully and installed on `7277b8e8`; the explicit `adb install
-r` was used for the repeat after the diagnostic-only change. Both launches
returned `Status: ok`, `LaunchState: COLD`; `TotalTime` was 1269 ms before the
change and 1226 ms after it.

### Bundle proof and result

The generated bundle was:
`android/app/build/generated/assets/react/release/index.android.bundle`.
It is Hermes bytecode (`version 98`), 8,243,648 bytes. The APK contains the
same bundle at `assets/index.android.bundle`. A string-table scan of both
generated Release bundles found no printable `EXPO_PUBLIC_RECUERDOS_PERF`,
`__RECUERDOS_PERF__`, or `[perf-baseline]` marker. No Convex URL was printed or
included in the scan output.

The smallest attempted diagnostic fix changed only the logging sink in
`lib/performance/diagnostics.ts`, first from `console.log` to `console.warn`,
then to `console.error`, to account for Release log filtering. After each
change the APK was rebuilt and rerun. Both the explicit `ReactNativeJS` filter
and the unfiltered all-buffer fallback produced **zero** `[perf-baseline]`
records. Therefore startup and authenticated Home → Finance → Transactions →
Budget → Wealth → Finance timing records were not captured and are not claimed.
The activation cause remains unresolved; no broader application change was
made.

## Verification

- `npx tsc --noEmit` — failed on pre-existing errors in route typing and
  repositories; no error was reported in the new diagnostics module.
- `npm run check-domains` — passed.
- `npm run check-sync` — passed (`No tables with timeField: _creationTime found`).
- `./scripts/local-apk-release.sh` — first attempt failed because Gradle ran from
  the project root; after the scoped helper fix, build succeeded (1143 tasks).
- `adb -s 7277b8e8 get-state` — passed (`device`); existing installation was used, with no reinstall.
- `adb -s 7277b8e8 shell pm list packages` — passed (`package:com.recuerdos.app`).
- `adb -s 7277b8e8 shell cmd package resolve-activity --brief com.recuerdos.app` — passed (`com.recuerdos.app/.MainActivity`).
- `adb -s 7277b8e8 shell dumpsys package com.recuerdos.app` — passed; versionName `1.0.0`, versionCode `1`, targetSdk `36`.
- `adb -s 7277b8e8 shell getprop ...`, `wm size`, `wm density`, `/proc/meminfo` — passed; Xiaomi Redmi Note 9S, Android 15/API 35, 1080x2400, density 440, 3,684,464 kB RAM, 2,097,148 kB swap.
- `adb -s 7277b8e8 shell am force-stop com.recuerdos.app; adb -s 7277b8e8 shell am start -W -n com.recuerdos.app/.MainActivity` — passed; cold `Status: ok`, `LaunchState: COLD`, `TotalTime: 1612 ms`.
- `adb -s 7277b8e8 shell am start -W -n com.recuerdos.app/.MainActivity` — warm relaunch passed; `LaunchState: WARM`, `TotalTime: 1843 ms`; second delivery `TotalTime: 0 ms`.
- `adb -s 7277b8e8 shell dumpsys gfxinfo com.recuerdos.app` — passed; 67 frames, 8 janky (11.94%), p50/p90/p95/p99 `30/42/73/121 ms`.
- `adb -s 7277b8e8 shell dumpsys meminfo com.recuerdos.app` — passed; PSS 240,739 KiB, RSS 355,780 KiB, swap PSS 313 KiB.
- `adb -s 7277b8e8 logcat -d -t 1000 -v brief` — filtered output had no crash/fatal exception.
- `adb -s emulator-5554 install -r android/app/build/outputs/apk/release/app-release.apk` — passed (`Success`).
- `adb -s emulator-5554 shell am start -W -n com.recuerdos.app/.MainActivity` — passed (`Status: ok`, `LaunchState: COLD`, `TotalTime: 702`).
- `adb -s emulator-5554 shell dumpsys gfxinfo com.recuerdos.app` — passed; 82 frames, 4 janky (4.88%).
- `adb -s emulator-5554 shell dumpsys meminfo com.recuerdos.app` — passed; PSS 293,113 KiB, RSS 436,708 KiB, swap 0.
- `adb -s emulator-5554 logcat -d -t 300 -v brief` — filtered output had no crash/fatal exception.
- `npm run test` and `npm run lint` — not run in this validation window.

## Instrumented Release Capture (2026-08-28)

**Run ID:** `2026-08-28-7277b8e8-perf-baseline-01`

The requested helper was run exactly as follows; it completed successfully and
installed the benchmark APK over the prior installation:

```sh
./scripts/local-apk-release.sh --perf-baseline --install=7277b8e8
```

Build output:

```text
==> Environment: production Convex (env file: .env.prod)
==> Install:     requested on 7277b8e8
BUILD SUCCESSFUL in 3m 43s
1143 actionable tasks: 1111 executed, 32 up-to-date
==> APK: android/app/build/outputs/apk/release/app-release.apk
==> Installing APK on adb serial: 7277b8e8
Performing Streamed Install
Success
```

Gradle emitted existing native deprecation warnings from OpenSSL,
`react-native-quick-crypto`, Reanimated, and gesture-handler, plus the two
existing manifest replacement warnings. No build failure occurred. The APK
was `android/app/build/outputs/apk/release/app-release.apk`, 267,001,426 bytes,
SHA-256 `60d0175bfee1fbd768c33d444fe9af794bbcf3f195293bcc53e11374eebf6107`.

Device metadata commands and results:

```sh
adb devices -l
# 7277b8e8 device ... model:Redmi_Note_9S ...
adb -s 7277b8e8 get-state
# device
adb -s 7277b8e8 shell getprop ro.product.model
# Redmi Note 9S
adb -s 7277b8e8 shell getprop ro.build.version.release
# 15
adb -s 7277b8e8 shell getprop ro.build.version.sdk
# 35
adb -s 7277b8e8 shell wm size
# Physical size: 1080x2400
adb -s 7277b8e8 shell wm density
# Physical density: 440
adb -s 7277b8e8 shell dumpsys package com.recuerdos.app
# versionName=1.0.0, versionCode=1, minSdk=24, targetSdk=36
```

The app was already authenticated after installation. No write, logout,
clear-data, or connectivity-changing command was used.

### Startup and read-only navigation

Before the cold launch, logcat was cleared. Exact cold command and result:

```sh
adb -s 7277b8e8 logcat -c
adb -s 7277b8e8 shell am force-stop com.recuerdos.app
adb -s 7277b8e8 shell am start -W -n com.recuerdos.app/.MainActivity
# Status: ok
# LaunchState: COLD
# TotalTime: 1273
# WaitTime: 1280
```

The authenticated Home was usable and showed Entreno, Salud, and Finanzas.
Read-only UI navigation then reached Finance, Transactions, Budget, Wealth,
and a warm Finance revisit. UIAutomator confirmed `Movimientos`, `Presupuesto`,
`Patrimonio`, and Finance `Resumen` respectively after approximately three
seconds per transition. The navigation used only taps on existing navigation
controls (Finance at approximately `500,2050`; Transactions `780,340`;
Budget `690,2190`; Wealth `1010,2190`; Home `500,180`; Finance revisit
`500,2050`). No Accounts or Configuration boundary was exercised.

Warm launch command/result:

```sh
adb -s 7277b8e8 shell am start -W -n com.recuerdos.app/.MainActivity
# Warning: Activity not started, intent has been delivered to currently running top-most instance.
# Status: ok
# LaunchState: UNKNOWN (0)
# TotalTime: 0
# WaitTime: 33
```

### Runtime records and clean-run system counters

The startup-through-navigation capture used:

```sh
adb -s 7277b8e8 logcat -d -v threadtime | ... '[perf-baseline]'
adb -s 7277b8e8 logcat -d -v brief | ... 'FATAL EXCEPTION|AndroidRuntime|Fatal signal'
```

Result: **no `[perf-baseline]` records were emitted**, including startup,
SQLite, AppShell, Finance readiness, Transactions/Budget hooks, or sync
boundaries. The capture also returned no crash/fatal records. Thus the
instrumented APK was installed, but the expected opt-in runtime activation was
not observable in logcat; no internal durations are claimed.

For the clean route run, gfxinfo was reset immediately before the read-only
navigation sequence:

```sh
adb -s 7277b8e8 shell dumpsys gfxinfo com.recuerdos.app reset
adb -s 7277b8e8 shell dumpsys gfxinfo com.recuerdos.app
```

Result: 917 frames; 460 janky (50.16%); legacy janky 888 (96.84%); p50/p90/p95/p99
`48/61/65/89 ms`; 326 missed vsyncs; 449 slow UI-thread frames. This is one
route sequence, not a per-screen breakdown. The corresponding meminfo command
was:

```sh
adb -s 7277b8e8 shell dumpsys meminfo com.recuerdos.app
```

Result: total PSS `573,763 KiB`, total RSS `690,552 KiB`, total swap PSS
`262 KiB`. A separate post-startup snapshot before navigation reported PSS
`280,824 KiB`, RSS `394,292 KiB`, swap PSS `385 KiB`; it is not treated as a
clean per-route measurement.

Missing boundaries in this capture: internal perf-baseline records despite the
opt-in build, per-screen readiness durations, frame pacing split by route,
long-task/CPU/battery/thermal readings, Accounts, Configuration, offline or
resume, restore, and logout. Android 10/API 29 is not a blocker for this limited
documentation closure or for beginning architecture discovery; it remains
required before adopting or claiming any measured optimization, including one
based on this accepted Redmi Note 9S Android 15/API 35 evidence.
