# AXE SWEEP — Phase C axe gate + Phase D real-data sweep

- **Date:** 2026-09-14
- **Branch:** `ui-unification/nav-audit-2026-09-14`
- **Gate:** Phase C axe accessibility gate (7 guarded floor routes) PLUS Phase D
  real-data sweep (6 newly-reachable orphan routes), both themes.
- **Standard:** WCAG 2.1 A/AA — tags `wcag2a,wcag2aa,wcag21a,wcag21aa` —
  via committed `scripts/axe-check.mjs` (axe-core through `@axe-core/playwright`).
- **Account:** seeded dev test account `e2e-dev@recuerdos.local` (real
  Convex-verified session; script validated/refreshed the saved Playwright
  storage state automatically — every run logged `saved session verified by
  the app, reusing`).
- **Server:** reused the already-running Expo web dev server on
  `http://localhost:8081` (dev deployment `joyous-goldfinch-620`; prod never
  touched). Runs executed SEQUENTIALLY, themes grouped so session write-backs
  stay warm; each run in a fresh isolated browser profile.
- **Method:** `node scripts/axe-check.mjs <route> <theme>`, exit 0 = zero
  violations. Retry policy: exit 2 → wait 30 s → one retry. No run needed a
  retry (all first attempts, no exit-2). No source code or test was modified
  for this sweep.

## Results

| # | route | theme | result | violations (id ×count, short) | notes |
|---|-------|-------|--------|------------------------------|-------|
| 1 | `/` | cupcake | PASS | — (0 violations) | 20 axe checks pass |
| 2 | `/` | modern | PASS | — (0 violations) | 20 axe checks pass |
| 3 | `/finance` | cupcake | PASS | — (0 violations) | 23 axe checks pass |
| 4 | `/finance` | modern | PASS | — (0 violations) | 23 axe checks pass |
| 5 | `/workouts` | cupcake | PASS | — (0 violations) | 23 axe checks pass |
| 6 | `/workouts` | modern | PASS | — (0 violations) | 23 axe checks pass |
| 7 | `/health` | cupcake | PASS | — (0 violations) | 24 axe checks pass |
| 8 | `/health` | modern | PASS | — (0 violations) | 24 axe checks pass |
| 9 | `/settings/user` | cupcake | PASS | — (0 violations) | 25 axe checks pass |
| 10 | `/settings/user` | modern | PASS | — (0 violations) | 25 axe checks pass |
| 11 | `/finance/budget` | cupcake | PASS | — (0 violations) | 24 axe checks pass |
| 12 | `/finance/budget` | modern | PASS | — (0 violations) | 24 axe checks pass |
| 13 | `/finance/recurrentes` | cupcake | PASS | — (0 violations) | 20 axe checks pass |
| 14 | `/finance/recurrentes` | modern | PASS | — (0 violations) | 20 axe checks pass |
| 15 | `/finance/summary` | cupcake | PASS | — (0 violations) | 22 axe checks pass — Phase D route, EMPTY state |
| 16 | `/finance/summary` | modern | PASS | — (0 violations) | 22 axe checks pass — Phase D route, EMPTY state |
| 17 | `/finance/spending-by-hour-store` | cupcake | PASS | — (0 violations) | 21 axe checks pass — Phase D route, real data |
| 18 | `/finance/spending-by-hour-store` | modern | PASS | — (0 violations) | 21 axe checks pass — Phase D route, real data |
| 19 | `/workouts/timeseries` | cupcake | PASS | — (0 violations) | 23 axe checks pass — Phase D route, real data |
| 20 | `/workouts/timeseries` | modern | PASS | — (0 violations) | 23 axe checks pass — Phase D route, real data |
| 21 | `/workouts/plan-vs-actual` | cupcake | PASS | — (0 violations) | 22 axe checks pass — EMPTY state |
| 22 | `/workouts/plan-vs-actual` | modern | PASS | — (0 violations) | 22 axe checks pass — EMPTY state |
| 23 | `/health/trends` | cupcake | PASS | — (0 violations) | 22 axe checks pass — Phase D route, real data |
| 24 | `/health/trends` | modern | PASS | — (0 violations) | 22 axe checks pass — Phase D route, real data |
| 25 | `/health/goal-history` | cupcake | PASS | — (0 violations) | 23 axe checks pass — real data |
| 26 | `/health/goal-history` | modern | PASS | — (0 violations) | 23 axe checks pass — real data |

## Raw output for FAIL / ERROR runs

None — zero FAIL and zero ERROR across all 26 runs, so there is no raw
failure output to paste.

## Raw output, all 26 runs (verbatim, in execution order)

Each run emitted exactly the following (settle time varies per run; full
stdout+stderr per run was captured to
`/tmp/opencode/axe-sweep/<NN>-<route>-<theme>.log` on 2026-09-14):

