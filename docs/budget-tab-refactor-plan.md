# Budget Tab Refactor Plan (Bubbles / Pillars / Table)

## Purpose

This doc is the working plan for refactoring the Budget tab (bubble chart, pillar
list, year grid/table) based on the audit findings. It exists so that:

- Any agent (OpenCode/DeepSeek or otherwise) picking up work on this tab can see
  the full plan and current progress without re-deriving context.
- Work is broken into small, independently verifiable sessions — one task = one
  session = one reviewable diff. Do not combine tasks across sessions.
- Nothing here proposes a rewrite. The audit concluded REFACTOR, not rewrite,
  because the pure-function layer is already well tested and the architecture
  (Convex/SQLite → pure computation → hook → component) is sound. The problem is
  duplicated and inconsistent logic, not a bad design.

## Task list reorder (2026-07-22, driven by Task 1 findings)

The original task list was ordered audit-finding-by-finding (C1 → H3 → H4 → C2
→ H1 → merge → cleanup). Task 1's investigation confirmed that only hypotheses
(b) and (c) cause **current** user-facing bugs, while (a) is a drift risk with
no current symptom. The list has been reordered to tackle the confirmed
high-severity bug first, then the structural mixed-source issue, then the
duplication cleanup, then the larger structural dedup, then the year-grid
extraction, then the deferred merge, and finally the cleanup pass.

**Old → new task number mapping:**

| Old # | New # | Task |
|-------|-------|------|
| 1 | 1 | Confirm root-cause hypothesis |
| 6 | 2 | Fix shared budget rules gap |
| 5 | 3 | Mixed Convex/SQLite data sources |
| 2 | 4 | Unify leaf R-override computation |
| 3 | 5 | Unify "apply leaf R override" logic |
| 4 | 6 | Extract shared hasDescendantInSet + category-visibility helpers |
| 4.5 | 7 | Consolidate single shared data hook |
| 7 | 8 | Deduplicate budget engine |
| 8 | 9 | Extract year-grid subtotal logic |
| 9 | 10 | Merge YearGridView (still deferred, still gated) |
| 10 | 11 | Cleanup pass |

All task content is preserved verbatim — only numbering, ordering, and
cross-references have changed.

## Ground rules for whoever executes this plan

1. **Audit before fix.** Before touching a task's files, re-read the relevant
   code and confirm the audit's description of the problem still matches
   reality. Code may have moved since the audit was written.
2. **One task per session.** Do not start the next task in the same session
   unless explicitly told to. Each task should end in a working, testable state.
3. **Snapshot/compare before refactoring shared logic.** For any task that
   unifies two implementations, first write a test (or extend an existing one)
   that captures the current output of BOTH implementations side by side for a
   representative set of inputs, BEFORE unifying them. This is how we catch the
   cases where the two versions have already silently diverged.
4. **No behavior changes bundled with structural changes.** If while refactoring
   you find an actual bug (e.g. a genuine calculation divergence between bubble
   and pillar view), STOP, report it, and let us decide whether to fix it in
   this same session or file it separately. Don't silently "fix" it as part of
   a move/rename.
5. **Update this file after each task**: mark the task done, add a one-line
   summary of what changed, note any follow-up items discovered, and log any
   deviation from the plan.
6. **Do not merge YearGridView and PlanningYearGrid components** until every
   other task is done. That merge is explicitly deferred (see Task 10).

## Task list (in order)

### Task 1 — Confirm root-cause hypothesis for data mismatches (investigation only, no code changes)

Goal: Before refactoring anything, confirm whether the symptom that triggered
this audit (numbers/behavior feeling "off" in the Budget tab) is actually
caused by:
- (a) the duplicated R-override logic (bubble vs pillar list computing it
  independently — audit findings C1/H3), and/or
- (b) the mixed data sources in BubbleCanvas (tree from SQLite, popup data
  from Convex — finding H4), and/or
