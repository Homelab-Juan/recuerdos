# Task perf-01 — Query runtime contract and Finance inventory

## Status

In progress.

## Purpose

Close the perf-00 review blockers without changing Finance data ownership or
expanding query-runtime adoption. Make the existing runtime contract explicit,
preserve write/tab refresh behavior, and document the remaining Finance query
inventory for later work.

## Bounded scope

Only this slice is permitted to change:

- `lib/queryRuntime.ts` and its focused contract tests;
- `lib/repositories/writeCounter.ts`, wiring local write notifications into
  runtime invalidation;
- `domains/finance/hooks/useTransactionsScreenData.ts`, restoring its existing
  `refreshKey`/write-driven refresh behavior without adding repository reads or
  changing its public return shape or `Promise.all` pair;
- this task specification and the already-existing Finance query catalog.

The runtime must retain identity-bearing keys, scoped invalidation, in-flight
coalescing, stale-result generation protection, stale snapshots, and bounded
clear/retention behavior. The Transactions hook remains the sole owner of its
existing two repository reads. No screen, repository, sync, database, schema,
auth, or logout implementation changes are part of this task.

The focused runtime contract test is the intended test boundary; a separate
Transactions hook test is not required for this task.

## Explicit follow-up boundary

Logout/session cleanup wiring is a separate follow-up. If it cannot be completed
within this bounded slice, do not widen this task to touch auth or logout files;
record it for the follow-up instead.

## Verification

Run the focused query-runtime and Transactions hook tests, then typecheck and
lint where the environment permits. Review the final diff for duplicate reads
and cross-user snapshot leakage.
