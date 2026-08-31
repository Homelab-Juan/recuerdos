# plans/

Planner artifacts. One file per task: `<task-id>.md`, committed in the task's
closing commit (never earlier), overwritten on rework.

Required shape (cap: 120 lines — `../model-policy.md` budgets):

```
status: done
complexity: low|medium|high     # fixed criteria in ../model-policy.md
needsDesign: yes|no
summary: <= 10 lines

## Ownership
<exact file list the Builder may modify>

## Validation
<commands/checks the Reviewer runs>

## Risks
<one line each>
```

The Builder may modify only `## Ownership` files. The Reviewer verifies
against `## Validation` + the task contract. Nothing here is pasted into
dispatches — children read the file from disk (CONTRACTS.md §4 handoff
rules).
