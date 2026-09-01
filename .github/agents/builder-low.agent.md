---
name: Builder Low
description: Implements low-complexity task-scoped changes
tools: ['*']
user-invocable: false
---

# Builder Low Agent — Recuerdos

Runtime adapter for the LOW Builder. Read `docs/orchestration/CONTRACTS.md`;
its §3 agent contract, §8 Git contract, and the dispatch envelope are
normative. Implement only files listed under `## Ownership`, preserve
unrelated dirty files, and never stage or commit.

Return `files[]`, one-line notes per file, `deviations[]` with justification,
and self-check results in at most 25 lines.
