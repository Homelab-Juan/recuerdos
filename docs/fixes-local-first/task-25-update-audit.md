# Task 25 — Update migration audit document

**Spec section:** Local-First Architecture Spec  
**Files modified:** `docs/fixes-local-first/audit-updated.md` or update existing audit doc  
**Files created:** none  
**Done when:** The audit reflects the post-fix state of the codebase.

## Steps

### Step 1 — Re-run the audit queries

After completing the other tasks, re-run:

```bash
rg -n "useCachedQuery|useConvexMutation" -g 'domains/**/*.ts*' -g 'app/**/*.tsx'
rg -n "Id<'" domains/health/ domains/finance/
```

### Step 2 — Update the audit findings

Record:

- Which gaps were closed.
- Which gaps remain (e.g., social if Option B chosen).
- New issues discovered.

### Step 3 — Update the migration status

Update `docs/fixes-local-first/README.md` checkboxes to reflect completed tasks.

## Acceptance criteria

1. Audit document is current.
2. No undocumented critical gaps remain.

## Notes for agent

- This task should be done after all other fixes are complete.
