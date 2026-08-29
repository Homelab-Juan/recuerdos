# Recuerdos project memory

This directory is the durable source of truth for planning, architecture,
performance work, and unfinished improvements.

It is maintained AI-first: `CONTROL.md` and `tasks/INDEX.md` are the compact
routing layer. Keep them short, status-driven, dependency-aware, and link-based
so agents do not need to scan historical notes.

The canonical startup order is `AGENTS.md` → `AI_DEVELOPMENT.md` →
`docs/CONTROL.md` → `docs/README.md` → `docs/project-status.md` →
`docs/refactor-state.md`.
Use that order before routing a task to a narrower document.

## Start here

1. [`CONTROL.md`](CONTROL.md) — request classification and current state.
2. [`tasks/INDEX.md`](tasks/INDEX.md) — status-only task map.
3. [`project-status.md`](project-status.md) — architecture and open paths.
4. [`refactor-state.md`](refactor-state.md) — historical ledger and deviations.
5. [`tasks/`](tasks/) — implementation contracts. A task is not complete until
   its review passes, it is committed, and `refactor-state.md` records the
   commit.
6. [`github-tracking.md`](github-tracking.md) — GitHub issue/label mirror rules.

## By concern

- **Local-first and sync:** [`local-first-migration/`](local-first-migration/),
  [`sync-logging/`](sync-logging/), and `tasks/sync-*.md`.
- **Startup and performance:** [`performance/`](performance/),
  [`decisions/ADR-00-performance-program.md`](decisions/ADR-00-performance-program.md),
  and `tasks/perf-*.md`.
- **UI patterns:** [`local-first-migration/ui-patterns.md`](local-first-migration/ui-patterns.md)
  and [`patterns/local-data-hooks.md`](patterns/local-data-hooks.md).
- **Architecture decisions:** [`decisions/`](decisions/).
- **Review evidence:** [`reviews/`](reviews/). Reviews are evidence, not a
  replacement for updating the durable state.
- **Local AI:** [`local-ai/PROGRESS.md`](local-ai/PROGRESS.md) is the entry
  point; numbered notes contain implementation detail.
- **Wealth:** [`wealth/INDEX.md`](wealth/INDEX.md) is the entry point; status,
  design, progress, and tasks stay together.

## Maintenance rules

- Add a task before starting a multi-file architectural change.
- Keep one task and one commit; link the commit in `refactor-state.md`.
- The Orchestrator owns Git commits and durable state updates.
- GitHub issues mirror stable task IDs; `docs/` remains canonical.
- Record blockers and deviations immediately in `refactor-state.md`.
- Keep historical reviews; do not delete them to make the directory look clean.
- When a backlog item is completed, mark it `completed` with commit and evidence.
- Keep current status in `tasks/INDEX.md`; do not make agents infer it from
  legacy task headings or commit history.
- If a new improvement is discovered during review, add it under the backlog
  instead of silently expanding the current task.
