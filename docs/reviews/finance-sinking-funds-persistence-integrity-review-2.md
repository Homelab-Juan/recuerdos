verdict: FAIL
major: 3
minor: 2
attempt: 2

## Scope and evidence
Reviewed the complete diff from base `ff44fcc2d7253fdafadf911192c325ef51250769`, the task contract, prior review, and the routed validation commands. The annual-provisions/math/timeline and Wealth UI files are pre-existing dirty baseline work and are not charged to this persistence review; no new math/timeline behavior is introduced by the persistence-owned changes. No persistence design or plan file exists at the routed paths.

## Top findings
1. Major: Remote fund deletion leaves funding rows orphaned. The `finance_sinking_funds` delete branch only deletes the parent; it does not delete or tombstone `finance_sinking_fund_funding` children. The local repository cascades its local rows, so the two sides diverge after a delete and later pulls can resurrect/retain funding data.
2. Major: Optional category removal cannot sync. `cleanPayload` strips all null values, while repository updates deliberately enqueue `categoryId: null`; the Convex update therefore omits the field and leaves the old category attached. This violates mutable reference integrity and makes local and cloud representations diverge.
3. Major: Acceptance-level migration and behavior coverage is still absent. The added tests are source-string smoke tests only; they do not execute SQLite CRUD, unique-index behavior, migration upgrade against existing data, Convex apply/pull, ownership rejection, or serialization. In addition, migration `m0016` creates the unique index after `CREATE TABLE IF NOT EXISTS` without handling pre-existing duplicate rows, so compatibility with existing data is unproven and can fail during upgrade.

## Minor findings
1. The repository's fund update/delete queue keys use the caller-supplied `id` rather than the canonical `old.id`/`existing.id`; a local-id call against a row whose `convexId` differs can produce a remote update/delete that cannot resolve the document.
2. Sync funding updates validate the parent but do not validate `monthKey`/`fundedAmount` or explicitly guard a changed `(userId, sinkingFundId, monthKey)` key; behavior is delegated to schema/database failure rather than deterministic rejection.

## Validation summary
- Focused repository/sync tests: passed 2 files / 4 tests, but these are smoke tests and do not prove the acceptance criteria.
- `npx convex codegen`: passed (and contacted/uploaded to the configured deployment as part of the command).
- `npx tsc --noEmit`: failed with the documented baseline family of errors; no sinking-fund-specific error was reported in this run.
- `npm run lint`: passed. `npm run check-sync`: passed. `git diff --check`: passed.
- Validation baseline failures are distinguished from the rework failures above; missing behavioral/migration evidence remains an acceptance failure.
