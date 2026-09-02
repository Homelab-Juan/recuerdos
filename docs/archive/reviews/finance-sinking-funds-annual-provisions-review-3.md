verdict: FAIL
major: 4
minor: 1
attempt: 3

## Top findings
1. Major: Review-2's non-functional Wealth behavior remains. The form only supplies name/amount/date/modes; Wealth hardcodes the first savings account, never supplies category, and has no edit/archive/delete path. Tracker funding is written on every keystroke but the displayed funded total aggregates every month and the required amount is always amount/12, ignoring cadence, quota mode, and the selected month.
2. Major: Quota/timeline semantics remain incorrect. `buildSinkingFundTimeline` emits an entry only in occurrence/due months, does not model monthly provisions through the due month, and for due-date mode passes the occurrence month as `dueDate`, making the quota effectively amount/1. It also does not implement the designed rollover/catch-up semantics.
3. Major: Coverage is not implemented in the actual feature. Savings balances and existing reservations are never loaded or passed to the math/UI; no covered/partial/uncovered indicators are rendered, so the acceptance criterion and design decision are unmet.
4. Major: Sync/migration integrity is incomplete. `getChangesSince.ts` queries `by_userId_updatedAt`, but both new Convex tables define `by_user_updatedAt`; pull sync will fail for these tables. The SQLite migration creates no unique `(user_id, sinking_fund_id, month_key)` index (nor indexes), despite the schema declaration and duplicate-prevention requirement.
5. Minor: The required repository, hook, sync, and UI/source-contract tests remain absent; the only focused test file found has two math tests and does not cover the acceptance edge cases.

## Validation summary
- `npx convex codegen`: passed.
- `npm run lint`, `npm run check-domains`, `npm run check-sync`, and `git diff --check`: passed.
- `npx tsc --noEmit`: failed with the documented pre-existing baseline errors; no sinking-fund-specific error appeared.
- Focused Vitest command ran only `lib/finance/sinkingFundMath.test.ts` (2 passed); the planned repository, hook, and sync test paths are absent.
