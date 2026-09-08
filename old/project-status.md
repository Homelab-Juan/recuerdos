# Current project status

Last reviewed: 2026-09-02

## Product direction

Recuerdos is a local-first personal dashboard. SQLite on the device is the
source of truth; Convex is authentication, cloud replica, and background sync.
The initial shell and dashboard must remain usable offline and must not wait
for restore or sync.

## Current startup path

```text
cached theme/session + SQLite bootstrap
  → shell/dashboard first frame
  → remote auth verification
  → encryption + restore (if needed)
  → serialized background sync + watermark subscription
```

The first-frame/offline startup work is complete in commit `d5098eb`.
Cached identity scopes local reads only; it is never authorization. User-scoped
dashboard state is cleared on logout or identity changes.

## Open paths

### Highest priority: safe reconciliation

The current sync behavior is effectively last-write-wins. Before adding a
conflict popup, implement these in order:

1. `sync-conflict-protocol` — versioned base/local/remote snapshots and
   optimistic concurrency checks.
2. `sync-durable-conflicts` — durable user-scoped conflict records and explicit
   Keep local / Keep remote / Review later actions.
3. `sync-field-level-merge-ui` — three-way field merge, prompting only when
   both devices changed the same field.

Do not overwrite a remote or local value before its counterpart is preserved.

### Performance follow-ups

- Remove redundant watermark-triggered startup sync cycles.
- Reduce empty-page retries and table scanning in the pull protocol without
  weakening pagination correctness.
- Combine dashboard reads or add a local summary/cache where measured data
  shows the ~300 ms workout/dashboard query is still visible.
- Collect runtime startup markers on target Android versions; do not claim a
  measured improvement from bundle times alone.
- Investigate safe persistent web SQLite storage and fallback behavior.

### Reliability and coverage

- Add an Expo Router/device harness for native back and gesture history.
- Add retry/reset behavior for persistent finance tab error boundaries.
- Resolve the category visibility correctness blocker before resuming perf-08.
- Add explicit queue ownership before multi-account logout/quarantine work.

### Product: sinking-funds replacement (annual provisioning)

Investigation delivered 2026-09-01 with three decisions locked (Phase A1
scope; SMOOTHED quotas via one canonical goal-pace module; pro-rata
withdrawal attribution); "cover from emergency fund" deferred, BNPL storage
unchanged. Phase A1 is done (`8dc87321` + attempt-2 fix `e998d6dd`,
2026-09-02); review attempt 1 failed 2026-09-02 (major: 1), the attempt-2
re-review passed 2026-09-02 — see
`reviews/finance-sinking-funds-replacement-phase-a1-review.md`. The Phase B
build is **done (`f0078c85`, 2026-09-02)**
(`tasks/finance-sinking-funds-replacement-phase-b.md` — multi-reserve `kind`
generalization, all-reserves netting, tied-reserve policy, reserves UI); its
open questions were resolved as locked in the contract: the emergency-withdrawal
flow stays Phase C, truthful caps + purpose tags ride with it, and A1's review
attempt 2 PASS was the confirmation to start. Review attempt 1 2026-09-02:
**PASS_WITH_COMMENTS** —
`reviews/finance-sinking-funds-replacement-phase-b-review.md`; its 4 minors
were all closed in the 2026-09-02 follow-up commit. The Phase C contract is
**drafted** (`tasks/finance-sinking-funds-replacement-phase-c.md`,
2026-09-02): due-date drawdown (`drawDown` op, plan book only), partial
drawdown, catch-up + one-tap top-up, cycle reset, the emergency-withdrawal
UX with coverage-impact panel (consumes A1's `redistributeAfterWithdrawal`),
the distinct ledger `purpose` tags (`m0019` additive `reserveId`/
`recurringId`), and truthful withdrawal caps; ADR-05 records the
derived-ledger decisions (no new table). Phase C **not authorized** —
authorization is a separate explicit user decision that resolves the
contract's 4 open questions, followed by build + independent review (same
rhythm as B). The design report
(`designs/finance-sinking-funds-replacement-investigation.md`) is committed
to git.

## Rules for future agents

- Follow the engineering and documentation guidance in [`../AGENTS.md`](../AGENTS.md).
  before planning; read this file for open-path context and
   [`archive/refactor-state.md`](archive/refactor-state.md) for history/deviations.
- Preserve unrelated dirty-worktree changes; inspect ownership before staging.
- For Convex changes, read `convex/_generated/ai/guidelines.md` and
  [`reference/sync-pitfalls.md`](reference/sync-pitfalls.md) first, then run codegen.
- Never make network availability a prerequisite for local rendering or CRUD.
- Treat conflict handling as a data-integrity feature, not a UI-only feature.
- Architecture reference: [`architecture/INDEX.md`](architecture/INDEX.md).
