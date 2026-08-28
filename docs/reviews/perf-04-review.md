# Review: perf-04 session cache cleanup

## Status
PASS_WITH_COMMENTS

## Summary
The implementation matches the requested logout cache cleanup. Focused tests pass; the full suite has three known/unrelated failures. No SQLite or SyncEngine files were changed.

## Requirements Verification
- `queryRuntime.clearAll()` increments each existing entry generation, clears queued refresh intent and listeners, drops loader/in-flight references, then removes entries.
- Late promises from the old entry cannot publish, restart refreshes, or affect a replacement same-key entry because generation checks remain tied to the discarded entry object.
- `useSignOut` invokes `queryRuntime.clearAll()` in the existing `finally` block, so cleanup runs on sign-out success and rejection without adding a catch or changing the raw sign-out flow.
- Scope is exact for implementation: `lib/queryRuntime.ts`, `lib/queryRuntime.test.ts`, and `lib/auth/useSignOut.ts`; the added contract test is in `lib/auth/useSignOut.test.ts`. No SQLite, SyncEngine, auth semantics, or unrelated cache changes.
- Focused tests: PASS — 2 files, 7 tests.
- Full `npm run test`: 1493 passed, 3 failed (pre-existing/unrelated: finance loans, transactionTime, LoanDetailScreen).
- `git diff --check`: PASS.

## Code Quality Findings
- No blocking findings.
- The useSignOut test is source-contract based rather than executing both success and rejection paths; runtime behavior is nevertheless consistent with the existing `try/finally` implementation.

## Boundary Violations
- No new boundary violations were introduced by this task.
- Repository-wide search still finds pre-existing direct Convex imports in `lib/sync/*`, `lib/auth/useAuthState.ts`, `lib/convex/*`, and three finance form files under `domains/finance`; these are outside this task scope and unchanged.

## Verdict
- Overall assessment: accept with comments.
- Required changes: none.
- Recommended changes: add an executable mocked-hook test for sign-out success/rejection if stronger regression coverage is desired.

### perf-04-session-cache-cleanup
- **Commit**: working tree (base HEAD `4e200f3`; task explicitly says no commit is part of this task)
- **Behavior match**: yes
- **Scope creep**: none
- **Rule violations**: none
- **Boundary violations**: none introduced; pre-existing repository-wide matches noted above
- **Verdict**: accept
