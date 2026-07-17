# Sync Reactivity — Watermark Document Design

**Status: approved, ready for implementation**

This document is the definitive reference for implementing watermark-based reactive sync. It supersedes any prior chat context.

---

## Background

The app uses a local-first architecture: SQLite/Drizzle is the source of truth on-device, and Convex is the cloud replica for cross-device sync between users. The pull path (`getChangesSince` → `getChangesSinceImpl`) is already optimized with per-table composite indexes and range pushdown, so zero-change polls are cheap. However, the transport is still poll-based, so cross-device changes can take up to the poll interval to appear.

A prior attempt at a plain reactive `query` that subscribed directly across all synced tables caused ~143 MB/day of DB I/O and was reverted. The goal of this design is to get near-instant reactive sync **without** reintroducing that cross-table reactive-subscription blowup.

The proposed approach is a **watermark document**: a single small document per user that gets bumped on writes. The client subscribes reactively to only this watermark (and the watermarks of users who share data with them). When the watermark changes, the client triggers the existing optimized pull.

---

## 1. Where to bump the watermark

### 1.1 `applyChanges` is not the single choke point

`applyChanges` in `convex/sync/index.ts` handles client-pushed writes, but many server-side write paths bypass it entirely and mutate synced tables directly:

| Path | Synced tables written |
| --- | --- |
| `convex/publicIngestion.ts` | `health_events`, `fitness_workouts` |
| `convex/finance/autoRecurring.ts` (cron) | `finance_transactions`, `finance_recurring` |
| `convex/finance/cycleClose.ts` (scheduled) | `finance_transactions`, `finance_recurring` |
| `convex/finance/loans.ts` | `finance_transactions`, `finance_notifications` |
| `convex/finance/createTransaction.ts` | `finance_transactions` |
| `convex/finance/accounts.ts` | `finance_transactions` |
| `convex/finance/transactionEnhancements.ts` | `finance_transactions` |
| `convex/finance/splits.ts` | `finance_split_items` |
| `convex/finance/budgets.ts`, `categories.ts`, `stores.ts`, `recurring.ts`, `goals.ts`, `savings.ts` | respective domain tables |
| `convex/health/*.ts` | `health_events`, `health_trackers` |
| `convex/workout/*.ts` | `fitness_*` tables |

### 1.2 Shared wrapper feasibility

The codebase already uses `convex-helpers/server/triggers` in `convex/finance/functions.ts` to register post-write triggers on `finance_transactions`. In principle, this mechanism could be extended to all synced tables and exported as a shared `mutation`/`internalMutation` wrapper.

However, making this **global** is not a small refactor:

- It requires replacing raw `mutation`/`internalMutation` imports across ~20+ files in `finance`, `health`, `workout`, `sync`, and `publicIngestion`.
- Cron jobs, scheduled functions, and HTTP ingestion paths must also be switched to the shared wrapper.
- `applyChanges` currently uses the raw `mutation` from `../_generated/server`; switching it requires care to avoid double-bumping or trigger loops.
- A global wrapper is elegant but introduces regression risk across every write path in the backend.

### 1.3 Resolved approach: per-file instrumentation + regression test

Because a global shared wrapper is a medium-to-large refactor with broad blast radius, the more robust near-term approach is:

1. Add `await bumpWatermark(ctx, userId)` explicitly at the end of every server-side write path that mutates a synced table.
2. Add a regression test that enumerates every table in `TABLE_MAP` (the existing source of truth in `convex/sync/index.ts`), performs a write to each, and asserts the corresponding user's watermark advanced.

This treats a missing watermark bump as loudly as a missing `TABLE_MAP` entry: the test fails, and the gap is caught immediately.

The existing finance trigger for `finance_transactions` can remain in place, but it is **not** relied upon as the sole watermark mechanism because it does not cover other domains or bypassing paths.

---

## 2. Watermark scope

### 2.1 One watermark per user

Schema:

```ts
sync_watermarks: defineTable({
  userId: v.id("users"),
  ts: v.number(),
}).index("by_user", ["userId"]),
```

- `userId`: the owner of the watermark.
- `ts`: a monotonic timestamp (e.g., `Date.now()`).

### 2.2 Shared data

When user A shares a finance resource with user B via `share_grants`, B needs to know when A's data changes. The client subscribes to a reactive query that returns:

- B's own watermark.
- The watermarks of every user who has granted B access (resolved via `share_grants` where `granteeId === B`).

Because Convex tracks read dependencies at the document level, when A bumps A's watermark, B's subscription re-fires automatically. A does not need to know or care who the grantees are.

`share_grants` itself is read by the watch query, so creating or revoking a grant also updates the subscription.

### 2.3 Hot document / write contention

**Not a concern.** Writes are sharded per user. Convex handles hundreds of writes per second per document; a pair of users interacting with a personal finance/health app will peak at a few operations per minute. For 2 users, contention is effectively zero.

---

