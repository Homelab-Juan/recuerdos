verdict: FAIL
major: 1
minor: 2
attempt: 2

# Review findings

1. **Major — the required focused suite is still failing.** `npx vitest run lib/finance/sinkingFundMath.test.ts` reports 6 passed and 3 failed. The stale duplicate-funding test still asserts `entries[0]` is the November occurrence, although the reworked canonical timeline correctly returns January through November and the occurrence is `entries[10]`. Both rollover tests assert `funded` includes the required quota (150/175), while the design contract defines funded capacity as recorded funding plus explicitly supplied rollover/catch-up (the implementation returns 50/75). Regardless of which intended contract is retained, the owned regression suite must be corrected and green before acceptance.

2. **Minor — regression coverage is still below the acceptance surface.** The tests do not assert due-date recurrence quota semantics, invalid month ranges in occurrence/selected-month APIs, non-finite/negative funding and balances, past-due timeline entries, archived historical funding behavior, or aggregate net-vs-gross inputs. The implementation has some guards, but the missing assertions leave the requested edge contract unverified.

3. **Minor — exported boundary documentation is incomplete.** Only `calculateMonthlyQuota` has a brief invalid-input comment; the other exported pure APIs do not document their non-throwing handling of malformed records, inactive funds, invalid keys, and non-finite amounts as required by the design.

# Evidence

- Reviewed the task, attempt-2 plan/design, prior attempt-1 review, full implementation/test/type diff from base, and `docs/architecture/validation.md`.
- Attempt-1 recurrence defect is fixed: semi-annual due `2026-11` produces `2026-11`, `2027-05`, `2027-11`; no pre-due occurrence. Timeline now uses one canonical month map, merges duplicate fund IDs/funding records, and the aggregate coverage union is type-safe.
- Pure-import inspection: `lib/finance/sinkingFundMath.ts` imports only finance types; no SQLite, Convex, hooks, UI, Date, or network dependency.
- Approved validation sequence was run exactly once: focused Vitest (6 passed, 3 failed), `npx tsc --noEmit` (repository/pre-existing diagnostics; no task-local aggregate error), `npm run lint` (pass), `npm run check-domains` (pass), and `git diff --check` (pass).
- Scope inspection: task implementation changes are confined to the three plan Ownership files; unrelated dirty baseline files were not staged or committed.
- Result: FAIL; the red owned focused suite blocks PASS/PASS_WITH_COMMENTS and commit.
