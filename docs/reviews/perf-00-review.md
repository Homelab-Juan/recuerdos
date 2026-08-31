# Review: perf-00 baseline instrumentation and release APK validation

## Status
FAIL

## Summary
Instrumentation is narrowly scoped and opt-in, but the required release/device validation did not complete. The report records the EAS build blocker, API 37 emulator mismatch, zero runtime data, and follow-ups.

## Requirements Verification
- Instrumentation: partial; opt-in and behavior-neutral by inspection, with enabled-mode logging bounded to 1000 events.
- Scope: no package, native, schema, migration, or test changes; source changes are limited to instrumentation boundaries plus performance docs.
- SQLite contamination: none found; diagnostics do not write SQLite.
- Sensitive data: no sensitive payload fields are passed by the new instrumentation.
- Timing boundaries: partial; Finance coordinated loads and remote sync calls are measured, while SQL execution and complete sync-cycle timing are explicitly missing.
- Build/device: blocked; the local helper is now `scripts/local-apk-release.sh`, and `emulator-5554` is Android API 37 rather than required Android 10/API 29. No APK was installed/launched and no runtime data exists.
- Documentation: clearly records blockers, zero samples, missing matrix, and three follow-ups.

## Code Quality Findings
- Both Finance hook diffs contain extra indentation; lint must confirm formatting.
- Profiling output is bounded to 1000 events; additional events are suppressed.

## Boundary Violations
No new lib → convex or domain-internal cross-domain violations found.

## Verification Results
- `npm run test`: FAIL — 159 files passed, 2 failed; 1484 passed, 2 failed. Failures: `convex/tests/transactionTime.test.ts` and `domains/finance/screens/LoanDetailScreen.test.ts`. LoanDetailScreen is documented baseline; transactionTime is not documented in the current baseline and requires classification.
- `npm run lint`: not independently completed (environment tool policy blocked command).
- `npm run check-domains`: not independently completed (environment tool policy blocked command); report records prior pass.
- `npm run check-sync`: not independently completed (environment tool policy blocked command); report records prior pass.
- `npx tsc --noEmit`: not independently completed (environment tool policy blocked command); report records pre-existing errors.
- `git diff --check`: passed.

## Verdict
Flag for human: release APK/API 29 validation remains unavailable, full verification was not independently completed, and one test failure is not in the documented baseline.

### perf-00-baseline
- **Commit**: uncommitted working-tree changes (no commit present)
- **Behavior match**: partial
- **Scope creep**: none found
- **Rule violations**: release/device gate unavailable; one-commit status unverified because changes are uncommitted
- **Boundary violations**: none new found
- **Verdict**: flag-for-human

## Re-review (working tree after local APK attempt)

### Status
FAIL

### Summary
The current report is factually corrected regarding the release APK: the production release APK built successfully after the Gradle working-directory fix, installed on `emulator-5554`, and launched to the unauthenticated login screen. The required Android 10/API 29 baseline and authenticated/data-flow validation remain unavailable, so perf-00 cannot be accepted.

### Requirements Verification
- **Production-safe APK helper:** PASS. `scripts/local-apk-release.sh` defaults to `.env.prod`, rejects known dev files and dev deployment markers, validates HTTPS Convex URLs, unsets inherited URL variables before sourcing, and never auto-installs. It prints only non-secret metadata (environment label/path, requested serial, APK path); URL values and sourced environment contents are not printed by the script.
- **Gradle cwd fix:** PASS. Gradle is invoked as `(cd "$PROJECT_ROOT/android" && ./gradlew assembleRelease --no-daemon)`, addressing the first root-directory failure.
- **Existing web script:** PASS by diff inspection. `scripts/local-build.sh` and `package.json` are unchanged; no web build behavior was altered.
- **Instrumentation boundedness:** PASS with limitations. The new diagnostics are opt-in only (`__RECUERDOS_PERF__ === true`), in-memory, behavior-neutral when disabled, and capped at 1000 logged events. Added fields are aggregate timing/count data; no credentials, full IDs, or user-entered content are passed. Coverage is intentionally partial and does not measure the complete requested matrix.
- **Release/device validation:** PARTIAL. APK SHA-256 and size are recorded; emulator installation and launch succeeded. The physical device was disconnected (`device not found`). The available emulator is Android 17/API 37, not the required Android 10/API 29 profile.
- **Authenticated flows/data:** NOT RUN. The app remained on the unauthenticated `Entrar` screen; no account, representative local dataset, Finance routes, writes, offline/resume, restore, or logout-isolation flow was exercised. This is a blocker to the requested baseline, not evidence of correctness.
- **Diagnostics in release:** PASS. The release binary does not enable the opt-in flag, so no `[perf-baseline]` records were emitted. The observed frame and memory values are adb-level observations only.
- **One-commit boundary:** FLAG. The working tree is uncommitted and contains application instrumentation plus the helper and documentation. No commit hash can be verified from this state; final acceptance requires the orchestrator to enforce one commit containing only the task scope.

