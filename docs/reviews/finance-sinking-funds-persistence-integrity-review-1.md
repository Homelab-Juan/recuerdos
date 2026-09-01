verdict: FAIL
major: 4
minor: 2
attempt: 1

## Scope and evidence
Reviewed only persistence and sync ownership against base `ff44fcc2d7253fdafadf911192c325ef51250769`. The annual-provisions/UI/math changes present in the worktree were not evaluated except where they affect persistence contracts. The planned files `lib/repositories/finance/sinkingFundRepository.test.ts` and `lib/sync/sinkingFundSync.test.ts` are absent.

## Top findings
1. Major: Pull sync is wired to a non-existent Convex index. `convex/sync/getChangesSince.ts` calls `by_userId_updatedAt` for both new tables, while `convex/schema.ts` declares `by_user_updatedAt`. Any pull for these tables will fail instead of returning changes. Align the declared and queried index name and add a regression test.
2. Major: The local repository does not reliably validate or resolve local foreign keys. `requireReferences` only searches `convexId`, so valid unsynced local accounts/categories with null `convexId` are rejected; conversely, `setFunding` resolves a fund ID but `getById` only checks `convexId`. This breaks SQLite-first creation before sync and reference validation for local-first data.
3. Major: Sync apply does not enforce complete ownership/reference integrity. The sinking-fund insert checks only the account, not an optional category; update patches the complete client payload (including `userId` and foreign keys) without remapping or validating either reference. Funding update likewise can patch `userId`/parent fields without validating the parent. A client payload can therefore corrupt ownership or create dangling/cross-user references.
4. Major: The migration is not proven compatible with existing data and its supporting indexes do not agree with the Convex/local naming contract. `m0016` is injected by hand into the generated migration config, and creates `sinking_funds_by_user_updatedAt` / `sinking_funding_by_user_updatedAt` while Convex pull expects another name; there is no migration test in the claimed focused test paths. The unique funding index is present, but acceptance requires migration/index integrity to be demonstrated without breaking the existing journal.

## Minor findings
1. Minor: `update` constructs a result from `old` plus partial `values`; TypeScript reports a sinking-fund-specific error because `id` is optional in the inferred merged object. This is a real task regression, not part of the documented baseline.
2. Minor: No owned repository or sync tests exist, so CRUD missing-record behavior, duplicate handling, migration uniqueness, serialization, and pull/push mappings are unverified; the only focused run exercised two math tests outside this task’s persistence scope.

## Validation summary
- Focused Vitest command: passed 1 file / 2 tests; the two requested persistence test files were not found.
- `npx convex codegen`: passed (generated bindings; command also contacted the configured deployment).
- `npx tsc --noEmit`: failed; one sinking-fund-specific error at `lib/repositories/finance/sinkingFundRepository.ts:49`, plus documented baseline errors elsewhere.
- `npm run lint`: passed.
- `npm run check-sync`: passed, but this script checks `_creationTime` strategy usage and does not catch the runtime index-name mismatch above.
- `git diff --check`: passed.
- Diff/working tree includes many unrelated dirty and untracked files; they were preserved and not modified.
