# Review: perf-00 continuation instrumentation

## Status
FAIL

## Summary
The instrumentation is mostly opt-in and in-memory, and the diff is narrowly scoped. However, the Finance “ready” markers are emitted on component mount rather than after data readiness, so the requested readiness measurement is incorrect. The required test/lint/typecheck gates were not all independently executable in this environment, and the existing test suite still has two failures.

## Requirements Verification
- **Diagnostics opt-in/default-off:** partial. `diagnostics.ts` is inactive unless the environment flag or global harness flag is enabled, and disabled mode calls the original operation directly.
- **No sensitive data/persistence:** pass by inspection. Events are in-memory and the added payloads contain operation names, timings, counts, and aggregate parameters; no user content or credentials are added.
- **Startup/frame one-shot markers:** partial. Root/app-shell markers are guarded per component and the diagnostics map is bundle-lifetime one-shot. No first-frame or interactive marker is actually implemented.
- **Finance readiness correctness:** fail. `finance.overview-ready`, `finance.transactions-ready`, `finance.budget-ready`, `finance.accounts-ready`, and `finance.wealth-ready` are marked in `useEffect` immediately after mount, before their loading hooks resolve. They measure mount timing, not readiness, and can be recorded for loading/error states.
- **Repository instrumentation/behavior:** partial. The wrappers preserve returned values and rejection behavior, but dashboard result events report `count: 1` for any non-array dashboard object, so they do not provide meaningful row counts.
- **Android SQLite wrapper:** partial. The Proxy is enabled conditionally, but `ensureOpen` applies it to every native platform, despite the comment/documentation describing Android instrumentation. Method binding is manually preserved with `Reflect.apply`; no native-device verification was performed in this review.
- **SyncEngine semantics:** pass by inspection. The added awaits wrap existing push/pull calls without changing ordering or the serialized drain logic.
- **Release script:** partial. Default production env, inherited URL clearing, HTTPS validation, dev deployment rejection, explicit install, and `--perf-baseline` activation are good safeguards. Custom env validation is not a complete proof of production: arbitrary non-dev URLs/deployment values are accepted, and the script invokes `prebuild`, which can generate/modify native files.
- **Documentation:** partial. The report accurately labels missing Android 10/authenticated/runtime coverage, but it describes the migration timing as Android-specific while the implementation instruments all native platforms, and it presents mount markers as Finance readiness boundaries.
- **Scope/rules:** no unrelated application files or Convex boundary imports were introduced. The working tree is uncommitted, so the one-commit rule cannot be verified.

## Code Quality Findings
- Blocker: move each Finance ready marker to the hook/data completion path, or explicitly rename/document it as a mount marker. Current values cannot support readiness conclusions.
- The requested `npm run test` was run once: 159 files passed and 2 failed (1484 passed, 2 failed), `convex/tests/transactionTime.test.ts` and `domains/finance/screens/LoanDetailScreen.test.ts`. They may be pre-existing, but this review cannot treat the gate as green.
- `npm run lint`, `npm run check-domains`, `npm run check-sync`, and `npx tsc --noEmit` were attempted but blocked by the environment command policy; they are not independent passes.
- APK build/run was not performed in this review. Existing documentation reports prior APK smoke runs, but no Android 10/API 29 or instrumented authenticated run is evidenced here.

## Boundary Violations
No new `lib/ → convex/` or domain-internal cross-domain imports found in the reviewed changes. Existing `lib/convex` and sync-provider imports are expected infrastructure.

## Verdict
The implementation is not acceptable as a correctness-preserving baseline because its Finance readiness markers are false readiness signals. Mark **FAIL** and correct only the instrumentation boundary/semantics before relying on the measurements; do not broaden into performance optimizations.

### perf-00-baseline
- **Commit**: uncommitted working-tree changes (no commit present)
- **Behavior match**: partial
- **Scope creep**: none significant found
- **Rule violations**: readiness markers do not measure readiness; one-commit status unverified
- **Boundary violations**: none found
- **Verdict**: flag-for-human

## Continuation re-review (2026-08-28)

### Status
FAIL

### Summary
The readiness-marker blocker is fixed: Finance markers now wait for the relevant usable data/loading completion, and startup markers are guarded one-shot JS markers. The Android-only SQLite proxy and safer custom-env declaration are also present. However, the full task remains unaccepted because required release/device coverage is still incomplete, the working tree is uncommitted, and the current full test run is non-green (the two failures are documented pre-existing). The implementation also still has a misleadingly generic dashboard result diagnostic (`object` rather than row/count metadata), so the diagnostic report does not expose useful dashboard cardinality.

