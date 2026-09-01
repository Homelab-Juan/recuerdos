# Task 3 Design: orchestrator-loop

This design updates Task 3 to consume the approved prerequisite capabilities.
It does not change the V1 state machine or the `state.json` schema. The
current dirty final-IDLE state is a legacy migration case from `09b212a6` and
`869b9fb2`; that migration is separate and is not performed by this update.

## Final architecture

```text
SELECT → CONTRACT → PLAN → DESIGN → BUILD → REVIEW → COMMIT
   ├─ state.json = COMMIT/pending
   ├─ commit-checkpoint.json
   ├─ stage_owned_path × ownedFiles
   ├─ exact staged-set verification
   └─ commit_owned
→ verify Git → RECORD
   ├─ write final state
   ├─ update canonical records
   └─ lifecycle commit
→ IDLE / SELECT
```

One task is active at a time. `DECISION` and `BLOCKED` remain parked states;
they do not auto-advance. R1 is the COMMIT crash anchor: Git is authoritative
for whether a verified commit exists, and an already-created commit is adopted
before RECORD rather than duplicated.

## Exact implementation changes

| File | Change | Must not do |
| --- | --- | --- |
| `.opencode/agents/orchestrator.md` | Keep startup, state transitions, dispatch, handoff, and R1–R5. Replace COMMIT's direct Bash staging/commit actions with the flow below. Keep Bash inspection-only. | Add Bash Git mutation; add permissions; pass paths/Git args to `commit_owned`; edit application files; run tests. |
| `AI_DEVELOPMENT.md` | Keep one canonical Fresh Session Recovery tail and align its COMMIT/recovery wording with capability consumption and pending verification. | Create a second startup/recovery sequence or change R1–R5/state schema. |
| `docs/CONTROL.md` | No capability-specific change is needed; retain the controlled complexity metadata/status derivation already required by Task 3. | Add new status vocabulary or capability state. |
| `docs/orchestration/state.json` | Preserve the existing schema and fields; it records process position `COMMIT` with pending verification before the capability call. | Add checkpoint facts, transcripts, or tool output. |

Task 3 implementation ownership remains exactly those four files. The approved
capability files are inputs only and must not be rewritten by Task 3.

## COMMIT flow

1. Reconcile `git status --porcelain`; classify every path as owned,
   baseline-dirty, or foreign. Verify `ownedFiles` is the exact verified set
   from Builder `files[]` and task/plan ownership. Reject overlap with
   `dirtyBaseline`, missing owned files, and foreign/user overlap.
2. Call `stage_owned_path({ path })` once for each `ownedFiles` path. The tool
   is the runtime boundary for canonical path, symlink, ownership, baseline,
   and literal single-path staging validation. Accept only its bounded success
   or already-staged result; do not recreate its internal checks in Bash.
3. Verify the cached names are exactly `ownedFiles`. No baseline, foreign,
   unowned, missing, deleted, or renamed path may be staged. On failure, do not
   commit; enter `BLOCKED` with the named unblocker.
4. Set `state.json` to `phase: COMMIT` with `next` containing
   `pending-verification`, then write the matching
   `commit-checkpoint.json` containing only task, base, baseline, ownership,
   artifact pointers/hashes, and its pending marker. Stage owned files plus
   `state.json` and the checkpoint, with that combined set recorded in
   `checkpoint.ownedFiles`; verify the exact staged set. This is before
   `commit_owned`.
5. Call `commit_owned({ message })` with exactly the message, no path or Git
   arguments. The tool performs only the path-free commit and immediate
   hash/stat/owned-set verification.
6. Do not mutate state or checkpoint immediately after the call. Verify HEAD,
   ancestry, exact committed paths, and stat through Git, then transition to
   RECORD. RECORD updates task metadata, `tasks/INDEX.md`, `refactor-state.md`,
   `reviews/INDEX.md`, and final state, then creates one lifecycle commit.

## Responsibility boundaries

| Orchestrator | `stage_owned_path` | `commit_owned` |
| --- | --- | --- |
| Owns lifecycle, ownership reconciliation, Builder `files[]` verification, and foreign/baseline classification. | Validates one canonical owned regular file and performs only its fixed literal `git add`. | Revalidates COMMIT state/pending checkpoint and exact pre-staged set. |
| Calls staging once per owned path and verifies the final exact staged set. | Preserves prior staged paths and returns bounded staging evidence. | Performs only `git commit -m <message>` with no path, then verifies hash, stat, and exact committed set. |
| Writes pending verification before commit; consumes verified result; performs RECORD and recovery. | Never commits, records, transitions lifecycle, or updates task/index/ledger. | Validates matching state/checkpoint and staged set; returns bounded verified JSON; never writes the checkpoint, performs RECORD, recovery, or lifecycle transitions. |

## Recovery and invariants

- **R1:** In `REVIEW`, `COMMIT`, or `RECORD`, verify the checkpoint's
  `baseCommit` exists, HEAD descends from it, candidate paths/stat match
  `checkpoint.ownedFiles`, and task/review evidence is present. Adopt the
  verified commit and go to RECORD. This covers a crash during/after
  `commit_owned` before RECORD and never creates a duplicate implementation
  commit.
- **R2:** A BUILD crash with changes limited to `ownedFiles ∪ dirtyBaseline`
  re-dispatches BUILD; otherwise user overlap goes to DECISION and Builder
  creep goes to REVIEW with a deviation.
- **R3:** Missing/corrupt state is derived from durable metadata, reviews,
  task/index/ledger, and Git. Re-execute the derived idempotent phase.
- **R4:** Git plus canonical task/index/ledger completion and a passing review
  wins over active state; continue at RECORD/next and never redo the commit.
- **R5:** Remove a baseline path only after the user committed/stashed it;
  retain dirty paths and never restore or stage baseline content.

The Orchestrator Bash layer remains deny-by-default and inspection-only. The
only Git mutation path is `stage_owned_path` for staging and `commit_owned` for
the path-free commit. The Builder receives neither Git credentials nor commit
capability; the Reviewer remains independent. Dispatch remains deterministic,
uses the exact canonical envelope, passes artifact references rather than
content, preserves child isolation, and caps returns at 25 lines.

## Validation

- Inspect the four Task 3 implementation files against this design and
  `CONTRACTS.md` §§2–4, §§8–11; confirm no direct Bash `git add`/`git commit`.
- Parse `state.json`; verify schema and exact existing field set.
- Confirm the COMMIT wording/order: reconcile → stage capability per path →
  exact staged-set check → pending checkpoint → commit capability → verified
  hash/stat → RECORD.
- Confirm R1–R5, exact dispatch/envelope/handoff limits, independent Reviewer,
  and unchanged Task 3 ownership.
- Run Markdown link/existence checks and `git diff --check`; do not run
  application tests or Task 4 dry-run.
