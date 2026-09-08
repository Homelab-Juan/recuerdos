verdict: FAIL
major: 1
minor: 1
attempt: 1

# Review: finance-sinking-funds-cleanup

## Scope findings

- The application cleanup is substantially within the plan: sinking-fund-only UI, hook, repository, math, tests, types, schema declarations, sync mappings/handlers, localization keys, and Wealth integration are removed.
- Historical comparison against `d4b4332a^` and `0aac2fb9^` shows the removed application hunks correspond to the sinking-fund additions; the unrelated `getChangesSince` indentation/branch normalization is retained rather than reintroducing sinking-fund behavior.
- No sinking-fund identifiers remain in tracked application TypeScript/TSX files outside the retained historical documentation, as checked with a repository search.
- The documentation state redirects the listed abandoned tasks to `finance-sinking-funds-replacement-investigation`; that replacement contract is correctly investigation-only and does not authorize implementation.
- The worktree includes unrelated changes relative to the requested base (including orchestration files and other finance/workout changes); these were not assessed as cleanup ownership and were preserved. The review artifact is the only file written by this review.

## Findings

### Major

1. The full repository suite has a cleanup-related failure in `lib/db/migrations/runtime.test.ts`: it accesses `migrationConfig.migrations.m0016` and fails before assertions because the cleanup removes `m0016` from the migration registry (`no such table: finance_sinking_fund_funding`). The test is ignored/untracked in this worktree and is not in the plan Ownership list, so it must not be modified opportunistically; nevertheless, the current repository cannot pass the required full-suite validation after this cleanup. The task needs an explicitly authorized resolution (for example, reconciling/removing that historical runtime test in its owning task, or documenting it as an accepted preserved-baseline failure).

### Minor

1. `git diff --check` passes, but the cleanup changes `lib/db/migrations/index.ts` by deleting the historical migration entry without an explicit compatibility note for installations that already applied `0016`. The resulting schema intentionally matches the historical parent, but the retained task/review record should state whether existing on-device sinking-fund tables are deliberately orphaned/ignored or require a future cleanup migration.

## Historical parent comparison

- `d4b4332a` is the UI/math feature commit; comparison with `d4b4332a^` confirms the deleted feature files and Wealth/localization integration are additive sinking-fund content.
- `0aac2fb9` is the persistence/sync feature commit; comparison with `0aac2fb9^` confirms the deleted Convex tables/handlers, local schema/repository, migration registration, table map, and sync tests are its sinking-fund additions.
- No evidence was found that unrelated current application edits were overwritten by the cleanup diff.

## Validation results

- `npm test`: FAIL — 10 files failed, 18 tests failed, 172 passed files / 1568 passed tests. The canonical baseline lists the broad source-contract failures as pre-existing; the additional migration runtime failure above is directly incompatible with the removed `m0016` registry entry.
- `npx tsc --noEmit`: FAIL — existing repository-wide diagnostics plus a cleanup-relevant error in `lib/db/migrations/runtime.test.ts` (`m0016` does not exist).
- `npm run lint`: PASS — Expo lint and domain-boundary checks completed successfully.
- `npm run check-sync`: PASS — no tables with `_creationTime` time fields.
- `git diff --check`: PASS.
- No Convex production command, staging, or commit was performed.
