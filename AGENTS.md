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

```
1. AGENTS.md (this file)
2. docs/INDEX.md — the documentation router
3. Route the request (table below) and read only what it points to
4. Inspect `git status` before editing/staging; preserve unrelated changes
```

Read `AI_DEVELOPMENT.md` only when operating the multi-role pipeline
(Orchestrator/Planner/Designer/Builder/Reviewer) or when the git/completion
contract details are needed.

## Documentation protocol (progressive disclosure)

Route the request by type. **Do not read `docs/` in full.**
Stop reading as soon as you have enough to act.

| Request | Path |
| --- | --- |
| Current state, backlog, "what should we work on?" | `docs/INDEX.md` → `docs/tasks/INDEX.md` (+ `docs/tasks/ROADMAP.md` for product order) |
| Architecture, data flow, "where does X live?" | `docs/architecture/INDEX.md` → the one file that answers it |
| "Why is it like this?" / decision rationale | `docs/decisions/INDEX.md` → the ADR |
| Implementation task (detailed or vague) | `docs/tasks/INDEX.md` → matching task file → only the design/review/architecture files it links |
| Subsystem deep-dive (sync logging, local AI, wealth, performance) | `docs/projects/INDEX.md` → that project's entrypoint |
| "What happened with X?" / "did we try this?" | `docs/history/INDEX.md` + `git log`; history is evidence, never instructions |
| Review evidence for a task | `docs/reviews/INDEX.md` → the review file |
| Reference (pitfalls, UI patterns, hook patterns) | `docs/reference/INDEX.md` |
| Current open paths / constraints | `docs/project-status.md` |
| Deviations, commit ledger, approved backlog | `docs/refactor-state.md` |

## Task lifecycle

```
request → classify (docs/CONTROL.md) → find/create task (docs/tasks/)
        → plan → execute → review → verify → commit → record state
```

- **Multiple tasks may be active concurrently.** `docs/tasks/INDEX.md` is the
  single canonical state (active / blocked / to-do / deferred / needs-triage /
  completed, with dependencies). Never infer status from filenames, git log,
  or stale task headings; reconcile against `git log` before acting, and
  update the index in the same commit as the state change.
- A task is complete only when its review passes, it is committed, and
  `docs/tasks/INDEX.md` + `docs/refactor-state.md` record the commit.
- Project workstreams (local AI, wealth, sync logging, performance) keep
  their own ledgers under `docs/projects/`; their open slices are mirrored as
  tasks in `docs/tasks/INDEX.md` when actionable.
- New or vague request → classify per `docs/CONTROL.md`; if no task exists,
  create one before planning. Optional ideas become backlog only after user
  approval.
- Blocked work stays `blocked` with the known unblocker named.
- Full methodology, roles (Orchestrator/Planner/Designer/Builder/Reviewer),
  and git rules: `AI_DEVELOPMENT.md`.

## Where the knowledge lives (quick map)

- Code layout & conventions: `docs/architecture/` (top-level map, local-first
  architecture, conventions, validation, Convex ops).
- Current architecture + open paths: `docs/project-status.md`.
- Normative decisions: `docs/decisions/` ADRs; designs: `docs/designs/`.
- Historical work (local-first migration, sync audit): `docs/history/`.
- Human-facing project overview: `README.md`.
