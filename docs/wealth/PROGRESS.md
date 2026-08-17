# Wealth Progress

> Update this file at the end of every Wealth implementation session.

## Task Status

| ID | Task | Area | Status | Depends on |
| --- | --- | --- | --- | --- |
| W-01 | Accounting model and transfer impacts | `lib/types`, pure finance utils | In progress | - |
| W-02 | Allocation domain model and default splitter | `lib/types`, finance utils | Pending | W-01 |
| W-03 | Transfer form normalization | transaction editor and hook | In progress | W-01 |
| W-04 | Local persistence and repository writes | SQLite, repositories, triggers | Pending | W-01, W-02 |
| W-05 | Convex schema and legacy mutation parity | `convex/` | Pending | W-04 |
| W-06 | Sync table mapping and pull/push support | `lib/sync/` | Pending | W-04, W-05 |
| W-07 | Historical data migration | migration/backfill | Pending | W-05, W-06 |
| W-08 | Savings goal management | Wealth domain UI/hooks | Pending | W-04 |
| W-09 | Investment groups and assets | Wealth domain UI/hooks | Pending | W-04 |
| W-10 | Transfer allocation UI | finance transaction UI | Pending | W-02, W-04, W-08, W-09 |
| W-11 | Wealth view | new Wealth screen/domain | Pending | W-08, W-09, W-10 |
| W-12 | Budget integration | finance budget UI/engine | Pending | W-01, W-02, W-07, W-11 |
| W-13 | i18n and accessibility pass | `i18n/`, UI | Pending | W-03, W-08, W-09, W-10, W-11 |
| W-14 | Full validation and rollout | tests, migration, release | Pending | W-07, W-12, W-13 |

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

## Verification Checklist

- [ ] `npx convex codegen` after any Convex change
- [ ] `npx tsc --noEmit`
- [ ] `npm run test`
- [ ] `npm run lint`
- [ ] `npm run check-domains`
- [ ] `npm run check-sync`
- [ ] Migration/backfill validation in the dev deployment
