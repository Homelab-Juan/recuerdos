# Task 17 — Migrate settings ingestion secret to local-first path

**Spec section:** Local-First Architecture Spec §8  
**Files modified:** `domains/settings/hooks/useUserSettings.ts`  
**Files created:** none  
**Done when:** `useUserSettings` no longer calls `useCachedQuery` or `useConvexMutation` for the ingestion secret.

## Problem

`domains/settings/hooks/useUserSettings.ts` uses:

```ts
const ingestionSecret = useCachedQuery(api.users.getExternalIngestionSecret, {})
const ensureIngestionSecretMutation = useConvexMutation(api.users.ensureExternalIngestionSecret)
const regenerateIngestionSecretMutation = useConvexMutation(api.users.regenerateExternalIngestionSecret)
```

## Invariants

- The ingestion secret is server-generated and tied to the user account.
- Local-first does not mean all server state must be local; secrets can remain server-side.
- The hook must still expose the secret and regeneration/ensure actions.

## Steps

### Step 1 — Decide on local caching

Options:

1. Keep secret on Convex but wrap in a thin hook that does not use `useCachedQuery` directly. This satisfies the "no UI imports convex/react" invariant but not full offline.
2. Store the secret in `sync_meta` after first fetch and read from there when offline.

Recommended: option 2 with fallback to server when online.

### Step 2 — Implement local caching

In `useUserSettings.ts`:

```ts
const [secret, setSecret] = useState<string | null>(null)

useEffect(() => {
  // Try local first
  getDb().then(db => db.select().from(syncMeta).where(eq(syncMeta.key, 'ingestionSecret')).get()).then(row => {
    if (row?.value) setSecret(row.value)
  })
}, [])

const ensureSecret = useCallback(async () => {
  // If online, fetch from server and cache locally
  // If offline, return cached
}, [])
```

### Step 3 — Replace mutations

Replace `ensureIngestionSecretMutation` and `regenerateIngestionSecretMutation` with functions that call the Convex action/mutation and then cache the result locally.

## Acceptance criteria

1. `useUserSettings.ts` no longer imports `useCachedQuery` or `useConvexMutation` directly.
2. Ingestion secret is cached locally and works offline after first fetch.
3. `npx tsc --noEmit` passes.

## Notes for agent

- This is a good candidate for a generic `useServerSecret` hook if similar patterns exist elsewhere.
- The secret should be stored in `sync_meta` (not `sync_queue`) because it is not a domain record.
