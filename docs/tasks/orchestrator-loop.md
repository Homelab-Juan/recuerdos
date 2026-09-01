# Task contract — orchestrator-loop

```
workstream: core
design: not-started
build: not-started
review: pending
verification: pending
next: plan the OpenCode orchestration loop from the normative contracts
auto-continue: no
```

## Status

`to-do` — dependency `agent-contracts-v1` is complete in commit
`b1795cd9`. This contract scopes Task 3 only; implementation has not started.

## Task identity and objective

- **Task ID:** `orchestrator-loop`
- **Dependency:** `agent-contracts-v1`
- **Objective:** implement the runtime orchestration loop described by
  [`CONTRACTS.md`](../orchestration/CONTRACTS.md), using the current thin
  OpenCode orchestrator adapter and the canonical startup/recovery method.

The normative rules remain in [`CONTRACTS.md`](../orchestration/CONTRACTS.md),
the dispatch lookup remains in
[`model-policy.md`](../orchestration/model-policy.md), and task status remains
canonical in [`INDEX.md`](INDEX.md). This contract defines only the
implementation-specific scope and evidence for Task 3.

## Ownership

The Task 3 implementation may modify exactly these files:

- `.opencode/agents/orchestrator.md` — runtime loop, startup/recovery routing,
  phase transitions, dispatch, and git-control behavior.
- `AI_DEVELOPMENT.md` — the canonical `Fresh Session Recovery` tail that
  points to and incorporates `RECOVER` R1–R5 without creating a second startup
  sequence.
- `docs/CONTROL.md` — add the controlled `complexity: low|medium|high`
  metadata field and update only the metadata/status derivation text needed to
  define it.
- `docs/orchestration/state.json` — preserve the schema and checkpoint the
  runtime process position using the existing state file.

No other source or coordination file is implementation ownership. Planner,
Designer, Reviewer, and normal task-lifecycle records are produced only by
their respective canonical roles and permissions; they must not be expanded
to hide implementation changes. `CONTRACTS.md` and `model-policy.md` are
normative inputs and are not editable in this task. The `.github/agents/`
mirror is not in scope because Task 3 is implementing the current OpenCode
runtime adapter; Task 2 already established the adapter mirrors.

## Scope

Implement the thin OpenCode runtime adapter for the complete V1 loop:

1. Integrate the canonical startup order (`AGENTS.md` → `docs/INDEX.md` →
   `docs/CONTROL.md` → `docs/tasks/INDEX.md` → routed documents → Git) and the
   `RECOVER` tail. Recovery must follow `CONTRACTS.md` §11 exactly, including
   R1–R5, git precedence for repository facts, and parking `BLOCKED`/`DECISION`
   for the user.
2. Execute the §2 state machine, one active task at a time, with the states
   `IDLE`, `SELECT`, `CONTRACT`, `PLAN`, `DESIGN`, `BUILD`, `REVIEW`, `COMMIT`,
   `RECORD`, `BLOCKED`, and `DECISION` and their specified transition actions.
3. Implement deterministic dispatch for PLAN, DESIGN, BUILD, and REVIEW from
   [`model-policy.md`](../orchestration/model-policy.md), including complexity,
   high-risk escalation, attempt-2 tier escalation, and dispatch audit data.
4. Persist only the existing `state.json` schema facts: phase, task pointers,
   attempts, base commit, dirty baseline, owned files, artifact pointers,
   dispatch, blocker/decision, and next action. Every transition checkpoints
   state and may append an event only when the optional event log exists; the
   loop must never depend on `events.jsonl`.
5. Use the shared §3 dispatch envelope and §4 handoff rules. Child agents
   receive artifact paths and hashes only, never copied task content,
   conversation history, state contents, or another child's output. Enforce
   the envelope's read order, ownership boundary, no-commit rule, and capped
   return shape.
6. Enforce §8 ownership and git reconciliation: capture `dirtyBaseline` and
   `baseCommit`, verify Builder `files[]`, classify foreign changes, preserve
   baseline-dirty files, stage owned files explicitly one at a time, never use
   `git add -A` or `git add .`, verify the commit hash through Git, and keep the
   Orchestrator as sole commit owner.
7. Handle reviewer verdicts and rework exactly as §9 specifies, including
   `PASS`, `PASS_WITH_COMMENTS`, minor-failure attempt cap, major findings,
   `BLOCKED`, `DECISION`, and durable deviation recording. The Orchestrator
   never runs application tests; test execution belongs to Reviewer.
8. Make phase re-execution crash-safe and idempotent: PLAN overwrites its plan,
   REVIEW writes the attempt-specific review, BUILD resumes from the same
   working tree, and COMMIT verifies an existing commit before creating one.
   Do not persist conversation or duplicate canonical project knowledge.

