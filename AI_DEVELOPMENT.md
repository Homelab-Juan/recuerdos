# AI_DEVELOPMENT.md — AI Development Methodology for Recuerdos

## Overview

This document defines the AI development lifecycle for the Recuerdos project. It is the canonical description of how AI agents collaborate to develop software.

## Required session orientation

Every task starts with the canonical startup sequence below (Fresh Session
Recovery). Route every request through `docs/INDEX.md` (the single canonical
request→path table). `docs/project-status.md` is the concise current map of
open paths; `docs/refactor-state.md` is the historical/task ledger and durable
record of commits, blockers, deviations, and approved backlog. Before editing
or staging, inspect `git status`, identify unrelated dirty-worktree changes,
preserve them, and stage only files owned by the current task.

### AI-first documentation requirement

The Orchestrator keeps project memory token-efficient for future agents.
`docs/INDEX.md` is the compact routing layer (single canonical request→path
table); `docs/CONTROL.md` and `docs/tasks/INDEX.md` are the compact state
layer: stable task IDs, one-line statuses, explicit dependencies, and links
to detail.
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

**Permissions:** Read-only inspection. The Orchestrator persists returned
design and ADR content under `docs/`.

**Responsibilities:**
- Convert plans into detailed designs
- Define interfaces, data flow, error handling
- Return architectural decisions as ADR content for the Orchestrator to persist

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
   ├── PASS / PASS_WITH_COMMENTS → next task
   │
   └── FAIL → log deviation, return to Planner
```

## Review verdicts

Every review in `docs/reviews/` records exactly one verdict from this
controlled vocabulary (recorded in `docs/reviews/INDEX.md`):

- `PASS` — behavior matches the task specification; no blocking findings;
  safe to commit.
- `PASS_WITH_COMMENTS` — behavior matches; non-blocking findings recorded;
  safe to commit.
- `FAIL` — blocking findings; do not commit; return to Planner with the
  findings.

Legacy review files may use older wording in their prose (e.g. `accept`,
`APPROVED`, `flag-for-human`); `docs/reviews/INDEX.md` normalizes the
recorded verdict to this vocabulary, and review prose is preserved verbatim.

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
- [ ] Review verdict: PASS or PASS_WITH_COMMENTS (see Review verdicts)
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

Canonical startup sequence — the single copy. Any agent joining from a fresh
session follows exactly this order; other documents point here instead of
reproducing it:

```
1. Read AGENTS.md
2. Read docs/INDEX.md (canonical request→path routing)
3. Read docs/CONTROL.md (classification + controlled vocabularies)
4. Read docs/tasks/INDEX.md (canonical current task state)
5. Route the request per docs/INDEX.md and read only what it points to
6. Inspect Git status/history and preserve unrelated changes
7. Continue from documented state, applying the `RECOVER` tail below

#### RECOVER

The runtime recovery algorithm is normative in
[`docs/orchestration/CONTRACTS.md`](docs/orchestration/CONTRACTS.md) §11. After
the startup reads above, apply these rules in order; Git wins over contradictory
repository claims, and conversation is authoritative for nothing:

1. Read the stable block, `tasks/INDEX.md`, `state.json`, then inspect
   `git status` and `git log -1`; Git wins for commits, contents, and dirty
    state, `state.json` wins only for process position, `commit-checkpoint.json`
    is durable pre-commit authorization/evidence only, and conversation wins
    for nothing.
2. **R1:** for `REVIEW`, `COMMIT`, or `RECORD`, read and validate
     `commit-checkpoint.json`, verify its `baseCommit` exists with the
     read-only `git cat-file -e <baseCommit>^{commit}` check, and run the
     read-only `git merge-base --is-ancestor <baseCommit> HEAD` check. Continue
     only when it succeeds; a newer timestamp is not sufficient. Then verify
     candidate HEAD/stat and committed paths against `checkpoint.ownedFiles`,
     and verify task/review evidence. Adopt the verified descendant and go to
     `RECORD`; never create a duplicate implementation commit.
3. **R2:** for `BUILD`, enumerate tracked diff and untracked paths. If the set
   is within `ownedFiles ∪ dirtyBaseline`, checkpoint and re-dispatch BUILD
   with the same pointers; otherwise classify the path, routing user overlap
   to `DECISION` and Builder creep to REVIEW with a deviation.
4. **R3:** if state is missing/corrupt, inspect task metadata, review verdicts,
   `tasks/INDEX.md`, `refactor-state.md`, and Git history. Derive BLOCKED from
   a blocked row; COMMIT/RECORD only from a Git-verified PASS commit; REVIEW
   from build done plus pending review; BUILD from build in-progress; DESIGN
   from an unstarted architectural design; PLAN from an active contract; else
   IDLE. Checkpoint the derived phase and re-execute it.
5. **R4:** require both Git `log/show` proof of the closing hash and the
   canonical task row/ledger completion plus PASS/PASS_WITH_COMMENTS. If all
   agree while state is active, checkpoint RECORD (or the next state after
   RECORD) and never redo the task; otherwise remain active.
6. **R5:** inspect each `dirtyBaseline` path in fresh porcelain output. Remove
   a path only when it is no longer dirty because the user committed/stashed
   it; retain still-dirty paths and never restore, overwrite, or stage them.
7. Continue from the recorded or derived phase. Surface the one-line
   `DECISION` question or named `BLOCKED` unblocker, set `auto-continue: no`,
   and do not auto-advance either state.

All phases are idempotent and state stores pointers, hashes, and one-line
notes only. The full state machine, dispatch envelope, ownership rules,
verdict routing, and checkpoint semantics remain in the linked contracts.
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
