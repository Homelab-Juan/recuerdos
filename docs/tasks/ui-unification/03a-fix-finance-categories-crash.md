# Task 03a — Fix `/finance/categories` crash (F-R5)

## Scope

- Reproduce, isolate, and fix the `/finance/categories` crash (`F-R5`,
  `NAVIGATION_ACCESSIBILITY_PLAN.md` §2.8) only. No styling migration, no token
  changes, no `className` conversions.
- Known history (verify against current code, do not assume it still holds):
  the crash presented as React "Maximum update depth exceeded" (blank page
  afterward) when entering `/finance/categories` client-side
  (`NAVIGATION_STRUCTURE_MAP.md` observed problems; `ACCESSIBILITY_AUDIT_finance.md`
  reproduced it via `/finance/accounts` → Cuentas chip while direct load did not
  crash). Commit `fa2b5082` claims the root cause — the shell unmounted the
  expo-router `Slot` during secondary/persistent transitions, so the router
  rewrote the URL to `/finance` and could loop — and `NAVIGATION_ACCESSIBILITY_PLAN.md`
  §10 records Batch 3 as done on that basis, but §2.8 still lists the crash as
  unexplained. The first step of this task is to determine which statement
  describes current reality.
- Repro paths to check: client-side entry (`/finance/accounts` → Cuentas chip),
  direct deep-link load, and Back/Forward across secondary/persistent finance
  routes. Fix minimally at the isolated trigger; if the trigger is already gone,
  isolate (document the verification) rather than inventing a fix.

## Acceptance criteria

- `/finance/categories` renders via client-side navigation AND direct load with
  zero console errors and no "Maximum update depth exceeded".
- Finance deep-link verification is unblocked (the §2.8 prerequisite is discharged).
- Full suite green vs `critical-bugfixes-status.md` baseline.
- `git diff` contains only the crash fix (plus regression test); reviewer can
  verify no style values changed.

## Must not contradict

- `NAVIGATION_ACCESSIBILITY_PLAN.md` Batch 3 finance constraints (`FinanceShell.tsx`
  prewarm keyed on pathname; `?tab=`/`?view=` URL state; `aria-current` on chips).
- ADRs 0001/0003 (tab-state model, bottom-tab `replace`).
- `AGENTS.md` architecture boundaries (`screen -> hook -> repository -> SQLite`
  untouched) and rules 1–3 (executed tests, regression gate, branch discipline).

## Done means

Done means the categories route is crash-free with a green gate, so task **03b**
starts on a clean base instead of migrating budget-adjacent code around a live
crash.
