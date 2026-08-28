# Query catalog template

Use one entry per user-visible query or coordinated query group. Keep names and
descriptions in English. The catalog is an inventory and decision aid, not a license
to add broad subscriptions or eager loading.

## Entry template

### `<Catalog ID> — <screen or query name>`

| Field | Value |
|---|---|
| Screen / route | `<route and screen component>` |
| Domain | `<finance / health / workouts / routines / settings / social>` |
| Consumer hook | `<hook name and file>` |
| Repository / Convex query | `<method or query name and file>` |
| Query key | `<identity + scope + filters + sort + pagination + version>` |
| Inputs | `<user ID, scope, IDs, date range, filters>` |
| Output snapshot | `<shape, row count estimate, nullable/loading states>` |
| Criticality | `critical / important / deferrable / background` |
| User-visible deadline | `<startup / first viewport / interaction / background>` |
| Freshness policy | `<max age, stale-while-revalidate, event-driven, manual>` |
| Source of truth | `SQLite / approved Convex read / mixed (explain)` |
| Local-first behavior | `<what is immediately available offline>` |
| Invalidation scope | `<tables/resources/grants; never “all” without reason>` |
| Remote invalidation | `<watermark/delta sync/manual/none>` |
| Cancellation | `<when cancelled; AbortSignal/generation token; stale-result guard>` |
| Deduplication | `<shared query, request coalescing, or not applicable>` |
| Retention | `<none / while focused / warm duration / bounded size>` |
| Preload policy | `<never / idle / after navigation; priority, budget, reason>` |
| Mounting policy | `<on demand / persistent by evidence; retained memory>` |
| Concurrency class | `<serialized write / bounded read / remote; limit>` |
| Restore/logout behavior | `<queue, cancel, clear, and post-event expectations>` |
| Error contract | `<localized error code and retry behavior>` |
| Metrics | `<request, SQLite, snapshot, render, freshness metrics>` |
| Current evidence | `<trace/report/build/device/run IDs>` |
| Owner / next action | `<person or task; no implementation assumed>` |

## Review prompts

- Can the screen render a last-known valid snapshot without starting duplicate work?
- Is the key scoped so users, grants, filters, and query versions cannot collide?
- Is freshness appropriate to the user decision, rather than globally aggressive?
- Can cancellation prevent an unmounted or superseded query from publishing?
- Does invalidation name the smallest affected resource scope?
- Is preload justified by navigation probability and bounded by time, rows, memory,
  and priority?
- Would on-demand mounting be adequate, and what evidence supports persistence?
- Does the design preserve SQLite as source of truth and one serialized SyncEngine?
- What happens during offline use, restore, backgrounding, and logout?

## Compact copyable form

```text
ID:
Screen / route:
Domain:
Hook:
Repository / Convex query:
Query key:
Inputs:
Output snapshot:
Criticality:
User-visible deadline:
Freshness:
Source of truth:
Local-first behavior:
Invalidation scope:
Remote invalidation:
Cancellation:
Deduplication:
Retention:
Preload:
Mounting:
Concurrency:
Restore/logout:
Error contract:
Metrics:
Evidence:
Owner / next action:
```
