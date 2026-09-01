# finance-sinking-funds-persistence-integrity — persistence and sync integrity

workstream: wealth
complexity: high
design: done
build: done
review: PASS_WITH_COMMENTS
verification: done
auto-continue: no

Status: completed
Implementation commit: `0aac2fb9`
Review: PASS_WITH_COMMENTS (0 major, 2 minor)
Verification: complete; focused tests, Convex codegen, lint, sync checks, and diff checks passed; typecheck retained documented baseline diagnostics only.
Owner: Planner → Designer (if required) → Builder → independent Reviewer
Dependencies: existing uncommitted annual-provisions baseline; local-first
finance schema, migrations, repositories, and Convex sync conventions.

## Goal

Make sinking-fund and monthly-funding data durable, duplicate-safe, and
compatible with local-first SQLite and cloud sync, without changing UI or
calculation behavior beyond the persistence interfaces needed by later tasks.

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

## Acceptance criteria

- Sinking funds and monthly funding records have complete typed local and
  synced representations, including ownership, active/archive state, account,
  category, schedule, and timestamps consistent with existing patterns.
- Migration creates required supporting indexes and enforces unique
  `(user_id, sinking_fund_id, month_key)` records without breaking existing
  data or unrelated migrations.
- Repository CRUD and monthly funding operations are SQLite-first, validate
  references and amounts, distinguish missing records, and prevent duplicate
  fund/month rows deterministically.
- Convex schema/index names and pull/push table mappings agree, including the
  index used by `getChangesSince.ts`; generated sync paths remain compatible.
- Focused tests cover CRUD, archive/delete behavior, duplicate prevention,
  migration/index integrity, serialization, and sync pull/push mapping.

## Validation

- Run repository-focused tests and sync/source-contract tests.
- Run `npx convex codegen`, `npx tsc --noEmit`, `npm run lint`, and
  `npm run check-sync` (record documented baseline failures separately).
- Run `git diff --check` and verify the diff contains only Ownership files.

This task is exactly one commit and requires independent review before the
math/timeline task begins. Builder never stages or commits.
