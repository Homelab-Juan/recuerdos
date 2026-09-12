# Task 03b — `useTheme()` → `className` migration: finance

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
- Prerequisite: task **03a** (F-R5) is done — the `/finance/categories` crash is fixed or
  isolated, so no migration happens around a live crash.

## Acceptance criteria

- Pixel-equivalent rendering in both themes on `/finance`, `/finance/budget`,
  `/finance/recurrentes` (budget grids, bubble view, wealth, recurrentes all covered).
- Axe zero violations on `/finance`, `/finance/budget`, `/finance/recurrentes`; full suite green
  vs `critical-bugfixes-status.md` baseline (finance is the largest surface — run the whole
  finance test subset plus the full gate).
- No finance screen bypasses the bridge with new arbitrary values; `WealthScreen.tsx` triple-mix
  (NativeWind + `StyleSheet.create` + inline) reduced to `className` + documented data tokens.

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

## Outcome (executed on `ui-unification/task-03b-usetheme-to-classname-finance`, 2026-09-12)

- Migrated all 66 `domains/finance/` `useTheme()` color consumers to `className` on the task-02
  var bridge (6 screens + budget/bubble/loan/wealth/transactions/forms/create components).
  Branch base: `master` (task 01) + cherry-picked task-02 bridge commit (`ThemeProvider` only,
  no file overlap with task 02's shared-kit commit). Net `-483/-539` (inline color styles
  replaced by classes). Data palette (`BubbleCanvas`, `bubbleData`, `layout`, `pillarColors`),
  `FinanceShell` (URL-state/aria), and i18n all untouched.
- Gate: `tsc --noEmit` clean; `lint` 0 errors (2 pre-existing `import/no-duplicates` warnings);
  vitest **16 failed / 1802 passed** — the 16 failing IDs match `critical-bugfixes-status.md`
  exactly (no new failures). One source-assertion test updated: `EmergencyFundDetailSheet.test.ts`
  asserted the pre-migration `colors.actionEdit : colors.success` string; now asserts the
  equivalent bridge tokens (`text-action-edit` / `text-success`) — same semantic contract
  (withdrawal=amber, drawdown=green), not weakened.
- Axe: zero violations on `/`, `/finance`, `/workouts`, `/health`, `/settings/user`,
  `/finance/recurrentes`. `/finance/budget` reports **1 pre-existing** `color-contrast`
  (4 nodes, the "Ahorros" pillar card) — confirmed **identical before and after** this
  migration via a stash/diff check; it is data-dependent (only when savings budget data
  exists) and fails in **both** themes (cupcake `#a39c94`/`#f3efe7`; modern `#97a4a0`/
  `#f5f2ed`). **Not a 03b regression** — the 03b changes are a pure token→className swap
  that resolves to the same CSS vars. Flagged for a separate a11y fix (the "Ahorros" card
  text/subtext contrast on the semi-transparent card over the cupcake wallpaper).
- Both-theme spot-check (the class of check that caught the Task-02 `SwipeableTabs` contrast
  fallback): chrome resolves to the correct per-theme tokens (cupcake `#4A3F35`/`#6F665E`;
  modern `#303330`/`#7A5834`/`#58706D`) and nothing renders broken/transparent. The only
  theme-sensitive contrast issue surfaced is the pre-existing "Ahorros" card above.
