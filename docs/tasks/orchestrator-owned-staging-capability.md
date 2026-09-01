# Task Contract: orchestrator-owned-staging-capability

```
workstream: core
complexity: low
design: not-started
build: not-started
review: pending
verification: pending
next: inspect the OpenCode custom-tool runtime and plan the smallest staging and commit boundaries
auto-continue: no
```

## Identity

- **Task ID:** `orchestrator-owned-staging-capability`
- **Dependency:** Task 3, `orchestrator-loop`, decision approval; this task is
  the prerequisite for returning Task 3 to `DESIGN`.
- **Objective:** implement two separate constrained OpenCode custom
  capabilities: `stage_owned_path(path)` for one verified task-owned path and
  `commit_owned(message)` for one verified path-free commit.

## Ownership

The final ownership is exactly:

- `.opencode/tools/stage_owned_path.ts`
- `.opencode/tools/commit_owned.ts`

The tools remain separate capabilities. Their exact names are
`stage_owned_path` and `commit_owned`. No other file is owned. Do not modify
Task 3 implementation files, application code, review artifacts, or any
normative orchestration file. Only add a runtime-registration file if actual
inspection proves one is required.

## Runtime Exposure

Both tools are project-local OpenCode custom tools discovered from
`.opencode/tools/*.ts`. Each must use the installed OpenCode custom-tool API
and export its tool definition as the default export. The implementation phase
must inspect and verify the installed OpenCode version/API rather than inventing
APIs. Both tools must gate execution on
`context.agent === "orchestrator"`; other agents may discover them but must be
rejected at execution. Both tools must use `context.worktree`.

The Orchestrator Bash configuration must not be expanded to permit direct
staging or committing. No registration artifact is required unless the
installed runtime proves it is required.

## `stage_owned_path`

File: `.opencode/tools/stage_owned_path.ts`

Arguments: exactly one `path: string`, representing exactly one
repository-relative regular file. Validation must use an absolute
`context.worktree`, never `process.cwd()`.

The tool must require the canonical `docs/orchestration/state.json`,
`phase === "COMMIT"`, exact membership in `ownedFiles`, and rejection of
baseline-dirty and foreign paths. It must require an existing regular,
non-symlink file and reject empty or whitespace-padded input, absolute paths,
`.` or `..` components, all traversal including traversal that escapes and
returns, directories, symlinks, paths outside the worktree, and paths whose
canonical repository-relative spelling differs from the supplied spelling.
The invariant is:

`path.relative(worktree, realpath(candidate)) === supplied path`

It must reject multiple paths, shell commands, Git arguments, option-like
input, pathspec patterns/metacharacters, and non-canonical spellings. It must
not accept pathspec or shell input.

The only Git mutation is exactly equivalent to:

`git --literal-pathspecs add -- <validated-relative-path>`

The tool must construct the Git argv, use `shell: false`, and never accept
arbitrary Git arguments or generic subprocess behavior. It must not execute
commit operations, `git add -A`, `git add .`, broad staging, or shell commands.

Before mutation it must read the staged path set and validate every condition.
If the requested path is already staged, it must return deterministic
`already-staged` without claiming a new delta. Otherwise it performs the one
fixed add, reads the staged set after mutation, verifies the requested path is
present, verifies the only newly appearing staged path is the requested path,
and preserves every pre-existing staged path. Returned before/after staged
lists and all output must be bounded and deterministically truncated.

## `commit_owned`

File: `.opencode/tools/commit_owned.ts`

Tool: `commit_owned`

Arguments: exactly `{ message: string }`. It must accept no path, Git option,
or other argument. It must require Orchestrator execution, an absolute
`context.worktree`, the canonical state file, `phase === "COMMIT"`, valid
active task state, existing `baseCommit`, verified non-empty `ownedFiles`,
`dirtyBaseline`, and a pre-existing valid matching
`docs/orchestration/commit-checkpoint.json` with a pending-verification marker. The tool
must not create that checkpoint.

The checkpoint's `ownedFiles` is the exact staged set, including the task-owned
files, `state.json`, and the checkpoint itself. The capability must validate
that set against both the checkpoint and state.

The message must be bounded and non-empty, and reject NUL, newline, and other
control-character injection. Before committing, the tool must verify that the
staged path set equals `ownedFiles` exactly. No baseline, foreign, unowned, or
unexpected staged path is allowed. It must reject missing owned paths,
unexpected additions/deletions/renames/statuses, and cannot commit unstaged
paths. Pre-existing staged files must not bypass exact-set validation.

The tool itself constructs the Git argv, uses `shell: false` and
`context.worktree`, and performs exactly the path-free operation equivalent to:

`git commit -m <validated-message>`

It must pass no paths, must not pass `--only`, must not accept arbitrary Git
arguments, and must not provide generic subprocess execution. It must verify
the resulting commit hash using Git, verify `git show --stat <verified-hash>`,
and verify that the resulting commit matches exactly `ownedFiles`. It returns
bounded JSON only. It must not perform RECORD, update task indexes or ledgers,
update `reviews/INDEX.md`, execute recovery logic, or perform general
lifecycle transitions. It must not modify `state.json` or the checkpoint.

