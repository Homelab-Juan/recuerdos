# Phase 2 — Local-First Migration Checklist

## Block A — Fitness (tasks 01–05)

- [x] Task 01 — Fitness domain types + Drizzle schema + migration
- [x] Task 02 — Fitness repositories (all 6 tables)
- [x] Task 03 — Expand Convex sync endpoints for fitness tables
- [x] Task 04 — Migrate `useRoutines` hook (routines domain)
- [x] Task 05 — Migrate `useWorkoutDay` + `useActivityDay` hooks (workouts domain)

## Block B — Health (tasks 06–10)

- [x] Task 06 — Health domain types + Drizzle schema + migration
- [ ] Task 07 — Health repositories (trackers + events + dashboard query)
- [ ] Task 08 — Expand Convex sync endpoints for health tables
- [ ] Task 09 — Migrate `useHealthDashboard` + `useHealthSettings`
- [ ] Task 10 — Migrate `useHealthTimeline` + `useInjectionCycle`

## Block C — Finance remaining (tasks 11–21)

- [ ] Task 11 — Complete `lib/types/finance.ts` with missing types
- [ ] Task 12 — Add missing Drizzle finance tables + migration
- [ ] Task 13 — Create category + store repositories
- [ ] Task 14 — Create loan repository (incl. rate periods + amortization events)
- [ ] Task 15 — Create recurring repository
- [ ] Task 16 — Create budget + budget rules repositories
- [ ] Task 17 — Create goal + saving repositories
- [ ] Task 18 — Complete `triggers.ts` parity (JSON fields in monthly summaries)
- [ ] Task 19 — Expand Convex sync endpoints for remaining finance tables
- [ ] Task 20 — Migrate finance hooks: stores, categories, forms
- [ ] Task 21 — Migrate finance hooks: loans, recurring, budgets, goals

## Block D — Sync infrastructure improvements (tasks 22–25)

- [ ] Task 22 — Fix pull path: upsert pulled records directly into domain tables
- [ ] Task 23 — Pull pagination for initial sync + progress indicator
- [ ] Task 24 — `useSyncStatus` hook + offline queue UI in settings
- [ ] Task 25 — Final verification: typecheck, lint, tests, end-to-end validation
