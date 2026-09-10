# ADR 0001 — Tab state model: URL query params + one push per change

- **Status:** accepted (2026-09-10)
- **Related:** `docs/architecture/cross-cutting/NAVIGATION_ACCESSIBILITY_PLAN.md` §6 (Q1/Q2)

## Context

Six tab families were state-only (`/finance` inner, `/finance/budget` inner, `/finance/wealth` inner, `/workouts`, `/health`, `/settings/user`): no URL, no history entry, reset on reload. The bottom bar and finance chips navigated with history **replace**, so Back did not walk the tab chain, and the current tab was exposed only as `disabled`/`tabindex=-1`. The accessibility audit tied that root cause (S3) to missing `aria-selected`/`tabpanel` wiring.

## Decision

- **Q1-A — URL shape:** tab state lives in a query param (`?tab=<slug>`, `?view=<slug>`) on the existing routes. No new route files, no `Stack` changes; the finance persistent-tab model stays intact. Invalid/legacy/missing values fall back to the default tab behaviorally (the URL is normalized on the next tab change).
- **Q1-A — history semantics:** every tab change creates exactly one history entry via `router.push`; swipe-driven changes are deduped so press + momentum never double-push. Back/Forward walk the tab chain and reload/deep links restore the tab.
- **Q2-A — implementation:** keep the hand-rolled `GlobalTabBar`/`SwipeableTabs` (no expo-router `Tabs` migration). `SwipeableTabs` gets an optional controlled `activeIndex`/`onChangeTab` mode; uncontrolled behavior is unchanged.

Q3–Q6 (contrast tokens, grid semantics, drag-reorder alternative, error surface) were confirmed with the plan's option A and are recorded in plan §6.

## Consequences

- URLs like `/health?tab=history`, `/workouts?tab=routines`, `/settings/user?tab=models`.
- Tab identity is not a path segment; nested-segment URLs stay out of scope (would require new routes and a finance-shell rework).
- Back leaves the tab family after walking its chain, matching browser expectations.
- Shared pure helper: `shared/navigation/tabState.ts` (parse/validate/build href + allowlists).