- (c) the local-first repository passing empty arrays for shared
  rules/goals/categories/transactions (Data Consistency Risk #3).

Deliverable: a short written note (in this doc, under "Findings log" below)
confirming or ruling out each hypothesis with a concrete repro or code trace.
No code changes in this session.

### Task 2 — Fix shared budget rules gap in local-first repository (Data Consistency Risk #3)

> **Unblocked 2026-07-22.** Task 1 confirmed hypothesis (c) as a severe,
> real user-facing bug — shared budget rules and goals are completely
> invisible in the local-first path. Explicit go-ahead has been given to
> proceed with implementation. The original gate ("confirm with us before
> starting") is lifted.

Flag as high priority if Task 1 confirms this is causing real user-facing
bugs (shared budgets invisible in local-first path). Otherwise, scope only —
this is explicitly a cross-cutting local-first gap, not strictly a Budget tab
UI problem. ~~Confirm with us before starting implementation; this may need its
own dedicated plan given sync engine involvement.~~ (Gate lifted — see note
above.)

### Task 3 — Investigate and resolve mixed Convex/SQLite data sources in BubbleCanvas (audit H4)

Depends on Task 1 findings. Goal: BubbleCanvas reads the budget tree from
SQLite (local-first) but reads transactions and recurring status from Convex
for the popup. This is a structural issue, not a quick fix — this session
should focus on scoping the fix, not necessarily completing it:

1. Determine what it would take for the local repository to surface
   transaction + recurring data with the same pillar-filtering logic the
   Convex queries provide.
2. If feasible in one session, implement it. If not, write up the scoped
   plan as a follow-up task (Task 3b) with concrete steps, and note this is
   part of the broader local-first migration (per memory: Phase 4 of that
   migration was paused — this may need to stay paused too; flag for
   discussion rather than assuming it should be done now).

### Task 4 — Unify leaf R-override computation (audit C1)

Goal: There are two independent implementations of per-pillar R override
computation: `computeLeafROverridesByPillar` (bubbleData.ts) and the inline
`leafRByPillar` in PillarListView.tsx. Extract one shared implementation.

Steps:
1. Write a comparison test that runs both current implementations against the
   same fixture data (several months, mixed pillars, at least one shared
   transaction) and asserts they currently agree — or documents where they
   don't.
2. Create `domains/finance/hooks/useLeafROverrides.ts` (or equivalent path —
   confirm actual domain folder structure first) implementing the logic once.
3. Point both BubbleCanvas and PillarListView at the new shared hook.
4. Delete the old duplicated implementations.
5. Re-run the comparison test plus existing unit tests (bubbleData.test.ts,
   pillarListLogic.test.ts) to confirm no regression.

### Task 5 — Unify "apply leaf R override" logic (audit H3)

Goal: `applyBubbleLeafROverride` (bubbleData.ts) and `applyPillarListR`
(pillarListLogic.ts) are identical logic. Merge into a single pure function in
`domains/finance/utils/budgetCalculations.ts` (create this file if it doesn't
exist yet) and update both call sites.

This is listed as "quick patch" effort in the audit — should be a small,
low-risk session. Good candidate to pair with Task 4 only if Task 4 finishes
early with time to spare; otherwise keep separate.

### Task 6 — Extract shared `hasDescendantInSet` and category-visibility helpers (audit "Logic Duplication" table)

Goal: `hasDescendantInSet` is privately duplicated in bubbleData.ts and
pillarListLogic.ts. Similarly `dataNodesInPillar` (bubble) and
`getVisibleLeafNodes` (pillar list) do overlapping work, with
`getVisibleLeafNodes` being the more robust version (handles mixed-pillar
categories via `pillarCategoryIds`).

Steps:
1. Move `hasDescendantInSet` to the shared utils file, single implementation.
2. Evaluate whether `dataNodesInPillar` can simply call `getVisibleLeafNodes`
   instead of maintaining separate logic. If behavior differs, document why
   before merging.

### Task 7 — Consolidate into a single shared data hook for bubbles + pillars

Goal: Tasks 4-6 extract individual duplicated functions into shared utilities,
but BubbleCanvas and PillarListView still each call their own combination of
hooks (useBudgetTree, useTransactions, useCachedQuery, plus the newly-shared
utilities) and assemble the final view-model independently. This task goes
one level further: create a single shared hook — e.g. `useBudgetPillarViewData
(monthKey)` — that internally uses the shared utilities from Tasks 4-6 and
returns ONE unified data shape (per-pillar totals, per-category R overrides,
visible leaf nodes, drill-in peer sets) that both BubbleCanvas and
PillarListView consume identically.

The two components should, after this task, differ ONLY in how they render
that data (SVG bubbles + wave-fill animation vs. cards/rows/progress bars) —
not in what data they compute or how they compute it.

Steps:
1. Confirm Tasks 4-6 are done first — this task assumes the shared utilities
   already exist.
2. Define the unified data shape needed by both views. Note: BubbleCanvas
   currently uses Convex directly for transaction/recurring popup data (H4) —
   decide whether this hook also owns that, or whether popup data stays a
   separate concern for now (recommend keeping it separate until Task 3
   resolves the mixed-source issue, to avoid conflating two different fixes).
3. Implement the hook, migrate BubbleCanvas to consume it (removing its inline
   useMemo computations per audit finding C3), migrate PillarListView to
   consume it.
4. Verify both views render identically to before for the same test data
   (visual/snapshot check plus existing unit tests).

This is a natural checkpoint before Task 3, since a single data hook makes it
much easier to fix the Convex/SQLite mixed-source problem in one place instead
of two.

### Task 8 — Deduplicate the local repository's copy of the budget engine (audit C2)

Goal: `lib/repositories/finance/budgetEngine.ts` (~1122 lines) is a manually
ported mirror of `convex/finance/budgetEngine.ts` and
`convex/finance/budgetTree.ts`, with type erosion (`as string ?? _id as string`,
`Array<Record<string, unknown>>`).

This is the largest task — split across multiple sessions if needed:
- 8a: Inventory exactly which functions differ between the Convex and local
  versions (there may be legitimate differences due to data shape — Convex
  `Doc` types vs plain objects — vs. accidental drift).
- 8b: Extract genuinely shared pure logic (e.g. `computePlannedForRule`,
  duplicated per audit M6) into a shared module that both Convex functions and
  the local repository import, if the runtime environments allow this
  (confirm Convex functions can import from a shared non-Convex-specific path).
  If Convex's bundling doesn't allow this, document why and propose the
  next-best option (e.g. a codegen step, or accept the duplication with a
  clear sync mechanism like a comment linking both files + a test that fails
  if they drift).
- 8c: Clean up type erosion once logic is deduplicated or clearly justified.

### Task 9 — Extract shared year-grid subtotal/row-layout logic (audit H1, M6 partial)

Goal: `YearGridView.tsx` (1299 lines) and `PlanningYearGrid.tsx` (904 lines)
have ~60-70% overlapping logic. `buildRowLayout` in yearGridLayout.ts is
already shared — good. Subtotal calculation is NOT shared (`SubtotalCells` in
YearGridView vs inline in PlanningYearGrid).

Steps:
1. Extract subtotal computation (the "visit function" with collapsed-parent
   logic) into a shared pure function, used by both components.
2. Do NOT merge the two components in this task. Stop here.

### Task 10 — (Deferred, do not start without explicit go-ahead) Merge YearGridView and PlanningYearGrid

Explicitly flagged high-risk in the audit (2200+ combined lines, keyboard
navigation, cell editing, optimistic updates, disclosure state, create-flow
modals). Only attempt after Tasks 1-9 are complete and shared helpers are
fully extracted. Needs its own dedicated planning session before any code is
touched — do not fold into a "quick" session.

### Task 10 — Scoping notes (pre-implementation)

> **Scope of this session:** investigation and written scoping only. No
> application code was changed. The actual merge remains gated until these
> notes are reviewed and explicit go-ahead is given.

#### 1. Current divergence inventory

The shared pure helpers (`buildRowLayout`, `computePillarSubtotals`) already
extracted in Tasks 9 and 11 are now consumed by both components. What
remains is structural, behavioral, and presentational divergence.

| Area | `YearGridView.tsx` | `PlanningYearGrid.tsx` | Category |
|------|--------------------|------------------------|----------|
| **Data ownership** | Self-contained: calls `useBudgetYearGrid`, `useRecurringYearGrid`, `useFinanceLoansSummary`, and `useCachedQuery(api['finance/budgetRules'].listBudgetRules…)` itself. | Receives `grid` and `recurring` as props; only fetches `categories` locally (`BudgetScreen.tsx:286`). | Behaviorally different on purpose (container vs. presentational). |
| **Year selector / SummaryBlock** | Embeds its own year selector (`goPrevYear`/`goNextYear`) and renders `<SummaryBlock grid={grid} loans={loans} />`. | No year selector or summary block; `BudgetScreen` owns both. | Cosmetic/prop-driven (can be optional). |
| **Column widths** | Fixed `NAME_COLUMN_WIDTH = 200`, `CELL_WIDTH = 86`. | Measures container via `onLayout` and computes responsive `cellWidth` / `nameWidth` from `useWindowDimensions`. | Cosmetic/prop-driven (`responsive={true}` or `width` prop). |
| **Current-month highlight** | Highlights current month in header with `borderLeftWidth/borderRightWidth: 2` on the header cells. | Overlays the current-month header cell with a semi-transparent `colors.primary` background and bold text. | Cosmetic/prop-driven (style variant). |
| **Quarter-end borders** | Not present. | Adds `borderRightWidth: 2.5` for Mar/Jun/Sep (`isQuarterEnd`). | Cosmetic/prop-driven. |
| **Alternating row stripes** | None; rows use `colors.card`. | Odd rows use `stripeBg = '#EBE8E0'` in both name and data cells. | Cosmetic/prop-driven. |
| **Name-cell edit affordance** | Leaf categories with a rule show a chevron and call `onEditCategory`; parents toggle disclosure. | Only parents toggle disclosure; leaf rules are **not** clickable for editing. | Behaviorally different on purpose. |
| **One-month override pencil** | Builds `oneMonthByCategoryMonth` / `oneMonthRuleIdByCategoryMonth` from `allRules`; passes `hasOneMonth` + `onPencilEdit` to `EditableBudgetCell`. | Not present. | Behaviorally different on purpose. |
| **Recurring sub-line in cell** | Passes `recurringAmount` to `EditableBudgetCell` so a small “Rec: X €” label appears. | Does not pass recurring amount. | Behaviorally different on purpose. |
| **Keyboard navigation** | Full focus model: `focusedCell`, `visibleRowOrder`, `onMove`, `onEnter`, arrow-key handling wired to `EditableBudgetCell`. | Not present. | Behaviorally different on purpose (and high-risk). |
| **Cell extra props** | Passes `isFocused`, `onMove`, `onEnter`. | Passes `deviation`, `showDeviation`, `stripeBg`, `quarterEnd`, `width`. | Mostly cosmetic/prop-driven; needs unified `EditableBudgetCell` usage. |
| **Subtotal rendering** | `SubtotalCells` shows plain planned sums via `computePillarSubtotals`. | `PillarSubtotalCells` shows planned sums **plus** deviation badges on each subtotal cell. | Behaviorally different on purpose. |
| **Deviation badges** | Not present. | `getDeviation` / `DeviationCell` / `PillarSubtotalCells` driven by `showDeviation` prop. | Behaviorally different on purpose. |
| **Loading / empty states** | Renders `finance.year_grid_loading` while loading and `finance.year_grid_empty` when no data. | Only renders empty state; loader is handled by `BudgetScreen`. | Cosmetic/prop-driven. |
| **Shape-month selection** | Picks the month with the most visible nodes (`planned > 0 \|\| realized !== 0`) and also a separate `firstMonthWithData` for `visibleRowOrder`. | Picks the month with the most visible nodes using the same filter, but no separate `firstMonthWithData` logic. | **Unclear why they differ** — likely historical; needs a decision. |

**Things that are now identical after Tasks 9/11:**
- Pillar order and labels.
- `buildRowLayout` for depth-first hierarchical rows.
- `computePillarSubtotals` for visible-leaf aggregation.
- The 6 unconditionally-constructed form hooks (`useBudgetRuleForm` × 4 + `useGoalForm` × 2) and `useYearGridCreate`.
- Modal wiring (`RuleTypePickerModal`, `BudgetRuleFormModal`, `GoalFormModal`).
- Basic two-pane layout (sticky left column + horizontal-scroll right pane).

**Items flagged as *unclear why they differ* — now decided:**
1. *Shape-month selection:* **Decision:** unify on a single shape-month helper; drop the separate `firstMonthWithData` pass. If keyboard navigation is enabled, the same helper will supply the row order. Implementation detail for 10c.
2. *Name-cell edit affordance for leaf rules:* **Decision:** keep as `enableLeafEdit` opt-in. The merged component will accept `enableLeafEdit?: boolean`, `onEditCategory?`, and the necessary `rules`/`categories` data from the caller. Default is off, matching current `PlanningYearGrid` behavior and preserving the option for future callers without adding dead code.
3. *Current-month highlight style:* **Decision:** use the `PlanningYearGrid` overlay style as the single implementation. The border-only highlight in `YearGridView` is superseded.

#### 2. Risk surface

| Concern | `YearGridView` | `PlanningYearGrid` | Merge risk |
|---------|----------------|--------------------|------------|
| **Keyboard navigation** | `focusedCell`, `visibleRowOrder`, `onMove`, `onEnter` plus `requestAnimationFrame` focus in `EditableBudgetCell`. | Not present. | **High** — focus state is ordering-sensitive and depends on the exact visible row set. Moving it behind a prop requires verifying arrow-key/Enter/Escape behavior end-to-end. |
| **Cell editing state** | Local `isEditing`/`draft` inside `EditableBudgetCell`; parent supplies `isFocused` + `onEnter`. | Same local edit state, but no focus/enter wiring. | **Medium** — `EditableBudgetCell` is already shared; the risk is in how the parent wires `onMove`/`onEnter` vs. `deviation`/`stripeBg`. |
| **Optimistic update wiring (M5)** | `EditableBudgetCell` optimistically updates `listBudgetRules` on `setBudgetForMonth`. | Same mutation is used when a cell is edited, but the component never reads `listBudgetRules`. | **Medium** — behavior is unchanged, but if we drop the rules-list lookup (one-month pencil), we need to confirm the optimistic update still has a cache key to update or is harmless. |
| **Disclosure / expand-collapse** | `collapsed` (pillars) + `collapsedParents` (parents). | `collapsedPillars` + `collapsedParents`. | **Low** — pure local state; just rename/standardize the type from `Set<string>` to `Set<Id<'finance_categories'>>`. |
| **6 unconditionally-constructed form hooks (M8)** | `useBudgetRuleForm` × 4 + `useGoalForm` × 2, all built before any early return. | Identical. | **High if reordered** — React hook order must stay stable. Any refactor must keep them before any conditional return. |
| **Modal / create-flow wiring** | `useYearGridCreate`, `RuleTypePickerModal`, `BudgetRuleFormModal`, `GoalFormModal`. | Identical. | **Low** — extract into a shared sub-component or custom hook. |
| **Data fetching ownership** | Fetches `grid`, `recurring`, `loans`, `allRules` internally. | Receives `grid`/`recurring` as props; fetches only `categories`. | **High** — merging the data layer incorrectly could duplicate subscriptions or break reactivity. Recommended: keep the merged component presentational and let the caller own data. |
| **Deviation computation** | Not present. | `getDeviation` compares planned vs. `actualRealized` for every cell and subtotal. | **Low** — self-contained pure helper; can be enabled with `showDeviation` prop. |
| **Responsive sizing** | Fixed widths. | Container-measured widths. | **Low** — can be driven by a `responsive` or `layout` prop. |

#### 3. External dependents

```
domains/finance/screens/BudgetScreen.tsx:286
  <PlanningYearGrid
    year={tableYear}
    grid={tableGrid.grid}
    recurring={tableRecurring.recurring}
    showDeviation={showDeviation}
  />
```

- **`PlanningYearGrid`** has **one caller**: `BudgetScreen.tsx`. It relies on props `year`, `grid`, `recurring`, and `showDeviation`.
- **`YearGridView`** has **no active callers**. It is still exported from `domains/finance/components/index.ts` line 43, but no file imports or renders it. Its public props are `year?`, `onEditCategory?`, and `onEditOneMonth?`.

**Public API that must survive in a merged component:**
- `year: number`
- `grid: BudgetYearGrid`
- `recurring?: RecurringYearGrid`
- `showDeviation?: boolean`

**API that can be made optional or removed:**
- `onEditCategory` / `onEditOneMonth` — currently unused. If we keep keyboard navigation / one-month pencil, we may optionally expose them; otherwise they can be dropped.

#### 4. Proposed merged component shape

Recommendation: a **single presentational component** (rename `PlanningYearGrid` → `YearGrid`) with optional feature flags, rather than two components or a heavy `variant` enum that hides unrelated behavior.

```ts
// Final API — frozen for 10a. No internal data fetching is allowed.
type YearGridProps = {
  year: number;
  grid: BudgetYearGrid;
  recurring?: RecurringYearGrid;
  /** Categories for the create flow and optional leaf-rule edit. Must be provided by the caller.
   *  Shape matches `listCategories`: raw flat list with `parentIds` and `isLeaf`. The component
   *  computes `depth` internally for the modal pickers. */
  categories: { id: Id<'finance_categories'>; name: string; parentIds?: Id<'finance_categories'>[]; isLeaf: boolean }[];
  showDeviation?: boolean;          // enables deviation badges
  responsiveColumns?: boolean;      // switches fixed widths ↔ container-measured widths
  enableKeyboardNav?: boolean;      // arrow-key focus + Enter to edit
  enableOneMonthPencil?: boolean;     // requires `rules` + `onEditOneMonth`; independent of `enableLeafEdit`
  enableLeafEdit?: boolean;           // requires `rules` + `onEditCategory`; independent of `enableOneMonthPencil`
  /** Show the recurring reference sub-line inside each data cell. Default false to match the old PlanningYearGrid behavior. */
  showRecurringSubline?: boolean;
  onEditCategory?: (categoryId: Id<'finance_categories'>) => void;
  onEditOneMonth?: (ruleId: Id<'finance_budget_rules'>) => void;
  rules?: { ruleId: Id<'finance_budget_rules'>; categoryId: Id<'finance_categories'>; kind: 'fixed' | 'goal' | 'one_month'; monthKey?: string }[];
  summaryLoans?: YearlyLoansSummary; // render SummaryBlock when provided
  loading?: boolean;                // if undefined, component shows its own spinner
};
```

- **Core layout and shared helpers:** `buildRowLayout`, `computePillarSubtotals`, the left/right pane, section headers, and the create-flow modals become the merged component’s body.
- **Deviation / Planning features:** live behind `showDeviation` and are pure presentational additions.
- **Keyboard / YearGridView features:** live behind `enableKeyboardNav` + `enableOneMonthPencil` and require the caller to pass `rules` and the edit callbacks.
- **Data fetching:** remove all internal fetching from the merged component. `BudgetScreen` will pass `grid`, `recurring`, and `showDeviation`; a future caller that wants the full `YearGridView` behavior can pass `rules`, `summaryLoans`, etc.
- **Year selector / SummaryBlock:** move out of the component entirely. `BudgetScreen` already owns the year selector and deviation toggle; it can also own the summary block if desired.

This design lets us delete `YearGridView` and keep `PlanningYearGrid`’s simpler, prop-driven API, while absorbing the useful (but currently unused) `YearGridView` features as opt-ins.

#### 10a — Dead-code confirmation + public API freeze

This section records the completion of sub-task 10a.

**Dead-code confirmation**

A fresh search for `YearGridView` confirms it has no active callers:
- `domains/finance/components/index.ts:43` still re-exports it, but no other file imports or renders it.
- `domains/finance/components/budget/yearGridSubtotals.test.ts` and inline comments in `yearGridLayout.ts`/`yearGridSubtotals.ts` mention `YearGridView` only as historical context.
- `domains/finance/screens/BudgetScreen.tsx` uses `PlanningYearGrid`, not `YearGridView`.
- No test file mounts or imports `YearGridView`.

Therefore `YearGridView` can be safely deleted once the merged component is in place (step 10e).

**Decisions locked in 10a**

| Open item | Decision | Where implemented |
|---|---|---|
| Shape-month selection | Unify on a single shape-month helper; drop the separate `firstMonthWithData` pass. | 10c |
| Leaf-rule edit affordance | Keep as `enableLeafEdit` opt-in. Caller must pass `rules` + `onEditCategory`. Default off. | 10d/10e |
| Current-month highlight | Use `PlanningYearGrid` overlay style as the single implementation. | 10d |

**Public API surface (frozen)**

The merged component will be fully presentational with zero internal data fetching. `BudgetScreen` (or any future caller) owns `grid`, `recurring`, `rules`, `loans`, and `categories` and passes them via props.

`type YearGridProps` — see section 4 above.

**Hard constraints for 10b–10f**

1. No `useBudgetYearGrid`, `useRecurringYearGrid`, `useFinanceLoansSummary`, `useCachedQuery`, or other data-fetching hook may be added inside the merged component.
2. `categories` must be passed as a prop and already be in the flat/tree shape the create modals expect.
3. Optional features (`enableKeyboardNav`, `enableOneMonthPencil`, `enableLeafEdit`) must be truly opt-in: when disabled, the merged component must render the same as `PlanningYearGrid` today.
4. `showDeviation` remains purely presentational and must not affect keyboard/focus behavior.
5. The existing 6 form hooks and `useYearGridCreate` must still be constructed unconditionally before any early return.

#### 5. Test plan for the merge itself

Because the merge is mostly UI/interaction behavior, the following manual checklist should be run on a dev build (or web build with mouse/keyboard) **before** deleting `YearGridView` and **after** the merged component lands.

**Setup:** seed a year with income, expense, savings, investment, parent/child categories, at least one recurring rule, one `one_month` override, and one loan.

- [ ] **Cell edit + save:** tap/click a cell, type a new amount, press Enter/blur. Verify the cell updates immediately (optimistic), the rules list updates, and the summary / subtotals recompute.
- [ ] **Cell edit + cancel:** press Escape (web) or tap outside. Verify the cell reverts to the live amount.
- [ ] **One-month pencil:** in a view with `enableOneMonthPencil`, verify the pencil icon appears only on cells with a one-month rule and opens the full rule form.
- [ ] **Keyboard navigation (if retained):** use arrow keys to move focus between cells; press Enter to open edit; press Escape to cancel. Verify focus stays in sync with expand/collapse state.
- [ ] **Expand/collapse pillar:** tap a section header; verify rows hide, subtotal row remains, and the chevron flips. Tap again to expand.
- [ ] **Expand/collapse parent:** tap a parent category row; verify children hide and the parent row shows the aggregate. Verify subtotals update.
- [ ] **Switch year:** click prev/next year. Verify grid reloads, current-month highlight moves, and no stale focus/keyboard state remains.
- [ ] **Create flow:** tap the `+` in a section header; choose Fixed or Goal; fill and save. Verify the new rule/goal appears in the grid and modals close cleanly.
- [ ] **Deviation toggle:** in Planning mode, toggle `showDeviation`. Verify badges appear/disappear on both data cells and subtotal cells without changing numbers.
- [ ] **Responsive resize (web):** resize the browser window; verify column widths recalculate and the layout does not overflow.
- [ ] **Snapshot comparison:** generate a snapshot of both the old `YearGridView` and the old `PlanningYearGrid` with the same fixture data, then compare with the merged output. Differences should only be intentional (e.g., removed duplicate year selector).

#### 6. Recommended sequencing

Do **not** attempt a single big-bang replacement. The smallest safe increments, once go-ahead is given, would be:

1. **10a — Dead-code confirmation + public API freeze.** Verify `YearGridView` has no hidden callers; lock the merged component’s prop surface. Update `components/index.ts` export only when the new component is ready.
2. **10b — Extract pure presentational pieces without behavior changes.** Pull out shared JSX such as `YearGridSectionHeader`, `YearGridNameCell`, `YearGridMonthHeader`, and `YearGridCreateModals`. Keep both components rendering as before while delegating to the new primitives.
3. **10c — Unify disclosure state and types.** Rename `collapsedPillars`/`collapsed` and standardize `collapsedParents` to `Set<Id<'finance_categories'>>`. Add a comparison test or snapshot to prove subtotals still match.
4. **10d — Merge the component shell.** Choose the final component file name, move the `PlanningYearGrid` body into it, and add the optional `YearGridView` features behind flags (`enableKeyboardNav`, `enableOneMonthPencil`, etc.). Wire `BudgetScreen` to the new component.
5. **10e — Delete `YearGridView` and clean exports.** Once the new component passes the manual checklist and no `YearGridView` caller remains, remove the old file and update the barrel export.
6. **10f — Regression run.** Run `npx tsc --noEmit`, `npm run lint`, `npm run check-domains`, and the manual checklist above. Only then update the plan doc and mark Task 10 done.

No executable sub-tasks have been created yet; this sequencing is a planning artifact for review.

### Task 11 — Cleanup pass (minor findings, can be batched into one session)

Batch the audit's MINOR-severity findings into a single low-risk cleanup
session:
- N1: remove `void currentUserId; void colors;` dead suppressions in
  BudgetScreen.tsx if confirmed genuinely unused.
- N2: remove redundant loading guard in BubbleCanvas.tsx.
- N4: have `countVisibleRows` derive from the same filtered set as
  `getVisibleLeafNodes` instead of re-scanning.
- M4: replace `any` type on `recurringStatus` in PillarListView.tsx with a
  proper type.
- M7: extract the repeated `toMonthKey`/`defaultMonthKey` pattern
  (useBudgets.ts, usePillarBubbleView.ts, useBudgetTree.ts) into one shared
  utility.

Only do this after the structural tasks above, so it doesn't create merge
noise while bigger refactors are in flight.

### Task 12 — Grant-type-aware filtering for shared budget data (follow-up from Task 2)

Goal: Task 2 added `loadSharedBudgetData()` to the local-first repository to
fix shared rules/goals/recurring being completely invisible. However, per its
own implementation notes, the local version is a **superset** compared to the
Convex path: it loads ALL active rules/goals/recurring from any owner the
user has ANY finance-domain grant with, rather than scoping by grant type the
way Convex does (account grant → all of that owner's rules; category grant →
only rules for that category's subtree; budget grant → only budget rules).

This means a user could see budget rules or goals for categories they were
not explicitly granted access to, if they have a narrower grant (e.g. a
single shared account) with that owner.

Steps:
1. Re-read the Convex implementation of grant-type scoping (referenced in
   Task 2's notes — `collectSharedDocs` and the snapshot/grant system in
   `convex/finance/budgetEngine.ts` and related sharing modules) to confirm
   exactly how grant type maps to visible data today.
2. Write a test that constructs a user with a narrow grant (e.g. account-only)
   to another user who also has unrelated budget rules/goals outside that
   grant's scope, and confirms whether the CURRENT local implementation
   incorrectly surfaces those out-of-scope rules/goals. This should fail
   before the fix and pass after — confirming this is a real bug, not just a
   theoretical one, before spending effort on it.
3. If step 2 confirms a real leak: modify `loadSharedBudgetData` in
   `lib/repositories/finance/budgetEngineRepository.ts` to filter by grant
   type, matching Convex's scoping rules, instead of loading everything from
   any granting owner.
4. If step 2 does NOT reproduce a leak (e.g. because all grant types in
   practice already scope to full account/budget access in this app's data
   model), document why in the Findings log and close this task without a
   code change — do not filter something that isn't actually broken.
5. Update existing Task 2 tests plus new tests to cover the grant-type
   scoping behavior.

This task should NOT touch UI components — it's scoped entirely to the
repository layer.

## Explicitly out of scope for this plan

- Any rewrite of the bubble/pillar/table UI from scratch.
- Performance optimizations not directly tied to the duplication fixes above
  (e.g. memoizing `Bubble.tsx` SVG content, reducing Convex subscription
  count) — these are real findings (M1, M3, Performance Concerns #5) but
  should be a separate, later pass once the logic is unified. Trying to
  optimize duplicated code first just means optimizing it twice.
- The YearGridView/PlanningYearGrid component merge (Task 10) beyond scoping.

## Progress log

_(Update this section after every session. One entry per task.)_

| Task | Status | Date | Summary | Follow-ups filed |
|------|--------|------|---------|-------------------|
| 1    | Done | 2026-07-22 | Confirmed all 3 root-cause hypotheses with code traces; no code changes. | Hypothesis (b) is broader than expected — popup also reads categories from Convex. |
| 2    | Done | 2026-07-22 | Added `loadSharedBudgetData()` to budgetEngineRepository; wired into all 3 query methods replacing hardcoded empty shared arrays. | Follow-up: local path loads all grant-owner rules (not grant-type-scoped like Convex). |
| 3    | Done | 2026-07-22 | Replaced Convex `listRecurring` with local `recurringRepository.listRecurringStatus` in BubbleCanvas, PillarListView, TransactionsSheet. Fixed `lte`→`lt` boundary bug. | Task 3b (done): TransactionsSheet Convex `listCategories` replaced with local `useFinanceCategories`. |
| 3b   | Done | 2026-07-22 | Replaced Convex `listCategories` with local `useFinanceCategories` in TransactionsSheet. TransactionsSheet is now fully local-first (zero Convex queries). | None. |
| 4    | Done | 2026-07-22 | Extracted shared `useLeafROverrides` hook wrapping `computeLeafROverridesByPillar`. Replaced inline `useMemo` in both BubbleCanvas and PillarListView. | Minor: `ingresosR` useMemo in BubbleCanvas still inlines `recurringData` expression — cosmetic, out of scope. |
| 5    | Done | 2026-07-22 | Merged `applyBubbleLeafROverride` and `applyPillarListR` into shared `applyLeafROverride` in `domains/finance/utils/budgetCalculations.ts`. Updated BubbleCanvas and PillarCategoryList call sites, removed old functions, added unit tests. Comparison test confirmed both legacy implementations produced identical output before unification. | None. |
| 6    | Done | 2026-07-22 | Extracted shared `hasDescendantInSet` into `domains/finance/utils/budgetCalculations.ts`; updated bubbleData.ts and pillarListLogic.ts imports. Simplified bubble root-level filter using the shared self-check. Added unit tests including cycle handling. Evaluated `dataNodesInPillar` vs `getVisibleLeafNodes` and left them separate — semantics differ (bubble includes container-children; pillar list uses top-level only). | None. |
| 7    | Done | 2026-07-22 | Created shared `useBudgetPillarViewData` hook; migrated BubbleCanvas and PillarListView/PillarCategoryList to consume it; both views now share the same data assembly (tree, transactions, recurring, leaf R overrides, pillar totals, drill-in rows). | None. |
| 8    | Done | 2026-07-22 | Extracted shared `convex/finance/budgetMath.ts` with `getMonthlyAmount`, `expectedOccurrencesInMonth`, `isBudgetedTransaction`; both Convex and local-first engine now import from it. 77 targeted tests passed; lint and domain-boundary checks clean. | Remaining duplicates: `planMonthlyContribution`, `realizedForRule`, `computePlannedForRule`, and the larger `buildPillarBubbleView`/`buildTreeForMonth` bodies. |
| 9    | Done | 2026-07-22 | Extracted shared `computePillarSubtotals` into `yearGridSubtotals.ts`; comparison tests confirm both legacy `SubtotalCells` and `PillarSubtotalCells` algorithms match. Updated `YearGridView` and `PlanningYearGrid` to consume it. | None. |
| 10 | 10c done — awaiting 10d | 2026-07-22 | Standardized `collapsedParents` to `Set<Id<'finance_categories'>>` across `YearGrid`, `yearGridLayout`, and `yearGridSubtotals`; added `asCategoryId` helper to centralize string→Id casts; updated `YearGridCreateModalsProps.categoryTree` id type; added `mkCollapsedSet` test helper and typed-vs-string comparison test; tests, tsc, lint, and domain-boundary checks pass. | 10d: extract tiny `asCategoryId` helper to a shared utility or keep inline per-file; audit remaining keyboard nav / EditableBudgetCell optimistic-update duplication. |
| 11   | Done | 2026-07-22 | Cleanup pass: removed dead suppressions in BudgetScreen; simplified BubbleCanvas loading guard; rewrote `countVisibleRows` to derive from `getVisibleLeafNodes`; shared `defaultMonthKey`/`toMonthKey` via `useFinanceDashboard`. M4 (`recurringStatus: any` in PillarListView) already resolved by earlier tasks. | None. |
| 12   | Done | 2026-07-22 | Made `loadSharedBudgetData` grant-type-aware (account→all owner rules + account recurring; category→category subtree rules/goals; budget→budget rules/goals; store→none). Added functional tests with in-memory fake DB that fail before the fix and pass after. | None. |

## Findings log

### Task 1 — Root-cause hypothesis confirmation (2026-07-22)

**Method:** code trace of the live data-flow paths in BubbleCanvas,
PillarListView, TransactionsSheet, `useBudgetTree`, `useTransactions`,
`budgetEngineRepository`, and the pure computation modules
(`bubbleData.ts`, `pillarListLogic.ts`, `filteredRealized.ts`).
No code changes were made.

---

#### Hypothesis (a) — Duplicated R-override logic (C1/H3)

**Verdict: CONFIRMED as duplication, REFUTED as a current symptom source.**

There are indeed two independent implementations of the per-pillar leaf R
override map:

1. **`computeLeafROverridesByPillar`** (`bubbleData.ts:92`) — used by
   `BubbleCanvas`.
2. **Inline `leafRByPillar`** (`PillarListView.tsx:101`) — used by
   `PillarListView`.

Both walk the exact same category ID sets (`tree.incomeCategoryIds`,
`tree.expenseCategoryIds`, savings/investment pillar nodes) and call the
**same** `computeRealizedForCategoryPillar` from `filteredRealized.ts`.
The loop bodies are line-for-line identical — the only difference is the
type annotation (`Record<PillarKind, …>` vs `Record<string, …>`).

Similarly, `applyBubbleLeafROverride` (`bubbleData.ts:367`) and
`applyPillarListR` (`pillarListLogic.ts:231`) are identical logic on
different types (`BubbleNode` has `R`/`hasChildren`; `BudgetTreeNode` has
`realized`/`childIds`).

**Why this is NOT causing current mismatches:** both implementations
receive the same inputs — `useTransactions({ monthKey })` for transactions
and `useCachedQuery(api['finance/recurring'].listRecurring, …)` for
recurring status — and call the same pure function. The outputs are
guaranteed identical today. The duplication is a **maintenance hazard**
(drift risk), not a current symptom. Tasks 4 and 5 address this.

---

#### Hypothesis (b) — Mixed Convex/SQLite data sources in BubbleCanvas (H4)

**Verdict: CONFIRMED — and broader than the audit described.**

`BubbleCanvas` reads from three data sources:

| Data | Source | Module |
|------|--------|--------|
| Budget tree (P, R aggregates, category hierarchy) | **Local SQLite** | `useBudgetTree` → `budgetEngineRepository.getBudgetTree()` |
| Transactions (posted) | **Local SQLite** | `useTransactions` → `transactionRepository.list()` |
| Recurring status (pending) | **Convex** (live subscription) | `useCachedQuery(api['finance/recurring'].listRecurring, …)` |

The R-override computation (`computeLeafROverridesByPillar`) merges
local transactions with Convex recurring status. If a recurring was
created/edited locally but not yet synced (or vice versa), the pending
R will be stale relative to the posted transactions — producing a
mismatch between the bubble's R and the popup's R.

**Broader than audit:** the popup (`TransactionsSheet.tsx`) has the same
mixed-source pattern AND adds a fourth source:

| Data | Source |
|------|--------|
| Transactions | **Local SQLite** (`useTransactions`) |
| Categories (for aggregate descendant walk) | **Convex** (`useCachedQuery(api['finance/categories'].listCategories)`) |
| Recurring status | **Convex** (`useCachedQuery(api['finance/recurring'].listRecurring)`) |
| Accounts | **Convex** (`useVisibleAccounts`) |

The aggregate popup walks the **Convex** category tree to find
descendants, then filters **local SQLite** transactions by those
descendant IDs. If a category exists in Convex but not yet in local
SQLite (or has a different ID after sync), the popup could list wrong
categories or miss transactions.

**Scope note for Task 3:** fixing this requires either (1) moving
recurring + categories to local-first reads, or (2) accepting the mix
and adding a consistency guard. A local `recurringRepository` already
exists (`lib/repositories/finance/recurringRepository.ts`) and is used
by `useRecurringYearGrid` and `useRecurringForm` — so the local path is
available. The popup's category list also has a local repository
(`categoryRepository`). The fix is feasible but touches multiple
components.

---

#### Hypothesis (c) — Empty shared arrays in local-first repository (Data Consistency Risk #3)

**Verdict: CONFIRMED — real, user-facing bug for shared-budget users.**

`budgetEngineRepository.ts` hardcodes empty arrays for ALL shared data
in all three query methods:

```ts
// getPillarBubbleView (line ~245)
sharedRules: [],
sharedGoals: [],
sharedCategories: [],
sharedTransactions: [],

// getBudgetTree (line ~290)
sharedRules: [],
sharedGoals: [],
sharedCategories: [],
sharedRecurring: [],

// getBudgetTreeForYear (line ~355)
sharedRules: [],
sharedGoals: [],
sharedCategories: [],
sharedRecurring: [],
```

The Convex counterpart (`convex/finance/budgetEngine.ts:124-127`)
properly loads shared data:
```ts
const sharedRules = collectSharedDocs(sharedSnapshots, (s) => s.budgetRules);
const sharedGoals = collectSharedDocs(sharedSnapshots, (s) => s.goals);
const sharedCategories = collectSharedDocs(sharedSnapshots, (s) => s.categories);
const sharedTransactions = collectSharedDocs(sharedSnapshots, (s) => s.transactions);
```

With empty shared arrays, the budget engine's `buildPillarBubbleView` /
`buildTreeForMonth` will **never** include shared rules, goals,
categories, or transactions. Any user viewing a shared budget (via a
share grant) will see those shared items completely missing from the
Budget tab (bubble, pillar list, and year grid).

**Partial mitigations already present (do not fully fix the issue):**
- `loadTransactionsInRange` does fetch transactions from shared
  accounts (`t.userId !== userId && accountIds.has(t.accountId)`), but
  passes them as `transactions`, not `sharedTransactions`. The engine
  treats these arrays differently.
- `loadCategories` loads ALL categories without a `userId` filter, so
  shared categories may appear if they were synced to local SQLite —
  but this is incidental, not a proper shared-data implementation.
- `loadRecurring` similarly loads recurrings from shared accounts.

**Impact:** shared budget rules (planned amounts) and shared goals are
**completely invisible** — there is no incidental mitigation for these.
This directly causes the "numbers feel off" symptom for any user with
shared budgets.

**This confirms Task 2 is high priority** — go-ahead has been given
(2026-07-22); the gate is lifted.

---

#### Summary

| Hypothesis | Confirmed? | Causes current user-facing bugs? |
|-----------|-----------|----------------------------------|
| (a) Duplicated R-override logic | Duplication confirmed | No — outputs are identical today (drift risk only) |
| (b) Mixed Convex/SQLite sources | Confirmed | Yes — potential staleness when local/remote out of sync; popup also mixes category sources |
| (c) Empty shared arrays | Confirmed | **Yes — severe** — shared rules/goals completely invisible in local-first path |

**Recommended priority order (now reflected in the task list):** (c) →
Task 2 (high impact) → (b) → Task 3 (structural, scoping first) → (a)
→ Tasks 4/5 (maintenance, no current symptom).

---

### Task 2 — Implementation notes (2026-07-22)

**What changed:**
- `lib/repositories/finance/budgetEngineRepository.ts`: Added
  `loadSharedBudgetData(userId)` — queries the local `share_grants` table
  for finance-domain grants where the user is the grantee, collects unique
  owner IDs, and loads those owners' active budget rules, goals, and
  recurring via `inArray` SQL filters.
- Wired `loadSharedBudgetData` into all three query methods
  (`getPillarBubbleView`, `getBudgetTree`, `getBudgetTreeForYear`),
  replacing the hardcoded `sharedRules: []`, `sharedGoals: []`,
  `sharedRecurring: []` arrays.
- `sharedCategories` remains `[]` intentionally — `loadCategories` already
  loads ALL categories from local SQLite without a `userId` filter, so
  shared categories are already present in the `categories` array.
- `sharedTransactions` remains `[]` intentionally — matches Convex
  behavior where `SharedFinanceSnapshot.transactions` is always empty
  (transactions on shared accounts flow through the unified account-id
  transaction loaders, `loadTransactionsInRange` already handles this).
- Added `lib/repositories/finance/budgetEngineRepository.test.ts` —
  10 source-contract tests verifying the function exists, queries grants
  correctly, uses `inArray`, wires into all 3 methods, and no longer
  hardcodes empty shared arrays.

**Known limitation (follow-up item):**
The local path loads ALL active rules/goals/recurring from any owner who
has ANY finance grant with the user. The Convex path scopes shared data by
grant type (account → all owner rules, category → subtree rules, budget →
budget rules). The local version is a **superset** — it may surface budget
rules for categories the grantee doesn't have explicit access to. This is
strictly better than the previous behavior (everything invisible) and the
engine deduplicates by ID, but a future task could add grant-type-aware
filtering for precision.

No real bugs were found during this task (ground rule 4).

---

### Task 12 — Implementation notes (2026-07-22)

**What changed:**
- `lib/repositories/finance/budgetEngineRepository.ts`:
  - Made `loadSharedBudgetData` grant-type-aware, matching the Convex
    `loadSharedFinanceSnapshots` scoping rules.
  - Account grants now expose all active budget rules/goals for the
    owner, but recurring is limited to the granted account only.
  - Category grants expose rules/goals for the granted category and
    its descendants (via `convexId`/`parentIds` traversal), with no
    recurring included.
  - Budget grants expose only rules belonging to that budget and goals
    reachable through those rules.
  - Store grants expose no shared budget data.
  - Exported `loadSharedBudgetData` so it can be functionally tested.
- `lib/repositories/finance/budgetEngineRepository.test.ts`:
  - Added a grant-aware in-memory fake DB and functional tests for
    category, account, budget, and store grants.
  - Tests fail under the old owner-only filter and pass under the new
    grant-type-aware filter, confirming the leak was real.

**Bug confirmed and fixed (ground rule 4):**
The previous implementation loaded ALL active rules/goals/recurring from
any owner who had granted the user ANY finance-domain share grant. This
was a real leak: a user with only an account grant to another user could
see that owner's budget rules/goals for categories unrelated to the shared
account. The new filter scopes data by grant type, matching Convex.

**Verification:**
- 14/14 tests in `budgetEngineRepository.test.ts` pass.
- No TypeScript errors in the touched files.
- Lint and domain-boundary checks pass.
- Full-project `tsc --noEmit` still reports pre-existing errors outside
  these files; this change did not introduce new type errors.

---

### Task 3 — Implementation notes (2026-07-22)

**What changed:**
- `lib/repositories/finance/recurringRepository.ts`: Added
  `listRecurringStatus(userId, monthKey?)` — loads own active recurring
  + recurring on shared accounts from local SQLite, computes
  `actualAmount` (sum of transactions by `recurringId` in the given
  month). Returns `{ recurring: RecurringStatusRow[] }` matching the
  Convex `listRecurring` query shape.
- `domains/finance/hooks/useRecurringStatus.ts` (new): Hook that calls
  `recurringRepository.listRecurringStatus` with `useSwipeableTab`
  reactivity (`refreshKey` + `writeCount`). Returns
  `{ recurring, isLoading }`.
- `domains/finance/hooks/index.ts`: Exported `useRecurringStatus` and
  `RecurringStatusRow` type from the hooks barrel.
- `domains/finance/components/bubble/BubbleCanvas.tsx`: Replaced
  `useCachedQuery(api['finance/recurring'].listRecurring, ...)` with
  `useRecurringStatus(monthKey)`. Wrapped result as
  `recurringStatus.recurring ? { recurring: recurringStatus.recurring } : undefined`
  to match the shape expected by `computeRealizedForPillar` /
  `computeRealizedForCategoryPillar`.
- `domains/finance/components/budget/PillarListView.tsx`: Same
  replacement.
- `domains/finance/components/bubble/TransactionsSheet.tsx`: Same
  replacement for recurring. The Convex `listCategories` query is
  **intentionally kept** (deferred to Task 3b) — it's used for the
  aggregate descendant walk and the transaction form's parent selector,
  which is a more complex migration.
- `domains/finance/hooks/useRecurringStatus.test.ts` (new): 19
  source-contract tests verifying the hook exists, imports
  `recurringRepository`, uses `useSwipeableTab`, the repository function
  computes `actualAmount`, loads shared-account recurring, filters
  billing_cycle rows, uses `lt` (not `lte`) for the exclusive end
  boundary, and all 3 components no longer use
  `useCachedQuery(api['finance/recurring'].listRecurring)`.

**Bug found and fixed (per ground rule 4):**
The initial implementation used `lte(financeTransactions.dayKey,
endDayKeyExclusive)` for the month-range transaction query.
`monthDayKeyRange` returns `endDayKeyExclusive` as the first day of the
**next** month (an exclusive boundary). Using `lte` (≤) would incorrectly
include transactions from the first day of the next month. Fixed to
`lt` (<). This was caught by the code reviewer before commit and fixed
in the same session — no separate bug report needed.

**Follow-up (Task 3b):**
`TransactionsSheet.tsx` still uses
`useCachedQuery(api['finance/categories'].listCategories)` for:
1. The aggregate descendant walk (finding child categories to sum
   transactions across).
2. The transaction form's parent-category selector.

A local `categoryRepository` exists, but the migration is more complex
because the aggregate walk depends on the full category tree shape
(parent-child relationships). This should be a separate scoped task.

No other real bugs were found during this task.

---

### Task 3b — Implementation notes (2026-07-22)

**What changed:**
- `lib/repositories/finance/categoryRepository.ts`: Added
  `listAll()` — loads ALL categories from local SQLite without a
  `userId` filter, filtering out `isSystem` categories. Matches the
  Convex `listCategories` query behavior (owned + shared, system
  filtered). Exported in the repository object.
- `domains/finance/hooks/useFinanceCategories.ts` (new): Hook that
  calls `categoryRepository.listAll()` with `useSwipeableTab`
  reactivity (`refreshKey` + `writeCount`). Returns
  `{ categories, isLoading }`.
- `domains/finance/hooks/index.ts`: Exported `useFinanceCategories`
  from the hooks barrel.
- `domains/finance/components/bubble/TransactionsSheet.tsx`:
  Replaced `useCachedQuery(api['finance/categories'].listCategories, scopeQueryParams)`
  with `useFinanceCategories()`. Removed now-unused imports:
  `useCachedQuery`, `api` (kept `type Id`), `useFinanceScope`,
  `scopeQueryParams`. **TransactionsSheet is now fully local-first
  with zero Convex queries.**
- `domains/finance/hooks/useFinanceCategories.test.ts` (new): 12
  source-contract tests verifying the hook exists, imports
  `categoryRepository`, calls `listAll`, uses `useSwipeableTab`,
  returns the right shape, `listAll` filters `isSystem`, does NOT
  filter by `userId`, and TransactionsSheet no longer uses Convex
  queries.
- `domains/finance/hooks/useRecurringStatus.test.ts`: Updated
  Task 3b assertions — TransactionsSheet no longer contains
  `api['finance/categories'].listCategories` or `api as any`.

**Design decision — `listAll` vs userId-filtered + grants:**
The Convex `listCategories` query loads owned + shared categories via
the grant/snapshot system (`collectSharedDocs`). The local equivalent
loads ALL categories without a `userId` filter. This works because:
1. `budgetEngineRepository.loadCategories` already does the same
   (loads all without filter) — so the budget tree already includes
   shared categories from local SQLite.
2. Shared categories are synced to the local DB by their owner's
   `userId` via the sync engine.
3. The popup must see the same categories the budget tree sees —
   using `listAll` ensures alignment.

This is consistent with the existing `loadCategories` pattern in
`budgetEngineRepository` and the `categoryRepository.list(userId)`
calls in `useFinanceScreenData` (which also cast to `any[]` and use
the full set).

No real bugs were found during this task (ground rule 4).

---

### Task 4 — Implementation notes (2026-07-22)

**What changed:**
- `domains/finance/hooks/useLeafROverrides.ts` (new): Shared hook
  wrapping `computeLeafROverridesByPillar` (from `bubbleData.ts`) in
  `useMemo` with a null-tree guard. Returns
  `Record<PillarKind, Record<string, number>>` — the per-pillar map
  of categoryId → pillar-scoped R. When `tree` is null, returns empty
  maps for all pillars.
- `domains/finance/hooks/index.ts`: Exported `useLeafROverrides`.
- `domains/finance/components/bubble/BubbleCanvas.tsx`: Replaced
  inline `useMemo` calling `computeLeafROverridesByPillar` with the
  shared `useLeafROverrides` hook. Extracted `recurringData`
  variable (previously inlined in the useMemo). Removed unused
  `computeLeafROverridesByPillar` import.
- `domains/finance/components/budget/PillarListView.tsx`: Replaced
  inline `leafRByPillar` `useMemo` (which duplicated the exact same
  logic as `computeLeafROverridesByPillar`) with the shared
  `useLeafROverrides` hook. Removed unused
  `computeRealizedForCategoryPillar` import.
- `domains/finance/hooks/useLeafROverrides.test.ts` (new): 13 tests —
  6 comparison tests (ground rule 3) verifying both implementations
  produce identical output for mixed-pillar, empty, savings, and
  investment fixtures, plus 7 source-contract tests verifying the
  hook exists, imports the pure function, handles null tree, is
  exported, and both components use it.

**Comparison test (ground rule 3):**
Re-implemented the inline `leafRByPillar` logic from PillarListView
in the test file and asserted both implementations produce identical
output for four fixture scenarios:
1. Alquiler mixed-pillar (income + expense tx)
2. Empty transactions and recurrings
3. Savings node added
4. Investment node added

All four confirmed identical output — no drift between the two
implementations.

**Minor observation (not a bug, not fixed):**
The `ingresosR` `useMemo` in BubbleCanvas still inlines the
`recurringStatus.recurring ? { recurring: recurringStatus.recurring } : undefined`
expression instead of using the newly-extracted `recurringData`
variable. This is a cosmetic inconsistency — using `recurringData`
there would be a behavior change bundled with a structural change
(ground rule 4), so it was left as-is.

No real bugs were found during this task (ground rule 4).
