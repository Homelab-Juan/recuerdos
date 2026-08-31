# finance-calendar-density-redesign

Status: completed (commit `638dedc4`; review `../reviews/finance-calendar-density-redesign-final-review.md` PASS)
Owner: Orchestrator → Builder → Reviewer
Dependencies: `finance-budget-month-calendar` completed in `a63c5e19`

## Goal

Make the Finance Dashboard monthly calendar readable when several payments
share a day. Calendar cells must summarize rather than render every payment as
a cramped truncated pill.

## Approved interaction

- Each day cell shows the day number, the combined planned total, payment count,
  and compact source markers (recurring, loan, budgeted).
- A selected day opens a readable detail panel/list with full payment names,
  source labels, dates, and amounts.
- Empty days remain visually quiet and tappable only when appropriate.
- Undated items remain in their separate section.
- Preserve the existing month modal, dashboard day picker, local-first model,
  theming, i18n, and accessibility.

## Acceptance criteria

- No payment name is truncated inside the calendar grid.
- A day with multiple payments has one clear total and count, e.g. `3 pagos ·
  255,05 €`, plus source markers.
- Full details are readable without horizontal overflow or tiny text.
- Compact and wide layouts remain usable.
- Accessibility labels describe day total/count and selected payment details.
- Focused UI/source-contract tests cover empty, single-payment, and
  multi-payment days.
