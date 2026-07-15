# Phase 3 — Sync Hardening, Auth Decoupling & Cloud-Agnostic Preparation

Phase 3 enforces the architectural invariants that make Convex truly optional
and prepares the codebase for a future self-hosted replica. Convex remains the
current sync transport and Convex Auth remains the current identity provider,
but the **application code path** no longer touches either directly outside of
`lib/sync/` and `lib/auth/`.

## Phase 3 goals

1. **Zero UI code touches `convex/react` for auth.** Auth consumers go through
   `lib/auth/` only. `lib/auth/` is the only module allowed to import
   `@convex-dev/auth/react` and `convex/react` for auth purposes.
2. **Sync hardening.** `useSyncStatus` reports real-time `isSyncing`,
   `queueAge`, `lastPulledAt`. The sync queue self-prunes. New devices
   restore via a blocking full-pull before the app becomes interactive.
3. **Payload encryption.** Sync payloads leave the device encrypted
   (AES-256-GCM with a key derived from user credentials). Cloud storage
   is opaque. Key material is stored in `expo-secure-store`.
4. **Cloud-agnostic preparation.** A Turso evaluation document records the
   decision path for swapping `ConvexSyncProvider` for a `TursoSyncProvider`
   in a future phase.

## Block A — Auth decoupling (tasks 01–05)

- [x] Task 01 — Audit `convex/react` / `@convex-dev/auth/react` imports outside
      `lib/auth/`
- [x] Task 02 — Create `lib/auth/useAuthState.ts` (implements the
      `{ userId, isLoaded, isAuthenticated }` shape internally)
- [x] Task 03 — Create `lib/auth/useSignIn.ts` and `lib/auth/useSignOut.ts`
      thin wrappers around Convex Auth
- [ ] Task 04 — Migrate `authClient.ts`, `authRoutes.tsx`, `AppShell.tsx`,
      and consumer files to the new public auth API
- [ ] Task 05 — Verification: grep invariants confirm only `lib/auth/`
      and `lib/sync/` import from `convex/react`

## Block B — `useSyncStatus` completion (tasks 06–08)

- [ ] Task 06 — Expose `isSyncing` flag from `SyncEngine` (in-memory, no
      polling)
- [ ] Task 07 — Extend `useSyncStatus` with `queueAge` and `lastPulledAt`
      sourced from `sync_meta`
- [ ] Task 08 — Update `SyncStatusIndicator` to render all new fields

## Block C — New device restore flow (tasks 09–11)

- [ ] Task 09 — First-launch detector (`sync_meta` key
      `restoreState`, helper module)
- [ ] Task 10 — `RestoreScreen` UI: blocking, progress, retry on error
- [ ] Task 11 — Wire restore into `AppShell` (gates main UI until
      `restoreState === 'done'`)

## Block D — Sync payload encryption (tasks 12–16)

- [ ] Task 12 — Encryption module: PBKDF2 → AES-256-GCM, interface
      abstraction (provider-agnostic to leave a key-rotation hook)
- [ ] Task 13 — Encrypt payloads in `enqueueWrite` before inserting
      into `sync_queue`
- [ ] Task 14 — Decrypt/encrypt in `ConvexSyncProvider.pull/push`
      (server stores ciphertext as-is)
- [ ] Task 15 — Persistence: store derived key in `expo-secure-store` and
      load via `lib/auth`
- [ ] Task 16 — Verification: end-to-end roundtrip — write → encrypt → push →
      pull → decrypt → reads identical to plaintext

## Block E — Sync queue pruning (task 17)

- [ ] Task 17 — Background prune of `sync_queue` entries with
      `status='synced'` and `createdAt < now-30d` on `AppState === 'active'`

## Block F — Turso evaluation (task 18)

- [ ] Task 18 — `docs/migration/phase3/turso-evaluation.md` (free tier vs
      expected volume, schema migration path, `TursoSyncProvider` outline,
      auth-replacement options, recommendation: defer to Phase 4)

## Block G — Final verification (task 19)

- [ ] Task 19 — `npx tsc --noEmit`, `npm run lint`, `npm run check-domains`,
      `npm run test`, plus the manual end-to-end checklist

## Invariants (must hold after Phase 3)

- **Repositories never import from `convex/`.** Phase 1 invariant, preserved.
- **Domain types never use `Id<"table">`.** Phase 1 invariant, preserved.
- **Screens never import repositories directly.** Phase 1 invariant, preserved.
- **All writes go through repository → `enqueueWrite`.** Phase 1 invariant,
  preserved.
- **Forward-only Drizzle migrations.** Phase 1 invariant, preserved.
- **No UI file (`components/`, `domains/`, `app/`) imports `convex/react`
  or `@convex-dev/auth/react` directly.** New invariant for Phase 3.
  Auth goes through `lib/auth/` only.
- **No file outside `lib/sync/` imports the `SyncProvider` symbol for
  transport.** Phase 1 invariant, preserved.
- **Sync queue payloads on disk are ciphertext for any table flagged as
  containing sensitive data** (finance_*, health_*). New invariant for
  Phase 3.
