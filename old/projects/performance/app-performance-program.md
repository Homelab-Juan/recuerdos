# App-wide performance program

**Status:** Approved program; documentation and measurement first  
**Owner:** Product and engineering  
**Scope:** Native Android first, with iOS and web constraints documented below

## Executive decision

The app will separate React rendering from local and remote data acquisition. SQLite
remains the on-device source of truth. Screens will consume stable snapshots from a
small query runtime rather than making every component independently fetch, subscribe,
or recompute data. Data will be selectively preloaded for likely next actions, while
screens will mount on demand unless measurement proves that a persistent surface is
better.

This is an incremental program, not a rewrite. Existing repositories, the serialized
SyncEngine, delta sync, and current user-visible behavior remain the safety baseline.

## Goals

- Reduce time to interactive (TTI), first meaningful content, navigation stalls, and
  loading flashes on modest Android hardware.
- Make data ownership and freshness explicit from Screen to Hook to Repository or
  Convex query.
- Avoid duplicate reads, duplicate subscriptions, and work performed for screens the
  user did not open.
- Preserve offline correctness, local-first writes, restore safety, and cross-device
  delta synchronization.
- Produce repeatable release-APK evidence rather than relying on development-mode
  impressions.

## Non-goals and hard constraints

- Do not replace SQLite with a memory cache or make Convex the source of truth.
- Do not mount every screen to hide navigation latency.
- Do not introduce unrestricted multithreading, a second SyncEngine, or concurrent
  writes to SQLite without a measured and serialized policy.
- Do not make Social part of phase one; it remains phase two because its data and
  access model are different.
- Do not combine this program with OPFS work. Web persistence and OPFS remain a
  separate investigation.
- Do not lower distribution support: Android minimum API 24 remains; Android 10 is
  the primary behavioral/performance baseline. iOS support remains 16.4.
- Do not alter production behavior merely to add baseline instrumentation.

## Target architecture

```text
Screen (render only)
  -> domain Hook (lifecycle, intent, commands)
    -> query runtime (keyed query, snapshot, cancellation, invalidation)
      -> Repository / explicitly scoped Convex query
        -> SQLite (source of truth)
          <-> one serialized SyncEngine <-> Convex delta sync
```

### UI/data decoupling

Hooks own query requests, loading/error state, mutations, and lifecycle. Screens
render the latest snapshot and issue user intent through hook commands. A screen may
mount, unmount, or lose focus without destroying the underlying query result when a
query is shared or marked warm. Components must not independently fetch the same
entity or subscribe to broad table sets.

Remote reads are exceptional and must be explicit in the catalog. Migrated domains
read through repositories; Social and approved sharing flows may continue to use
Convex-backed queries until their phase-two design is complete.

### Snapshot/query runtime model

The runtime is a small, platform-neutral coordinator with:

1. A stable query key, including user/scope/filter parameters and schema version.
2. A query function that reads a bounded result from a repository or approved query.
3. A snapshot containing `data`, freshness metadata, loading/refreshing state, and a
   normalized error code.
4. Reference counting for consumers and an explicit retention policy.
5. Cancellation or generation checks so stale results cannot overwrite newer keys.
6. Invalidation by table/resource scope, not a global "reload everything" event.
7. Optional prefetch priority and deadline; prefetch must never starve visible work.

The first result may be a cached or last-known snapshot, followed by stale-while-
revalidate when policy permits. Writes update SQLite first, enqueue sync work, and
invalidate only affected query scopes. The runtime must remain correct if a query is
cancelled, a screen is unmounted, the app backgrounds, or the user logs out.

### Cache and invalidation policy

- SQLite is durable truth; runtime memory is disposable acceleration only.
- Cache keys include identity, sharing scope, filters, sort, pagination, and query
  version to prevent cross-user or stale-shape leakage.
- Default policy: show a valid snapshot immediately, refresh on first consumer,
  foreground, explicit pull-to-refresh, or relevant invalidation.
