verdict: PASS_WITH_COMMENTS
major: 0
minor: 7
attempt: 1

Independent review of task `orchestration-substrate` against the approved
design report (2026-08-31) and the task contract
`docs/tasks/orchestration-substrate.md`. Work reviewed as the complete
uncommitted working tree (tree was clean before the task; commits
`233f2bde` / `56f26e49` are unrelated user work, excluded).

## Behavior match

- [x] `docs/orchestration/CONTRACTS.md` exists and is faithful to the spec:
  11 states (no invented, none dropped); all 16 spec transition rows present
  verbatim in substance (§2); status mapping to the 7-value INDEX vocabulary;
  `maxAttempts = 2` cap rationale.
- [x] Dispatch envelope (§3) reproduced verbatim from the spec; role table has
  all five roles with tiers, reads, writes, return shapes, invariants matching
  the spec (Reviewer "STRONG from attempt 2" ≙ "STRONG on 2nd review").
- [x] C1–C5 contradiction table matches the spec's resolutions (C1
  builder-never-commits; C2 frontmatter fix; C3 controlled vocabulary;
  C4 re-mirror; C5 durable plan file) + machine-readable review block with the
  controlled `PASS | PASS_WITH_COMMENTS | FAIL` vocabulary (no `BLOCKED`
  verdict).
- [x] §1 state tiers (durable / semi-durable / derived), 10-field `state.json`
  list, pointers-only discipline, reconstruction/idempotency, exact-position
  guarantee — all present.
- [x] §4 handoff: seven artifact classes + 5 rules (implicit no-cache rule made
  explicit); §6 four cache invariants verbatim; §7 concurrency (v1 one task,
  two hazards, deferred multi-task pre-design); §8 git contract (ownership,
  reconciliation, no `git add -A`, child reporting, `git diff --name-only`
  verification, `git show --stat`, hash trust) — all match.
- [x] §9 verdict table: all 5 spec rows, no drift. §10 human-intervention
  table: all 8 conditions + DECISION/BLOCKED parking note. §11 RECOVER
  R1–R5 + step 1/7 reproduced verbatim (idempotent-phase property preserved).
  §12 portability: four kit pieces + rules (a)–(d). §13 V1 queue: 4 must-have
  tasks + useful-later + deliberately-deferred lists match the spec.
