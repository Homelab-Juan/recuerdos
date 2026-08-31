# Project control plane

Read this file immediately after `AGENTS.md` + [`INDEX.md`](INDEX.md) for
every new request. It is intentionally short.

This is an AI-first control plane: optimize for the fewest files and tokens an
agent must read to make a correct decision. Prefer stable IDs, one-line status
entries, explicit dependencies, and links to detail over duplicated narrative.
The Orchestrator owns this compression and updates the index whenever task
state changes.

GitHub tracking is an execution mirror. Read [`github-tracking.md`](github-tracking.md)
for issue/label rules; preserve `docs/` as canonical when GitHub is unavailable.

## Current state

Reconciled 2026-08-31 against git. Canonical detail:
[`tasks/INDEX.md`](tasks/INDEX.md).

- **ACTIVE:** `wealth-emergency-fund-account-breakdown` — core sheets in tree (`5e5e50f7`, `617cc005`, `c853e293`); final review + release-gate verification outstanding.
- **NEXT (to-do head):** `sync-conflict-protocol` — then `sync-durable-conflicts`, then `sync-field-level-merge-ui` (ordered chain). Product next per [`tasks/ROADMAP.md`](tasks/ROADMAP.md): Hogar → Mascotas.
- **BLOCKED:** `perf-08` category visibility (test/API contract); `perf-11` true route warming (review FAIL).
- **DONE (recent):** manual recurring `60f1d554`/`e0987cbe`; calendar density `638dedc4`; perf-13/14/15 `8ced7263`/`50dc1e8b`/`e3b82d45`; global navigation `dfc36c42`.
- Full history and deviations: [`refactor-state.md`](refactor-state.md).

## Request classification

Before creating work, classify the user request:

| Request shape | Action |
| --- | --- |
| Refers to an open task, blocker, or previous implementation | Continue that task; read its task file and review. |
| Requests a concrete code/product change not represented in the backlog | Create one task, then plan → build → review → commit. |
| Asks "what else?", "ideas", "backlog", or improvements without asking to build | Analyze and propose; save only after the user approves. |
| Explicitly says build/fix/implement | Execute the matching task; do not turn optional ideas into scope. |

If ambiguous, prefer the smallest existing open task. Never infer permission
to implement optional backlog ideas.

## Where the request routes

| Request | Read |
| --- | --- |
| Status / backlog / next work | `tasks/INDEX.md` (+ `tasks/ROADMAP.md` for product order) |
| Subsystem initiative (local AI, wealth, sync logging, performance) | `projects/INDEX.md` → project entrypoint |
| Architecture / conventions / validation | `architecture/INDEX.md` |
| Decisions / rationale | `decisions/INDEX.md` |
| History / "did we try this?" | `history/INDEX.md` + git log |
| Pitfalls / UI patterns / hook patterns | `reference/INDEX.md` |
| Review evidence | `reviews/INDEX.md` |

## Work status vocabulary

Use exactly these statuses in new task indexes and current state records. The
historical sections of `refactor-state.md` may retain older labels for
traceability; `tasks/INDEX.md` is authoritative for current status:

- `to-do` — scoped and ready when selected; no implementation begun.
- `in-progress` — builder work or review is active.
- `blocked` — cannot proceed without a known fix/decision; name the unblocker.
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

1. Read `AGENTS.md` → [`INDEX.md`](INDEX.md) → this file.
2. Read [`tasks/INDEX.md`](tasks/INDEX.md).
3. Read only the matching task, design, or review.
4. Read [`project-status.md`](project-status.md) only for architecture/open-path
   context; read `refactor-state.md` only when history or deviations matter.

Do not scan `docs/reviews/`, numbered notes, or completed task files unless the
current task links to them.
