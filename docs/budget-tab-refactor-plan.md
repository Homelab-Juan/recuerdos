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
   other task is done. That merge is explicitly deferred (see Task 8).

## Task list (in order — do not reorder without discussion)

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

### Task 2 — Unify leaf R-override computation (audit C1)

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

### Task 3 — Unify "apply leaf R override" logic (audit H3)

Goal: `applyBubbleLeafROverride` (bubbleData.ts) and `applyPillarListR`
(pillarListLogic.ts) are identical logic. Merge into a single pure function in
`domains/finance/utils/budgetCalculations.ts` (create this file if it doesn't
exist yet) and update both call sites.

This is listed as "quick patch" effort in the audit — should be a small,
low-risk session. Good candidate to pair with Task 2 only if Task 2 finishes
early with time to spare; otherwise keep separate.

### Task 4 — Extract shared `hasDescendantInSet` and category-visibility helpers (audit "Logic Duplication" table)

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

### Task 4.5 — Consolidate into a single shared data hook for bubbles + pillars

Goal: Tasks 2-4 extract individual duplicated functions into shared utilities, 
but BubbleCanvas and PillarListView still each call their own combination of 
hooks (useBudgetTree, useTransactions, useCachedQuery, plus the newly-shared 
utilities) and assemble the final view-model independently. This task goes 
one level further: create a single shared hook — e.g. `useBudgetPillarViewData
(monthKey)` — that internally uses the shared utilities from Tasks 2-4 and 
returns ONE unified data shape (per-pillar totals, per-category R overrides, 
visible leaf nodes, drill-in peer sets) that both BubbleCanvas and 
PillarListView consume identically.

The two components should, after this task, differ ONLY in how they render 
that data (SVG bubbles + wave-fill animation vs. cards/rows/progress bars) — 
not in what data they compute or how they compute it.

Steps:
1. Confirm Tasks 2-4 are done first — this task assumes the shared utilities 
   already exist.
2. Define the unified data shape needed by both views. Note: BubbleCanvas 
   currently uses Convex directly for transaction/recurring popup data (H4) — 
   decide whether this hook also owns that, or whether popup data stays a 
   separate concern for now (recommend keeping it separate until Task 5 
   resolves the mixed-source issue, to avoid conflating two different fixes).
3. Implement the hook, migrate BubbleCanvas to consume it (removing its inline 
   useMemo computations per audit finding C3), migrate PillarListView to 
   consume it.
4. Verify both views render identically to before for the same test data 
   (visual/snapshot check plus existing unit tests).

This is a natural checkpoint before Task 5, since a single data hook makes it 
much easier to fix the Convex/SQLite mixed-source problem in one place instead 
of two.

### Task 5 — Investigate and resolve mixed Convex/SQLite data sources in BubbleCanvas (audit H4)

Depends on Task 1 findings. Goal: BubbleCanvas reads the budget tree from
SQLite (local-first) but reads transactions and recurring status from Convex
for the popup. This is a structural issue, not a quick fix — this session
should focus on scoping the fix, not necessarily completing it:

1. Determine what it would take for the local repository to surface
   transaction + recurring data with the same pillar-filtering logic the
   Convex queries provide.
2. If feasible in one session, implement it. If not, write up the scoped
   plan as a follow-up task (Task 5b) with concrete steps, and note this is
   part of the broader local-first migration (per memory: Phase 4 of that
   migration was paused — this may need to stay paused too; flag for
   discussion rather than assuming it should be done now).

### Task 6 — Fix shared budget rules gap in local-first repository (Data Consistency Risk #3)

Flag as high priority if Task 1 confirms this is causing real user-facing
bugs (shared budgets invisible in local-first path). Otherwise, scope only —
this is explicitly a cross-cutting local-first gap, not strictly a Budget tab
UI problem. Confirm with us before starting implementation; this may need its
own dedicated plan given sync engine involvement.

### Task 7 — Deduplicate the local repository's copy of the budget engine (audit C2)

Goal: `lib/repositories/finance/budgetEngine.ts` (~1122 lines) is a manually
ported mirror of `convex/finance/budgetEngine.ts` and
`convex/finance/budgetTree.ts`, with type erosion (`as string ?? _id as string`,
`Array<Record<string, unknown>>`).