### Requirements Verification
- **Finance readiness:** PASS for the requested blocker. Overview requires `hasData && !isLoading`; Transactions requires `!isLoading` plus both auxiliary results resolved; Budget requires both tree and screen-data loading completion; Accounts requires accounts resolved and not loading; Wealth requires its aggregate load to finish. These are effect-driven and guarded by per-component refs plus bundle-lifetime `markPerformanceOnce`.
- **Startup first-frame/interactive:** PASS by inspection. `startup.first-frame` is scheduled from `requestAnimationFrame`, while `startup.interactive` is emitted from the rendered interactive shell's `onLayout`; both have component refs and the diagnostic map independently enforces one-shot behavior. They are markers only and do not alter app behavior.
- **SQLite proxy platform boundary:** PASS. The proxy is created only when `Platform.OS === 'android'` and opt-in diagnostics are active. Non-Android and disabled paths retain the native object. `getDb` timing itself is cross-platform, which is acceptable instrumentation and not the Android proxy.
- **Dashboard metadata:** PARTIAL/FLAG. The prior false `count: 1` claim is removed, but `dashboardRepository` now emits only `{ result: 'array' | 'object' }`; dashboard objects still have no row counts or meaningful result metadata. This is not a production behavior regression, but remains misleading/low-value for the requested diagnostic query catalog and should be corrected or explicitly documented as shape-only.
- **Custom environment production safety:** PASS by inspection. The helper clears inherited Convex/perf variables, requires both HTTPS URLs, rejects known dev files/dev deployment markers, requires `CONVEX_DEPLOYMENT` to be `prod:*`, and enables diagnostics only with `--perf-baseline`. It does not auto-install. No APK was built by this review.
- **Diagnostic-only scope:** PASS by diff inspection. No schema, migration, package, native, test, navigation policy, mount policy, query result, or sync scheduling changes were found. Sync wrappers preserve the existing order/serialization; SQLite instrumentation is opt-in.
- **Documentation:** PARTIAL. The report now states readiness semantics and Android-only proxy accurately, but required API 29 and authenticated/matrix capture remain pending. The query catalog still lacks measured counts/timings.
- **One-commit boundary:** FAIL/UNVERIFIED. The complete task is still an uncommitted working tree with multiple application files, helper, diagnostics, and reports. The task requires one commit.

### Verification Results
- `git diff --check`: PASS.
- `bash -n scripts/local-apk-release.sh`: BLOCKED by command policy in this review environment; the script was inspected manually and its syntax is straightforward. (The requested shell check could not be independently recorded as executed.)
- `npm run test`: FAIL — 159 files passed; 2 failed; 1484 passed and 2 failed. Failures: `convex/tests/transactionTime.test.ts` and `domains/finance/screens/LoanDetailScreen.test.ts`. Both are listed in `docs/refactor-state.md` as pre-existing; no perf-00 regression is indicated, but the gate is not green.
- `npm run lint`, `npm run check-domains`, `npm run check-sync`, `npx tsc --noEmit`: blocked by environment command policy in this review; the performance report records check-domains/check-sync as prior passes and typecheck pre-existing errors, but those are not independent results here.
- Boundary inspection: no new `lib/ → convex/` or domain-internal cross-domain import violations found. `dashboardRepository`'s pre-existing `@/lib/convex/queries` type import is not introduced by this continuation diff.

### Exact blockers
1. Required Android 10/API 29 release baseline is still unavailable; only API 35 physical and API 37 emulator evidence is documented.
2. Required authenticated disposable-dataset Finance matrix remains incomplete: Accounts/Configuration, variants, offline/resume, restore, local write, and logout-isolation evidence are absent; opt-in internal records have not been captured.
3. The one-commit boundary is not satisfied; current changes remain uncommitted.
4. Dashboard diagnostic metadata remains shape-only and does not provide truthful row/count information for the dashboard flow; fix or explicitly narrow/document this before treating the catalog as a useful baseline.
5. Independent lint/check-domains/check-sync/typecheck and shell-syntax execution could not be completed in this environment (test and diff-check results above are independent where executed).

### Verdict
**flag-for-human**. The specific readiness, marker, Android proxy, env-safety, and diagnostic-only continuation fixes are substantially correct, but perf-00 remains blocked by the mandatory device/data gates, uncommitted one-commit rule, and incomplete dashboard diagnostic metadata. No APK was built.