- Freshness is query-specific: critical balances and active lists are short-lived;
  reference data and stable history may be retained longer.
- Local writes synchronously invalidate affected keys after the transaction commits.
- Pull changes invalidate affected table/resource scopes after local upsert; the
  serialized SyncEngine remains the sole sync coordinator.
- Logout stops subscriptions and sync, clears the whole local database (including
  queues, metadata, snapshots, and user-scoped data), and prevents old requests from
  repopulating it. Restore writes must be accepted into the normal queue safely, or
  be serialized behind restore according to the eventual implementation contract.

## Selective preload and mounting policy

Preload only data with evidence of near-term use and bounded cost. Candidates are the
next tab after an intentional navigation, the first viewport of a likely detail
screen, and small reference data needed by an already visible form. Do not preload
large histories, low-probability routes, Social, or data requiring broad Convex
fan-out.

Each preload records priority, estimated bytes/rows, deadline, reason, and whether it
may run while idle. Visible queries always win. Screens mount on demand by default;
persistent mounting is allowed only for a measured navigation-critical surface and
must include memory and lifecycle accounting.

## SQLite concurrency, workers, and native rendering

SQLite access is treated as serialized until profiling demonstrates a safe bounded
parallel read design. One SyncEngine owns sync scheduling. Repository writes remain
transactional and ordered; restore, logout, migrations, and sync cannot race into
partial state.

Bounded aggressive concurrency is an experiment, not a default. A future worker may
perform independent, read-only, snapshot-producing work under explicit limits for
queue depth, concurrent queries, memory, cancellation, and battery. It must not
create a second writer or SyncEngine. The experiment needs Android 10 and release
APK evidence, rollback controls, and correctness tests before adoption.

Native rendering is investigated separately from data architecture. Measure list
virtualization, image decoding, animation/UI-thread contention, layout depth, and
native-vs-JS frame cost before replacing components or adding a native implementation.

## Lifecycle contract

| Lifecycle event | Required behavior |
|---|---|
| App start/authenticated | Open or migrate SQLite, establish readiness, then start one SyncEngine. |
| Screen focus | Acquire query consumers and request visible snapshots. |
| Screen blur/unmount | Release consumers; retain only policy-approved warm snapshots. |
| Foreground | Revalidate stale critical queries and let the SyncEngine perform its normal cycle. |
| Background | Stop visible-only work, preserve queued writes, and apply platform-safe sync rules. |
| Restore | Serialize restore with DB-critical operations; writes during restore queue safely and are not lost. |
| Logout | Stop sync, cancel/invalidate requests, clear the entire DB, and remove user-scoped memory. |
| Network change | Keep local reads/writes working; let the single SyncEngine retry delta push/pull. |

## Phased roadmap

### Phase 0 — Baseline and release validation

Instrument without changing production behavior. Capture startup, navigation, query,
SQLite, sync, frame, memory, and battery evidence in a release APK, beginning with an
Android emulator. Create the query catalog and identify the worst Finance variants.
See `docs/tasks/perf-00-baseline.md`. **Closure state:** accepted with limitations.
Coarse Android evidence is accepted, but Android 10 coverage, runtime
instrumentation, the full matrix, and offline/restore/logout evidence remain
follow-ups. No causal bottleneck ranking or optimization claim was made.

### Phase 1 — Query inventory and runtime contract

Suggested next architecture task: `perf-01-query-runtime-contract-and-finance-inventory`.

Catalog Screen -> Hook -> Repository/Convex query paths. Define keys, freshness,
cancellation, invalidation scopes, and criticality. Add a minimal snapshot runtime
behind existing behavior, migrating one measured Finance path at a time.

### Phase 2 — Finance migration and selective preload

Decouple the highest-cost Finance screens, deduplicate reads, and preload only the
next likely bounded surface. Compare mounted-on-demand and persistent alternatives
using the same release measurements. Preserve local-first writes and sync semantics.