## COMMIT Responsibility Boundary

The Orchestrator is responsible for:

1. Ownership reconciliation.
2. Staging through `stage_owned_path`.
3. Verifying the staged set.
4. Persisting `commit-checkpoint.json` with the pending-verification marker before invoking `commit_owned`.
5. Invoking `commit_owned`.
6. Recording the verified commit hash.
7. Transitioning to RECORD.

`commit_owned` is responsible only for re-validating required COMMIT state,
verifying the matching pending checkpoint, verifying the exact staged set,
performing one path-free Git commit, verifying the resulting commit, and
returning bounded verified result data. It must not write the checkpoint or
state, create the pending checkpoint, perform RECORD, update task indexes,
update `refactor-state.md`, update `reviews/INDEX.md`, execute recovery logic,
or perform general lifecycle transitions.

## Crash Recovery

R1 remains the recovery mechanism. After a crash around `commit_owned`, Git is
authoritative; state remains phase COMMIT with pending verification and the
checkpoint remains available. Compare the checkpoint's `baseCommit` against
HEAD, verify a candidate commit with Git and ownership/stat checks plus
task/review evidence, adopt a valid commit, and continue to RECORD. Never
blindly create a second commit.

## Security Invariants

The contract explicitly requires no direct Bash `git add`, no direct Bash
`git commit`, no `git add -A`, no `git add .`, no broad staging, no
`git commit --only`, no commit path arguments, no arbitrary Git arguments, no
shell command input, and no generic subprocess capability. `stage_owned_path`
is the only staging capability and `commit_owned` is the only commit
capability. These properties must be enforced by executable tool code, not
only by descriptions, agent instructions, or post-hoc validation.

## Explicit Exclusions

- Task 3 implementation; application code; `CONTRACTS.md`; `model-policy.md`.
- State-schema changes; direct Bash mutation permissions; arbitrary shell;
  generic shell wrappers; generic Git wrappers; arbitrary subprocess
  interfaces; arbitrary Git arguments; `git add -A`; `git add .`;
  `git commit --only`.
- Daemons, watchers, background processes, worktrees, generic orchestration
  frameworks, MCP, plugins unless custom tools are proven insufficient, RECORD
  lifecycle, and task/index/ledger management.

## Acceptance Criteria

### `stage_owned_path`

- Positive: a valid owned regular file stages successfully; an already-staged
  owned file returns deterministic `already-staged`; a second owned file stages
  independently in a separate invocation.
- Negative: wrong agent, wrong phase, baseline, foreign, non-owned, absolute,
  traversal, directory, symlink, non-canonical spelling, pathspec
  metacharacters, multiple paths, and shell/Git-looking input.
- Verify exact literal-path Git invocation, one newly staged requested path,
  preservation of pre-existing staged paths, and bounded deterministic output.

### `commit_owned`

- Positive: valid Orchestrator COMMIT state with a correct pre-existing
  pending-verification checkpoint and exact staged set equal to `ownedFiles`
  commits successfully and returns bounded verified data.
- Negative: wrong agent, wrong phase, missing pending checkpoint, invalid or
  empty message, newline/NUL/control injection, staged foreign file, staged
  baseline file, missing owned path, unexpected extra staged path, unexpected
  deletion, unexpected rename, caller-supplied path, caller-supplied Git
  option, multiple arguments, and attempted arbitrary subprocess behavior.
- Verify pre-existing staged files do not bypass exact-set validation, the
  capability cannot commit unstaged paths, the capability never receives a
  path argument, the commit is path-free, and hash/stat/result verification is
  performed.

### Shared and runtime checks

- Verify `stage_owned_path` is still the only staging capability and
  `commit_owned` is the only commit capability.
- Verify both exact tool names, default exports, custom-tool discovery,
  installed API compatibility, static permission configuration, executable
  runtime gating, staged-set behavior, commit-path absence, no arbitrary
  subprocess, and no direct Bash mutation capability.
- No application files, Task 3 files, Task 3 ownership files, review
  artifacts, normative orchestration files, or state schema are changed by
  implementation or tests.

## Validation

The implementation phase must run the explicit positive and negative tests for
both tools, inspect staged names before and after relevant mutations, and
verify permissions, runtime exposure, exact invocation behavior, crash/R1
semantics, and bounded JSON. Do not run those implementation tests now; this
session only amends the contract. Do not run application tests.

Run `git diff --check` and verify unrelated working-tree changes remain
preserved during implementation.

## Completion / Unblocker

Complete only after both implementations exist, runtime exposure is verified,
positive and negative tests pass, independent review passes, both capabilities
are available only to the Orchestrator, exact staged-set and path-free commit
behavior are verified, and direct Bash staging and committing remain denied.
Then Task 3 may return to `DESIGN`.