- [x] `docs/orchestration/model-policy.md` exists: 4 tiers, fixed complexity
  criteria (the spec's five factors), budgets (120/150/100/25), realization
  seam. Dispatch table rows match the spec except one dropped OR-clause
  (Finding 5).
- [x] `docs/orchestration/state.json`: valid JSON (parsed with `node`); schema
  id `recuerdos.orchestrator-state/1`; exactly the 15 spec fields (no missing,
  no extras); `phase: "IDLE"`; `task`/`taskFile`/`dispatch` null; no in-flight
  task claimed; `maxAttempts: 2`.
- [x] `docs/orchestration/plans/README.md` exists: 120-line cap, `## Ownership`
  + `## Validation` required, overwrite-on-rerun — matches spec conventions.
- [x] `docs/INDEX.md`: request→path row routes the orchestration kit to
  `orchestration/CONTRACTS.md` first; directory-map row present
  ("active process state").
- [x] `docs/decisions/ADR-04-persistent-ai-orchestration.md` exists with the
  renumbering note; `docs/decisions/INDEX.md` row added; ADR-03 file is
  byte-identical to HEAD (empty `git diff`); ADR-04 does not collide (00–03 in
  use, 04 new).
- [x] `docs/tasks/INDEX.md`: V1 infrastructure queue (entries 8–10) matches the
  spec's must-have ordering; completed entry present; "recently completed"
  list trimmed to 5 entries (old entry dropped).
- [x] `docs/refactor-state.md`: Orchestration V1 ledger entry + Deviations
  entry for the ADR-03→ADR-04 renumbering (and the note that the approved
  design report is persisted in ADR-04 + CONTRACTS.md, not conversation-only).

## Scope creep

- [x] Only task-owned files changed: 4 modified (`docs/INDEX.md`,
  `docs/decisions/INDEX.md`, `docs/tasks/INDEX.md`,
  `docs/refactor-state.md`) + 6 new (`docs/orchestration/` ×4,
  `docs/decisions/ADR-04-...md`, `docs/tasks/orchestration-substrate.md`).
  Verified with `git status --porcelain --untracked-files=all` (10 entries,
  all task-owned).
- [x] No application code, no `convex/`, no `src/` changes.
- [x] No `.opencode/agents/*`, `.github/agents/*`, or `agents/pi/*` changes
  (task 2 scope, correctly untouched).
- [x] No `events.jsonl` (correctly deferred); no stray files anywhere.
- [x] The 4 previously-untracked user files are absent from `git status`
  (user-committed / gitignored / deleted between sessions); nothing of them
  staged.

## Rule violations

- [x] Task contract exists with the `CONTROL.md` metadata block, all values
  controlled (`core` / `done` / `done` / `pending` / `pending` / one-line
  `next` / `auto-continue: no`).
- [x] `tasks/INDEX.md` V1 queue block follows the INDEX conventions
  (numbered to-do entries, explicit dependencies); placement of the completed
  entry is premature (Finding 2) — no status *vocabulary* violation.
- [x] ADR numbering collision-free; `docs/decisions/INDEX.md` row format
  matches the existing 3-column table.
- [x] English only in all new/changed files (house rule 1).
- [x] One-commit readiness: all 10 status entries stage as one coherent
  docs-only commit; nothing unrelated in the tree. Note: the closing commit
  must also add the `docs/reviews/INDEX.md` row (Finding 1) at RECORD.
- [x] Builder-never-commits respected (work is uncommitted); one task = one
  commit holds for the closing commit.

## Consistency

- [x] `ADR-03-finance-monthly-planning-projection.md` content unchanged
  (empty diff vs HEAD); finance ADR intact as the known-context resolution
  requires.
- [x] `CONTROL.md` untouched — `complexity:` metadata addition correctly
  deferred to `orchestrator-loop` (task 3), per the V1 queue.
- [x] `AI_DEVELOPMENT.md` untouched — recovery tail correctly deferred to
  `orchestrator-loop`; the kit's "five hard rules" (CONTRACTS.md §3) match the
  methodology (never edit app files, never run tests, sole commit owner, one
  task = one commit, stop-the-loop conditions); C1/C2 resolutions defer to
  `AI_DEVELOPMENT.md` as canonical.
- [x] Controlled verdict vocabulary used everywhere in the new files
  (`PASS / PASS_WITH_COMMENTS / FAIL`); `BLOCKED` appears only as a process
  state, exactly as in the spec.
- [x] Internal links resolve: `plans/README.md`, `model-policy.md`,
  `../AI_DEVELOPMENT.md`, `CONTROL.md`, `tasks/ROADMAP.md` (house rules 2 & 8
  exist and match the cited usages), `architecture/validation.md`,
  `reviews/INDEX.md`, `refactor-state.md`, `.opencode/agents/builder.md`,
  `decisions/INDEX.md`, `designs/INDEX.md`, `history/INDEX.md`.
- [x] `model-policy.md` model-ID placeholders point at `agent-contracts-v1`
  (task 2), consistent with the deferral.
- [x] `docs/INDEX.md` directory-map description of `state.json`
  ("committed at checkpoints") matches CONTRACTS.md §1.

## Findings

1. `docs/reviews/INDEX.md` (whole file) — scope item 6 row for
   `orchestration-substrate-review.md` is absent from the tree (and the
   "review recorded below" at `docs/tasks/INDEX.md:64` dangles until it
   lands). The reviews-INDEX convention dates a row by first commit, so the
   row necessarily lands in the closing commit. Fix: add the 4-column row
   (`orchestration-substrate-review.md` | `orchestration-substrate` |
   commit date | normalized verdict) at RECORD, in the same closing commit —
   insert between `navigation-transition-review.md` and `p1-review.md`
   (alphabetical order).
2. `docs/tasks/INDEX.md:64` — the task is listed under "recently completed"
   before the review verdict and the commit exist; the file's own Status
   rules say completed ⇔ review passed + commit recorded, and the
   `CONTROL.md` mapping (build done + review pending) ⇒ `awaiting-review`;
   the task currently appears in no active section (`in-progress` says
   "(none)"). Fix: move the entry under `## awaiting-review` in the working
   tree; it may move to `## recently completed` only in the closing commit
   (after the verdict is recorded).
3. `docs/decisions/ADR-04-persistent-ai-orchestration.md:55` — "the five
   existing ADRs and the durable substrate are unchanged"; only four ADRs
   (ADR-00…ADR-03) pre-existed (five total including ADR-04). Fix: "the
   existing ADRs (ADR-00–03)" or "the five ADR rows" (total).
4. `docs/orchestration/state.json:16` — `next` asserts "substrate committed"
   while no commit exists yet (git is authoritative; the claim is premature
   and would be false if the task is reworked). Fix: "record review verdict;
   commit substrate; next V1 task is agent-contracts-v1" (mirrors the task
   contract's `next` field).
5. `docs/orchestration/model-policy.md:56-58` — the dispatch table drops the
   spec's "or planner risk: high ⇒ HIGH" clause (only the five fixed
   complexity factors drive the tier; a high-risk, medium-complexity build
   would dispatch `builder`/MED where the spec says HIGH). Fix: add the
   clause to the dispatch table (e.g. "any `risks:` high factor ⇒ at least
   HIGH") or add a risk row to the criteria table.
6. `docs/orchestration/CONTRACTS.md:387` + `model-policy.md:76-78` — kit
   documents mention runtime specifics ("Claude Code first";
   `.opencode/agents/`, `task(subagent_type=<id>)`) while §12 rule (a)
   forbids any kit document from mentioning a runtime. Inherited from the
   spec's own §5 "OpenCode realization (today)" placement, so not a spec
   violation — an internal consistency gap. Fix: mark the realization seam
   explicitly as runtime-specific ("not part of the portable kit") and
   soften "(Claude Code first)" to "(e.g. a second-runtime adapter)".
7. `docs/orchestration/CONTRACTS.md:63` — typo "commiting" → "committing".

## Recommendation

Approve with comments. All Task-1 deliverables exist at the exact paths and
the normative content (11-state machine, dispatch envelope, role table,
C1–C5, state schema, RECOVER R1–R5, git contract, verdict routing, human
intervention, cache invariants, portability, V1 queue) is faithful to the
approved design with no invented states and no dropped rules. Scope is clean
(docs-only, no agent files, no `events.jsonl`), ADR-03 is untouched, and the
renumbering is logged as a deviation. The seven minor findings are
non-blocking; findings 1 and 4 must be folded into the closing commit
(RECORD step) so the committed state is fully consistent.
