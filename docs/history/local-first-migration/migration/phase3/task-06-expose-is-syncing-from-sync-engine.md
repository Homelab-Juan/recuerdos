# Task 06 — Expose `isSyncing` from SyncEngine

## Goal
Make `SyncEngine.isSyncing` a publicly-readable boolean by adding a getter,
plus an event subscription so `useSyncStatus` can react in real time
without polling. This replaces the current 5-second poll for the sync-in-flight
state specifically.

## Context
- `SyncEngine.syncing` is already a private boolean; `sync()` sets it to
  `true` at entry and `false` in the `finally` block.
- Today `useSyncStatus` polls every 5 s and infers "in flight" from the
  presence of pending queue rows. That conflates **work to do** with
  **currently pushing**.
- After this task, `getSyncEngine()?.isSyncing` returns the live state, and
  a subscription lets a hook unsubscribe when the component unmounts.

## Invariants
- The pre-existing `SyncEngine.sync()` semantics are unchanged: a recursive
  call still short-circuits via `if (this.syncing || …) return`.
- Adding the subscription does not introduce memory leaks — every subscriber
  must call the returned `unsubscribe()` (handled in Task 07's hook lifetime).
- The change is additive. Other Phase 2 callers of `getSyncEngine()` keep
  working.

## Steps

**Step 1:** Edit `lib/sync/SyncEngine.ts`. Add imports for a tiny event
emitter and the new public getter/setter:

At the top of the file, after existing imports:

```typescript
type Listener = () => void
```

**Step 2:** Add private subscriber state and a setter on `SyncEngine`.
Add these fields inside the class (alongside `syncing`):

```typescript
private isSyncingGetter: boolean = false
private listeners = new Set<Listener>()
```

**Step 3:** Replace the existing `private syncing = false` field with a
broadcast helper, and delete the `syncing` field (the new internal
state is `isSyncingGetter`):

> **Naming note.** `isSyncingGetter` is used to disambiguate the
> internal boolean from the public getter named `isSyncing`. Do NOT
> rename one to the other — TypeScript treats a field and a getter with
> the same name on the same class as a syntax error.

```typescript
private setSyncing(value: boolean): void {
  if (this.isSyncingGetter === value) return
  this.isSyncingGetter = value
  for (const cb of this.listeners) cb()
}
```

In the `sync()` method, replace the guard so it reads the new field
(`this.syncing` no longer exists):

```typescript
async sync(): Promise<void> {
  if (this.isSyncingGetter || !this.provider.isOnline()) return
  this.setSyncing(true)
  try {
    await this.push()
    await this.pull()
  } finally {
    this.setSyncing(false)
  }
}
```

Also delete the original `private syncing = false` line — leaving both
`syncing` and `isSyncingGetter` would compile but a future bump of
either would diverge from the other.

**Step 4:** Add the public read API and subscription method right after
the `sync()` method:

```typescript
/**
 * Whether the engine is currently pushing or pulling. Read directly from
 * the singleton for synchronous consumption; subscribe for changes.
 */
get isSyncing(): boolean {
  return this.isSyncingGetter
}

/**
 * Subscribe to sync-in-flight transitions. Returns an unsubscribe
 * function. The callback fires synchronously on every transition.
 */
subscribeIsSyncing(listener: Listener): () => void {
  this.listeners.add(listener)
  return () => {
    this.listeners.delete(listener)
  }
}
```

**Step 5:** Verify there is no breakage in callers of `getSyncEngine()` —
the change adds members, it does not rename any. Run:

```bash
npx tsc --noEmit
```

Expected: zero errors.

**Step 6:** Commit:

```bash
git add lib/sync/SyncEngine.ts
git commit -m "phase 3: task-06 — expose isSyncing getter + subscription on SyncEngine"
```

## Files to create
None.

## Files to modify
- `lib/sync/SyncEngine.ts` — replace private `syncing` with `setSyncing`
  helper, add `isSyncing` getter and `subscribeIsSyncing` listener set.

## Acceptance criteria
- `getSyncEngine()?.isSyncing` returns `boolean`
- Calling `getSyncEngine()?.subscribeIsSyncing(noop)` returns a function;
  calling it removes the listener (callable more than once safely)
- During an active `engine.sync()`, the getter flips to `true` and back to
  `false`; subscribers fire exactly twice per `sync()` call
- `npx tsc --noEmit` passes

## Notes for agent
- The `listeners` set must be cleared when the engine is replaced by
  `setSyncEngine`. The current shape (created at construction) is fine —
  the singleton swap effectively retires the old instance.
  Note: `setSyncEngine` is called by `useSyncEngine` on userId change, and
  the old engine's listeners drop automatically because the old engine is
  no longer reachable through `getSyncEngine()`. Do not add manual cleanup.
- If `subscribeIsSyncing` is called more than 250 times in a session
  (extreme case), the `for…of` loop is fine — listener count is bounded
  by mounted components.
