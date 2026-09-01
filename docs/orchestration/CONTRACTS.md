# Orchestration contracts (normative, single copy)

Normative kit of the persistent AI orchestration layer. **Runtime-agnostic**:
no runtime names in this document — each runtime supplies a thin adapter
(§12). It reuses, never duplicates, the durable substrate of `416f3734`:
`tasks/INDEX.md` (canonical task state), the `CONTROL.md` metadata block, the
controlled verdict vocabulary in `AI_DEVELOPMENT.md`, `reviews/INDEX.md`,
`refactor-state.md`, and the canonical Fresh Session Recovery. The kit adds a
thin process layer (in-flight position, attempts, ownership, model dispatch)
on top of that.

## 1. Persistent orchestrator state

`docs/orchestration/` holds process state, not project knowledge:

| File | Kind | Committed? |
| --- | --- | --- |
| `CONTRACTS.md` | normative kit (this file) | always; byte-stable |
| `model-policy.md` | model dispatch policy (§5) | always; byte-stable |
| `state.json` | process position (one JSON object, ≤ ~60 lines) | at lifecycle checkpoints; it rides the commit that records the relevant canonical state |
| `commit-checkpoint.json` | pre-commit authorization/evidence (one fixed JSON object) | before `commit_owned()`; retained after the implementation commit as historical evidence |
| `events.jsonl` | append-only transition log (`ts, phase, task, action, hash`) | useful-later; recovery never depends on it |
| `plans/<task-id>.md` | Planner artifact (convention in `plans/README.md`) | in the task's closing commit |

**Three tiers — never blur them:**

- **Durable** (committed, canonical): task contracts, `tasks/INDEX.md`,
  designs, ADRs, reviews, `refactor-state.md`, `ROADMAP.md`, and the
  normative files in this directory. These are the record.
- **Semi-durable** (on disk, committed at checkpoints): `state.json`,
  `events.jsonl` — process position only. Losing `state.json` mid-task is
  recoverable (recovery R3): every fact it holds is either recomputable
  from git or safely defaulted.
- **Derived** (never stored): `git status` output, current diff, "is the
  commit there?", task selection ranking. Always recomputed; never cached
  into state.

**`state.json`** (schema `recuerdos.orchestrator-state/1`) stores only the
facts that must survive process/session termination — the ones git cannot
express:

| Field | Meaning |
| --- | --- |
| `phase` | current state-machine state (§2); `IDLE` when no task active |
| `task`, `taskFile` | ownership of the in-flight task (null in `IDLE`) |
| `attempt`, `maxAttempts` | rework count (not recoverable from git); default `maxAttempts: 2` |
| `baseCommit` | HEAD hash at task start (the diff anchor) |
| `dirtyBaseline` | unrelated dirty files at task start (the preserve-list) |
| `ownedFiles` | builder-reported changed files, verified after BUILD (§8) |
| `artifacts` | paths of plan/design/review files (pointers, never content; null when absent) |
| `dispatch` | agent + tier + reason used for the current phase (audit) |
| `blocker`, `decision` | one-line unblocker / open human question |
| `next` | one line (mirrors the `CONTROL.md` convention) |

Discipline: `state.json` stores **pointers, hashes, and one-line notes —
never content and never conversation.** Session messages are never written
to disk; no transcript, summary, or "memory" file exists by design.

**`commit-checkpoint.json`** (schema `recuerdos.commit-checkpoint/1`) is the
durable pre-commit transaction checkpoint. Its fixed fields are `schema`,
`task`, `taskFile`, `baseCommit`, `dirtyBaseline`, `ownedFiles`, `artifacts`,
and `pendingVerification`. `artifacts` contains only plan, design, and review
pointer/hash pairs. For COMMIT, `ownedFiles` is the exact final staged set,
including the task-owned files, `state.json`, and this checkpoint; it must
match the relevant state. The artifact contains no process phase, lifecycle next
state, conversation, transcript, reasoning, or arbitrary tool output. The
canonical empty representation uses null task pointers, empty path arrays,
null artifact pairs, and `pendingVerification: false`; an authorization
checkpoint uses the selected task facts and `pendingVerification: true`.
It exists before `commit_owned()` and survives the implementation commit as
historical evidence. It is not a second process-state database.

