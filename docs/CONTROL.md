# Project Notes

This file is retained as historical project tracking context. It is not a
workflow requirement for new work.

GitHub tracking is an execution mirror. Read
[`github-tracking.md`](github-tracking.md) for issue/label rules; preserve
`docs/` as canonical when GitHub is unavailable.

## Historical Request Classification

Before creating work, classify the user request:

| Request shape | Action |
| --- | --- |
| Refers to an open task, blocker, or previous implementation | Continue that task; read its task file and review. |
| Requests a concrete code/product change not represented in the backlog | Create one task, then plan → build → review → commit. |
| Asks "what else?", "ideas", "backlog", or improvements without asking to build | Analyze and propose; save only after the user approves. |
| Explicitly says build/fix/implement | Execute the matching task; do not turn optional ideas into scope. |

If ambiguous, prefer the smallest existing open task. Never infer permission
to implement optional backlog ideas.

Where the request routes: [`INDEX.md`](INDEX.md) — the single canonical
request→path table. Do not maintain a second routing table here.

## Historical Work Status Vocabulary

Use exactly these statuses in new task indexes and current state records. The
historical sections of `refactor-state.md` may retain older labels for
traceability; `tasks/INDEX.md` is authoritative for current status:

- `to-do` — scoped and ready when selected; no implementation begun.
- `in-progress` — builder is actively implementing.
- `awaiting-review` — implementation finished; review pending or active; no
  builder work running.
- `blocked` — cannot proceed without a known fix/decision; name the unblocker.
- `completed` — review passed (PASS or PASS_WITH_COMMENTS) and commit
  recorded.
- `deferred` — intentionally postponed; keep the reason.
- `needs-triage` — documented work exists but has no current task contract.

`blocked` and `deferred` are necessary states; do not hide them as pending.

## Historical Task Metadata Convention

New and current task files (`tasks/<id>.md`) start with this block, using the
controlled values shown:

```
workstream: core            # local-ai | wealth | sync-logging | performance | core
complexity: medium          # low | medium | high — fixed criteria in model-policy.md
design: done                # not-started | in-progress | done
build: done                 # not-started | in-progress | done
review: pending             # pending | in-progress | PASS | PASS_WITH_COMMENTS | FAIL
verification: pending       # pending | done
next: <one-line next action>
auto-continue: yes          # yes | no — next action needs no user input
```

- `workstream` matches a `projects/<id>/` folder, or `core` when the task
  belongs to no workstream.
- `complexity` is controlled metadata: `low`, `medium`, or `high`. It follows
  the project context and scope of the task;
  the task's documented scope is the source for implementation.
- `review` records the controlled verdict vocabulary from
  pending/in-progress.
- `next` is always exactly one line.
- The `Status:` line in `tasks/INDEX.md` is derived from this block:
  `in-progress` ⇔ `build: in-progress`; `awaiting-review` ⇔
  `build: done` + `review: pending|in-progress`; `completed` ⇔
  `review: PASS|PASS_WITH_COMMENTS` + commit recorded; `blocked` ⇔ blocked
  (name the unblocker).
- Historical task files keep their original headings; retrofit only when a
  task is reactivated.

## Historical Documentation Rules

- Put the metadata block, then current status, dependencies, scope, and
  acceptance evidence, near the top of task files.
- Keep detail in one canonical file and link to it; never duplicate full
  plans.
- Update `tasks/INDEX.md` for every status transition and
  `project-status.md` when an open path or priority changes.
- Keep `refactor-state.md` for history, deviations, and commit records; mark
  stale or superseded notes instead of presenting them as current.

## Historical Reading Guidance

Read only the notes relevant to the current change. Do not scan completed task
files or reviews unless the current work depends on them.

## Current state

Canonical current task state: [`tasks/INDEX.md`](tasks/INDEX.md) — read it
directly; do not copy it into this file. Full history and deviations:
[`refactor-state.md`](refactor-state.md).
