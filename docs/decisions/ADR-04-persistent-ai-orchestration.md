# ADR-04: Persistent AI orchestration substrate

- Status: Accepted (design approved by the user 2026-08-31)
- Date: 2026-08-31
- Note: the approved design report cited this decision as "ADR-03"; ADR-03 is
  taken by `ADR-03-finance-monthly-planning-projection.md` (Accepted,
  normative) and is unaffected. Recorded here as ADR-04.

## Context

The durable documentation substrate (`416f3734`) makes task state, verdicts,
and the startup sequence deterministic, but three gaps remain:

1. **Process position is not durable.** In-flight phase, attempt count,
   ownership, and the diff anchor exist only in conversation — which the
   Persistent Context Rules forbid as a knowledge store. Real incidents
   demand the fix: a builder once hit a platform usage limit mid-task,
   leaving partial uncommitted files and no commit (deviation log in
   `refactor-state.md`), and `finance-month-planning` failed review four
   consecutive times before escalation (reviews index).
2. **Model choice is not policy.** Which agent/model performs a phase is
   judgment, not a lookup.
3. **Existing agent files contradict the methodology.** C1 builder commit
   authority, C2 designer edit permissions, C3 verdict template vocabulary,
   C4 stale `.github/agents/` mirrors — all recorded in
   `docs/orchestration/CONTRACTS.md` §3.

The approved design report (pasted at approval on 2026-08-31; its normative
content is persisted by this ADR + `docs/orchestration/CONTRACTS.md`, the
report itself is not committed) adds a thin, deterministic, durable process
layer **on top of** the existing substrate, without a second copy of any
fact.

## Decision

1. New `docs/orchestration/` directory holds process state: `state.json`
   (in-flight position; committed at checkpoints), `CONTRACTS.md`
   (normative kit: roles, dispatch envelope, 11-state machine, verdict
   routing, git contract, session recovery), `model-policy.md`
   (tier dispatch), `plans/` (planner artifacts).
2. One active task at a time; phases are idempotent; **git is authoritative
   for repository facts and `state.json` for process position**; conversation
   is authoritative for nothing and nothing from conversation is ever
   persisted.
3. Model dispatch is a deterministic lookup
   `(phase, complexity, attempt) → agent id`, realized as per-runtime agent
   variants; the kit itself is runtime-agnostic with thin adapters
   (OpenCode, Claude Code, VS Code, Pi).
4. Existing agent files are rewritten as thin adapters in task
   `agent-contracts-v1` (C1–C4 fixes); the orchestrator loop lands in task
   `orchestrator-loop` (including the `complexity:` metadata field and the
   Fresh-Session-Recovery tail); acceptance is the `orchestration-dry-run`
   task (end-to-end run with deliberate crash/recovery exercises).
5. No application-code changes and no new dependencies; the existing ADRs
   (ADR-00–ADR-03) and the durable substrate are unchanged.

## Consequences

`docs/INDEX.md` routes to `docs/orchestration/`; `tasks/INDEX.md` gains an
infrastructure block for the V1 task queue (`orchestration-substrate` →
`agent-contracts-v1` → `orchestrator-loop` → `orchestration-dry-run`).
Future sessions recover exact in-flight position from disk + git after any
crash (RECOVER R1–R5). Deliberately deferred: parallel BUILD with ownership
locking, daemons/worktrees, generic multi-agent frameworks, cross-machine
state sync, automated prod deployment.
