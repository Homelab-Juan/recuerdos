# ADR 0003 — Bottom-tab navigation model: replace for top-level domains, push within a domain

- **Status:** accepted (2026-09-11)
- **Related:** [ADR 0001](./0001-tab-state-model.md), `docs/architecture/cross-cutting/NAVIGATION_ACCESSIBILITY_PLAN.md` §10.1/§10.2

## Context

Batch 1 (commit `dc062bb1`) changed the bottom bar from `router.navigate` to
`router.push` while wiring the A5 navigation verbs. On web, pushing a top-level
domain leaves the previous screen mounted: the pre-merge checkpoint (plan §10.1)
measured roughly linear DOM growth per 5-tab cycle (1,143 nodes before cycle 1 →
5,798 after cycle 3, `main` elements 2 → 25) with no recovery, because every
press stacked another mounted screen instance.

The `?tab=`/`?view=` model from ADR 0001 is a separate concern: it governs state
**within** a domain (inner tab families), where one `push` per change is
deliberate so Back/Forward walk the tab chain. It does not describe switching
**between** top-level domains.

## Decision

`GlobalTabBar` (the 5 top-level routes `/`, `/finance`, `/workouts`, `/health`,
`/hogar`) navigates with `router.replace` instead of `router.push`.

- The bar keeps `aria-current="page"` on the active item, driven by the route.
- Inner navigation keeps `push`: finance section chips, `?tab=`/`?view=` tab
  changes, and every other existing in-domain `push` are unchanged.
- FinanceShell's bounded persistent-tab model (`display: none` prewarm across
  secondary/persistent routes) is unchanged; it ends when the domain itself is
  left, and remounts from SQLite/`queryRuntime` on re-entry.

Rationale: mobile tab bars do not treat tab switches as history entries — users
do not expect Back to walk through the sequence of domains they visited — and
`replace` stops new screens from accumulating.

## Alternatives rejected

1. **Keep `push` and hide/`display:none` the previous domain screen.** Rejected:
   duplicates a whole-domain mount-retention policy without FinanceShell's
   bounded scope; still accumulates DOM per domain and needs explicit unmount
   lifecycle work.
2. **Keep `push` and rely on the browser/OS to reclaim hidden screens.**
   Rejected: measured retention is unbounded on web (§10.1).
3. **Migrate to expo-router `Tabs`.** Already rejected in ADR 0001 (Q2-A) to
   keep the hand-rolled bar.

## Consequences

Positive: web DOM and heap stay flat across arbitrary bottom-tab cycling
(§10.2: 800 nodes / 1 `main` after cycles 1, 3 and 5); each domain screen
re-initializes from URL defaults on re-entry, which is standard tab-bar
behavior; no history entries are added by tab presses.

Costs and limits:

- A bottom-tab press replaces the current history entry, so an inner
  `?tab=`/`?view=` state visited just before is dropped: e.g.
  `/finance?tab=movements` → Entreno → Back lands on `/finance`, not on the
  movements state. Back/Forward still walk the inner chain while staying inside
  the domain.
- Screen-local (non-URL) state — scroll position, open modals, selected day —
  resets when leaving a domain. No screen relied on staying mounted for warm
  data: warm reads live in the module-level `queryRuntime` cache and SQLite,
  both of which survive unmount.