### Phase 3 — Concurrency and rendering experiments

Test bounded read concurrency, workers, list/rendering changes, and native rendering
alternatives independently. Adopt only experiments that improve p95 metrics without
regressions in correctness, memory, battery, or restore/logout behavior.

### Phase 4 — Social

Apply the catalog and runtime contract to Social after its remote-data, sharing,
privacy, and freshness requirements are designed. Social is not a prerequisite for
the Finance baseline or runtime.

## Platform matrix

| Target | Role | Required validation |
|---|---|---|
| Android emulator, Android 10 profile | First baseline and repeatable profiling target | Release APK, cold/warm startup, Finance flows, memory, frames, sync/offline/restore/logout. |
| Physical five-year-old LineageOS phone | Later realism check if emulator results are inconclusive | Release APK, thermals, battery, storage, frame pacing, background/foreground behavior. |
| Android API 24+ distribution range | Compatibility guardrail | Do not regress install/runtime support; targeted smoke checks as available. |
| iOS 16.4+ | Retained support target | Validate architecture and critical flows after Android findings; no Android-only assumption in contracts. |
| Web | Separate persistence track | Keep OPFS investigation separate; do not infer native results from web. |

## Metrics and instrumentation

Report median and p95, device/build/configuration, sample count, and cold versus
warm state for:

- process start to first frame, first meaningful content, and interactive;
- route transition start to interactive and visible loading duration;
- query request, SQLite execution, snapshot publication, and duplicate-read counts;
- stale snapshot age and refresh completion;
- SyncEngine cycle duration, push/pull rows, queue age, retries, and overlap count;
- JS/UI frame time, dropped frames, long tasks, and animation stalls;
- peak/RSS memory, database size, row counts, CPU, battery, and thermal state;
- restore duration, queued writes during restore, logout DB-clear duration, and
  post-logout data absence.

Instrumentation must avoid recording credentials, full user content, or full IDs.

## Acceptance criteria

The program may advance from baseline when evidence is reproducible in a release APK,
the worst paths and query ownership are cataloged, and no production behavior was
changed by instrumentation. A runtime or preload change is accepted only when it:

1. improves an agreed p95 metric on Android 10 without worsening critical metrics;
2. preserves SQLite source-of-truth and one serialized SyncEngine;
3. passes relevant tests plus offline, delta-sync, restore, logout, and cancellation
   verification;
4. has bounded memory, queue, concurrency, and lifecycle behavior; and
5. includes a rollback path and updated documentation.

## Risks and mitigations

| Risk | Mitigation |
|---|---|
| Cache shows another user’s data | Identity/scope in keys; clear all state on logout; tests. |
| Stale result wins a newer query | Abort/generation tokens and query-key checks. |
| Preload increases contention | Priority/deadline budgets; visible work always wins. |
| Parallel SQLite access corrupts ordering | Single writer, bounded read experiment, transaction tests, rollback. |
| Restore loses writes | Queue writes safely and test interleavings before changing lifecycle. |
| Persistent screens consume memory | Default on-demand mounting; measure retained trees and DB snapshots. |
| Remote invalidation causes storms | Scoped invalidation and existing delta sync/watermark strategy. |
| Development metrics mislead | Release APK and repeatable device matrix. |

## Open questions

- Which snapshot retention and freshness values are appropriate per query class?
- Should cancellation use AbortSignal, generation tokens, or both on each platform?
- Which Android 10 emulator profile best represents production memory and storage?
- What is the safe SQLite read concurrency ceiling, if any, on Android 10?
- Which worker mechanism is available without adding unacceptable native complexity?
- Which Finance variants are slow because of query shape, rendering, or navigation?
- What exact restore lock/queue contract is required for writes initiated mid-restore?
- What Android API 24 smoke coverage is practical while Android 10 remains the profile?
- Which iOS 16.4 lifecycle and rendering measurements must mirror the Android set?
