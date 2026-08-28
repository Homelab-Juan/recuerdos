# Review: perf-00 diagnostics activation

## Status
FAIL

## Summary
The current source uses direct `process.env.EXPO_PUBLIC_RECUERDOS_PERF` access, which is the form Expo's production Babel transform is designed to replace. However, no generated Android release JS bundle is present in the working tree, and no bundle inspection or runtime `[perf-baseline]` record proves that the APK built with `--perf-baseline` contains or executes the enabled value. Runtime activation therefore remains unproven.

## Requirements Verification
- **Direct env inlining:** partial. `lib/performance/diagnostics.ts` and the Android SQLite proxy use direct dot access. The installed `babel-preset-expo` source statically confirms that production transforms `process.env.EXPO_PUBLIC_*` member expressions to the value from the build environment. Metro's environment serializer explicitly defers production inlining to Babel. This proves the mechanism, not the contents of the generated APK bundle.
- **Generated bundle:** fail/unavailable. No `android/app/build/generated/assets/react/release/index.android.bundle` (or equivalent release JS bundle/map) is present, so the required literal/branch inspection cannot be performed.
- **Helper environment propagation:** plausible but not proven. `--perf-baseline` sets and exports `EXPO_PUBLIC_RECUERDOS_PERF=1` at line 79, before `expo prebuild` and Gradle are invoked; child processes should inherit it. The helper also clears an inherited value before sourcing the selected env file. There is no explicit diagnostic assertion or bundle smoke check that the Gradle JS bundling process received the variable.
- **Why no records appeared:** the prior capture recorded zero records, but that is not explained by the current source alone. With the current direct access, zero records means the installed APK was likely produced before this correction, the bundling process did not inherit the variable, or the log collection excluded the JS log. The report provides no generated-bundle proof to distinguish these cases. Since `active()` short-circuits all record/mark/measure calls when false, any of those conditions yields no records.
- **Release logging filter:** partial. React Native `console.log` output on Android is emitted under the `ReactNativeJS` logcat tag. A reliable collection command should explicitly retain that tag, for example `adb logcat -v threadtime -s ReactNativeJS:V '*:S'` (then filter `[perf-baseline]`), or use an unfiltered dump and match the tag plus marker. The documented broad `logcat` pipelines do not show an explicit `ReactNativeJS` filter, so absence of records is not independently attributable to activation rather than collection.
- **Scope/rules:** no isolated commit is available; the working tree contains the broader perf-00 changes and documentation. No new boundary violation was found in the activation-related source. The one-commit requirement cannot be verified from this state.

## Code Quality Findings
- **Blocker:** runtime activation is unproven. Rebuild the release APK with `--perf-baseline`, locate the generated release JS bundle, and verify it contains the inlined enabled value (or equivalent transformed true branch). Then clear logcat, launch the APK, and collect `ReactNativeJS` records with an explicit tag-preserving filter.
- The smallest next fix is not another application instrumentation change: add a build/smoke verification step to the helper or validation procedure that fails unless the release bundle contains the enabled flag, followed by a one-record runtime smoke assertion. If the bundle does not contain the value, fix only environment propagation into the JS bundling task.
- `npm run test` was run once: 158 files passed and 3 failed; 1483 tests passed and 3 failed. Failures were `convex/tests/sync.getChangesSince.test.ts`, `convex/tests/transactionTime.test.ts`, and `domains/finance/screens/LoanDetailScreen.test.ts`. They are unrelated to this activation review by changed-file inspection, but the suite is not green.
- `git diff --check` passed.

## Boundary Violations
No new `lib/ → convex/` or domain-internal cross-domain import was introduced by the activation-related code. Existing `lib/convex` and sync-provider imports are infrastructure paths, not introduced here.

## Verdict
**FAIL / flag-for-human.** The source-level Expo mechanism is now correct-looking and helper propagation is plausible, but the required generated-bundle and runtime proof is absent. Do not treat the prior zero-record run as a valid instrumented baseline. The smallest next fix is to rebuild and verify the release bundle plus one `ReactNativeJS`-tagged `[perf-baseline]` smoke record; only change application code further if that check proves the build environment is still not reaching Metro/Babel.

