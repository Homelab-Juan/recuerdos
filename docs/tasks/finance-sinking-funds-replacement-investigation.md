# finance-sinking-funds-replacement-investigation — replacement discovery

workstream: wealth
complexity: medium
design: done
build: not-started
review: pending
verification: pending
next: findings delivered (report §5, 3 decisions locked 2026-09-01); commit untracked report, then review; Phase A1 implementation contract drafted (finance-sinking-funds-replacement-phase-a1.md)
auto-continue: no

Status: to-do
Owner: Project team
Dependencies: explicit product approval after investigation findings.
Findings: `../designs/finance-sinking-funds-replacement-investigation.md`
(delivered 2026-09-01; still **untracked in git** — commit before review).
Decisions locked 2026-09-01 / confirmed 2026-09-02: Phase A1 with the
additive `finance_recurring` split widening; SMOOTHED quotas via one canonical
`lib/finance/goalPace.ts`; pro-rata withdrawal attribution; "cover from
emergency fund" deferred; BNPL storage unchanged. Implementation: see
`finance-sinking-funds-replacement-phase-a1.md` (to-do, not yet started).

## Goal

Investigate whether and how annual sinking funds should be redesigned after the
previous implementation was abandoned. Produce a decision-ready requirements
and architecture report covering local-first persistence, sync, recurrence,
funding, coverage, and Wealth UX.

## Investigation-only contract

This task authorizes repository/document inspection, user-question capture,
comparison with existing Finance patterns, and a proposed bounded follow-up.
It does **not** authorize application changes, schema changes, migrations,
Convex changes, UI implementation, task splitting, or restoration of the
removed implementation. Any implementation requires a separately approved task
contract after this investigation.

## Questions to answer

- Is the feature still wanted, and what is the smallest valuable slice?
- What are authoritative semantics for cadence, due dates, quotas, rollover,
  catch-up, funding, and coverage?
- Which existing account, category, recurring, emergency-fund, and sync rules
  must be reused or explicitly excluded?
- What runtime/test harness is supported before persistence or sync work is
  authorized?

## Ownership

- `docs/tasks/finance-sinking-funds-replacement-investigation.md`
- `docs/designs/finance-sinking-funds-replacement-investigation.md`
- `docs/reviews/finance-sinking-funds-replacement-investigation-review.md`
- `docs/tasks/INDEX.md`
- `docs/reviews/INDEX.md`
- `docs/refactor-state.md`

## Validation

Deliver an evidence-linked investigation and explicit non-authorization of
implementation. Preserve unrelated worktree changes; never stage or commit as
Builder.
