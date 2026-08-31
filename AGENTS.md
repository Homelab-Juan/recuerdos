<!-- convex-ai-start -->

This project uses [Convex](https://convex.dev) as its sync/backend. **SQLite on
device is the source of truth.** Convex is a sync transport + cloud replica.

After completing the canonical startup/read order below, when working on
Convex code, read `convex/_generated/ai/guidelines.md` before editing for
important guidelines on how to correctly use Convex APIs and patterns.

Convex agent skills for common tasks can be installed by running
`npx convex ai-files install`.

<!-- convex-ai-end -->

# AGENTS.md — entrypoint router

Recuerdos is a local-first personal tracker (finance, health, fitness, home)
built with Expo / React Native. **SQLite on device is the source of truth;
Convex is auth + sync transport + cloud replica.** This file is a router, not a
manual: it tells you how to find the minimum documentation for any request.

## Non-negotiable rules

- SQLite-first: UI must never wait on network, auth, or sync to render or write.
- Chain: screen → hook → repository → SQLite. Repositories never import from
  `convex/` (ESLint-enforced). Cross-domain imports only via public barrels.
- Every user-facing string in `i18n/es.ts` + `i18n/en.ts`; theme via
  `useTheme()`; errors via `ConvexError` codes + `resolveErrorMessage(e)`.
- English in all code, identifiers, docs, and commit messages.
- One task = one commit. Inspect `git status` first; preserve unrelated
  dirty-worktree changes; stage only files owned by the current task.
- Never target prod accidentally: `npx convex run --prod` / `deploy` only when
  explicit. After any `convex/` change run `npx convex codegen`.
- Before touching sync code, read `docs/reference/sync-pitfalls.md`.
- Multi-file architectural work needs a task contract in `docs/tasks/` first.

## Session startup

The canonical startup sequence is defined once in `AI_DEVELOPMENT.md`
("Fresh Session Recovery") — follow it; never reproduce a variant. Route
every request through `docs/INDEX.md`, the single canonical request→path
table; **do not read `docs/` in full**, and stop reading as soon as you have
enough to act. Inspect `git status` before editing/staging and preserve
unrelated changes.

## Task lifecycle

```
request → classify (docs/CONTROL.md) → find/create task (docs/tasks/)
        → plan → execute → review → verify → commit → record state
```

- **Multiple tasks may be active concurrently.** `docs/tasks/INDEX.md` is the
  single canonical state (`to-do` / `in-progress` / `awaiting-review` /
  `blocked` / `completed` / `deferred` / `needs-triage`, with dependencies).
  Never infer status from filenames, git log, or stale task headings;
  reconcile against `git log` before acting, and update the index in the same
  commit as the state change.
- A task is complete only when its review passes (PASS or
  PASS_WITH_COMMENTS), it is committed, and `docs/tasks/INDEX.md` +
  `docs/refactor-state.md` record the commit.
- Project workstreams (local AI, wealth, sync logging, performance) keep
  their own ledgers under `docs/projects/`; their open slices are mirrored as
  tasks in `docs/tasks/INDEX.md` when actionable.
- New or vague request → classify per `docs/CONTROL.md`; if no task exists,
  create one before planning. Optional ideas become backlog only after user
  approval.
- Blocked work stays `blocked` with the known unblocker named.
- Full methodology, roles (Orchestrator/Planner/Designer/Builder/Reviewer),
  review verdicts, and git rules: `AI_DEVELOPMENT.md`.

## Where the knowledge lives

Full documentation map and request→path routing: `docs/INDEX.md`
(canonical). Human-facing project overview: `README.md`.
