# Finance sinking-funds rework roadmap

workstream: wealth
task: finance-sinking-funds-rework-roadmap
status: planning
base_commit: ff44fcc2d7253fdafadf911192c325ef51250769
implementation_baseline: uncommitted working-tree changes from the annual-provisions attempt

## Purpose

This roadmap decomposes the failed annual-provisions implementation into three
independently reviewable future tasks. The existing partial implementation is
an uncommitted baseline: preserve it, inspect it at the start of each slice,
and reconcile or replace only the owned pieces. Do not treat it as a commit or
silently discard unrelated dirty work.

## Dependency order

1. **Persistence integrity** — establish schema, migration, repository, sync
   naming, and duplicate-safe local/cloud boundaries first.
2. **Math and timeline** — after persistence contracts are stable, implement
   deterministic quota, recurrence, progress, rollover, and coverage semantics.
3. **Wealth UI** — only after the first two tasks, connect real CRUD, selected
   month progress, account/category selection, and coverage presentation.

Each task is one commit and requires independent review before the next task
is selected. A failed review with a major finding stops the sequence for human
decision under the orchestration contracts.

## Review-3 findings carried into the plan

- Wealth behavior remains non-functional: form coverage is incomplete, create
  is a no-op, there is no edit/archive/delete path, the account is hardcoded,
  and tracker values are persisted/displayed with incorrect month semantics.
- Timeline and quota semantics are incorrect: only occurrence months appear,
  monthly provisions through the due month are absent, due-date quota becomes
  amount/1, and rollover/catch-up behavior is missing.
- Coverage is absent: savings balances and net existing reservations are not
  loaded, passed to calculations, or rendered as covered/partial/uncovered.
- Sync and migration integrity is incomplete: pull sync uses the wrong Convex
  index name, and SQLite lacks the required unique
  `(user_id, sinking_fund_id, month_key)` index and supporting indexes.
- Repository, hook, sync, UI/source-contract, and comprehensive edge-case
  tests are absent; only two focused math tests were found.

## Task records

| Order | Contract | Depends on |
| --- | --- | --- |
| 1 | `docs/tasks/finance-sinking-funds-persistence-integrity.md` | existing finance persistence and sync patterns |
| 2 | `docs/tasks/finance-sinking-funds-math-timeline.md` | persistence integrity |
| 3 | `docs/tasks/finance-sinking-funds-wealth-ui.md` | persistence integrity; math/timeline |

## Operating constraints

No application code is implemented by this roadmap. Each child contract has
an exact Ownership list; builders may edit only that list, never stage or
commit, and must report deviations. The orchestrator preserves the unrelated
dirty baseline and performs the only commit for each task.
