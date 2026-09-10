# Next session prompt — Navigation + Accessibility implementation, Batch 3 (finance)

Paste the block below into a fresh orchestrator session. Batches 1–2 and lanes C1/C2/C3/C4/C5/D2 are already implemented, committed and verified on `a11y/batch-1-tab-semantics`; do not re-plan or redo them.

```text
You are the orchestrator for Batch 3 (A-finance) of
docs/architecture/cross-cutting/NAVIGATION_ACCESSIBILITY_PLAN.md in the
Recuerdos repo. Batch 1, Batch 2 and lanes C1/C2/C3/C4/C5/D2 are DONE and
verified; do not redo or re-litigate them.

CURRENT STATE (verify, don't re-derive)
- Branch: a11y/batch-1-tab-semantics, working tree clean, 3 commits ahead of
  master (dc062bb1 a11y systemic; acc64988 Batch 2 deep links; a44ce9aa docs),
  never merged/pushed. Continue on this branch; one commit per concern.
- Read first (only these): plan §3 A4/A5 + §5 gate + §10 implementation status;
  docs/decisions/0001-tab-state-model.md; docs/tasks/navigation-accessibility-handoff.md
  (process rules); docs/architecture/cross-cutting/NAVIGATION_STRUCTURE_MAP.md
  rows for /finance inner, /finance/budget, /finance/wealth.
- Decided model (ADR 0001): query params (`?tab=`, `?view=`) + one router.push
  per change; invalid values fall back to the default; `SwipeableTabs` already
  supports controlled `activeIndex`/`onChangeTab` (Batch 1).
- Patterns already established: `shared/navigation/tabState.ts` (createTabState
  parse/validate/href); Batch 2 screens dedupe press+momentum with a
  pendingSlugRef. Finance will be the 4th copy — consider extracting a small
  shared hook (`useUrlTab`) before wiring, but keep it minimal.
- Verification baseline: `npm test` = 16 pre-existing failures (enumerated in
  docs/tasks/critical-bugfixes-status.md) — no new failures allowed;
  `npx tsc --noEmit` 0 errors; `npm run lint` 0 errors (2 pre-existing warnings
  in app/_layout.tsx); `npm run test:e2e` 2 passed; axe WCAG 2.1 A/AA currently
  ZERO violations on /, /finance, /workouts, /health, /settings/user,
  /finance/budget, /finance/recurrentes — keep it that way.
- Concurrency: another session is working in this same worktree on web
  persistence (lib/db/drivers/webPersistence*, wa-sqlite.ts,
  tests/web-persistence.spec.ts, docs/tasks/web-opfs-persistence.md, INDEX).
  Never stage, revert or reformat those files; `git add` only the paths you
  edit.

BATCH 3 SCOPE (plan §3 A4/A5)
Prerequisite (do FIRST): reproduce the `/finance/categories` crash
("Maximum update depth exceeded" from /finance/accounts → Cuentas chip; direct
load does not crash) and fix or isolate it. Do not wire finance URL state until
it is fixed or a hard isolation is in place.
Then:
- Finance inner tabs become URL state: `/finance?tab=summary|movements`,
  `/finance/budget?tab=bubbles|templates` (Presupuesto/Configuración),
  `/finance/wealth?tab=summary|settings` (Resumen/Configuración).
- Budget view modes become URL state: `?view=bubble|list|table|funding`.
- Verbs (A5): finance chips and CategoriesStoresBar use one push per change and
  active state derives from the URL (query included).
- Preserve the persistent-tab `display:none` model and the prewarm keyed on
  pathname (`FinanceShell.tsx:107-116`) — verify prewarm still fires only on
  pathname changes.
Primary files (plan): domains/finance/FinanceShell.tsx,
constants/tabRoutes.ts, screens/ResumenMovimientosScreen.tsx, BudgetScreen.tsx,
WealthScreen.tsx, hooks/useBudgetViewMode.ts, components/CategoriesStoresBar.tsx;
app/finance routes as needed. Do not touch Batch 1's shared components beyond
what A4/A5 cite; avoid editing shared/navigation if possible.
Evidence: NM:74-78, NM:99; F-O2, F-R3/F-P6; S3 must not regress (Batch 1
ARIA/focus semantics stay).

PROCESS
1. Inspect git state; capture the baseline commands before editing.
2. Plan the smallest change; if you extract a shared hook, say why in the
   commit message, not a new doc.
3. Implement. Keep routes thin, behavior in domains/, no repository/Convex
   changes, no new deps, strings in i18n/es.ts + en.ts.
4. Verify: tsc, lint, focused vitest; the orchestrator runs npm test and
   npm run test:e2e centrally.
5. Browser verification is SERIALIZED (single authenticated Playwright MCP
   session; never clear its storage). If MCP reports "Browser is already in use
   for .playwright-mcp/profile", kill the stale MCP/chrome process and remove
   `.playwright-mcp/profile/SingletonLock` (do not clear profile data).
   MCP checks: deep links /finance?tab=movements, /finance/budget?view=table,
   /finance/wealth?tab=settings; reload restores; Back/Forward walk the chain;
   one history entry per change; aria-selected/tabpanel intact; prewarm fires
   on pathname only.
6. Update plan §10 status for Batch 3 and commit (focused branch, one commit
   per concern, never merge/push).

OPTIONAL PARALLEL LANE (only if Batch 3's files are untouched by it)
- D1 workouts-calendar slice (plan §3 D1): DayStripDatePicker.tsx, DayCard.tsx
  — isolated from finance; or
- C6 target sizes (advisory) — its finance month-nav files may overlap
  Batch 3, so serialize if unsure.

DEFENSIBLE DETAILS FROM LAST SESSION (do not regress)
- DataCard has a WEB-ONLY sibling press layer (Platform.OS === 'web'); native
  keeps the wrapping Pressable — do not "simplify" without native testing.
- SwipeableTabs inactive panes are `inert` via a web-only ref effect; keyboard
  navigation is attached to the tablist DOM node.
- Screen uses NestedScreenContext to avoid duplicate `main` landmarks; focus
  hook `useFocusOnRouteChange` targets the Screen container.
- BubbleCanvas is role=group (interactive children); Bubble graphics are
  role=img.
- Batch 2 left a per-screen pendingSlugRef dedupe in 3 screens; if you extract
  `useUrlTab`, migrate all three and keep the same behavior.

Report: what changed; crash triage result; exact commands/results; MCP walk
results; remaining issues. No completion claim without output.
```
