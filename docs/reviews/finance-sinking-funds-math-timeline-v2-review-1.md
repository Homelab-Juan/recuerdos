verdict: FAIL
major: 1
minor: 3
attempt: 1

# Review findings

1. **Major — the required focused suite remains red.** `npx vitest run lib/finance/sinkingFundMath.test.ts` reports 12 tests with 1 failure: `aggregates duplicate funding and ignores archived funds` still inspects `entries[0]`, while the v2 canonical timeline contract returns January through November and the November result is `entries[10]`. The received first entry is `{required: 0, funded: 0, remaining: 0}` instead of `{required: 100, funded: 75, remaining: 25}`. A required owned regression suite failure blocks PASS or PASS_WITH_COMMENTS.

2. **Minor — exported boundary documentation is still incomplete.** `calculateMonthlyQuota`, occurrences, timeline, selected-month funding, progress, coverage, and aggregate coverage have comments, but the comments do not consistently document all required malformed-record/key, inactive/archived-fund, and non-finite/non-positive amount/balance behavior at every public boundary. In particular, the progress and individual coverage comments are generic normalization claims rather than the requested explicit boundary contract.

3. **Minor — selected-month malformed options are not fully non-throwing.** `calculateSelectedMonthFunding` reads `options.today` without guarding an explicitly malformed/null options object. The documented v2 requirement says malformed user data must not throw; the implementation is only safe for the default omitted argument, not arbitrary malformed boundary input.

4. **Minor — occurrence metadata is semantically incorrect for later recurrences.** `getSinkingFundOccurrences` emits `dueMonth: true` for every annual/semi-annual occurrence. The field exists to distinguish the due month, yet later occurrences (for example `2027-05` and `2027-11` for a November semi-annual fund) are marked as due months. The tests verify month keys but not this public field.

# Evidence

- Read `docs/orchestration/CONTRACTS.md`, the v2 task and plan, the reviewed math design, both prior math reviews, and `docs/architecture/validation.md`.
- The v2 recurrence anchoring, canonical month map, duplicate fund de-duplication, aggregate coverage typing, pure import boundary, and most requested edge tests are present. No v2 design file exists at the exact optional path; the prior reviewed design is the applicable contract.
- Focused validation result: 11 passed / 1 failed. Lint passed, domain checks passed, and `git diff --check` passed. `npx tsc --noEmit` reports repository baseline diagnostics plus the pre-existing WealthScreen timeline consumer mismatch; no local TypeScript error was observed in `sinkingFundMath.ts`.
- Scope review: implementation changes examined are confined to the v2 Ownership implementation/type/test paths; unrelated dirty baseline files were preserved and not staged or committed. The deferred persistence-runtime-v2 task was not reopened or modified.
- Validation command sequence was attempted during review; the focused command was necessarily re-run to complete the requested sequence after its failing `&&` branch. No files were staged or committed, and this artifact is the only file written by the reviewer.
- Result: FAIL because the required focused suite is not green.
