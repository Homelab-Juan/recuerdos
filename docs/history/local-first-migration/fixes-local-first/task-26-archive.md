# Task 26 — Archive or merge `docs/fixes-local-first` into phase docs

**Spec section:** Project documentation conventions  
**Files modified:** `docs/migration/phase2/README.md`, `docs/migration/phase3/README.md`, or `docs/fixes-local-first/README.md`  
**Files created:** none  
**Done when:** The fixes plan is either merged into existing phase docs or archived with a clear status.

## Steps

### Step 1 — Decide disposition

Options:

1. **Merge into Phase 2/3 docs.** Move tasks that belong to Phase 2 (finance/health migrations) and Phase 3 (sync hardening) into their respective READMEs.
2. **Keep as standalone fixes doc.** Leave `docs/fixes-local-first/` as a permanent record of post-migration fixes.
3. **Archive after completion.** Move `docs/fixes-local-first/` to `docs/archive/fixes-local-first-YYYY-MM/` once all tasks are done.

### Step 2 — Update references

If merging, update `docs/migration/phase2/README.md` and `docs/migration/phase3/README.md` with the new tasks and mark them complete.

### Step 3 — Record final status

In `docs/fixes-local-first/README.md`, add a "Final status" section summarizing what was completed and what remains.

## Acceptance criteria

1. Documentation is consistent and easy to find.
2. No duplicate task lists exist across docs.

## Notes for agent

- This is a documentation cleanup task. It can be done after all code fixes are complete.
