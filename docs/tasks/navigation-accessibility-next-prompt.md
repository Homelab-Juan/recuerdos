# Next session prompt — Navigation + Accessibility planning (planning-only)

Paste the block below into a fresh session. It is read-only for app code: it turns the completed audit into a scoped, phased remediation plan and stops for Juan's decisions. Do not start implementation until those decisions are approved.

```text
You are the orchestrator for the PLANNING session that turns the completed
read-only navigation + accessibility audit into a scoped, phased remediation
plan for Recuerdos. This session is READ-ONLY for app code: do not change
navigation, screens, components, or tests. The only files you may write are
the plan doc and (only if a genuine architecture choice needs recording) ADRs
under docs/decisions/ plus the ADR index update.

CONTEXT — COMPLETED, DO NOT REDO
- Start from docs/INDEX.md and docs/tasks/navigation-accessibility-handoff.md.
- Navigation map: docs/architecture/cross-cutting/NAVIGATION_STRUCTURE_MAP.md
- Synthesis: docs/architecture/cross-cutting/ACCESSIBILITY_SUMMARY.md
- Domain audits: docs/architecture/cross-cutting/ACCESSIBILITY_AUDIT_{finance,
  fitness_health,hogar_social,home}.md
- Totals: 69 findings — 4 Critical / 39 Serious / 18 Moderate / 8 Minor.
  Systemic (3+ domains): theme-token contrast (both themes); role-less
  div[tabindex=0] controls whose aria-label is ignored; navigation/selection
  state not programmatic (state-only tabs, bottom tab only `disabled`,
  color-only selection); unnamed icon-only controls incl. the header avatar;
  shell identity gaps (<title>, lang="en" over Spanish, no headings/landmarks);
  small targets; error toast unusable by AT; div-built grids/calendars with no
  table semantics; focus not managed on route change.
- Navigation facts: state-only tabs (no URL, no history entry, reset on reload)
  in /finance inner, /finance/budget inner, /finance/wealth inner, /workouts,
  /health, /settings/user; bottom tabs and finance chips use history REPLACE so
  Back does not walk the tab chain; real routes deep-link fine; /finance/
  categories crashes (Maximum update depth); /social errors (listFriends
  pagination). State-only tabs + missing aria-selected are the SAME root cause.
- N4 ("deep-linkable nested routes for swipe-tab domains") was deferred as its
  own large cycle. Juan's goal: deep-linkable, back/forward-correct navigation
  that is accessible to everyone (WCAG 2.1 AA), WITHOUT redesigning the app.
- Baseline already done and out of scope: N3, S-A, U-B, C3, T-C (batch 1).
  If that branch is not merged into master yet, note it as a dependency in the
  plan — do not code around it. Explicitly out of scope: N1/N2, T-A/T-B/T-D,
  U-A/U-C, S-B/S-C, C1/C2, the silent-inconsistency/boundary items in
  CRITICAL_FINDINGS.md, and the two pending schema migrations.

INPUTS (read in order, then stop)
1. docs/INDEX.md
2. docs/OVERVIEW.md
3. docs/architecture/DECISION_OPTIONS.md — use the doc's exact N/S/U/T/C option
   wording; do not invent new option names.
4. docs/architecture/cross-cutting/navigation.md, state-management.md,
   ui-components.md, theming.md, domain-coupling.md (§3 and §5 only).
5. The audit docs above. Do not run a new full axe audit and do not re-audit
   what the docs already establish. Use the Playwright MCP only for read-only
   confirmation when a plan decision is genuinely uncertain (the MCP profile is
   the only authenticated session; never clear its storage).

JOB — produce docs/architecture/cross-cutting/NAVIGATION_ACCESSIBILITY_PLAN.md

1. Problem statement tied to evidence. Every workstream item MUST cite a
   specific finding ID (P#/O#/U#/R#/S1–S6) or a specific nav-map observation.
   Reject any "while we're here" item with no citation.

2. Workstreams, each sized S/M/L with dependency order:
   A. Deep-linkable tab state (N4 proper): for each state-only tab family
      (finance inner, budget/wealth inner Configuración, workouts
      Entreno/Rutinas, health Resumen/Historial/Configuración, settings
      General/Modelos) choose the target model: URL shape (nested segments vs
      query param), back-forward semantics, restore on reload/deep link, and
      the verb/active-state rules ONLY where N4 requires them.
   B. Programmatic state + ARIA tabs: aria-selected + tablist/tabpanel wiring,
      roving tabindex/arrow keys, fix the pager desync; bottom bar
      aria-current/selected; focus placement on route change (fixes S3 + the
      nav-map "replace semantics" back behavior together).
   C. Systemic a11y foundations, token/component-level first: contrast tokens,
      role-less Pressable → semantic button, accessible names for icon-only
      actions, shell <title>/lang/landmarks, error live region/toast. Decide
      explicitly what is fixed once at component level vs per screen.
   D. Data-view accessibility: annual/recurring grids + workouts calendar
      (roles/headers/keyboard/zoom), chart text alternatives (budget bubble,
      weight trend), drag-reorder alternatives.
   For each: affected files/symbols (cite paths), risk, test approach
   (vitest + Playwright E2E where behavior changes), and the regression gate.

3. Sequencing into agent-sized batches, each independently shippable. Mark
   which batches can run in parallel (disjoint files) vs sequential. A and B
   are the N4 critical path; C/D may interleave only where files don't
   overlap with the active batch.

4. Decisions for Juan: 3–6 explicit questions, each with options,
   recommendation, and consequence. At minimum cover: URL shape for tabs;
   keep hand-rolled GlobalTabBar/SwipeableTabs vs expo-router Tabs; scope of
   contrast-token changes given T-C just landed; grids: real table semantics
   vs stacked mobile layout; how far to take drag-reorder alternatives;
   whether the error-toast fix ships here or as a separate bugfix.

5. Definition of done per batch + regression gate: full test suite, known
   baseline of 16 pre-existing failures in
   docs/tasks/critical-bugfixes-status.md, any new failure stops the batch.

6. Final section: the exact next-session implementation prompt for Batch 1,
   ready to copy.

GUARDRAILS
- No app code, no navigation changes, no tests modified, no commits, no new
  branch, never merge/push. Documentation only.
- Minimal, localized proposals; prefer existing patterns; no external
  navigation/framework adoption.
- WCAG 2.1 AA is the acceptance bar; navigation changes must improve, never
  regress, the audit findings (state tabs must gain proper semantics as they
  become routes).
- Code, identifiers, and docs in English.
- End by asking Juan to confirm the decisions before any implementation.

REPORT
Plan path; workstreams with sizes; batch sequence + dependencies; the
decisions needed; and confirmation that the app was not modified (git status
clean except the new docs).
```
