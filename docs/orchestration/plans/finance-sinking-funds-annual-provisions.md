status: done
complexity: high
needsDesign: yes
summary: Add a SQLite-first annual/semi-annual sinking-fund model with CRUD, deterministic quota/timeline/coverage calculations, monthly funding progress, and Wealth integration.
summary: Reuse existing account/category visibility, repository write-queue, sync ID remapping, WealthScreen, Sheet, PickerSheet, DatePickerField, theme, and i18n patterns.
summary: Resolve ledger-versus-reservation, due-date/cadence, rollover, multi-account, coverage-threshold, and partial-month behavior in DESIGN before BUILD.
summary: Keep pure calculations independent of UI, SQLite, Convex, and network state.
summary: Extend sync consistently on both local and Convex sides; do not introduce a second persistence path.

## Ownership
lib/db/schema/finance.ts
lib/db/migrations.ts
lib/types/branded.ts
lib/types/finance.ts
lib/repositories/finance/sinkingFundRepository.ts
lib/repositories/finance/sinkingFundRepository.test.ts
lib/repositories/index.ts
lib/finance/sinkingFundMath.ts
lib/finance/sinkingFundMath.test.ts
domains/finance/hooks/useSinkingFunds.ts
domains/finance/hooks/useSinkingFunds.test.ts
domains/finance/hooks/index.ts
domains/finance/screens/WealthScreen.tsx
domains/finance/components/wealth/SinkingFundTimeline.tsx
domains/finance/components/wealth/SinkingFundTracker.tsx
domains/finance/components/wealth/SinkingFundFormSheet.tsx
domains/finance/components/index.ts
i18n/es.ts
i18n/en.ts
convex/schema.ts
convex/sync/strategies.ts
convex/sync/tableMap.ts
convex/sync/applyChanges.ts
convex/sync/getChangesSince.ts
convex/tests/sync.sinkingFunds.test.ts

## Implementation
1. During DESIGN, settle ledger versus virtual reservation, account cardinality, cadence representation, date semantics, rollover, and coverage thresholds.
2. Add the local and Convex sinking-fund schemas, indexes, sync maps, strategies, pull/apply handling, FK remapping, and deletion behavior.
3. Add branded types and a SQLite-first repository with scoped reads, CRUD/archive/delete, validation, duplicate prevention, and funding progress mutations.
4. Add pure quota, timeline, funding, reserve, and coverage calculations with deterministic zero, invalid, current, past-due, cadence, and boundary behavior.
5. Add the local snapshot/mutation hook and integrate timeline, tracker, form sheet, localized strings, theme, keyboard safety, and accessibility into WealthScreen.
6. Add focused math, repository, sync, hook, and UI-source tests covering the acceptance criteria.

## Validation
Reviewer runs the repository-standard focused checks from `architecture/validation.md`, including typecheck, lint, `npx vitest run lib/finance/sinkingFundMath.test.ts lib/repositories/finance/sinkingFundRepository.test.ts domains/finance/hooks/useSinkingFunds.test.ts convex/tests/sync.sinkingFunds.test.ts`, relevant Wealth/emergency-fund tests, and `npx convex codegen` after Convex changes. Also verify repository/import boundaries, both locale files, local-first rendering, quota/timeline/funding edge cases, theme, accessibility, archive/delete confirmation, and no double-counting.

## Risks
- Ledgered contributions versus virtual reservations can alter transaction balances and must be resolved before schema and repository APIs are finalized.
- Dynamic quota behavior for past-due and missed provisions can produce materially different user obligations.
- Semi-annual cadence and rollover rules can cause duplicate or missing timeline entries if the canonical date model is unclear.
- Sinking-fund reservations must be separated from existing goal and emergency-fund reservations to prevent coverage double-counting.
- Sync additions must be complete across schema, local tables, table maps, push handling, pull handling, and FK remapping.
- WealthScreen complexity makes accidental regressions in existing goals, emergency funds, and investment flows likely.
- Shared accounts and category visibility may require explicit ownership rules rather than blindly reusing personal-only queries.
