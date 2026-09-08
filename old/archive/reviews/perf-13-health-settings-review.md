# Review: perf-13-health-settings-instant-toggle

Verdict: PASS_WITH_COMMENTS

Safe-to-stage files:

- `domains/health/hooks/useHealthSettings.ts`
- `domains/health/hooks/useHealthSettings.test.ts`

## Findings

- `toggleMeasureField` computes the next selection from the ref, updates the ref before scheduling React state, and records the optimistic selection. The save path reads the same ref, so a toggle and save in one event persists the new value.
- Repeated toggles use the latest ref value, preserving rapid changes.
- Setup snapshot reconciliation keeps the optimistic selection when an invalidated SQLite snapshot still contains the previous set, and accepts the snapshot once it reflects the pending set. This prevents a refresh from reverting the chip UI.
- Medication handling remains unchanged in the public API and save behavior. The hook still owns repository reads/writes and exposes the existing return shape.
- No finance files are part of this task diff. Existing unrelated finance changes remain unstaged.

## Validation

- Health test suite: 12 tests passed across 4 files.
- Health Settings plus shared stale-wrapper tests: 13 tests passed.
- Targeted ESLint: one existing `react-hooks/set-state-in-effect` error remains in the pre-existing setup synchronization effect at `useHealthSettings.ts:152`; no new lint error was introduced by the toggle changes.
- Domain boundaries: passed.
- Sync validation: passed.
- `git diff --check`: passed.

## Comments

The test additions are source-contract/unit coverage rather than mounted hook integration tests, so native render timing is not directly measured. The implementation itself is safe to stage for the stated acceptance criteria. The existing lint error should be addressed separately if the task requires a clean full-file lint result.
