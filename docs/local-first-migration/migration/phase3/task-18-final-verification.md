# Task 19 — Final verification pass

## Goal
Run the full verification suite covering all Phase 3 invariants. Catch
regressions across architecture boundaries, types, and behavior.

## Context
Phase 3 added auth decoupling, sync status hardening, restore flow,
encryption, queue pruning. This is the last task before declaring
Phase 3 complete.

## Invariants (must hold)

- `npx tsc --noEmit` passes.
- No UI file (`components/`, `domains/`, `app/`) imports `convex/react`
  or `@convex-dev/auth/react` for auth purposes.
- No repository imports from `convex/`.
- No domain type uses `Id<"table">`.
- Encryption roundtrip test passes.
- Restore flow works on a fresh install.
- `lib/sync/keyStore.test.ts`, `lib/sync/crypto.test.ts`,
  `lib/sync/encryptionRoundtrip.test.ts`, `lib/sync/prune.test.ts`,
  `lib/sync/restoreState.test.ts` all pass.
- The auth-boundary script (`npm run check-auth`) exits 0.

## Steps

**Step 1:** `npx tsc --noEmit` — fix any new type errors. Pay special
attention to:

- Branded type mismatches when `useAuthState` is used in places that
  previously destructured `useCurrentUserId`.
  (Note: `useCurrentUserId` still exists and returns `UserId | null`,
  so changes here should be ergonomic, not breaking.)
- `RestoreStage` import path after Task 11's refactor (type lives in
  `lib/sync/restoreState.ts`).
- `payload` field type narrowing in `ConvexSyncProvider.pull` — the
  runtime check distinguishes envelope from plaintext.
- `useSyncStatus` returning a stable object reference (callers should
  not depend on it being recreated).

**Step 2:** `npm run lint` — fix any lint violations. Specifically:

- `no-restricted-imports` violations (Convex imports in `lib/repositories`,
  `lib/types`).
- Domain-boundary violations (cross-domain deep imports).
- The auth-boundary script (`npm run check-auth`) — must exit 0.
- Unused imports after the auth refactor in Task 04.

**Step 3:** `npm run check-domains` — the domain boundary check.

**Step 4:** `npm run test` — full test suite. The following new files
must pass:

```
lib/sync/crypto.test.ts
lib/sync/keyStore.test.ts
lib/sync/encryptionRoundtrip.test.ts
lib/sync/prune.test.ts
lib/sync/restoreState.test.ts
```

A rotating Convex failure in `finance.cycleClose` is flaky — re-run once
to confirm.

**Step 5:** Auth-decoupling grep:

```bash
rg -n "from ['\"]convex/react['\"]|@convex-dev/auth" \
   components/ domains/ app/ shared/ lib/ \
   | rg -v "useCachedQuery|lib/convex/|lib/sync/|lib/auth/"
```

Expected: zero matches. The pipe filters out allowed imports
(useCachedQuery is a hook, lib/convex/ + lib/sync/ are transport or
auth-internal).

Confirm with:

```bash
bash scripts/check-auth-boundaries.sh
# → "✅ Auth boundary clean."
```

**Step 6:** End-to-end manual checklist. Perform these on a real
device or simulator:

1. **Clean install.** Clear SQLite, sign in with GitHub.
   - Restore screen appears with three stages: connecting, downloading,
     finalizing.
   - After restore, bottom nav renders the finance domain tabs.
   - `useSyncStatus().lastPulledAt` is non-null.
2. **Create a transaction.** Add an "income" row via the form.
   - Confirm `sync_queue.payload` is `iv.ct.tag` base64 (run an
     inline SQLite query).
   - Confirm Convex stores the same envelope (run an inline convex query).
3. **Foreground app.** Background, foreground.
   - The status indicator shows nothing (no pending, no conflict, no
     stuck queue).
4. **Sign out.**
   - SignOutScreen runs.
   - `expo-secure-store` no longer has `syncEncryptionKeyB64` (verified
     via a test that deliberately reads the key — must return null).
5. **Sign in again.**
   - Key is rederived; restore state is `'done'` so the restore screen
     does NOT appear.
   - The transaction is visible (it was pushed to cloud during step 2).
6. **Second device.** Install the app on a second device (or simulator),
   sign in with the same GitHub account.
   - First-launch detector fires: restore screen.
   - The transaction from step 2 decrypts and appears in the new
     device's local table.
   - Note: the new device's `syncEncryptionSalt` is a fresh value
     (per-device salt), so this is expected to fail decryption in this
     Phase 3 trade-off. **Document the failure as the expected behaviour**
     by adding a `console.warn` that the second device cannot read
     first-device ciphertext.
7. **Long-running install.** Pre-populate `sync_queue` with a row older
   than 30 days in `'synced'` status. Foreground the app.
   - The row is pruned.
8. **Domain boundary check** (`npm run check-domains`). Pass.

**Step 7:** Capture a verification record. Create
`docs/migration/phase3/verification-2026-07.md` (replace `2026-07` with
the current month) with:

- The test count and pass/fail summary.
- The grep results.
- A short screenshot description for each manual step (or notes
  indicating that the verification was on a CI-only environment and
  manual checks were delegated).
- Sign-off: "Phase 3 complete, ready for review".

**Step 8:** Commit:

```bash
git add docs/migration/phase3/verification-2026-07.md
git commit -m "phase 3: task-19 — final verification + sign-off"
```

## Files to create
- `docs/migration/phase3/verification-YYYY-MM.md` (replace YYYY-MM)

## Acceptance criteria
- `npx tsc --noEmit` passes
- `npm run lint` passes
- `npm run check-domains` passes
- `bash scripts/check-auth-boundaries.sh` exits 0
- `npm run test` passes
- All eight end-to-end manual steps are documented (or deferred with
  a reason)
- Verification doc committed

## Notes for agent
- This task does not introduce new code paths. It exists to anchor
  Phase 3 against its invariants and record any pre-existing
  discrepancies.
- If any new test pattern emerges (e.g. a hash matcher for the
  envelope), record it in `verification-YYYY-MM.md` for future
  verification passes.
- Do NOT mark Phase 3 complete in this task without all invariants
  passing. If something is off, open a remediation task instead of
  silently fixing it here.