## 3. Reactive subscription cost

The watch query reads only:

- `sync_watermarks` for the caller + shared owners (a handful of small docs).
- `share_grants` where `granteeId === caller`.

It never reads the 23–25 domain tables. Therefore it will not re-trigger on unrelated writes to those tables, and it avoids the 143 MB/day cross-table reactive I/O blowup entirely.

---

## 4. Fallback / resilience

Keep a backstop poll in `SyncEngine.ts`.

- **Initial rollout:** 60 seconds (down from the current 30 seconds, but not the full jump).
- **Future follow-up:** after the watermark mechanism has been running reliably in real usage, relax the backstop to 2–5 minutes. This is a documented follow-up, not part of this implementation.

The watermark subscription is the instant fast path; the backstop poll catches missed events after reconnects, backgrounding, or network blips.

---

## 5. Implementation plan

### 5.1 Schema

Add to `convex/schema.ts`:

```ts
sync_watermarks: defineTable({
  userId: v.id("users"),
  ts: v.number(),
}).index("by_user", ["userId"]),
```

### 5.2 Server watermark module — `convex/sync/watermark.ts`

Create a new module with:

- `bumpWatermark(ctx, userId)`
  - Upsert the user's watermark doc, setting `ts = Date.now()`.
  - This is a server-side helper, not an exported mutation (unless needed for tests).

- `watch` (reactive `query`)
  - Get the calling user's ID.
  - Load `share_grants` where `granteeId === caller` to collect owner IDs.
  - Load `sync_watermarks` for the caller + all owners.
  - Return the maximum `ts` (or the array of timestamps).

### 5.3 Bump in `applyChanges`

In `convex/sync/index.ts`, after processing changes and before returning:

```ts
if (accepted.length > 0) {
  await bumpWatermark(ctx, userId);
}
```

### 5.4 Bump in bypassing write paths

Add `await bumpWatermark(ctx, targetUserId)` at the end of every server-side write path that mutates a synced table. The files to instrument include, but are not limited to:

- `convex/publicIngestion.ts`
- `convex/finance/autoRecurring.ts`
- `convex/finance/cycleClose.ts`
- `convex/finance/loans.ts`
- `convex/finance/createTransaction.ts`
- `convex/finance/accounts.ts`
- `convex/finance/transactionEnhancements.ts`
- `convex/finance/splits.ts`
- `convex/finance/budgets.ts`
- `convex/finance/categories.ts`
- `convex/finance/stores.ts`
- `convex/finance/recurring.ts`
- `convex/finance/goals.ts`
- `convex/finance/savings.ts`
- `convex/health/*.ts`
- `convex/workout/*.ts`

For paths that write on behalf of multiple users, bump each affected user's watermark.

### 5.5 Client subscription — `lib/sync/providers/ConvexSyncProvider.ts`

Implement `subscribe(listener)` using the Convex client's reactive query listener against `api.sync.watermark.watch`.

### 5.6 Sync engine — `lib/sync/SyncEngine.ts`

- Keep `this.provider.subscribe(() => this.sync())` as the instant trigger.
- Set the backstop interval to **60 seconds**.
- Leave the existing optimized `getChangesSinceImpl` pull path untouched.

---

## 6. Validation

### 6.1 Regression test: watermark coverage for every synced table

Add `convex/tests/sync.watermarkCoverage.test.ts`.

For each table in `TABLE_MAP` (the source of truth in `convex/sync/index.ts`):

1. Create the minimal prerequisite data (e.g., parent rows for child tables).
2. Perform an insert/update/delete on the table under test.
3. Assert that the corresponding user's `sync_watermarks.ts` advanced.

This test must fail if a future table is added to `TABLE_MAP` without its watermark bump being wired up.

### 6.2 Reactive fan-out test

Add a test that empirically verifies the reactive fan-out assumption:

1. Seed users A, B, and C.
2. Subscribe B's client to the watermark watch query.
3. Have A create a `share_grants` row granting access to C (not B).
4. Assert B's subscription does **not** re-fire.
5. Have A create a `finance_transaction` with no grant to B.
6. Assert B's subscription does **not** re-fire.
7. Have A create a grant to B, then write data; assert B's subscription **does** re-fire.

### 6.3 Standard validation

After implementation:

```bash
npx convex codegen
npx tsc --noEmit
npm run test -- convex/tests/sync.watermarkCoverage.test.ts
npm run test -- convex/tests/sync.watermarkFanout.test.ts
npm run test
npm run lint
```

---

## 7. Future follow-ups

- **Backstop interval:** after the watermark mechanism has been running reliably in real usage, relax the backstop poll from 60 seconds to 2–5 minutes.
- **Shared wrapper:** consider a global `mutation`/`internalMutation` wrapper using `convex-helpers/server/triggers` to reduce the per-file instrumentation burden. This is a larger refactor and should be evaluated separately.

---

**Status: approved, ready for implementation**
