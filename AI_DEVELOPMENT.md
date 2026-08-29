# AI_DEVELOPMENT.md — AI Development Methodology for Recuerdos

## Overview

This document defines the AI development lifecycle for the Recuerdos project. It is the canonical description of how AI agents collaborate to develop software.

## Required session orientation

Every task starts by reading `AGENTS.md`, `AI_DEVELOPMENT.md`,
`docs/README.md`, `docs/project-status.md`, and `docs/refactor-state.md` in
that order. `docs/project-status.md` is the concise current map of open paths
and recommended work; `docs/refactor-state.md` is the historical/task ledger
and durable record of commits, blockers, deviations, and backlog. Before
editing or staging, inspect `git status`, identify unrelated dirty-worktree
changes, preserve them, and stage only files owned by the current task.

The current improvement areas are: offline-first reconciliation/conflict
protocol; startup/sync performance; UI preload and runtime evidence; the
category visibility blocker; web persistence; and navigation/error-boundary
test gaps. Use `docs/project-status.md` to confirm priority and sequencing.

## Agent Roles

### Orchestrator

The control-plane agent. Coordinates work without implementing code.

**Permissions:** Git operations, coordination-document edits under `docs/`, and delegation to subagents. Verification is delegated to Reviewer.

**Responsibilities:**
- Read `docs/refactor-state.md` for current state
- Read `docs/README.md` and `docs/project-status.md` for the current map and open paths
- Determine next task based on dependencies
- Delegate to Planner, Builder, and Reviewer
- Run verification commands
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

**Permissions:** Read-only, no edits.

**Responsibilities:**
- Convert plans into detailed designs
- Define interfaces, data flow, error handling
- Record architectural decisions as ADRs in `docs/decisions/`

### Builder

Executes code changes for the refactor.

**Permissions:** Unrestricted project access. The Builder may edit files, run any shell command, use project tooling, validate, and commit the implementation.

**Responsibilities:**
- Execute the task using engineering judgment
- Surface significant deviations when they are necessary
- Run tests and validation as needed
- Return a list of changed files

### Reviewer

Independent quality gate.

**Permissions:** Read-only, Git diff, test execution.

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
  │  reads docs/refactor-state.md, determines next task
  ▼
PLANNER
  │  analyzes code, produces structured analysis
  ▼
BUILDER
  │  executes changes, returns file list
  ▼
ORCHESTRATOR (verify)
  │  runs tests, checks boundaries
  ▼
REVIEWER
  │  independent quality gate
  │
  ├── PASS → commit, update refactor-state.md, next task
  │
  └── FAIL → log deviation, stop loop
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
2. Read AI_DEVELOPMENT.md
3. Read docs/README.md
4. Read docs/project-status.md
5. Read docs/refactor-state.md
6. Inspect Git status/history and preserve unrelated changes
7. Continue from documented state
```

## Persistent Context Rules

- **`docs/refactor-state.md`** is the primary state file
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
