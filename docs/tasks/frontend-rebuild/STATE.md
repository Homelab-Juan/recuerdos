# Frontend Rebuild — STATE

Branch discipline: one branch per batch (`frontend-rebuild-foundation`, …),
never merged, never pushed by an agent. One commit per concern.

Authorizations (binding, from kickoff): Q1 hogar shell-only; Q3 drop
`spending-by-hour-store` route; Q4 modern-only + single token contract
(`victorianTokens.ts` reference-only, never in active list, never axe-gated);
Q6 compute-in-hook, never new derived tables/triggers without explicit auth.
Two per-Finance-batch conditions: (1) pure domain modules (`goalPace.ts`,
`installmentGroups.ts`, `annualProvisioning.ts`, …) untouchable — rewrites
are adapters around the call; (2) per-entity write-counter invalidation
preserved — full-screen refetch on single-entity write fails review.

Build order: Foundation → Fitness → Health → Finance (sliced §6) →
Home/Activity → Social/Settings → Hogar shell + final nav/axe sweep.

## Live baselines (captured per batch, pre-change)

- Foundation (2026-09-18, branch `frontend-rebuild-foundation`, pre-change):
  `npx tsc --noEmit` exit 0; `npx vitest run` **15 failed / 1961 passed
  (1976), 10 files** — matches `docs/tasks/critical-bugfixes-status.md`
  updated note (16→15 after HomeScreen rewrite). Failing files:
  `convex/tests/transactionTime.test.ts` (1), `postWriteReloads.test.ts` (2),
  `transactionInvalidationScopes.test.ts` (2), `useFinanceScreenData.test.ts`
  (1), `useTransactions.test.ts` (2), `LoanDetailScreen.test.ts` (1),
  `DayStripDatePicker.test.ts` (1), `syncLogs.schema.test.ts` (2),
  `Skeleton.test.tsx` (2), +1 more file in the 10 (see gate-results).

## Batches

- [x] Foundation — task: `foundation/01-foundation.md` — done 2026-09-18 on
  `frontend-rebuild-foundation`:
  - `71a3b562` theme contract + modern-dark + modern-only provider + isModern
    flips
  - `1abaf0c5` tests + i18n + axe script + 2 a11y gate fixes
  - gate harness `scripts/rebuild-gate.mjs` + `foundation/baseline.txt` +
    these docs in the follow-up commit (see review gate below).
  Gates green: tsc 0, lint clean (2 pre-existing warnings), vitest 15 failed /
  1976 passed (1991) — same 10 files as pre-change baseline, axe 14/14 runs
  0 violations.
- [ ] Fitness — in progress (see "In progress")
- [ ] Health — not started
- [ ] Finance (sliced per plan §6) — not started
- [ ] Home/Activity — not started
- [ ] Social/Settings — not started
- [ ] Hogar shell + final nav/axe sweep — not started

## In progress

Fitness batch, branch `frontend-rebuild-fitness` (create from
`frontend-rebuild-foundation`; Foundation never merged/pushed).
Single next action for a cold session:
1. Read `docs/architecture/FRONTEND_REBUILD_PLAN.md` §6 (Fitness slice) and
   this STATE file; create `docs/tasks/frontend-rebuild/fitness/01-fitness.md`
   from the plan's Fitness scope.
2. Capture the pre-change baselines on the fresh branch: `npx tsc --noEmit`,
   `npm run lint`, and `node scripts/rebuild-gate.mjs fitness --capture`
   (writes `docs/tasks/frontend-rebuild/fitness/baseline.txt` from the live
   vitest run — must equal the Foundation baseline: 15 failed / same 10 files).
3. Implement the first Fitness sub-batch per the task doc, then verify with
   `node scripts/rebuild-gate.mjs fitness --axe` (tsc + lint + vitest-diff +
   the 7 gate routes × modern/modern-dark, 0 violations).

Foundation review gate (before Fitness work starts): an independent review
note must be recorded here — review the Foundation diff on
`frontend-rebuild-foundation` against `foundation/01-foundation.md` (gates
all green; deviations recorded in the spec's "Deviations" section:
ThemeSelector picker-ink + OvalFrame interior, both driven by the
`/settings/user` axe gate).
