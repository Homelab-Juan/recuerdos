# Plan: finance-sinking-funds-cleanup

complexity: high
needsDesign: no

## Intent

Retire the abandoned sinking-funds implementation without disturbing unrelated
Finance work. Restore application files to the exact parents of the two feature
commits where the feature is wholly additive, and reverse only the sinking-fund
hunks in shared files. Preserve all unrelated current worktree edits.

## Historical basis

- `d4b4332a` is the UI/math implementation; compare it with `d4b4332a^`.
- `0aac2fb9` is the persistence/sync implementation; compare it with
  `0aac2fb9^`.
- When both commits touched a shared file, remove only their sinking-fund
  additions and retain unrelated content from the current tree.

## Cleanup actions

1. Remove sinking-fund-only application files and revert their additive exports,
   schema, sync, migration, types, localization, and Wealth integration.
2. Retain task and review files as historical records, but mark every listed
   sinking-fund task abandoned and point each to the replacement investigation.
3. Create the replacement task as investigation-only: it authorizes inventory,
   user-facing requirements, and architecture analysis, not implementation.
4. Record the cleanup in the task index, review index, and refactor ledger.

## Ownership

Coordination finalization owns only these records:

- `docs/orchestration/plans/finance-sinking-funds-cleanup.md`
- `docs/tasks/finance-sinking-funds-replacement-investigation.md`
- `docs/tasks/INDEX.md`
- `docs/reviews/INDEX.md`
- `docs/reviews/finance-sinking-funds-cleanup-review-3.md`
- `docs/refactor-state.md`
- `docs/orchestration/state.json`

The application paths retired by the cleanup are historical scope, not
ownership for this coordination finalization. No application file may be
edited here.

## Historical cleanup file set

The cleanup reverses `d4b4332a` and `0aac2fb9` only for these application
paths: `convex/schema.ts`, `convex/sync/applyChanges.ts`,
`convex/sync/getChangesSince.ts`, `convex/sync/strategies.ts`,
`lib/db/migrations/index.ts`, `lib/db/schema/finance.ts`,
`lib/repositories/finance/sinkingFundRepository.ts`,
`lib/repositories/finance/sinkingFundRepository.test.ts`,
`lib/repositories/index.ts`, `lib/sync/tableMap.ts`,
`lib/sync/sinkingFundSync.test.ts`, `lib/types/branded.ts`,
`lib/types/finance.ts`, `lib/finance/sinkingFundMath.ts`,
`lib/finance/sinkingFundMath.test.ts`,
`domains/finance/hooks/useSinkingFunds.ts`,
`domains/finance/hooks/useSinkingFunds.test.ts`,
`domains/finance/hooks/index.ts`, `domains/finance/screens/WealthScreen.tsx`,
`domains/finance/components/wealth/SinkingFundFormSheet.tsx`,
`domains/finance/components/wealth/SinkingFundTimeline.tsx`,
`domains/finance/components/wealth/SinkingFundTracker.tsx`,
`domains/finance/components/index.ts`, `i18n/en.ts`, `i18n/es.ts`,
`convex/tests/finance.sinkingFundsRuntime.test.ts`,
`convex/tests/sync.sinkingFundsRuntime.test.ts`, and
`lib/db/sqliteRuntime.test.ts`. Historical task, design, ADR, plan, and
review documents remain retained and are not reverted.

## Validation

- Compare every application change against both historical parent diffs.
- Confirm no sinking-fund identifiers remain in application files outside the
  explicitly preserved historical docs.
- Run `git diff --check` and verify unrelated dirty files are unchanged.
- Do not stage, commit, deploy, or run production Convex commands.
