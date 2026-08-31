# Task contract — orchestration-substrate

```
workstream: core
design: done
build: done
review: PASS_WITH_COMMENTS
verification: done
next: next V1 task is agent-contracts-v1 (thin agent adapters + C1-C4 fixes)
auto-continue: no
```

## Status

`completed` — review PASS_WITH_COMMENTS (7 minor comments, 0 major;
`docs/reviews/orchestration-substrate-review.md`), closing commit recorded
in `tasks/INDEX.md` + `refactor-state.md`. Docs-only task: no application
code, no agent-file changes.

## Depends on

- `416f3734` — documentation substrate (reused, never replaced).
- Approved design report "Persistent AI orchestration for Recuerdos"
  (user-approved 2026-08-31; normative content persisted in ADR-04 +
  `docs/orchestration/CONTRACTS.md`).

## Scope (exactly)

1. Create `docs/orchestration/`:
   - `CONTRACTS.md` — normative kit: state tiers, 11-state machine, agent
     contracts + dispatch envelope, handoff rules, git contract, verdict
     handling, human intervention, session recovery, concurrency, cache
     invariants, portability, V1 task queue.
   - `model-policy.md` — tiers, complexity criteria, dispatch lookup table,
     budgets, realization seam.
   - `state.json` — initial `IDLE` position, schema
     `recuerdos.orchestrator-state/1`.
   - `plans/` — planner-artifact convention (git needs a file: README).
2. `docs/INDEX.md` — directory-map row for `orchestration/` + request→path
   routing row.
3. `docs/decisions/ADR-04-persistent-ai-orchestration.md` — the design report
   cited "ADR-03"; ADR-03 is taken by the finance planning ADR, so this is
   recorded as **ADR-04** (deviation logged). Plus `docs/decisions/INDEX.md` row.
4. `docs/tasks/INDEX.md` — infrastructure block for the V1 task queue
   (`agent-contracts-v1` → `orchestrator-loop` → `orchestration-dry-run`) +
   this task's completed entry.
5. `docs/refactor-state.md` — ledger entry + ADR-renumbering deviation.
6. `docs/reviews/INDEX.md` — row for the review of this task.

Out of scope: the orchestrator loop (task 3), agent-file rewrites (task 2),
`events.jsonl` (useful-later), any application code.

## Acceptance evidence

- All six deliverables exist at the exact paths.
- `state.json` field set matches the CONTRACTS.md §1 schema; initial phase
  `IDLE`; no in-flight task claimed.
- `docs/INDEX.md` routing resolves "how does the orchestration work?" to
  `orchestration/CONTRACTS.md` first.
- ADR number does not collide with the existing five ADR rows; finance
  ADR-03 file untouched.
- State-machine table, dispatch envelope, and RECOVER algorithm are faithful
  to the approved design (no invented states, no dropped rules).
- No application code or agent files changed; the 4 previously-untracked
  user files are gone from the tree (user-committed/ignored/deleted between
  session start and this task) — nothing of them staged.
