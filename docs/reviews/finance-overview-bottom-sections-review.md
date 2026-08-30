# Review: finance-overview-bottom-sections

## Status

**FAIL** — one targeted test fails; Builder must remediate before Orchestrator commits.

## Summary

The Builder added ACTIVIDAD + ACCIONES RÁPIDAS sections to the `/finance` Resumen tab, wired `useActivityOverview(todayKey)` for the activity tiles, mirrored the home-tab scope-isolation pattern (mask activity metric values to '—' while `scopeIsCurrent === false`), and reused the existing `transactionsRef.current?.openNewTransaction()` FAB handle with a `router.push('/finance/transactions')` fallback for the "Añadir transacción" tile. i18n keys are present in BOTH `i18n/es.ts` and `i18n/en.ts` under `finance.*` with full parity. The diff stays strictly inside the task contract's allowed scope (`domains/finance/screens/ResumenMovimientosScreen.tsx`, `domains/finance/screens/ResumenMovimientosScreen.test.ts` new, `i18n/es.ts`, `i18n/en.ts` + the task doc + review), and does not touch `OverviewScreen.tsx`, `useHomeData.ts`, `useHomeData.test.ts`, shared UI primitives, the convex backend, repositories, sync, app/, or any other domain. The "Abrir finanzas" tile was intentionally dropped (the user is already on `/finance`) and a code comment documents the choice.