**Reconstruction after restart.** Read `state.json` → verify every
repository fact against git (git wins, §11) → re-execute the recorded
phase. Phases are idempotent by construction (re-running PLAN overwrites the
plan file; re-running REVIEW overwrites the review file; re-running BUILD
resumes on the same working tree; COMMIT checks for the commit before
committing). That idempotency is what makes "resume from a pointer" safe
without any conversation replay.

Exact position within one machine: `state.json` on disk. Across clones: a
fresh checkout has the last checkpoint; mid-task position is coarsely
re-derived (worst case: re-run the current phase). The `CONTROL.md`
metadata block on the task file (`design/build/review/verification`) is the
durable per-task phase record that makes even total `state.json` loss
reconstructable to the phase level — the existing convention is reused, not
duplicated.

## 2. Execution state machine

One task at a time (v1; §10). States (11): `IDLE, SELECT, CONTRACT, PLAN,
DESIGN, BUILD, REVIEW, COMMIT, RECORD, BLOCKED, DECISION`. Every transition
writes `state.json` + `events.jsonl` (when enabled).

| From | Event | To | Action |
| --- | --- | --- | --- |
| IDLE | user request classified "work" / auto-continue after RECORD | SELECT | — |
| SELECT | task chosen (deps satisfied, to-do order / ROADMAP) | CONTRACT | `dirtyBaseline` ← `git status --porcelain`; `baseCommit` ← HEAD; task contract + INDEX entry |
| CONTRACT | contract complete (metadata block present, all decisions closed) | PLAN | — |
| CONTRACT | unresolved decision / ambiguity | DECISION | question recorded (ROADMAP house rules 2 & 8) |
| PLAN | plan file written (complexity, Ownership filled) | DESIGN or BUILD | DESIGN iff `design: not-started` + architectural flag; else BUILD |
| DESIGN | design file (+ ADR if any) written | BUILD | — |
| BUILD | builder returned `files[]` | REVIEW | `ownedFiles` ← verified `files[]`; diff-vs-ownership check (§8) |
| BUILD | builder touched files outside Ownership | DECISION (if overlap with user files) or REVIEW with scope flag | — |
| REVIEW | verdict PASS | COMMIT | — |
| REVIEW | verdict PASS_WITH_COMMENTS | COMMIT | comments → follow-up summary at RECORD |
| REVIEW | FAIL, all minor, attempt < maxAttempts | PLAN or BUILD (rework) | attempt++; route by failure class (§9); model tier up one level |
| REVIEW | FAIL with any major finding, or attempt ≥ maxAttempts | DECISION | deviation logged in `refactor-state.md` |
| COMMIT | pre-commit checkpoint exists, exact staged set is verified, and `commit_owned()` returns a Git-verifiable result | RECORD | do not mutate the checkpoint immediately; verify HEAD, ancestry, exact committed paths, and stat through Git |
| RECORD | verified implementation commit is adopted | SELECT or IDLE | update task metadata, `tasks/INDEX.md`, `refactor-state.md`, `reviews/INDEX.md`, and final `state.json`, then create one lifecycle/RECORD commit |
| any | environment failure / unresolvable dependency | BLOCKED | unblocker named; `auto-continue: no` |
| any | crash (any point) | — (recovery §11) | re-execute the recorded phase |

**Status mapping** (existing 7-value `tasks/INDEX.md` vocabulary; no new
vocabulary invented): `CONTRACT..BUILD` ⇔ `in-progress`;
`REVIEW/COMMIT/RECORD` ⇔ `awaiting-review`; `BLOCKED` ⇔ `blocked`;
`DECISION` ⇔ `blocked` with unblocker `human decision: <question>`.

