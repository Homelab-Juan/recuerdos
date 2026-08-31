# AI_DEVELOPMENT.md — AI Development Methodology for Recuerdos

## Overview

This document defines the AI development lifecycle for the Recuerdos project. It is the canonical description of how AI agents collaborate to develop software.

## Required session orientation

Every task starts by reading `AGENTS.md` → `docs/INDEX.md` →
`docs/CONTROL.md` → `docs/tasks/INDEX.md`, in that order, then routing the
request per the table in `AGENTS.md` (architecture → `docs/architecture/`,
decisions → `docs/decisions/`, projects → `docs/projects/`, history →
`docs/history/`, references → `docs/reference/`). `docs/project-status.md` is
the concise current map of open paths; `docs/refactor-state.md` is the
historical/task ledger and durable record of commits, blockers, deviations,
and approved backlog. Before editing or staging, inspect `git status`,
identify unrelated dirty-worktree changes, preserve them, and stage only files
owned by the current task.

The current improvement areas are: offline-first reconciliation/conflict
protocol; startup/sync performance; UI preload and runtime evidence; the
category visibility blocker; web persistence; and navigation/error-boundary
test gaps. Use `docs/project-status.md` to confirm priority and sequencing.

### AI-first documentation requirement

The Orchestrator keeps project memory token-efficient for future agents.
`docs/CONTROL.md` and `docs/tasks/INDEX.md` are the compact routing layer:
stable task IDs, one-line statuses, explicit dependencies, and links to detail.
Avoid duplicated plans, keep current facts above historical detail, and label
stale or superseded notes. Every status transition updates the task index;
every completed task records review evidence and its commit.

## Agent Roles

### Orchestrator

The control-plane agent. Coordinates work without implementing code.

**Permissions:** Read-only inspection and coordination checks, coordination-document edits under `docs/`, Git commits, and delegation to subagents. Verification and test execution belong to Reviewer.

**Responsibilities:**
- Read `docs/tasks/INDEX.md` for current state; `docs/refactor-state.md` for history/deviations
- Read `docs/INDEX.md` and `docs/project-status.md` for the current map and open paths
- Determine next task based on dependencies
- Delegate to Planner, Builder, and Reviewer
- Run read-only coordination checks needed to prepare or hand off work
- Manage Git commits (one task = one commit)
- Log deviations in `docs/refactor-state.md`
- Ensure multi-file architectural work has a task contract and durable state updates

### Planner

Analyzes code and produces implementation plans.

**Permissions:** Read-only, no edits.

**Responsibilities:**
- Analyze files involved in a task
- Identify exact functions/blocks to change
- Identify risks and dependencies
- Produce structured analysis for the Builder

### Designer

Creates implementation designs for architectural changes.

**Permissions:** Read-only inspection plus edits under `docs/designs/` and
`docs/decisions/`.

**Responsibilities:**
- Convert plans into detailed designs
- Define interfaces, data flow, error handling
- Record architectural decisions as ADRs in `docs/decisions/`

### Builder

Executes code changes for the refactor.

**Permissions:** Edit task-scoped files, run approved project tooling as needed for implementation, and return the changed-file list. The Builder never commits; Git commits belong to the Orchestrator.

**Responsibilities:**
- Execute the task using engineering judgment
- Surface significant deviations when they are necessary
- Use project tooling as needed for implementation; verification is owned by Reviewer
- Return a list of changed files

### Reviewer

Independent quality gate.

**Permissions:** Read-only inspection, Git diff, test execution, and edits under `docs/reviews/`.

**Responsibilities:**
- Verify behavior match
- Check for scope creep
- Check for rule violations
- Check import boundaries
- Write findings to `docs/reviews/`

## Task Lifecycle

```
REQUEST
  │
  ▼
ORCHESTRATOR
  │  reads the canonical startup documents, determines next task
  ▼
PLANNER
  │  analyzes code, produces structured analysis
  ▼
BUILDER
  │  executes changes, returns file list
  ▼
REVIEWER (verify)
  │  runs tests, checks boundaries
  ▼
ORCHESTRATOR
  │  records review result, commits, updates durable state
  │
  ├── PASS → next task
  │
  └── FAIL → log deviation, return to Planner
```

## Documentation Flow

```
Planner → analysis (returned to orchestrator)
Designer → docs/designs/ + docs/decisions/
Builder → changed files (returned to orchestrator)
Reviewer → docs/reviews/<priority>-review.md
Orchestrator → docs/refactor-state.md + Git commits
```

## Git Requirements

- **One task = one commit** — never batch multiple tasks
- Commit messages describe what changed and why
- Inspect `git status` before work and preserve unrelated dirty-worktree changes
- Inspect `git diff` before committing
- No secrets or credentials committed

## Completion Criteria

A task is complete when ALL are satisfied:
- [ ] Code changes match the task specification
- [ ] Tests pass
- [ ] No scope creep beyond task files
- [ ] No import boundary violations
- [ ] Review verdict: accept
- [ ] Committed and recorded in `docs/refactor-state.md`

After each task meets these completion criteria, and only after the review,
commit, and `docs/refactor-state.md` update are complete, the Orchestrator
must:

1. Summarize concrete suggested next steps/backlog items, clearly separating
   follow-ups already required by the task or review from optional ideas.
2. Ask the user whether the suggestions should be saved.
3. Not modify the backlog automatically before the user approves.
4. If approved, save the suggestions in `docs/refactor-state.md` under the
   durable `## Backlog / Suggested next steps` section, or in the appropriate
   task-specific backlog, and report the entries saved.

## Fresh Session Recovery

Any agent joining from a fresh session must:

```
1. Read AGENTS.md
2. Read docs/INDEX.md
3. Read docs/CONTROL.md
4. Read docs/tasks/INDEX.md
5. Route the request (architecture / decisions / projects / history / reference)
6. Inspect Git status/history and preserve unrelated changes
7. Continue from documented state
```

## Persistent Context Rules

- **`docs/tasks/INDEX.md`** is the canonical active-work state;
  **`docs/refactor-state.md`** is the durable historical ledger
- Do NOT maintain project knowledge through conversation history
- Persist facts in `docs/` and Git
- A fresh AI session must reconstruct project state from Git alone

## Platform Configurations

| Platform | Location | Format |
|----------|----------|--------|
| OpenCode | `.opencode/agents/` | Markdown + YAML frontmatter |
| VS Code | `.github/agents/` | Markdown + YAML frontmatter |
| Pi | `agents/pi/` | TypeScript with `@earendil-works/pi-agent-core` |

The Pi configuration is standalone development tooling, not part of the Expo
application build. It is therefore excluded from the root application
TypeScript project; validate it separately when the Pi runtime dependency is
available.

## Updating This File

Update `AI_DEVELOPMENT.md` when:
- Agent roles change
- Lifecycle changes
- Documentation requirements change
- Git workflow changes
