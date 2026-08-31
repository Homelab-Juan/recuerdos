# Project control plane

Read this file immediately after the project instruction files for every new
request. It is intentionally short.

This is an AI-first control plane: optimize for the fewest files and tokens an
agent must read to make a correct decision. Prefer stable IDs, one-line status
entries, explicit dependencies, and links to detail over duplicated narrative.
The Orchestrator owns this compression and updates the index whenever task
state changes.

GitHub tracking is an execution mirror. Read [`github-tracking.md`](github-tracking.md)
for issue/label rules; preserve `docs/` as canonical when GitHub is unavailable.

## Current state

- **NOW:** `global-navigation-redesign` completed `dfc36c42` — fixed 5-tab GlobalTabBar + Finance chip row shipped; foundation for Hogar work.
- **NEXT:** Calendar-month "Mes" view (ROADMAP item 2) — not yet speced, awaiting Claude + Juan contract before implementation (per ROADMAP house rule 8).
- **OPEN:** `sync-conflict-protocol` → `sync-durable-conflicts` → `sync-field-level-merge-ui`; `perf-08` category visibility; web SQLite persistence; native navigation/error-boundary harness; measured startup/sync optimization; the 15-test drift housekeeping from finance-overview-visual-upgrade review.
- **DONE:** local-first startup `d5098eb`; adjacent-tab preload `6a0be06`; home-tab-redesign `7a471dc0`; finance-overview-visual-upgrade `678227af`; global-navigation-redesign `dfc36c42`.
- Full history and deviations: [`refactor-state.md`](refactor-state.md).

## Request classification

Before creating work, classify the user request:

| Request shape | Action |
| --- | --- |
| Refers to an open task, blocker, or previous implementation | Continue that task; read its task file and review. |
| Requests a concrete code/product change not represented in the backlog | Create one task, then plan → build → review → commit. |
| Asks “what else?”, “ideas”, “backlog”, or improvements without asking to build | Analyze and propose; save only after the user approves. |
| Explicitly says build/fix/implement | Execute the matching task; do not turn optional ideas into scope. |

If ambiguous, prefer the smallest existing open task. Never infer permission
to implement optional backlog ideas.

## Work status vocabulary

Use exactly these statuses in new task indexes and current state records. The
historical sections of `refactor-state.md` may retain older labels for
traceability; `tasks/INDEX.md` is authoritative for current status:

- `to-do` — scoped and ready when selected; no implementation begun.
- `in-progress` — builder work or review is active.
- `blocked` — cannot proceed without a known fix/decision.
- `completed` — review passed, commit recorded.
- `deferred` — intentionally postponed; keep the reason.
- `needs-triage` — documented work exists but has no current task contract.

`blocked` and `deferred` are necessary states; do not hide them as pending.

Documentation rules:

- Put current status, dependencies, scope, and acceptance evidence near the
  top of task files.
- Keep detail in one canonical file and link to it; never duplicate full plans.
- Update `tasks/INDEX.md` for every status transition and `project-status.md`
  when an open path or priority changes.
- Keep `refactor-state.md` for history, deviations, and commit records; mark
  stale or superseded notes instead of presenting them as current.

## Token-efficient reading

1. Read this file.
2. Read [`tasks/INDEX.md`](tasks/INDEX.md).
3. Read only the matching task, design, or review.
4. Read [`project-status.md`](project-status.md) only for architecture/open-path
   context; read `refactor-state.md` only when history or deviations matter.

Do not scan `docs/reviews/`, numbered notes, or completed task files unless the
current task links to them.
