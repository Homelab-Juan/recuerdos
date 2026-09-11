# Task 03 — `useTheme()` → `className` migration: finance

## Scope

- Migrate the ~60+ finance `useTheme()` consumers (all 6 screens plus budget/bubble/loan/wealth/
  transactions/forms components; see `theming.md` §4) to `className` on the task-02 var bridge.
- Includes the known hardcoded surface (`theming.md` §§3.2–3.6, 3.10; `ui-components.md` §3.7):
  pending-tag chip (`FinanceTransactionRow.tsx:171,179`), year-grid zebra
  (`YearGrid.tsx:294,366`), `#fff`-on-fill icons → `colors.onPrimary`
  (`BudgetScreen.tsx:74,241`, `FundingSourcePreferencesModal.tsx:262`,
  `FloatingActionButton.tsx:29`, `FilterActiveBadge.tsx:51`), shadow/overlay literals.
- Bubble/pillar palette (`BubbleCanvas.tsx`, `bubbleData.ts`, `layout.ts`, `pillarColors.ts`,
  `PillarPickerModal.tsx`) is a **data palette**: per `theming.md` §5 Option D it stays
  theme-stable — route it through named data tokens, not `ThemeColors`, and do not redesign it.

## Acceptance criteria

- Pixel-equivalent rendering in both themes on `/finance`, `/finance/budget`,
  `/finance/recurrentes` (budget grids, bubble view, wealth, recurrentes all covered).
- Axe zero violations on `/finance`, `/finance/budget`, `/finance/recurrentes`; full suite green
  vs `critical-bugfixes-status.md` baseline (finance is the largest surface — run the whole
  finance test subset plus the full gate).
- No finance screen bypasses the bridge with new arbitrary values; `WealthScreen.tsx` triple-mix
  (NativeWind + `StyleSheet.create` + inline) reduced to `className` + documented data tokens.
- Prerequisite respected: **reproduce/isolate the `/finance/categories` crash** (`F-R5`,
  `NAVIGATION_ACCESSIBILITY_PLAN.md` §2.8) before calling budget-adjacent work done — fix or
  isolate, never migrate around a crash silently.

## Must not contradict

- ADR (Mode 1; finance is the biggest consumer AND biggest bypasser per `ui-components.md` §4 —
  migrate, do not consolidate APIs; the four-dialog/badge/card duplication in `ui-components.md`
  §3 stays out of scope).
- `NAVIGATION_ACCESSIBILITY_PLAN.md` Batch 3 finance constraints (`FinanceShell.tsx` prewarm
  keyed on pathname; `?tab=`/`?view=` URL state; `aria-current` on chips).
- ADRs 0001/0003 (tab-state model, bottom-tab `replace`).
- `AGENTS.md` architecture boundaries (`screen -> hook -> repository -> SQLite` untouched).

## Done means

Done means finance renders identically from `className` on both themes with a green gate, so
task **04** is unblocked (finance no longer shares in-flight styling assumptions with anyone).
