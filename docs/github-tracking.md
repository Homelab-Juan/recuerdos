# GitHub tracking

`docs/` is canonical. GitHub is a searchable execution mirror, not a second
source of truth. Every GitHub issue maps to exactly one stable task ID from
[`tasks/INDEX.md`](tasks/INDEX.md), and task records may link their issue.

## Labels

Use these labels; create them only if missing:

`task`, `status:to-do`, `status:in-progress`, `status:blocked`,
`status:deferred`, `status:completed`, `area:sync`, `area:performance`,
`area:reliability`, `area:ui`, `area:docs`.

## Issue contract

Title: `[task-id] short imperative outcome`

Body starts with:

```md
<!-- task-id: sync-conflict-protocol -->
Canonical task: docs/tasks/sync-conflict-protocol.md
Status: to-do
Depends on: perf-10-offline-first-startup
```

Then include only objective, acceptance criteria, and links. Do not copy the
full task plan into the issue.

## Local Documentation Workflow

1. Read local docs first and identify the relevant task or project notes.
2. Find the issue by task ID: `gh issue list --search "task-id"`.
3. Create or update the issue when it adds useful project context.
4. Keep issue details aligned with the local documentation.
5. Add relevant commits to the issue when work is complete.

Useful commands:

```sh
gh issue list --state all --limit 100
gh issue list --label task --state open
gh issue create --title "[task-id] outcome" --body-file /tmp/task-body.md --label task,status:to-do
gh issue edit <number> --add-label status:in-progress --remove-label status:to-do
gh issue close <number> --comment "Completed in <commit>; docs/tasks/INDEX.md updated."
```

Never bulk-close or bulk-edit issues from Git history without reviewing the
task mapping. If GitHub auth/network is unavailable, continue local work and
record `github: blocked (auth/network)`; do not weaken the local docs workflow.
