# ABANDONED — finance-sinking-funds-annual-provisions — Annual Sinking Funds & Monthly Provisioning Quotas

workstream: wealth
complexity: medium
design: not-started
build: not-started
review: pending
verification: pending
next: review attempt-2 findings and approve a new scoped rework task before resuming BUILD
auto-continue: no

Status: abandoned
Owner: Orchestrator → Planner → Designer → Builder → Reviewer
Abandoned during sinking-funds cleanup; replacement: `finance-sinking-funds-replacement-investigation`.

Dependencies: existing local-first finance repositories, account balances, recurring expense data, and Wealth tab under Patrimonio.

The PLAN/DESIGN runtime route is Orchestrator-owned: children return complete
structured artifact text and the primary Orchestrator persists it under `docs/`
before checkpointing the next phase.

Blocker: Attempt 2 review failed with three major findings: Wealth actions are
non-functional, quota/recurrence/coverage semantics are incomplete, and the
required tests and duplicate constraints are missing. No implementation commit
was created. Unblocker: human approval of a new scoped rework task.

## Goal

Give users a dedicated annual calendar for irregular expenses and a clear
monthly provision target, so upcoming annual or semi-annual outflows are funded
before their due dates and coverage can be understood against savings balances.

## Scope

- Add the dedicated `finance_sinking_funds` local schema/model for annual and
  semi-annual provisions, including name, amount, due date or cadence, account,
  category, and active/archive state.
- Calculate monthly quotas using `quota = total / 12` for annual targets, or a
  dynamic target divided by the number of months remaining until the due date
  when a due-date target is configured.
- Produce an annual outflow timeline with due months, expected amounts,
  provision targets, and remaining funding requirements.
- Provide an interactive monthly provision tracker that records or displays
  funded progress without bypassing the SQLite-first repository path.
- Integrate the feature into the Wealth tab under Patrimonio as `Gastos
  Anuales`.
- Add a bottom sheet for creating, editing, archiving, and deleting irregular
  annual/semi-annual expenses.
- Show coverage status indicators comparing each provision and aggregate
  reserve with the selected savings account balance(s).

## Decisions required from Planner/Designer

- Whether provisions are ledgered as actual savings transactions or tracked as
  a reserved target until a later contribution action.
- How partial months, past due dates, rollover, and missed provisions affect a
  dynamic quota.
- Whether an expense can use multiple savings accounts or one designated
  account in the first version.
- Whether semi-annual cadence is represented by two explicit due dates or by a
  cadence plus next due date.
- Exact coverage thresholds, labels, and accessibility treatment for funded,
  partial, and uncovered states.

## Acceptance criteria

- A user can create and edit an annual or semi-annual expense with a name,
  amount/target, due date or cadence, category, and savings account.
- The engine returns deterministic monthly quotas for both the fixed annual
  formula and dynamic due-date formula, including documented zero, past-due,
  and invalid-input behavior.
- The annual timeline shows every active outflow in the correct month and
  exposes monthly and annual totals without double-counting.
- The monthly tracker shows required, funded, and remaining amounts and
  persists changes through the local repository.
- Patrimonio displays `Gastos Anuales`, and the management bottom sheet is
  themed, localized in Spanish and English, keyboard-safe, and accessible.
- Coverage indicators use current local savings balances and clearly identify
  fully covered, partially covered, and uncovered provisions.
- Focused tests cover quota math, month boundaries, cadence, archived items,
  duplicate prevention, partial funding, and insufficient/sufficient balances.

## Technical breakdown

- Define the schema, migration, types, repository CRUD, validation, and
  account/category relations for `finance_sinking_funds`.
- Add pure calculation functions for quota, timeline aggregation, monthly
  progress, remaining reserve, and coverage status; keep calculations free of
  UI and network dependencies.
- Expose local snapshot hooks for the Wealth screen and mutation hooks for
  provision edits/tracking, with loading and error handling following existing
  finance patterns.
- Build the Patrimonio card/timeline and management bottom sheet using
  `useTheme()`, existing sheet primitives, and both locale files.
- Add source-contract and calculation tests, then run the repository's
  relevant typecheck/lint/test validation before review.
