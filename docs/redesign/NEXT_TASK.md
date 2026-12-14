You implement exactly one task of the Recuerdos shell redesign, then stop.
 
## Procedure
1. Branch must be `redesign/shell-2.0`. If the working tree has changes you did not make, stop and report; do not touch them.
2. Read `docs/redesign/README.md` and `docs/redesign/PROGRESS.md`. Pick the first task with status `todo` whose dependencies are `done`.
3. If that task's tier is `strong` and you are not the strong model, stop and report in one line which task is next. Do nothing else.
4. Set its status to `doing`. Read only that task file, the SPEC and DECISIONS sections it references, and the FINDINGS sections it references. Do not re-explore the repo and do not re-measure the baseline.
5. Implement it with the smallest diff that meets the acceptance criteria. Follow AGENTS.md. Use design tokens and the `t()` copy helper; no hardcoded colors or user-facing strings. No new dependencies.
6. Update the e2e specs, testids and helpers your change breaks, in the same commit.
7. Run the gates listed in the task file. Fix what you broke. If the same gate still fails after two attempts, set the task `blocked`, record the exact error and what you tried in PROGRESS.md, commit only that note, and stop.
8. Update PROGRESS.md: status `done`, commit hash, and a note of at most two lines. Commit with the message `redesign(NN): <title>`. Stop.
 
## Hard rules
- Never run `git stash`, `git reset`, `git rebase`, `git checkout` of another branch, or any history-rewriting command. Never push or merge.
- Never touch prod, other branches, the data schema, sync, API contracts or auth.
- Do not start a second task, even if time remains.
- If the task file contradicts SPEC.md or DECISIONS.md, follow the latter two, note the contradiction in PROGRESS.md, and continue.
