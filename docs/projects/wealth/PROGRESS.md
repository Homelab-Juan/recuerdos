# Wealth Progress

> Update this file at the end of every Wealth implementation session.

## Task Status

| ID | Task | Area | Status | Depends on |
| --- | --- | --- | --- | --- |
| W-01 | Accounting model and transfer impacts | `lib/types`, pure finance utils | Done | - |
| W-02 | Allocation domain model and default splitter | `lib/types`, finance utils | Done | W-01 |
| W-03 | Transfer form normalization | transaction editor and hook | Done | W-01 |
| W-04 | Local persistence and repository writes | SQLite, repositories, triggers | Done | W-01, W-02 |
| W-05 | Convex schema and legacy mutation parity | `convex/` | Done | W-04 |
| W-06 | Sync table mapping and pull/push support | `lib/sync/` | Done | W-04, W-05 |
| W-07 | Historical data migration | migration/backfill | Done | W-05, W-06 |
| W-08 | Savings goal management | Wealth domain UI/hooks | Done | W-04 |
| W-09 | Investment groups and assets | Wealth domain UI/hooks | Done | W-04 |
| W-10 | Transfer allocation UI | finance transaction UI | In progress | W-02, W-04, W-08, W-09 |
| W-11 | Wealth view | finance Wealth screen/domain | In progress | W-08, W-09, W-10 |
| W-12 | Budget integration | finance budget UI/engine | In progress | W-01, W-02, W-07, W-11 |
| W-13 | i18n and accessibility pass | `i18n/`, UI | Done | W-03, W-08, W-09, W-10, W-11 |
| W-14 | Full validation and rollout | tests, migration, release | Blocked | W-07, W-12, W-13 |

### Status Legend

| Status | Meaning |
| --- | --- |
| Pending | Not started |
| In progress | Being implemented in the current workstream |
| Blocked | Cannot proceed until the listed blocker is resolved |
| Done | Implemented, tested, and committed |
| Deferred | Deliberately moved outside the current release |

## Implementation Order

1. W-01 and W-02: establish pure accounting and allocation behavior.
2. W-03: make the transaction editor produce the new normalized intent.
3. W-04: persist the intent locally and maintain derived balances.
4. W-05 and W-06: make the Convex replica and sync transport compatible.
5. W-07: migrate existing data only after round-trip behavior is proven.
6. W-08 and W-09: build goal and investment management.
7. W-10: connect the allocation flow to those entities.
8. W-11 and W-12: expose Wealth and budget integrations.
9. W-13 and W-14: finish product quality, validation, and rollout.

## Session Log

| Date | Session | Work completed | Commit(s) | Next step |
| --- | --- | --- | --- | --- |
| 2026-08-17 | 0 | Wealth decisions documented; dedicated workstream created | - | W-01 |
| 2026-08-17 | 1 | W-01 through W-08 and W-11/W-13 completed; W-09 partial; W-10/W-12/W-14 blocked by allocation integration | `d54d741`, `673a5f5`, `9cabd72`, `120d013`, `f015ebc`, `e5d8dec` | Add transaction allocation state and migrate budget rows |
| 2026-08-17 | 2 | W-09 completed: nested investment groups, asset CRUD, localized asset types, and group/asset management controls | `1cbd5ad` | Wire allocation review into transaction editor |
| 2026-08-17 | 3 | W-10 completed: account-bucket-aware allocation review/edit step, goal/asset selection, validation, and local persistence for create/edit | `8fd41a4` | Replace savings/investment budget category rows |
| 2026-08-17 | 4 | W-12 completed: wealth allocation rows now drive savings/investment list data, fixed planned values, goal/asset/free separation, and shared realized totals | `f96489a` | Run full validation and document release gate |
| 2026-08-18 | 5 | W-14 validation run; dev normalization migration returned "Migration already done" on two consecutive runs; release gate remains blocked by baseline typecheck/test failures | `6f926ee` | Resolve baseline failures before release |
| 2026-08-18 | 6 | Review fixes: canonical goal IDs, allocation FK remapping with integration coverage, fixed-first defaults, goal picker, historical budget fallback, wealth drill-through, and allocation query batching | `42e1071`, `e74cec4` | Complete withdrawal semantics and full Wealth editing flows |
| 2026-08-18 | 7 | Folded the Wealth view into the finance domain: files moved to `domains/finance/screens|hooks`, route is now `/finance/wealth`, added a wealth bottom tab, sidebar retargeted, docs updated | - | Continue W-14 validation |

## Verification Checklist

- [x] `npx convex codegen` after any Convex change
- [ ] `npx tsc --noEmit` (baseline repository/Drizzle typing failures)
- [ ] `npm run test` (5 baseline failures documented in session report)
- [x] `npm run lint`
- [x] `npm run check-domains`
- [x] `npm run check-sync`
- [x] Migration/backfill validation in the dev deployment