This is the largest task — split across multiple sessions if needed:
- 7a: Inventory exactly which functions differ between the Convex and local
  versions (there may be legitimate differences due to data shape — Convex
  `Doc` types vs plain objects — vs. accidental drift).
- 7b: Extract genuinely shared pure logic (e.g. `computePlannedForRule`,
  duplicated per audit M6) into a shared module that both Convex functions and
  the local repository import, if the runtime environments allow this
  (confirm Convex functions can import from a shared non-Convex-specific path).
  If Convex's bundling doesn't allow this, document why and propose the
  next-best option (e.g. a codegen step, or accept the duplication with a
  clear sync mechanism like a comment linking both files + a test that fails
  if they drift).
- 7c: Clean up type erosion once logic is deduplicated or clearly justified.

### Task 8 — Extract shared year-grid subtotal/row-layout logic (audit H1, M6 partial)

Goal: `YearGridView.tsx` (1299 lines) and `PlanningYearGrid.tsx` (904 lines)
have ~60-70% overlapping logic. `buildRowLayout` in yearGridLayout.ts is
already shared — good. Subtotal calculation is NOT shared (`SubtotalCells` in
YearGridView vs inline in PlanningYearGrid).

Steps:
1. Extract subtotal computation (the "visit function" with collapsed-parent
   logic) into a shared pure function, used by both components.
2. Do NOT merge the two components in this task. Stop here.

### Task 9 — (Deferred, do not start without explicit go-ahead) Merge YearGridView and PlanningYearGrid

Explicitly flagged high-risk in the audit (2200+ combined lines, keyboard
navigation, cell editing, optimistic updates, disclosure state, create-flow
modals). Only attempt after Tasks 1-8 are complete and shared helpers are
fully extracted. Needs its own dedicated planning session before any code is
touched — do not fold into a "quick" session.

### Task 10 — Cleanup pass (minor findings, can be batched into one session)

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

## Explicitly out of scope for this plan

- Any rewrite of the bubble/pillar/table UI from scratch.
- Performance optimizations not directly tied to the duplication fixes above
  (e.g. memoizing `Bubble.tsx` SVG content, reducing Convex subscription
  count) — these are real findings (M1, M3, Performance Concerns #5) but
  should be a separate, later pass once the logic is unified. Trying to
  optimize duplicated code first just means optimizing it twice.
- The YearGridView/PlanningYearGrid component merge (Task 9) beyond scoping.

## Progress log

_(Update this section after every session. One entry per task.)_

| Task | Status | Date | Summary | Follow-ups filed |
|------|--------|------|---------|-------------------|
| 1    | Done | 2026-07-22 | Confirmed all 3 root-cause hypotheses with code traces; no code changes. | Hypothesis (b) is broader than expected — popup also reads categories from Convex. |
| 2    | Not started | | | |
| 3    | Not started | | | |
| 4    | Not started | | | |
| 5    | Not started | | | |
| 6    | Not started | | | |
| 7    | Not started | | | |
| 8    | Not started | | | |
| 9    | Blocked (deferred) | | | |
| 10   | Not started | | | |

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
(drift risk), not a current symptom. Tasks 2 and 3 address this.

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

**Scope note for Task 5:** fixing this requires either (1) moving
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

**This confirms Task 6 is high priority** — but per the plan, Task 6
requires explicit go-ahead before implementation due to sync engine
involvement.

---

#### Summary

| Hypothesis | Confirmed? | Causes current user-facing bugs? |
|-----------|-----------|----------------------------------|
| (a) Duplicated R-override logic | Duplication confirmed | No — outputs are identical today (drift risk only) |
| (b) Mixed Convex/SQLite sources | Confirmed | Yes — potential staleness when local/remote out of sync; popup also mixes category sources |
| (c) Empty shared arrays | Confirmed | **Yes — severe** — shared rules/goals completely invisible in local-first path |

**Recommended priority order:** (c) → Task 6 (high impact, but gated) →
(b) → Task 5 (structural, scoping first) → (a) → Tasks 2/3 (maintenance,
no current symptom).
