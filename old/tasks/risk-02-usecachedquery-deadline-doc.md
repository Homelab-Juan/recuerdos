# Task: risk-02 — Document remaining useCachedQuery calls with deadline

## Status
pending

## Scope
Create a documentation file listing all 27 remaining `useCachedQuery` calls, which domain they belong to, and a target deadline for migrating each to the repository pattern. This is a tracking document, not a code change.

## Preconditions
- None (can run anytime)

## Steps
1. Run `grep -rn "useCachedQuery" --include="*.ts" --include="*.tsx" | grep -v node_modules | grep -v ".test." | grep -v "_generated"`.
2. Create `docs/tasks/usecachedquery-remaining.md` with a table: file, line, domain, migration complexity (low/medium/high), target deadline.
3. Categorize: social (unmigrated), share modals (need friends list), other.

## Verification
- `docs/tasks/usecachedquery-remaining.md` exists with all 27 entries

## Done when
- Document exists with complete inventory and deadlines
