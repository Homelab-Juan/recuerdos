# Task 13 — Fix the "Ahorros" pillar-card contrast defect on `/finance/budget`

Status: **filed, not scheduled** (unordered, low priority). Depends on whichever domain
migration lands on that screen — task **03b** (merged to `master` 2026-09-12), so the
fix is written against the current `className`-based budget code.

## Defect

- Route: `/finance/budget`, pillar cards view — the "Ahorros" (savings) pillar card
  (`domains/finance/components/budget/PillarCardsView.tsx` → `DataCard`).
- Symptom: axe `color-contrast` violations on the card (4 nodes) **in both themes**,
  and **only when savings budget data exists** (empty card passes).
- Measured (task 03b session, live browser):

  | Theme | Foreground | Background | Ratio | AA needs |
  | --- | --- | --- | --- | --- |
  | cupcake | `#a39c94` | `#f3efe7` | 2.36:1 | ~4.5:1 |
  | modern | `#97a4a0` | `#f5f2ed` | 2.31:1 | ~4.5:1 |

- Pre-existing, **not a 03b regression**: confirmed identical before/after the 03b
  migration via stash/diff (see the Outcome section of
  `03b-usetheme-to-classname-finance.md`). The 03b change was a pure token→className
  swap resolving to the same CSS vars.
- Note from the 03b check: the measured foregrounds read as `subtext`-family text at
  reduced effective opacity over the card; the card's `isEmpty ? { opacity: 0.6 }`
  state (`PillarCardsView.tsx:94`) and the cupcake wallpaper behind the card are the
  likely contributors. The fixer must identify the exact 4 failing nodes and the
  effective compositing before choosing a fix.

## Scope

- Make the "Ahorros" card text pass WCAG 2.1 AA (≥4.5:1 normal text) in **both**
  themes whenever savings budget data is present, without regressing the other three
  pillar cards (income/expense/investment) or the empty-state look.
- Fix through theme tokens / the task-02 var bridge (no per-theme hex hardcoding, no
  domain-level token invention per `theming.md` §4).
- Keep the card's data palette (`pillarColors.ts` accent/progress) untouched unless it
  is one of the failing nodes.

## Acceptance criteria

- Axe zero violations on `/finance/budget` in **both** themes with savings budget
  data present (and still zero without it).
- No visual regression on the other pillar cards, the bubble view, or the category
  drill-in; full gate green vs `critical-bugfixes-status.md` baseline.
- All 7 a11y-floor routes stay at zero violations.

## Must not contradict

- ADR 0004 (Mode 1: no consolidation; this is a color fix, not a component rework).
- `NAVIGATION_ACCESSIBILITY_PLAN.md` Batch 3 (budget `?view=` URL state, chip
  `aria-current`) — the fix is styling-only.
- `theming.md` §5 Option D (pillar data palette stays theme-stable).