**Failure/rework paths.** Every failure either (a) routes to rework within
the attempt cap, (b) routes to DECISION (human), or (c) is absorbed by
re-executing an idempotent phase after a crash. There is no "try again
forever" path: `maxAttempts = 2` default (i.e., exactly one rework cycle) —
the finance-month-planning 4×FAIL history shows why the cap exists.

## 3. Agent contracts

Principle: a child receives (a) its stable charter (its own agent file —
part of its system prompt, cache-stable), (b) a small dispatch envelope with
file references, not content, (c) nothing from any previous conversation.

**Common dispatch envelope** (≤ ~25 lines; the only dynamic text a child
ever sees):

```
Task: <task-id>
Read in order:
  1. docs/tasks/<task-id>.md            (the spec)
  2. <plan file, if it exists>
  3. <design file, if any>
Scope: you may modify ONLY the files listed under "## Ownership"
      in the plan file. Never stage or commit anything.
Base commit: <hash>
Unrelated dirty files in the tree: preserve them, never stage.
Deliverable: return the complete artifact content in the charter format; the
Orchestrator persists it at <artifact path> (overwrite).
Return message: <= 25 lines, exactly the format in your charter.
```

| Role | Model tier | Reads (minimum) | Writes | Returns (shape) | Hard invariants |
| --- | --- | --- | --- | --- | --- |
| Orchestrator (primary) | STRONG (strongest available, xhigh) | stable block + `tasks/INDEX.md` + `state.json` + git; selected task file | `docs/**` coordination records only; git commit (sole owner) | user-facing report only | never edits app code; never runs tests; never `git add -A`; decides what happens next at every state; children may not redefine scope |
| Planner | HIGH | task file + source files named in contract scope | none (returns content) | status / summary ≤10 lines / `complexity: low\|med\|high` / `risks[]` / `needsDesign: y\|n` / complete plan text | read-only; must inspect actual code; returned plan contains `## Ownership` (exact file list) and `## Validation`; no test runs |
| Designer | HIGH | task file + plan + existing architecture docs as routed | none (returns content) | status / summary ≤10 lines / interfaces / `adr: <id>\|none` / complete design and ADR text when needed | only when `needsDesign: yes`; preserves patterns; Orchestrator persists returned content |
| Implementer (Builder) | chosen per §5 (LOW/MED/HIGH) | task file + plan (+ design if present) + source files | only Ownership files | `files[]` (exact) / per-file one-line note / `deviations[]` with justification / self-check results | never commits (C1); never expands scope; never fixes unrelated things; preserves unrelated dirty files; reports deviations loudly |
| Reviewer | HIGH (STRONG from attempt 2, §5) | task file + plan/design (spec) + `git diff base..worktree` + `architecture/validation.md` commands | `docs/reviews/<id>-review-<attempt>.md` | `verdict: PASS\|PASS_WITH_COMMENTS\|FAIL` / `major: N` / `minor: N` / top-3 findings | independent: never receives builder's self-assessment or orchestrator's expectation; runs tests once; writes the file before returning (crash-safety, §11); controlled verdict vocabulary only (C3) |

The Orchestrator keeps the five existing hard rules (never edit app files,
never run tests, sole commit owner, one task = one commit, stop-the-loop
conditions) — now expressed as state transitions.

**Contradictions resolved by this kit** (found at design time; agent-file
fixes land in task `agent-contracts-v1`):