### perf-00-fix-diagnostics-activation
- **Commit**: no commit; uncommitted working tree
- **Behavior match**: partial; diagnostics remain behavior-neutral when inactive, but activation behavior is unproven
- **Scope creep**: broader perf-00 working-tree changes are present; no isolated activation diff can be verified
- **Rule violations**: runtime activation and generated-bundle proof absent; one-commit boundary unverified
- **Boundary violations**: none found
- **Verdict**: flag-for-human

### perf-00-diagnostics-activation — latest activation-proof attempt (2026-08-28)

## Status
FAIL

## Summary
The latest attempt still does not prove activation. The current uncommitted tree contains the direct Expo env lookup in `lib/performance/diagnostics.ts`, the `console.error` sink, the opt-in APK helper, and the existing call sites. The baseline report says the Release Hermes bundle was rebuilt with `--perf-baseline`, but its string-table scan found no `EXPO_PUBLIC_RECUERDOS_PERF`, `__RECUERDOS_PERF__`, or `[perf-baseline]` literals, and both tag-filtered and unfiltered logcat captures contained zero records.

## Exact finding
Zero records are **not attributable to log filtering**: the attempt used `console.error`, an explicit `ReactNativeJS` filter, and an unfiltered all-buffer fallback. The source also contains multiple live imports/call sites, so static inspection does not support “diagnostics are never called” as the primary finding. Every diagnostics API does, however, short-circuit when `active()` is false.

The evidence therefore shows that the enabled activation branch was not proven in the installed bundle. The absent printable literals are consistent with Metro/Babel not inlining the flag, or with Hermes constant-folding/bytecode string stripping; a printable-string scan alone cannot distinguish those cases. It does **not** establish that Hermes stripped the diagnostics calls, nor does it establish that the calls were never reached. The helper’s export occurs before `expo prebuild` and Gradle, so propagation is plausible, but there is no build assertion proving the value reached the JS bundling transform.

## Requirements Verification
- **Latest diagnostics changes in scope:** yes by content. They are limited to the diagnostic module’s direct env access and logging sink, plus the existing diagnostic call sites/helper/report. No production feature behavior, schema, package, native, migration, or sync policy change was identified.
- **Behavior match:** partial. Disabled mode is behavior-neutral by inspection; enabled runtime behavior remains unverified because no record was observed.
- **Generated bundle evidence:** insufficient. The report records a Hermes bytecode bundle and a negative printable-string scan, but the generated bundle is absent from the current working tree, and negative string presence is not a reliable proof of the executed branch.
- **Cause of zero records:** activation/embedding unresolved; log filtering is effectively ruled out; “diagnostics never called” is not demonstrated.
- **Scope/rules:** no isolated commit exists; the working tree is uncommitted, so the one-commit boundary remains unverified.

## Boundary Violations
None found in the latest diagnostics-related changes. No new `lib/ → convex/` or domain-internal cross-domain import violation was identified.

## Smallest next step
Do not change application instrumentation again. Add/perform one deterministic build smoke check that proves the Release bundle’s activation branch is enabled (prefer a bundle-time assertion or a tiny enabled sentinel retained specifically for the harness), then launch once and require one `[perf-baseline]` record. If that assertion fails, fix only environment propagation into the JS bundling task; if it passes but no record appears, investigate runtime call reachability/console transport next. Do not treat the current zero-record capture as a valid instrumented baseline.

### perf-00-baseline
- **Commit**: none; uncommitted working tree
- **Behavior match**: partial; inactive path is neutral, activation is unproven
- **Scope creep**: none identified in the latest diagnostics attempt
- **Rule violations**: generated-bundle activation proof still insufficient; one-commit boundary unverified
- **Boundary violations**: none
- **Verdict**: flag-for-human