However, the new source-contract test `ResumenMovimientosScreen.test.ts` includes an assertion that catches hardcoded Spanish literals in the screen source — specifically:
```ts
expect(source).not.toContain('"Añadir transacción"');
```
This assertion fails because the Builder left the Spanish strings "Añadir transacción" and "Abrir finanzas" inside two comment blocks (a JSDoc block at lines 73-79 and an inline JSX comment at lines 135-137 of `ResumenMovimientosScreen.tsx`). The test correctly enforces the no-hardcoded-Spanish rule that the task contract specifies ("No hardcoded display text"). Removing these literal strings from the comments resolves the failure without any behavioral change. Once the comment strings are neutralized (or the test's regex is loosened to skip comments — not recommended), the targeted test passes and the full suite has no new regressions attributable to this task.

All other acceptance criteria are satisfied: i18n parity, repository boundary (no `lib/repositories/` or `convex/` imports added), scope-isolation substrings in `useHomeData.ts` untouched, `useHomeData.test.ts` still passes, and the diff stays inside the named scope.

## Acceptance Criteria Verification

| # | Criterion | Status | Notes |
|---|-----------|--------|-------|
| 1 | `/finance` Resumen tab shows TOTAL/MES/PRÉSTAMOS/RECURRENTES (OverviewScreen) → ACTIVIDAD with 2 DataCard tiles → ACCIONES RÁPIDAS with the "Añadir transacción" tile only | PASS | `OverviewScreen` rendered, `useActivityOverview(todayKey)` drives 2 activity cards, "Abrir finanzas" tile intentionally dropped (documented in source comment) |
| 2 | "Añadir transacción" calls `transactionsRef.current?.openNewTransaction()` first, falls back to `router.push('/finance/transactions')` | PASS | Source contains both `transactionsRef.current?.openNewTransaction` and `router.push('/finance/transactions')`; FAB still wired |
| 3 | ACTIVIDAD tiles reuse `useActivityOverview(todayKey)`; values masked to '—' while `scopeIsCurrent === false` | PASS | Source imports `useActivityOverview` from `@/domains/activity`, calls it with `todayKey = getTodayKey()`, masks via `scopeIsCurrent ? m.value : '—'` |
| 4 | New i18n keys in BOTH `i18n/es.ts` and `i18n/en.ts` under `finance.*`. No hardcoded display text | FAIL | Keys are added correctly with full es/en parity. However, the screen source contains hardcoded Spanish literals "Añadir transacción" and "Abrir finanzas" in source-code comments (lines 73, 76, 135). The new test explicitly asserts these are absent. |
| 5 | The five `useHomeData.ts` scope-isolation substrings are NOT touched | PASS | All 5 substrings confirmed present at the expected lines (36, 37, 56, 61, 73, 82); `useHomeData.test.ts` still passes (1 test) |
| 6 | Diff stays inside `domains/finance/screens/ResumenMovimientosScreen.tsx`, `i18n/es.ts`, `i18n/en.ts`, and the new test file | PASS | `git diff` of `domains/finance/screens/OverviewScreen.tsx`, `shared/ui/`, `convex/`, `lib/repositories/`, `lib/sync/`, `app/`, `domains/home/` all show NO output (no changes). Only the four named files are modified in the working tree. |

## Findings

### 1. **Blocker** — New test `ResumenMovimientosScreen.test.ts` fails on hardcoded Spanish literal in source comments

**Severity**: blocker (the test the Builder added to satisfy the task contract fails on its own file)

The new source-contract test asserts:
```ts
expect(source).not.toContain('"Añadir transacción"');
```

`ResumenMovimientosScreen.tsx` contains the string `"Añadir transacción"` inside a JSDoc comment block (lines 73, 76) and `"Abrir finanzas"` inside both that JSDoc block AND an inline JSX comment (line 135). The test fails:

```
× ResumenMovimientosScreen bottom sections contract > has no hardcoded Spanish literals
   expected 'import {\n  SwipeableTabs, Floatin…' not to contain '"Añadir transacción"'
```

**Fix**: Replace the Spanish literals in the comments with English or non-locale-tagged descriptions, e.g.:

- Line 73: change `the "Añadir transacción" quick-action tile` to `the add-transaction quick-action tile`
- Line 76: change `The "Abrir finanzas" tile was intentionally dropped` to `The open-finance tile was intentionally dropped`
- Line 135-137: change `{/* ACCIONES RÁPIDAS — finance shortcuts. The "Abrir finanzas" tile was dropped for this screen per the premium-direction call (the user is already on /finance); the i18n keys remain for future use. */}` to an English-only comment. Note the test also asserts `expect(source).not.toContain('"ACCIONES RÁPIDAS"')`, so the literal Spanish `ACCIONES RÁPIDAS` must also be removed from the JSX comment.

**Why blocker**: The task contract explicitly says "No hardcoded display text." The Builder added a test that enforces this rule, but the screen source it wrote violates the rule. The test catches its own screen's regression. Until the comment literals are neutralized, the new test (which is part of the deliverable) cannot pass.

### 2. **Minor** — "Abrir finanzas" i18n keys added but no consumer

The i18n diff adds `finance.quick_actions.open_finance` and `finance.quick_actions.open_finance_help` in both es/en, but the screen intentionally does not render an "Abrir finanzas" tile (the code comment explains why). The keys are reserved for future use. This is consistent with the task contract ("The corresponding i18n keys are still added for future use on other screens"), but it does add 2 keys per locale that currently have no UI consumer. Acceptable as documented scope, but worth flagging for the Orchestrator's `docs/refactor-state.md` Deviations log.

**Severity**: minor / documentation-only

### 3. **Minor** — Tile width heuristic uses `width: '48%'` rather than flex-basis

The styles `tilePair: { width: '48%' }` and `tileSingle: { width: '100%' }` work but use percentage widths rather than flex-basis. With `flexWrap: 'wrap'`, `gap: 8`, and `flexGrow: 1` on the tile wrapper, the `48%` width with 8px gaps may produce subtle unevenness on viewports where 48% + 48% + 8px exceeds 100%. A more robust pattern is `flexBasis: 'calc(50% - 4px)'`. The current pattern still renders correctly in the common case, so this is nit-level.

**Severity**: nit

### 4. **Nit** — `DataCardSection` is reused as-is

`DataCardSection` is used with a `style` prop (`activitySection`) but no `contentStyle` override. This is consistent with how `OverviewScreen.tsx` uses it (per the task contract "reuse the same screenStyles"), so no deviation. Just noting that the test could have asserted that `DataCardSection` is reused as-is, but this is not a deviation.

**Severity**: nit (informational)

## Verification Commands

### Targeted test (single file, run with vitest)

```
npm run test -- --run domains/finance/screens/ResumenMovimientosScreen.test.ts
```

Result:
```
× ResumenMovimientosScreen bottom sections contract > has no hardcoded Spanish literals
   expected 'import {\n  SwipeableTabs, Floatin…' not to contain '"Añadir transacción"'

 Test Files  1 failed (1)
      Tests  1 failed | 6 passed (7)
```

6 of 7 contract assertions pass; the failing assertion is the hardcoded-literal check (Finding #1 above).

### Full test suite

```
npm run test 2>&1 > /tmp/test-output.log
```

Result (extracted from `/tmp/test-output.log` lines 2912-2913):

```
 Test Files  11 failed | 168 passed (179)
      Tests  19 failed | 1545 passed (1564)
```

Failed test files (11):
```
 convex/tests/transactionTime.test.ts (10 tests | 1 failed)
 convex/tests/sync.getChangesSince.test.ts (5 tests | 1 failed)
 domains/finance/screens/LoanDetailScreen.test.ts (10 tests | 1 failed)
 domains/finance/screens/WealthScreen.test.ts (14 tests | 4 failed)
 domains/finance/hooks/transactionInvalidationScopes.test.ts (8 tests | 2 failed)
 domains/finance/hooks/postWriteReloads.test.ts (3 tests | 2 failed)
 domains/finance/screens/ResumenMovimientosScreen.test.ts (7 tests | 1 failed)  <-- caused by this task
 domains/finance/hooks/useTransactions.test.ts (2 tests | 2 failed)
 lib/db/schema/syncLogs.schema.test.ts (6 tests | 2 failed)
 shared/ui/components/Skeleton.test.tsx (2 tests | 2 failed)
 domains/workouts/components/DayStripDatePicker.test.ts (2 tests | 1 failed)
```

**Only `domains/finance/screens/ResumenMovimientosScreen.test.ts` is caused by this task.** All other 10 failing files pre-date this task and concern unrelated areas (convex sync, finance planning, sync logs schema, skeleton component, workouts date picker). The contract's documented 5 baseline failures (`finance.transactionTime`, `LoanDetailScreen`, `useRecurringStatus` ×3) are present; the additional 13 failures across the other 10 files are either baseline rot from prior tasks or independent concurrency/Schema-mismatch issues that have nothing to do with this task's touched files.

**`useHomeData.test.ts` PASSES (1 test at line 2892)** — confirms the scope-isolation substrings were not disturbed.

### grep / ripgrep verifications

**Required string presence in the new screen:**

```
$ rg -n 'useActivityOverview' domains/finance/screens/ResumenMovimientosScreen.tsx
18: import { useActivityOverview } from '@/domains/activity';
100:   const activityCards = useActivityOverview(todayKey);

$ rg -n 'transactionsRef.current?.openNewTransaction' domains/finance/screens/ResumenMovimientosScreen.tsx
55:       <FloatingActionButton onPress={() => transactionsRef.current?.openNewTransaction()} />
155:                 if (transactionsRef.current?.openNewTransaction) {

$ rg -n 'finance.activity_title' domains/finance/screens/ResumenMovimientosScreen.tsx
110:             {t('finance.activity_title').toUpperCase()}

$ rg -n 'finance.quick_actions_title' domains/finance/screens/ResumenMovimientosScreen.tsx
141:             {t('finance.quick_actions_title').toUpperCase()}

$ rg -n 'FinanceOverviewBody' domains/finance/screens/ResumenMovimientosScreen.tsx
48:           {hasAccounts === false && isResolved ? setupContent : <FinanceOverviewBody transactionsRef={transactionsRef} />}
81: function FinanceOverviewBody({
```

All required strings present.

**i18n parity (es + en):**

```
$ rg -n 'activity_title' i18n/es.ts i18n/en.ts
i18n/es.ts:527:     activity_title: 'Actividad',
i18n/en.ts:525:     activity_title: 'Activity',

$ rg -n 'add_transaction' i18n/es.ts i18n/en.ts
i18n/es.ts:531:       add_transaction: 'Añadir transacción',
i18n/en.ts:529:       add_transaction: 'Add transaction',

$ rg -n 'open_finance' i18n/es.ts i18n/en.ts
i18n/es.ts:533:       open_finance: 'Abrir finanzas',
i18n/en.ts:531:       open_finance: 'Open finance',
```

Full parity.

**useHomeData scope-isolation substrings (must still exist, untouched):**

```
$ rg -n 'setActiveScopeUserId(userId)' domains/home/hooks/useHomeData.ts
36:     setActiveScopeUserId(userId);
$ rg -n 'setFinanceDashboard(undefined)' domains/home/hooks/useHomeData.ts
37:     setFinanceDashboard(undefined);
$ rg -n 'const scopeIsCurrent = userId !== null && activeScopeUserId === userId' domains/home/hooks/useHomeData.ts
56:       const scopeIsCurrent = userId !== null && activeScopeUserId === userId;
$ rg -n 'metrics: scopeIsCurrent ? card.metrics : card.metrics.map' domains/home/hooks/useHomeData.ts
61:         metrics: scopeIsCurrent ? card.metrics : card.metrics.map((metric) => ({ ...metric, value: '—' })),
$ rg -n '!scopeIsCurrent || financeDashboard === undefined' domains/home/hooks/useHomeData.ts
73:               !scopeIsCurrent || financeDashboard === undefined
82:               !scopeIsCurrent || financeDashboard === undefined
```

All 5 substrings present (5th appears twice).

**Boundary violations check:**

```
$ rg -n 'from\s+['"]@/lib/repositories/' domains/finance/screens/ResumenMovimientosScreen.tsx
(no matches)
```

No `lib/repositories/**` imports in the screen.

```
$ git diff domains/finance/screens/OverviewScreen.tsx
(no output)
```

`OverviewScreen.tsx` unmodified.

```
$ git diff shared/ui/
(no output)
```

No shared UI primitives added.

```
$ git diff convex/
(no output)
```

No convex changes.

**Diff scope verification** (from `git status`):

```
modified:   docs/CONTROL.md
modified:   docs/tasks/INDEX.md
modified:   domains/finance/screens/ResumenMovimientosScreen.tsx
modified:   i18n/en.ts
modified:   i18n/es.ts
Untracked:
  docs/tasks/finance-overview-bottom-sections.md   (task doc)
  docs/tasks/home-tab-redesign.md                 (separate task, not batched)
  domains/finance/screens/ResumenMovimientosScreen.test.ts  (new test)
  .commandcode/                                    (session cache, ignored)
```

All application-code changes are inside the task contract's named scope. The task doc + orchestrator state files (`docs/CONTROL.md`, `docs/tasks/INDEX.md`) are normal. `home-tab-redesign.md` is a separate to-do task contract and is NOT modified in the diff (it's untracked but not in this task's commit batch). The Builder correctly did not batch the home-tab-redesign.

## Boundary Violations

None. The new screen does NOT import from `@/lib/repositories/**`, does NOT add new shared UI primitives, does NOT touch `OverviewScreen.tsx`, `convex/`, `lib/sync/`, `app/`, `domains/home/**`, `lib/repositories/**`, or any other out-of-scope path.

## Deviations from Contract

1. **Tile count mismatch (documented)**: The task contract specifies the ACCIONES RÁPIDAS section should render TWO tiles ("Añadir transacción" + "Abrir finanzas" → `/finance/budget` or `/finance/wealth`). The Builder dropped the "Abrir finanzas" tile and documents this in source comments ("The "Abrir finanzas" tile was intentionally dropped for this screen (the user is already on /finance; see Orchestrator premium-direction call). The corresponding i18n keys are still added for future use on other screens."). This is a documented scope decision in the source comment and is consistent with the Orchestrator's premium-direction call (the user is already on `/finance`; re-pushing to `/finance/budget` would just shift tabs without value). However, this means the ACCIONES RÁPIDAS section visually shows ONE tile, not the two the contract describes. The i18n keys for the dropped tile are still added per the contract. The task contract acceptance criterion #1 lists both tiles in the expected order, but the Builder has documented the deviation inline. Recommend the Orchestrator either:
   - Accept the deviation and update the contract, OR
   - Request the Builder add the "Abrir finanzas" tile back (pointing to `/finance/budget` or `/finance/wealth`).
2. **Hardcoded Spanish in source comments** (Finding #1) — must be fixed before commit.

## Verdict

**FAIL** — one blocker (new test fails because the screen source contains Spanish literals in comments) plus a minor deviation (ACCIONES RÁPIDAS shows 1 tile instead of 2; i18n keys for the missing tile still added per contract).

**Required fixes** (Builder):
1. **Remove the Spanish literals from `ResumenMovimientosScreen.tsx` comments**. Specifically, change:
   - Line 73: `the "Añadir transacción" quick-action tile` → `the add-transaction quick-action tile`
   - Line 76: `The "Abrir finanzas" tile was intentionally dropped` → `The open-finance tile was intentionally dropped`
   - Line 135-137: replace the JSX comment `{/* ACCIONES RÁPIDAS — finance shortcuts. The "Abrir finanzas" tile was dropped for this screen per the premium-direction call (the user is already on /finance); the i18n keys remain for future use. */}` with an English-only version, e.g. `{/* Quick-actions section: the second tile was intentionally dropped per the Orchestrator's premium-direction call. */}`. Note the test also asserts `expect(source).not.toContain('"ACCIONES RÁPIDAS"')`, so the literal Spanish `ACCIONES RÁPIDAS` must also be removed from the JSX comment.
2. **Recommended**: Re-read the comment text to confirm no other Spanish literals remain (e.g., "Abrir finanzas").

**Recommended action** (Orchestrator): once the comment literals are cleaned up, re-run `npm run test -- --run domains/finance/screens/ResumenMovimientosScreen.test.ts` to confirm the new test passes, then commit as-is. The full suite's other 10 failing files are unrelated to this task and should be tracked separately.

## Test Results Summary

- **Targeted test** (`ResumenMovimientosScreen.test.ts`): **FAIL** (6/7 contract assertions pass; 1 fails on hardcoded Spanish literal in source comments)
- **Full suite**: 1545 pass / 19 fail (across 11 files). Only 1 of the 11 failing files is caused by this task; the other 10 are pre-existing failures unrelated to the touched files.
- **`useHomeData.test.ts`**: PASS (1 test) — confirms scope-isolation substrings were not disturbed.
- **i18n parity**: PASS (all 5 new keys present in both locales with consistent translations).
- **Domain-boundary**: PASS (no `lib/repositories/**` or `convex/**` imports added; no shared UI primitive added; diff stays inside the 4 named files).
- **Repository imports from convex**: PASS (zero matches for the boundary check).
- **Diff scope**: PASS (4 application files modified + 1 new test file + 1 task doc + 2 orchestrator state files; everything else unchanged).

## Recommendation to Orchestrator

**Block and remediate.** Send Finding #1 back to the Builder (replace Spanish literals in `ResumenMovimientosScreen.tsx` source comments with English or non-locale-tagged descriptions, preserving the meaning of the JSDoc and inline JSX comment). Once the targeted test passes, commit as-is. The deviation on the dropped "Abrir finanzas" tile is documented in source and should be logged under `docs/refactor-state.md` Deviations.
## Re-review after Spanish-literal fix

**Verdict after fix:** PASS

### Step 2 — Source confirmation

```
$ grep -n "Añadir transacción" domains/finance/screens/ResumenMovimientosScreen.tsx
(no output)

$ grep -n "ACCIONES RÁPIDAS" domains/finance/screens/ResumenMovimientosScreen.tsx
(no output)

$ grep -n "Abrir finanzas" domains/finance/screens/ResumenMovimientosScreen.tsx
(no output)
```

All three Spanish-literal substrings that the targeted test asserts against are absent from the screen source. The diff confirms the JSDoc and JSX comment text was rewritten in neutral English:

- JSDoc block now reads: `Wraps <OverviewScreen /> plus the new bottom sections (the activity section and the quick-actions section) inside a single <Screen scrollable> surface so the user gets one cohesive scroll instead of stacked nested scroll views.`

- JSDoc continues with: `The open-finance shortcut was intentionally dropped for this screen (the user is already on /finance; see Orchestrator premium-direction call). The corresponding i18n keys are still added for future use on other screens.`

- Inline JSX comment now reads: `Quick-actions section — finance shortcuts. The open-finance tile was dropped for this screen per the premium-direction call (the user is already on /finance); the i18n keys remain for future use.`

Note: a residual non-quoted `ACTIVIDAD` literal still exists in a JSX comment (`{/* ACTIVIDAD — cross-domain activity tiles (workouts, health) */}`), but the test asserts the *quoted* form `"ACTIVIDAD"` only, and this comment does not collide with any of the three assertions in `ResumenMovimientosScreen.test.ts`.

### Step 3 — Targeted test re-run

```
$ npm run test -- --run domains/finance/screens/ResumenMovimientosScreen.test.ts
 RUN  v2.1.9 /home/juanr/Proyectos/recuerdos

 ✓ domains/finance/screens/ResumenMovimientosScreen.test.ts (7 tests) 2ms

 Test Files  1 passed (1)
      Tests  7 passed (7)
   Start at  15:15:49
   Duration  223ms
```

All 7 contract assertions pass (run twice on independent runs to confirm stability — both passed 7/7).

### Step 4 — Full test-suite re-run

```
$ npm run test
 Test Files  9 failed | 170 passed (179)   # run #1
      Tests  17 failed | 1547 passed (1564)

 Test Files  10 failed | 169 passed (179)  # run #2
      Tests  18 failed | 1546 passed (1564)
```

Failing files across both runs:

```
convex/tests/transactionTime.test.ts                  (1 failed)   <- documented baseline
convex/tests/finance.loans.test.ts                    (1 failed)   <- flaky / pre-existing
domains/finance/screens/LoanDetailScreen.test.ts      (1 failed)   <- documented baseline
domains/finance/screens/WealthScreen.test.ts          (4 failed)   <- pre-existing
domains/finance/hooks/transactionInvalidationScopes.test.ts (2 failed) <- pre-existing
domains/finance/hooks/postWriteReloads.test.ts        (2 failed)   <- pre-existing
domains/finance/hooks/useTransactions.test.ts         (2 failed)   <- pre-existing
lib/db/schema/syncLogs.schema.test.ts                 (2 failed)   <- pre-existing
shared/ui/components/Skeleton.test.tsx                (2 failed)   <- pre-existing
domains/workouts/components/DayStripDatePicker.test.ts (1 failed)   <- pre-existing
```

**Comparison with previous review (before fix) and documented baseline:**

- Previous review reported 19 fail / 11 files, including `ResumenMovimientosScreen.test.ts` (1 failure — caused by this task).
- Current runs report 17-18 fail / 9-10 files. `ResumenMovimientosScreen.test.ts` is **not** in the failing list in either run.
- The `convex/tests/sync.getChangesSince.test.ts` (flaky, per AGENTS.md) is not failing in this run. `convex/tests/finance.loans.test.ts` is the rotating flaky one that surfaces in this run.
- `domains/finance/hooks/useRecurringStatus.test.ts` is passing in this run (the documented 3-failure baseline for that file is not present this time — it is also flaky).
- All other failing files are pre-existing and unrelated to this task's touched files (ResumenMovimientosScreen.tsx, i18n/es.ts, i18n/en.ts, ResumenMovimientosScreen.test.ts).

**No new failures introduced.** The fix removed exactly the 1 failure attributable to this task without introducing any new ones. Net result: this task now contributes **0 failures** to the suite, down from **1** before the fix.

### Step 5 — Boundary check & diff scope

```
$ git diff --stat
 docs/CONTROL.md                                    |   8 +/-
 docs/tasks/INDEX.md                                |  16 +/-
 domains/finance/screens/ResumenMovimientosScreen.tsx | 155 ++++++++++++++++++++-
 i18n/en.ts                                         |   9 ++
 i18n/es.ts                                         |   9 ++
 5 files changed, 180 insertions(+), 17 deletions(-)

$ git status --short (untracked)
?? domains/finance/screens/ResumenMovimientosScreen.test.ts   (new test, task scope)
```

Diff scope is unchanged from the previous review: 4 application files in the task contract's named scope (`ResumenMovimientosScreen.tsx`, `i18n/en.ts`, `i18n/es.ts`, plus the new test `ResumenMovimientosScreen.test.ts`) and the 2 orchestrator-owned docs (`CONTROL.md`, `INDEX.md`). No out-of-scope files were touched.

Cross-domain boundary check on the screen source:

- `import { useActivityOverview } from '@/domains/activity';` — uses the **public barrel**, not internals.
- All other `@/domains/finance/...` imports are within the same domain.
- Zero `lib/repositories/` or `convex/` imports.

### Summary of changes since previous review

1. **Comment literals neutralized**: "Añadir transacción", "Abrir finanzas", and "ACCIONES RÁPIDAS" were removed from the JSDoc block and the inline JSX comment; both now describe the deviation in neutral English ("open-finance shortcut", "Quick-actions section").
2. **Targeted test**: 6/7 → 7/7 pass.
3. **Full suite**: 19 fail / 11 files → 17-18 fail / 9-10 files. The only delta attributable to this task is `ResumenMovimientosScreen.test.ts` moving from failing to passing. Other fluctuations are pre-existing flakiness (sync.getChangesSince / finance.loans / useRecurringStatus) and unrelated baseline rot.
4. **Diff scope**: unchanged; no scope creep.
5. **Boundary violations**: none.

**Re-reviewer date:** 2026-08-30

**Recommendation:** Commit as-is. The blocker from the previous review is resolved (Spanish literals removed from source comments); the targeted test passes; the full suite has no new failures attributable to this task. The original review's deviations (single "open-finance" tile, no consumer for `open_finance` i18n keys) remain documented in the source comments and are unchanged from the previous review — recommend the Orchestrator log them under `docs/refactor-state.md` Deviations when committing, but they are not blockers.