## Explicit exclusions

- Application-code changes or application-code permissions.
- Task 4 `orchestration-dry-run`, including deliberate-kill evidence.
- Multi-task concurrency or parallel BUILD.
- A daemon, watcher, lock-file mechanism, or background process.
- Git worktrees.
- Production deployment or `npx convex run --prod`/deploy behavior.
- A new generic multi-agent framework.
- Redesign or rewriting of `CONTRACTS.md` or `model-policy.md`.
- Making `events.jsonl` a recovery dependency or adding it as a required
  deliverable.

## Acceptance criteria

1. The adapter's transitions and actions are traceable to the §2 table in
   `CONTRACTS.md`; no state, transition, verdict, or status vocabulary is
   invented or omitted.
2. Startup and recovery route through the canonical `AI_DEVELOPMENT.md`
   sequence and implement R1, R2, R3, R4, and R5 consistently with §11; Git
   wins over contradictory repository claims, and `BLOCKED`/`DECISION` do not
   auto-advance.
3. PLAN/DESIGN/BUILD/REVIEW dispatch uses the exact model-policy lookup,
   complexity criteria, risk escalation, attempt cap, and `dispatch` audit
   field. No model choice is made from conversation context.
4. `state.json` remains valid JSON with schema
   `recuerdos.orchestrator-state/1`, contains only the §1 fields/pointers, and
   never stores content, transcripts, or conversation summaries.
5. The runtime remains a thin adapter: it points to the normative contracts
   and canonical startup/recovery documents rather than duplicating their
   architecture, dispatch envelope, or full methodology.
6. Child dispatches contain references to task/plan/design/review artifacts,
   not copied content; children cannot redefine scope, see parent/peer
   conversation, commit, or write outside their charter and Ownership.
7. Builder file reports are verified against `ownedFiles`, baseline-dirty files
   are preserved, foreign changes are routed as §8 requires, and the
   Orchestrator alone owns commits.
8. Commit preparation stages explicit owned paths only; implementation contains
   no `git add -A` or `git add .`, and no application tests are run by the
   Orchestrator.
9. The Orchestrator has no application-code edit permission and no path or
   command behavior that bypasses that boundary.
10. There is one canonical startup/recovery route and no competing state,
    task-status, model-policy, or architecture source of truth.
11. The implementation changes only the four files under `## Ownership`; any
    lifecycle artifacts created by the designated Planner/Reviewer/Orchestrator
    roles remain governed by their existing contracts and are not permission
    for implementation scope expansion. No unrelated working-tree changes are
    staged or overwritten.

## Validation

After implementation, perform proportional runtime/documentation checks:

- Parse `docs/orchestration/state.json` as JSON and verify its schema and field
  set against `CONTRACTS.md` §1.
- Inspect the changed adapter and compare every phase, recovery rule,
  dispatch rule, handoff boundary, and git rule against `CONTRACTS.md` §§2–4,
  §§8–11 and `model-policy.md` §§3–5, without running application tests.
- Verify `AI_DEVELOPMENT.md` has one canonical startup sequence plus the
  recovery tail, and `docs/CONTROL.md` uses the controlled
  `complexity: low|medium|high` value without changing the existing status
  vocabulary.
- Check all Markdown links in the new/changed documentation and confirm the
  referenced canonical artifacts exist: `AGENTS.md`, `docs/INDEX.md`,
  `docs/CONTROL.md`, `docs/tasks/INDEX.md`, `AI_DEVELOPMENT.md`,
  `docs/orchestration/CONTRACTS.md`, `docs/orchestration/model-policy.md`,
  `docs/orchestration/state.json`, and `.opencode/agents/orchestrator.md`.
- Inspect `git diff --name-only`, `git diff`, and `git status --short`; verify
  ownership, explicit staging behavior, and preservation of unrelated changes.
- Do not perform or require the Task 4 dry-run.

## Completion criteria

The implementation agent must not commit. It must report the exact files
changed, validation performed, and every deviation or blocker. It must leave
all unrelated working-tree changes untouched. Task completion still requires
the normal independent review, explicit commit by the Orchestrator, and
durable task/index/ledger recording under the canonical lifecycle.

## Canonical references

- [`AGENTS.md`](../../AGENTS.md)
- [`docs/INDEX.md`](../INDEX.md)
- [`docs/CONTROL.md`](../CONTROL.md)
- [`docs/tasks/INDEX.md`](INDEX.md)
- [`AI_DEVELOPMENT.md`](../../AI_DEVELOPMENT.md)
- [`CONTRACTS.md`](../orchestration/CONTRACTS.md)
- [`model-policy.md`](../orchestration/model-policy.md)
- [`state.json`](../orchestration/state.json)
- [`orchestrator.md`](../../.opencode/agents/orchestrator.md)