```
01 / cupcake
[axe] saved session verified by the app, reusing
[axe] page settled after 6778ms
[axe] http://localhost:8081/ (theme: cupcake)
Axe WCAG 2.1 A/AA — 0 violation(s), 20 pass(es)
Result: PASS

02 / modern
[axe] saved session verified by the app, reusing
[axe] page settled after 6024ms
[axe] http://localhost:8081/ (theme: modern)
Axe WCAG 2.1 A/AA — 0 violation(s), 20 pass(es)
Result: PASS

03 /finance cupcake
[axe] saved session verified by the app, reusing
[axe] page settled after 6738ms
[axe] http://localhost:8081/finance (theme: cupcake)
Axe WCAG 2.1 A/AA — 0 violation(s), 23 pass(es)
Result: PASS

04 /finance modern
[axe] saved session verified by the app, reusing
[axe] page settled after 6298ms
[axe] http://localhost:8081/finance (theme: modern)
Axe WCAG 2.1 A/AA — 0 violation(s), 23 pass(es)
Result: PASS

05 /workouts cupcake
[axe] saved session verified by the app, reusing
[axe] page settled after 6798ms
[axe] http://localhost:8081/workouts (theme: cupcake)
Axe WCAG 2.1 A/AA — 0 violation(s), 23 pass(es)
Result: PASS

06 /workouts modern
[axe] saved session verified by the app, reusing
[axe] page settled after 6344ms
[axe] http://localhost:8081/workouts (theme: modern)
Axe WCAG 2.1 A/AA — 0 violation(s), 23 pass(es)
Result: PASS

07 /health cupcake
[axe] saved session verified by the app, reusing
[axe] page settled after 7165ms
[axe] http://localhost:8081/health (theme: cupcake)
Axe WCAG 2.1 A/AA — 0 violation(s), 24 pass(es)
Result: PASS

08 /health modern
[axe] saved session verified by the app, reusing
[axe] page settled after 6284ms
[axe] http://localhost:8081/health (theme: modern)
Axe WCAG 2.1 A/AA — 0 violation(s), 24 pass(es)
Result: PASS

09 /settings/user cupcake
[axe] saved session verified by the app, reusing
[axe] page settled after 6506ms
[axe] http://localhost:8081/settings/user (theme: cupcake)
Axe WCAG 2.1 A/AA — 0 violation(s), 25 pass(es)
Result: PASS

10 /settings/user modern
[axe] saved session verified by the app, reusing
[axe] page settled after 6220ms
[axe] http://localhost:8081/settings/user (theme: modern)
Axe WCAG 2.1 A/AA — 0 violation(s), 25 pass(es)
Result: PASS

11 /finance/budget cupcake
[axe] saved session verified by the app, reusing
[axe] page settled after 6620ms
[axe] http://localhost:8081/finance/budget (theme: cupcake)
Axe WCAG 2.1 A/AA — 0 violation(s), 24 pass(es)
Result: PASS

12 /finance/budget modern
[axe] saved session verified by the app, reusing
[axe] page settled after 6182ms
[axe] http://localhost:8081/finance/budget (theme: modern)
Axe WCAG 2.1 A/AA — 0 violation(s), 24 pass(es)
Result: PASS

13 /finance/recurrentes cupcake
[axe] saved session verified by the app, reusing
[axe] page settled after 6784ms
[axe] http://localhost:8081/finance/recurrentes (theme: cupcake)
Axe WCAG 2.1 A/AA — 0 violation(s), 20 pass(es)
Result: PASS

14 /finance/recurrentes modern
[axe] saved session verified by the app, reusing
[axe] page settled after 6294ms
[axe] http://localhost:8081/finance/recurrentes (theme: modern)
Axe WCAG 2.1 A/AA — 0 violation(s), 20 pass(es)
Result: PASS

15 /finance/summary cupcake
[axe] saved session verified by the app, reusing
[axe] page settled after 6765ms
[axe] http://localhost:8081/finance/summary (theme: cupcake)
Axe WCAG 2.1 A/AA — 0 violation(s), 22 pass(es)
Result: PASS

16 /finance/summary modern
[axe] saved session verified by the app, reusing
[axe] page settled after 6188ms
[axe] http://localhost:8081/finance/summary (theme: modern)
Axe WCAG 2.1 A/AA — 0 violation(s), 22 pass(es)
Result: PASS

17 /finance/spending-by-hour-store cupcake
[axe] saved session verified by the app, reusing
[axe] page settled after 6614ms
[axe] http://localhost:8081/finance/spending-by-hour-store (theme: cupcake)
Axe WCAG 2.1 A/AA — 0 violation(s), 21 pass(es)
Result: PASS

18 /finance/spending-by-hour-store modern
[axe] saved session verified by the app, reusing
[axe] page settled after 6292ms
[axe] http://localhost:8081/finance/spending-by-hour-store (theme: modern)
Axe WCAG 2.1 A/AA — 0 violation(s), 21 pass(es)
Result: PASS

19 /workouts/timeseries cupcake
[axe] saved session verified by the app, reusing
[axe] page settled after 6634ms
[axe] http://localhost:8081/workouts/timeseries (theme: cupcake)
Axe WCAG 2.1 A/AA — 0 violation(s), 23 pass(es)
Result: PASS

20 /workouts/timeseries modern
[axe] saved session verified by the app, reusing
[axe] page settled after 6193ms
[axe] http://localhost:8081/workouts/timeseries (theme: modern)
Axe WCAG 2.1 A/AA — 0 violation(s), 23 pass(es)
Result: PASS

21 /workouts/plan-vs-actual cupcake
[axe] saved session verified by the app, reusing
[axe] page settled after 6516ms
[axe] http://localhost:8081/workouts/plan-vs-actual (theme: cupcake)
Axe WCAG 2.1 A/AA — 0 violation(s), 22 pass(es)
Result: PASS

22 /workouts/plan-vs-actual modern
[axe] saved session verified by the app, reusing
[axe] page settled after 6171ms
[axe] http://localhost:8081/workouts/plan-vs-actual (theme: modern)
Axe WCAG 2.1 A/AA — 0 violation(s), 22 pass(es)
Result: PASS

23 /health/trends cupcake
[axe] saved session verified by the app, reusing
[axe] page settled after 7024ms
[axe] http://localhost:8081/health/trends (theme: cupcake)
Axe WCAG 2.1 A/AA — 0 violation(s), 22 pass(es)
Result: PASS

24 /health/trends modern
[axe] saved session verified by the app, reusing
[axe] page settled after 6167ms
[axe] http://localhost:8081/health/trends (theme: modern)
Axe WCAG 2.1 A/AA — 0 violation(s), 22 pass(es)
Result: PASS

25 /health/goal-history cupcake
[axe] saved session verified by the app, reusing
[axe] page settled after 6611ms
[axe] http://localhost:8081/health/goal-history (theme: cupcake)
Axe WCAG 2.1 A/AA — 0 violation(s), 23 pass(es)
Result: PASS

26 /health/goal-history modern
[axe] saved session verified by the app, reusing
[axe] page settled after 5983ms
[axe] http://localhost:8081/health/goal-history (theme: modern)
Axe WCAG 2.1 A/AA — 0 violation(s), 23 pass(es)
Result: PASS
```

