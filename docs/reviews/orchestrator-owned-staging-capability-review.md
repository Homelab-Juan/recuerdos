verdict: PASS
major: 0
minor: 0
attempt: 6

Independent final review of `orchestrator-owned-staging-capability` against
the task contract, `CONTRACTS.md` §8, the approved design, installed OpenCode
1.18.25, and the current repository. No implementation files, Task 3 files,
contracts, or designs were modified. Nothing was staged or committed.

`orchestrator-owned-staging-capability` is complete and independently approved.

## Findings

No findings.

## Parser Fix Evidence

- Disposable repositories verified one owned staged file parses as `A/path`,
  reaches `git commit -m`, and commits successfully.
- Disposable repositories verified multiple owned files parse every
  `STATUS\0PATH\0` record and commit successfully.
- Raw Git inspection produced the actual bytes `41 00 61...00 41 00 62...00`
  (`A\0a.txt\0A\0b.txt\0`) for both cached `--name-status -z` and post-commit
  `diff-tree --name-status -z` output. The parser consumes actual status/path
  pairs, not a synthetic format.
- Post-commit verification parsed the resulting `A`/`M` records and verified
  the exact committed owned path set.

## Executable Fixture Evidence

- `stage_owned_path`: valid staging, deterministic `already-staged`, wrong
  agent, wrong phase, non-canonical spelling, and symlink rejection passed.
- `commit_owned`: one-file commit, multi-file commit, exact staged-set
  rejection, missing state/checkpoint rejection, baseline allowance with
  baseline preservation, foreign working-tree rejection, deletion rejection,
  rename rejection, and wrong-agent rejection passed.
- The successful fixtures returned verified hashes and bounded `git show
  --stat` output. Baseline files remained outside the commit and dirty after
  commit. Foreign, deletion, and rename cases were rejected before commit.
- No fixture used the real repository index; all mutating tests used disposable
  repositories under `/tmp`.

## Stage Capability Review

- Uses the installed `tool({ description, args, execute })` API and default
  export with exactly one string `path` argument.
- Gates execution on `context.agent === "orchestrator"`, requires an absolute
  `context.worktree`, and resolves state/files below that worktree.
- Requires canonical `docs/orchestration/state.json`, `COMMIT`, exact owned
  membership, and rejects baseline/foreign paths.
- Rejects empty/padded, absolute, Windows-absolute, backslash, NUL/newline,
  option-like, shell/Git-looking, pathspec-metacharacter, colon, traversal,
  directory, symlink, outside-worktree, and non-canonical paths.
- Performs only fixed shell-free argv equivalent to
  `git --literal-pathspecs add -- <validated-path>`; it has no generic Git or
  subprocess interface, no broad staging, and no commit operation.
- Verifies pre-existing staged paths are preserved, exactly one requested path
  is newly staged, and bounded deterministic output is returned.

## Commit Capability Review

- Uses the installed custom-tool API and default export with exactly one
  declared `message` argument and rejects extra arguments.
- Gates execution on the Orchestrator and validates the absolute repository
  worktree, canonical state schema, `COMMIT`, active task, base commit, unique
  owned/baseline sets, and matching pending checkpoint schema.
- Requires state/checkpoint agreement and requires the checkpoint owned set to
  include both `docs/orchestration/state.json` and
  `docs/orchestration/commit-checkpoint.json`.
- Validates bounded non-empty messages and rejects whitespace-only, NUL,
  newline, and control-character input.
- Reconciles the worktree, allows only owned plus baseline paths, requires the
  exact staged set, rejects missing/extra paths, unstaged paths, baseline or
  foreign paths, deletions, renames, and copies, and cannot commit unstaged
  content.
- Constructs shell-free fixed argv equivalent to `git commit -m <message>`;
  no path, `--only`, arbitrary Git argument, or generic subprocess input is
  accepted.
- Verifies the resulting hash, `git show --stat`, and exact committed
  status/path set. It returns bounded JSON and performs no lifecycle mutation.

## Runtime Security And Exclusivity

- `opencode --version` reported `1.18.25`.
- `opencode debug config` resolved both project-local custom tools.
- `opencode debug agent orchestrator` resolved Bash `*` deny-by-default with
  only inspection patterns. No `git add`, `git commit`, `git commit --only`,
  wildcard Git mutation, or arbitrary subprocess permission is allowed.
- The resolved tool map exposes `stage_owned_path` and `commit_owned`.
- Static inspection found `stage_owned_path.ts` as the only staging capability
  and `commit_owned.ts` as the only commit capability under `.opencode/tools`.
  No other Orchestrator path can mutate the index or create a commit.

## Task 3 Integration And Recovery

- The adapter documents and uses `reconcile → stage_owned_path once per exact
  owned path → exact staged verification → pending-verification state and
  `commit-checkpoint.json` → `commit_owned({ message })` → Git hash/stat/path
  verification → RECORD`.
- `commit-checkpoint.json` is explicitly part of the pre-commit protocol and
  is retained as pending historical evidence; the capability does not create,
  finalize, or mutate it.
- R1 recovery verifies checkpoint base ancestry, candidate hash/stat/paths, and
  task/review evidence before adopting an existing commit and proceeding to
  RECORD. It cannot blindly create a duplicate commit.
- R2, R3, R4, and R5 are present with Git precedence, baseline preservation,
  durable evidence, and parked `BLOCKED`/`DECISION` behavior.
- Task 3 remains limited to its documented implementation files and approved
  runtime changes. Existing Task 3/design/review artifacts were not attributed
  to this capability implementation.

## Validation

- Read all requested governance, task, contract, state/checkpoint, adapter,
  capability, and prior-review files.
- Ran `opencode --version`, `opencode debug config`, and
  `opencode debug agent orchestrator`.
- Ran disposable executable staging/commit fixtures, including raw Git byte
  inspection. No application tests and no Task 4 were run.
- TypeScript validation passed with Node typings using `tsc --noEmit` on both
  capability files.
- `state.json` and `commit-checkpoint.json` parsed as JSON; Markdown links
  passed the repository link check; `git diff --check` passed.
- Inspected `git diff --name-only`, full relevant diff, cached names, and
  `git status --short` before and after. The real repository index stayed
  unchanged and no real commit was created.

## Remaining Limitations

- Application tests and Task 4 dry-run were intentionally not run per scope.
- Disposable fixtures validate the capabilities and Git boundary; they do not
  substitute for the separately excluded end-to-end Task 4 orchestration run.

No files were staged or committed by this review.