### perf-00-baseline
- **Commit**: uncommitted working-tree changes (no commit present)
- **Behavior match**: partial; instrumentation is behavior-neutral by inspection, but task validation is incomplete
- **Scope creep**: none found
- **Rule violations**: mandatory API 29/authenticated matrix absent; one-commit boundary unsatisfied; dashboard metadata still insufficient
- **Boundary violations**: none found
- **Verdict**: flag-for-human

### perf-00-baseline — instrumented APK activation re-review (2026-08-28)

## Status
FAIL

## Summary
The helper accepts `--perf-baseline`, but the resulting Release APK emitted no internal `[perf-baseline]` records. Static inspection identifies the activation bug: `diagnostics.ts` tests `process.env?.EXPO_PUBLIC_RECUERDOS_PERF` using optional chaining. Expo public-environment inlining supports direct dot notation (`process.env.EXPO_PUBLIC_RECUERDOS_PERF`), not this optional-member form, so the value is not embedded in the bundled Release JS. Release React Native JS has no runtime `process.env` fallback, and no harness global was set. Consequently `active()` stayed false and every marker/timer returned without logging.

## Requirements Verification
- **Activation path:** FAIL. `--perf-baseline` sets the shell variable before Gradle/bundle execution, but the diagnostics activation expression is not a supported Expo inline form. No bundled-JS proof of `EXPO_PUBLIC_RECUERDOS_PERF=1` was produced, and zero records confirms activation did not occur.
- **Why no records:** `active()` requires the harness global or the optional-chained env lookup. The APK had neither; `recordPerformanceEvent`, `markPerformanceOnce`, and both measure functions therefore short-circuited.
- **Readiness markers:** PASS by source inspection. Finance markers are gated on usable/completed hook state and one-shot refs; they were not observable because activation was off.
- **Scope:** PASS. Changes are diagnostic boundaries plus the helper/report; no schema, package, native, test, navigation, query-result, or sync-policy changes were found. The working tree remains uncommitted, so the one-commit rule is unsatisfied/unverifiable.
- **Report facts:** PASS with qualification. The report accurately records the instrumented build/install, route sequence, and external counters: cold 1273 ms; warm relaunch delivered to the running activity, 0 ms; 917 frames/460 janky (50.16%), p50/p90/p95/p99 48/61/65/89 ms; PSS 573,763 KiB, RSS 690,552 KiB, swap PSS 262 KiB. These are correctly labeled external, not internal or per-route measurements.
- **Coverage:** incomplete: no API 29 run, full variant matrix, restore/logout/offline/write evidence, or internal records.

## Code Quality Findings
- **Blocker:** use an Expo-inlinable direct member access (or another verified bundle-time mechanism), rebuild, inspect the bundled Release JS, and require a smoke run to emit at least one `[perf-baseline]` record before collecting baseline data.
- Smallest corrective task: **perf-00-fix-diagnostics-activation** — change only the diagnostics activation expression and add/perform bundle smoke verification; do not modify application behavior or broaden instrumentation.
- `npm run test`: FAIL — 159 files passed; 2 failed; 1484 passed and 2 failed. Failures are `convex/tests/transactionTime.test.ts` and `domains/finance/screens/LoanDetailScreen.test.ts`; both are listed as pre-existing in `docs/refactor-state.md`, so no perf-specific regression is indicated, but the gate is non-green.
- `git diff --check`: PASS. `bash -n scripts/local-apk-release.sh`: PASS. Other required checks were not rerun in this window; prior report entries are not independent results for this review.

## Boundary Violations
None found. No new `lib/ → convex/` or domain-internal cross-domain imports.

## Verdict
**FAIL / flag-for-human.** Internal instrumentation did not activate, so perf-00 cannot support its diagnostic baseline. Do not rely on route/frame/memory observations as instrumented measurements. Perform only the activation correction, prove `EXPO_PUBLIC_RECUERDOS_PERF=1` is present in bundled Release JS, then repeat capture.

### perf-00-baseline
- **Commit**: uncommitted working-tree changes (no commit present)
- **Behavior match**: partial; app behavior appears unchanged, but requested opt-in diagnostics are broken
- **Scope creep**: none found
- **Rule violations**: instrumentation activation failed; one-commit boundary unsatisfied; required device/matrix coverage incomplete
- **Boundary violations**: none found
- **Verdict**: flag-for-human