## Data state per route (6 newly-reachable routes)

The axe run output itself carries no content text (pass counts only), so the
empty-vs-data state below is taken from the Phase A audit of this same seeded
account: `docs/tasks/nav-audit/AUDIT_NOTES.md` (per-route content table) and
`docs/tasks/nav-audit/STATE.md` section "Reachability result (BEFORE any fix)"
(empty-state caveat for Task D).

| route | rendered on `e2e-dev@recuerdos.local` | source |
|-------|----------------------------------------|--------|
| `/finance/summary` | **EMPTY state** — "Sin datos / Sin aportaciones registradas en este resumen" (account has transactions but no monthly summaries for the displayed month) | AUDIT_NOTES.md route table; STATE.md caveat: an axe pass here is an empty-state pass, NOT a with-data pass |
| `/finance/spending-by-hour-store` | **real data** — "21 de 33 movimientos tienen hora; 14 de 33 tienen tienda" + hourly/store tables | AUDIT_NOTES.md route table |
| `/workouts/timeseries` | **real data** — imported-workout table (e.g. Carrera 08/24, FC 145/156) | AUDIT_NOTES.md route table |
| `/workouts/plan-vs-actual` | **EMPTY** — "Sin actividad" ×3 (no planned/actual days in the visible window) | AUDIT_NOTES.md route table + data caveat |
| `/health/trends` | **real data** — steps/weight/calories/measurement/injection series with real values | AUDIT_NOTES.md route table |
| `/health/goal-history` | **real data** — 12 step samples (4.760–11.230), 3 goal changes, 02/06–24/08 | AUDIT_NOTES.md route table |

## Summary

**26/26 runs PASS — 0 FAIL, 0 ERROR, zero axe violations across all
route×theme combinations; no run needed a retry.**

Phase D routes (both themes):
- `/finance/summary` — cupcake PASS, modern PASS (empty-state pass)
- `/workouts/timeseries` — cupcake PASS, modern PASS
- `/health/trends` — cupcake PASS, modern PASS
- `/finance/spending-by-hour-store` — cupcake PASS, modern PASS
