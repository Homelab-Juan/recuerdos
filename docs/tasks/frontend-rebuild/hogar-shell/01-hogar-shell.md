# Hogar shell + final sweep batch — shell only + nav orphan audit + final axe

Plan: `docs/architecture/FRONTEND_REBUILD_PLAN.md` §2.5, §3, §6.7, §7 Q1/Q3.
Module map: `domains/hogar` (zero tables — `HogarScreen.tsx` is `Screen` +
`EmptyState` today; `app/hogar/index.tsx` + `_layout.tsx`).
Branch: current branch `frontend-rebuild-fitness` (cumulative rebuild line;
never merged/pushed).

**DEPENDS ON ALL OTHER BATCHES BEING DONE** — fitness (done), health, finance
(3 slices), home-activity, social-settings. The nav orphan audit re-derives
reachability on the REBUILT map and the axe sweep covers every route in its
final state; running this before the other batches complete is invalid.

Scope rule: Q1 — HOGAR SHELL ONLY. Give it the standard screen shell (nav
entry, header, empty state) so it stops looking broken; NOTHING else. Zero
tables, no product design, no schema. Any real hogar feature (lists,
inventory, chores…) = product decision + new tables + sync transport → §7 Q1
authorization question, not this batch. No Convex changes.

## Current hogar surface

| Piece | Role | Consumer(s) |
|---|---|---|
| `domains/hogar/HogarScreen` | `Screen` + `EmptyState` only | `app/hogar/index.tsx` (bottom tab Hogar) |

No hooks (zero tables by design — plan §1.5).

## What this batch does

1. **Hogar shell** (§2.5): standard screen shell — nav entry (kept as a
   placeholder tab until Q1 is decided, plan §3), header, empty state —
   tokens only.
2. **Final nav orphan audit** (plan §3; starting reference
   `docs/architecture/NAVIGATION_IA_FINDINGS.md`, re-derive don't adopt):
   re-derive reachability of EVERY route on the rebuilt map. The 6 confirmed
   orphans from the audit are expected to have resolved through the rebuild —
   verify each, do not assume:
   - `/workouts/timeseries` + `/workouts/plan-vs-actual` — wired by the
     fitness batch;
   - `/health/trends` + `/health/goal-history` — wired by the health batch;
   - `/finance/summary` — wired by finance slice 1;
   - `/finance/spending-by-hour-store` — DROPPED per Q3 (route deleted in
     finance slice 2; verify the deletion + `routeTitles.ts` entry cleanup).
   Retire or confirm any remaining orphan; every route must be reachable from
   nav. Update `NAVIGATION_IA_FINDINGS.md` +
   `docs/architecture/cross-cutting/navigation.md` to describe the rebuilt map
   (docs describe current reality).
3. **Final axe sweep across ALL routes** (not just the 7 gate routes), both
   themes — run `scripts/axe-check.mjs` over the full route list; fix any
   violation via tokens/structure only. Known latent candidate to check:
   `CreateRoutineModal`'s unlabeled name `Input` (recorded as a flagged,
   unfixed issue in the fitness batch, sub-batch D).

## Tests that gate this (must not become NEW failures)

- No hogar tests exist — do not add new test files beyond what the nav
  re-wiring requires; shell-only change.
- Baseline: 15 failed / same 10 files (see Gates). No new failing file.

## Sub-batches (each independently shippable, gate after each)

### A — hogar standard shell
Header + empty state via the Foundation shell; tokens; `routeTitles`/nav
entries intact. Axe-clean on `/hogar` both themes.

### B — nav orphan audit (rebuilt map)
Re-derive the reachability table for all routes; confirm the 6 orphans'
resolution; verify the `spending-by-hour-store` deletion (Q3); retire/fix any
remaining orphan; update `NAVIGATION_IA_FINDINGS.md` +
`cross-cutting/navigation.md`.

### C — final axe sweep, all routes
Full route list × modern/modern-dark; fix violations (tokens/structure only);
record anything structural that cannot be fixed in-place under Deviations.

## Gates (after EACH sub-batch)
First, once: `node scripts/rebuild-gate.mjs hogar-shell --capture` — baseline
MUST equal the current 15 failed / 10 files.
Then after EACH sub-batch: `node scripts/rebuild-gate.mjs hogar-shell --axe`:
tsc 0; lint 0 errors (2 pre-existing warnings OK); vitest — no new failure vs
`hogar-shell/baseline.txt`; axe 7 routes × modern/modern-dark = 14 runs, 0
violations (sub-batch C additionally runs the full-route sweep via
`scripts/axe-check.mjs`).

## Deviations from plan (recorded here as they arise)

(none yet)
