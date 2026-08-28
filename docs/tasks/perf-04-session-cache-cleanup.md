# Task perf-04 — Session query cache cleanup

## Scope

Make logout safe for the in-memory `queryRuntime` cache. `clearAll()` must
invalidate existing entry generations, discard pending refresh intent and
listeners, and then remove entries so promises from the previous session
cannot publish snapshots or restart refreshes. `useSignOut` must call this
cleanup from its existing `finally` block, preserving the raw sign-out result
or rejection.

## Out of scope

Do not delete SQLite data, change SyncEngine or auth semantics, or alter other
cache and persistence behavior. No commit is part of this task.
