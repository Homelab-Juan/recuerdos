## Task 17 — Final verification & TypeScript check

**Spec section:** 10.18
**Files created:** none
**Files modified:** none
**Done when:** `npx tsc --noEmit` passes. App boots. Finance section loads data. Writes work.
**Depends on:** Task 14, Task 15, Task 16

### Prompt

Run the full verification suite:

```bash
npx tsc --noEmit
npm run lint
npm run check-domains
npm run test -- --run
```

Fix any TypeScript errors in the new files. Common issues to check:

1. `lib/types/` imports from `convex/` — prohibited. Move any accidental imports.
2. Repository files importing from `convex/` — prohibited. They must be storage-agnostic.
3. Drizzle schema type mismatches — Drizzle's `sqliteTable` has specific column types. Ensure `real()` for numbers, `integer()` for booleans/ints, `text()` for strings.
4. `SyncEngine` — ensure `BATCH_SIZE`, `RETRY_LIMIT`, `RETRY_BACKOFF_MS` constants are defined.
5. `applyPulledRecords` — ensure the `syncQueue` import path is correct.
6. Hook return types — ensure they match what screens expect.
7. `app/_layout.tsx` — ensure `useSyncEngine` and `initializeDatabase` are correctly imported.
8. `convex/sync/index.ts` — ensure the `TABLE_MAP` switch handles all three table names and rejects unknown names.

Any test failures should be investigated — a pre-existing flaky test (e.g. `finance.cycleClose` scheduling race) is acceptable, but a new stable failure is a real regression. Re-run the failing test once to confirm.