| ID | Contradiction | Resolution |
| --- | --- | --- |
| C1 | `.opencode/agents/builder.md` says "Commit when appropriate"; methodology: Builder never commits, Orchestrator is sole commit owner | Contract: builder-never-commits (this file); sentence removed in task 2 |
| C2 | Designer granted ADR ownership in methodology, but the agent file denies all edits | Fix the frontmatter to `docs/designs/**` + `docs/decisions/**` (methodology is canonical); task 2 |
| C3 | Reviewer template uses `BLOCKED`; controlled vocabulary is `PASS / PASS_WITH_COMMENTS / FAIL` | Template rewritten to the controlled vocabulary + the machine-readable block below; task 2 |
| C4 | `.github/agents/*.agent.md` mirrors are stale vs `.opencode/agents/` | Re-mirror in task 2 |
| C5 | Plan knowledge lived in conversation ("returned to orchestrator") while Persistent Context Rules forbid it | The plan is a durable file `plans/<id>.md`; only a short summary is returned (this file) |

**Machine-readable review block.** Every review file opens with:

```
verdict: PASS | PASS_WITH_COMMENTS | FAIL
major: <n>
minor: <n>
attempt: <n>
```

One file per attempt (`<id>-review-<attempt>.md`; first attempt may omit the
suffix); `reviews/INDEX.md` records the normalized verdict.

## 4. Context handoff

Seven artifact classes, each with exactly one canonical home:

| Class | Home | Producer | Lifecycle |
| --- | --- | --- | --- |
| Canonical repository docs | `docs/INDEX.md`, `CONTROL.md`, `tasks/INDEX.md`, `architecture/`, `reference/`, `decisions/`, `history/` | various, committed | stable; read-only for all children |
| Task contract | `docs/tasks/<id>.md` | Orchestrator/user | durable spec; committed at activation |
| Design artifact | `docs/designs/<id>.md` (+ ADR) | Orchestrator from Designer response | committed in the task's closing commit |
| Plan artifact | `docs/orchestration/plans/<id>.md` | Orchestrator from Planner response | committed in the task's closing commit |
| Implementation result | working tree + `ownedFiles` in `state.json` | Builder | durable record = `git diff` vs `baseCommit` + ownership list; the builder's prose report is transient |
| Review result | `docs/reviews/<id>-review-<attempt>.md` + `reviews/INDEX.md` row | Reviewer | committed in the closing commit; one file per attempt |
| Orchestrator state | `docs/orchestration/state.json` (+ `events.jsonl`) | Orchestrator | §1 |

Handoff rules:

1. All inter-agent handoffs are **file references** in the dispatch
   envelope; no content is pasted (copy-paste blocks that inline "paste
   task file content" are replaced by path references).
2. Children never see the parent conversation, other children's outputs, or
   `state.json` — only their own charter + named artifacts + the envelope.
   Every dispatch is reproducible from disk alone.
3. Planner and Designer return their complete structured artifact content in
   the capped response. The Orchestrator persists that content to the canonical
   artifact path before checkpointing the next phase. Other child return data is
   ephemeral; the Orchestrator persists its consequence (for example,
   `files[]` → `ownedFiles` or verdict → transition).
4. Artifacts are overwrite-on-rerun (plan overwritten; rework reviews = new
   attempt file) so re-execution after a crash never forks history.
5. No content is ever cached in the envelope or in `state.json` (§1
   discipline).

## 5. Model policy

Normative: `model-policy.md` (tiers, fixed complexity criteria, dispatch
lookup table, budgets). Dispatch is deterministic: the same plan file
(complexity) + attempt number selects the same agent, every time, on every
machine. Concrete model IDs are a config seam in that file; the policy
itself speaks only in tiers and agent ids.

## 6. Cache invariants

1. **Stable before volatile — the startup read order is the cache order.**
   Stable block (`AGENTS.md → docs/INDEX.md → docs/CONTROL.md`, byte-stable)
   → semi-volatile (`tasks/INDEX.md`) → volatile (`state.json`,
   `git status`, `git log -1`) → routed (only linked docs, on demand).
   The stable block plus each agent's byte-stable charter is the
   prompt-cache prefix; the volatile tail is small (~3 KB).
2. **Canonical routing/startup exists once.** Startup sequence only in
   `AI_DEVELOPMENT.md`; routing only in `docs/INDEX.md`; contracts/methodology
   only in this file. Agent files reference and never reproduce — thin,
   stable adapters (shrinking them shrinks the stable prefix).
3. **Task-specific information lives only in the dynamic suffix.** Envelopes
   carry only the current task's references; `state.json` is read after the
   stable block and is never inlined into any child dispatch, so a state
   change can never invalidate a stable prefix.
4. **Byte-stability discipline.** Stable-block edits are rare and batched;
   append-only ledgers (`refactor-state.md`, `reviews/INDEX.md`,
   `events.jsonl`) grow at their tails so earlier bytes stay stable;
   `tasks/INDEX.md` (semi-volatile) is allowed to churn — it sits after the
   stable block.

## 7. Concurrency

v1 minimum mechanism: **one active task at a time.** `state.json` has a
single `task` field; the state machine cannot start task B until task A
reaches RECORD. This eliminates, by construction: two tasks modifying the
same file; one task committing another's changes; stale orchestrator state
(single file, single writer, reconciled against git at startup);
conflicting reviews (at most one runs).

The two remaining hazards are guarded even in v1:

- **Unrelated user changes** (the human is a concurrent writer): captured in
  `dirtyBaseline` at task start; never staged; overlap with `ownedFiles`
  → DECISION (§8).
- **Ambiguous task ownership**: `state.json` and `tasks/INDEX.md` must agree
  at startup; disagreement → reconciliation (git + INDEX win for status; §11 R4).

Future multi-task (deliberately deferred, pre-designed): allow parallel
read-only phases (PLAN/DESIGN on several tasks); gate BUILD on a static
ownership precheck — before activating a task, intersect its plan Ownership
with every other task's `ownedFiles`/plan ownership; non-empty intersection
→ the task stays `blocked` (unblocker = the other task). No lock files, no
worktrees, no daemons: one JSON file and one set intersection.

## 8. Git contract

- **Task ownership.** `ownedFiles` = plan `## Ownership` list ∪ docs
  artifacts the task produces (contract edits, plan, design, review,
  INDEX/ledger rows, state checkpoint). Everything else is foreign to the
  task.
- **Working-tree reconciliation.** At CONTRACT: `dirtyBaseline` ←
  `git status --porcelain`, `baseCommit` ← HEAD. At COMMIT: recompute;
  classify every dirty/untracked file as owned / baseline-dirty / foreign.
- **Commit ownership.** Orchestrator only (existing rule). Before committing,
  `state.json` must be `phase: COMMIT` with `next` containing
  `pending-verification`; then write `commit-checkpoint.json` with the fixed
  pre-commit facts and `pendingVerification: true`. Stage owned files,
  `state.json`, and `commit-checkpoint.json`, verify the exact staged set, and
  invoke `commit_owned({ message })`. The checkpoint is not finalized or
  cleared after that commit; it remains historical evidence. RECORD then
  updates canonical records and final process state and creates exactly one
  lifecycle/RECORD commit. Never use `git add -A` / `git add .`.
- **Child reporting.** Builder returns `files[]` and never commits (C1).
  Reviewer/Planner/Designer never commit (no write access to app files by
  permission).
- **Verification that a child touched nothing unrelated.** After BUILD,
  Orchestrator runs `git diff --name-only <baseCommit>` + untracked list;
  every path outside `ownedFiles ∪ dirtyBaseline` is a scope violation.
  Disposition: user-owned file overlap → DECISION; builder creep → flag to
  Reviewer (scope-creep check is the reviewer's second gate) and to
  `refactor-state.md` Deviations. After a commit, `git show --stat <hash>`
  is checked against the same classification before RECORD.
- **Commit hash trust.** Git is authoritative for HEAD, ancestry, paths, stat,
  and whether a commit exists. The checkpoint is authorization/evidence, not
  proof that a commit exists; final state records a hash only after Git
  verification.

### COMMIT and RECORD boundary

`COMMIT` is the pre-commit transaction. `state.json` records the process
position (`COMMIT` / `pending-verification`); `commit-checkpoint.json` records
the authorized task, base, baseline, ownership, artifact pointers/hashes, and
pending marker. `commit_owned()` must validate both files and their match. It
does not write or finalize the checkpoint.

After `commit_owned()`, do not mutate state or checkpoint immediately. Verify
HEAD, that `baseCommit` exists and is an ancestor, and that candidate commit
paths and stat match `commit-checkpoint.json.ownedFiles` and the returned
evidence. Then enter `RECORD`. RECORD records the verified implementation
hash, updates task metadata, `tasks/INDEX.md`, `refactor-state.md`,
`reviews/INDEX.md`, and final `state.json`, and creates one lifecycle commit.
The retained checkpoint plus Git are evidence; RECORD is the canonical
lifecycle record. Never create a duplicate implementation commit.

## 9. Reviewer contract (deterministic verdict handling)

The review file must open with the machine-readable block of §3. Verdict
handling:

| Verdict | Orchestrator does |
| --- | --- |
| PASS | COMMIT (stage owned, commit, verify hash) → RECORD → SELECT next (if `auto-continue: yes`) or IDLE |
| PASS_WITH_COMMENTS | identical to PASS; comments (already durable in the review file) feed the mandatory next-steps summary at RECORD; saving them to the backlog still requires user approval (existing completion criteria) |
| FAIL, all findings minor, attempt < maxAttempts | no commit; log deviation; attempt++; REWORK routed by failure class: mechanical/build-quality → BUILD one tier up; behavior/spec → PLAN (HIGH); re-review at attempt 2 uses the STRONG reviewer |
| FAIL, any major finding | no commit; log deviation; immediately DECISION (human) — the existing "major blockers stop the loop" rule, made a transition |
| FAIL, attempt ≥ maxAttempts (all-minor repeated) | no commit; log deviation; DECISION — deterministic cap; the 4×FAIL finance-month-planning case terminates at attempt 2 in v1 |

No verdict is negotiable by the builder or the orchestrator; the only
"appeal" is a rework cycle at a higher model tier.

## 10. Human intervention

| Condition | Mode |
| --- | --- |
| After RECORD, `auto-continue: yes` (metadata field, existing) and next task's contract is complete (`[c]` per ROADMAP) | automatic continuation — SELECT next, no user input |
| FAIL all-minor within attempt cap | automatic rework (no user input; logged in Deviations) |
| Planner risk not covered by contract; builder deviation within ownership; environment blip (one retry) | orchestrator decides (log in `refactor-state.md` Deviations, proceed) |
| FAIL with major finding or attempt cap exhausted | user decision required (DECISION; question + evidence paths in `state.json`) |
| Contract with unresolved decision; architecturally ambiguous brief (ROADMAP house rules 2 & 8: investigation-only pass first) | user decision required |
| Unrelated user edits overlap owned files; git/state disagreement not covered by §11 rules | user decision required |
| Saving suggested next-steps/backlog items (existing completion-criteria step 2) | user approval required |
| Anything targeting prod (`convex --prod` / deploy) | explicit user request only (non-negotiable rule) |

`DECISION` and `BLOCKED` park the machine (no auto-advance) and are the only
states that survive a session boundary waiting for a human; both are named
in `tasks/INDEX.md` as `blocked` with the unblocker.

## 11. Session recovery

**Precedence.** Git is authoritative for repository facts (commits, file
contents, dirty state). `state.json` is authoritative for process position;
`commit-checkpoint.json` is authoritative only as pre-commit authorization /
evidence for the matching COMMIT state. Neither artifact overrides Git.
Conversation is authoritative for nothing.

**RECOVER** (run at every session start; the new canonical tail of Fresh
Session Recovery):

```
RECOVER:
 1. read stable block → tasks/INDEX.md → state.json → git status + git log -1
  2. R1  phase in {REVIEW,COMMIT,RECORD}: verify checkpoint.baseCommit exists,
        candidate HEAD descends from it, candidate paths/stat match
        checkpoint.ownedFiles, and task/review evidence is present. Adopt the
        verified commit → RECORD; never create a duplicate implementation commit.
 3. R2  phase == BUILD with working-tree changes ⊆ ownedFiles ∪ baseline
       → re-dispatch BUILD (idempotent; builder resumes from git state).
 4. R3  state.json missing/corrupt → derive phase from durable sources:
       task metadata block (design/build/review/verification) +
       reviews/INDEX.md verdicts + tasks/INDEX.md status + git log;
       re-execute the derived phase (idempotency makes this safe).
 5. R4  git or INDEX proves the task already completed but state says active
       → jump to RECORD/next (never re-do a committed task).
 6. R5  baseline file no longer dirty (user committed/stashed it) → refresh
       baseline; never restore user content.
 7. continue from the recorded phase; DECISION/BLOCKED → surface the
       question/unblocker to the user.
```

Because every phase is idempotent and every fact is either in git or safely
defaulted, crash-anywhere ⇒ re-execute-recorded-phase is always correct —
that is the entire recovery property.

## 12. Portability

The methodology is a runtime-agnostic kit with four pieces: this file
(roles, dispatch envelope, state machine, recovery algorithm — plain
markdown, zero runtime references), `model-policy.md` (tiers + mapping
tables), the `state.json` schema (§1, plain JSON), and the artifact
conventions (§4, plain markdown in `docs/`). Each runtime provides a thin
adapter layer that maps kit → primitives (role charters, dispatch
primitive, model config). Extraction rules: (a) no kit document mentions a
runtime; (b) runtime files contain only permissions + model + a pointer to
this file (shrinking them shrinks the stable prefix, §6); (c) the dispatch
envelope is one shared template, not re-implemented per runtime; (d) state
+ artifacts are git-tracked, so any runtime on any clone inherits the same
process position. Extracting the kit later = moving those four artifacts
into a standalone repo and writing adapter files per runtime; nothing in
the application code is touched.

## 13. V1 task queue

Each entry = one task contract in `docs/tasks/` when selected, one commit.

1. `orchestration-substrate` — this commit (docs-only).
2. `agent-contracts-v1` — rewrite the five agent files as thin adapters
   (charter pointer + permissions + `model:`); add `builder-low`,
   `builder-strong`, `reviewer-strong`; fix C1–C4; re-mirror `.github/agents/`.
   Depends on: 1.
3. `orchestrator-loop` — orchestrator body becomes cache-ordered startup
   (state.json + git appended), the §2 transition table, the §11 recovery
   algorithm, dispatch from the shared envelope; `AI_DEVELOPMENT.md` gains
   the recovery tail; `CONTROL.md` metadata gains `complexity:` (controlled
   `low|medium|high`). Depends on: 2.
4. `orchestration-dry-run` — execute the loop end-to-end on one small `[c]`
   task; deliberately kill the session mid-BUILD and after review to
   exercise R1/R2/R4; record evidence in `refactor-state.md`. Acceptance
   test of the whole design. Depends on: 3.

Useful later: `events.jsonl` audit log; per-task builder
edit-permission narrowing (runtime permitting); parallel read-only
PLAN/DESIGN on several tasks; a `state.json` → one-page report script;
cross-runtime adapters (one second runtime first).

Deliberately deferred: parallel BUILD with ownership locking (§7 v2);
daemon/watcher processes; git worktrees; any generic multi-agent framework
(rejected by constraint); cross-machine state sync (checkpoint commits
already cover the realistic cases); automated prod deployment.
