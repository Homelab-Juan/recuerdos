status: done
complexity: high
needsDesign: no
summary: |
  Persistence, migration, repository, and sync changes for sinking funds and
  monthly funding records are present and covered by focused source-contract
  tests. Review 4 passed with comments; runtime-harness gaps remain for later
  follow-up when a database/auth harness is available.

## Ownership
- `lib/db/schema/finance.ts`
- `lib/db/migrations/index.ts`
- `lib/types/finance.ts`
- `lib/repositories/finance/sinkingFundRepository.ts`
- `lib/repositories/index.ts`
- `lib/sync/tableMap.ts`
- `convex/schema.ts`
- `convex/sync/getChangesSince.ts`
- `convex/sync/applyChanges.ts`
- `convex/sync/strategies.ts`
- `lib/repositories/finance/sinkingFundRepository.test.ts`
- `lib/sync/sinkingFundSync.test.ts`

## Validation
- Focused persistence and sync tests.
- `npx convex codegen`.
- `npx tsc --noEmit` (separate documented baseline diagnostics).
- `npm run lint`.
- `npm run check-sync`.
- `git diff --check` and ownership-only diff verification.

## Risks
- Focused tests are source-contract smoke tests because no runtime SQLite/Convex harness is available.
- Typecheck retains documented baseline failures outside this implementation.
- Convex codegen may interact with the configured deployment; no production command is authorized.