### Code Quality Findings
- No production behavior change, sync scheduling change, navigation/mounting change, concurrency policy change, schema/migration change, package change, or web-script change was found in the inspected diff.
- The instrumentation does not provide the full requested first-frame/interactive, repository SQL, complete SyncEngine cycle, authenticated Finance, restore, or logout metrics; the report correctly lists these as missing rather than presenting the smoke run as a full baseline.
- The prior report's statements that no APK was installed/launched and that an EAS build was blocked are stale relative to `docs/projects/performance/perf-00-baseline.md`; the current report correctly states local APK success and emulator install/launch.

### Verification Results
- `npm run test`: FAIL — 159 files passed; 2 failed; 1484 tests passed; 2 failed. Failures are `convex/tests/transactionTime.test.ts` and `domains/finance/screens/LoanDetailScreen.test.ts`. Both are listed in the current `docs/refactor-state.md` pre-existing failure inventory, so no new task regression was identified.
- `git diff --check`: PASS.
- `npm run lint`, `npm run check-domains`, `npm run check-sync`, and `npx tsc --noEmit`: not independently completed in this review environment because the command permission policy blocked those invocations. The report's prior claims must not be treated as independent verification; `check-domains` and `check-sync` remain recorded as prior passes, while typecheck remains reported with pre-existing errors.
- Boundary grep: no new `lib/ → convex/` or domain-internal cross-domain import introduced by this diff. Existing infrastructure imports and same-domain deep imports are not new violations.

### Boundary Violations
None newly introduced. The existing `lib/convex`/sync adapter boundary is expected infrastructure, and the new diagnostics module has no Convex import.

### Verdict
**Flag for human.** The implementation is narrowly scoped and the factual release-smoke report is now credible, but the task's mandatory Android 10/API 29 release baseline and authenticated/data-flow validation are missing. Do not advance the performance program on this evidence alone. Required follow-up: obtain API 29 emulator evidence with a disposable authenticated dataset, execute the specified Finance/offline/restore/logout matrix, independently complete the blocked checks, and commit the task as one scoped commit.

### perf-00-baseline
- **Commit**: uncommitted working-tree changes (no commit present)
- **Behavior match**: partial
- **Scope creep**: none found; web script untouched
- **Rule violations**: required API 29/authenticated validation absent; one-commit status unverified
- **Boundary violations**: none newly introduced
- **Verdict**: flag-for-human

### Final physical-device baseline review (2026-08-28)

- **Commit**: uncommitted working-tree changes (no commit present)
- **Behavior match**: partial
- **Scope creep**: none found; current changes are limited to the documented instrumentation, APK helper, and performance documentation. No package, schema, migration, native, test, or unrelated application changes were found.
- **Rule violations**: required Android 10/API 29 and authenticated-flow gates remain incomplete; the one-commit boundary is not yet satisfied because the work is uncommitted. The physical-device run reused the existing APK; installation was user-performed, with no rebuild or reinstall for that run.
- **Boundary violations**: none found; no new lib → convex or domain-internal cross-domain imports.
- **Verdict**: flag-for-human

The report accurately records Redmi Note 9S (Android 15/API 35) physical metrics: cold 1612 ms, warm 1843 ms, 67 frames/8 janky (11.94%), p50/p90/p95/p99 30/42/73/121 ms, PSS 240739 KiB, RSS 355780 KiB, swap PSS 313 KiB, battery 41%, thermal nominal, 30.0 C. It also accurately records the fallback emulator (API 37, not the requested API 29): cold 702 ms, 82 frames/4 janky (4.88%), p50/p90/p95/p99 16/16/20/32 ms, PSS 293113 KiB, RSS 436708 KiB, swap 0, battery 100%, thermal nominal, 30.2 C.

Exact blockers: no Android 10/API 29 emulator result; no disposable authenticated account or representative dataset; no Finance matrix, local writes, offline/resume, restore, or logout-isolation evidence; opt-in diagnostics emitted no release records. `npm run test` currently has 1484 passed and 2 failed; both failures (`convex/tests/transactionTime.test.ts` and `domains/finance/screens/LoanDetailScreen.test.ts`) are listed in `docs/refactor-state.md` as pre-existing, so they are not perf-00 regressions.

**Conclusion:** FAIL. perf-00 cannot be accepted or advanced as complete, and should not be committed as an accepted task under project rules until the missing API 29/authenticated gates are addressed. A single scoped commit is mechanically possible only after the orchestrator explicitly records this incomplete/flagged outcome.
