# Task 05 — Auth decoupling verification

## Goal
Confirm via grep that no file imports `convex/react` or
`@convex-dev/auth/react` for auth purposes outside the allow-listed files.

## Context
After Tasks 02–04, the auth surface is owned by `lib/auth/`. This task
verifies the boundary holds and locks it down with a script that can be
re-run in CI.

## Invariants
- Only these files may import from `convex/react` (any reason):
  - `lib/convex/client.ts`
  - `lib/convex/queries.ts`
  - `lib/convex/mutations.ts`
  - `lib/sync/providers/ConvexSyncProvider.ts`
  - `shared/hooks/useCachedQuery.ts` (data-read only, calls any query)
- Only these files may import from `@convex-dev/auth/react`:
  - `lib/auth/useSignIn.ts`
  - `lib/auth/useSignOut.ts`
- `lib/auth/authRoutes.tsx`, `lib/auth/authClient.ts`,
  `components/layout/AppShell.tsx`, and every
  `domains/**/`, `app/**/`, `components/**/` file **must not** import
  either module.

## Steps

**Step 1:** Add a verification script `scripts/check-auth-boundaries.sh`
that automates the grep. Make it executable:

> **Allow list note.** After Tasks 02 and 03, `lib/auth/` itself imports
> `convex/react` for the user-state query (`useAuthState`) and
> `@convex-dev/auth/react` for sign-in / sign-out (`useSignIn`,
> `useSignOut`). These are internal-only modules — no UI file outside
> `lib/auth/` may import either. The script's allow lists make that
> distinction.

```bash
#!/usr/bin/env bash
set -euo pipefail

# Auth-only modules are the boundary. Nothing outside them may import
# either of these packages for auth purposes.
ALLOW_CONVEX_REACT='^(lib/convex/(client|queries|mutations)\.ts|lib/sync/providers/ConvexSyncProvider\.ts|shared/hooks/useCachedQuery\.ts|lib/auth/(useAuthState|useCurrentUserId|useSignIn|useSignOut)\.ts)$'
ALLOW_CONVEX_AUTH='^(lib/auth/(useSignIn|useSignOut)\.ts)$'

# Find every file that imports convex/react for non-allow-listed reasons.
VIOLATIONS=$(rg -l "from ['\"]convex/react['\"]" \
  --type ts --type tsx \
  | rg -v "$ALLOW_CONVEX_REACT" || true)

if [ -n "$VIOLATIONS" ]; then
  echo "❌ Auth boundary violation: these files import convex/react but are not in the allow list:"
  echo "$VIOLATIONS"
  exit 1
fi

VIOLATIONS=$(rg -l "from ['\"]@convex-dev/auth/react['\"]" \
  --type ts --type tsx \
  | rg -v "$ALLOW_CONVEX_AUTH" || true)

if [ -n "$VIOLATIONS" ]; then
  echo "❌ Auth boundary violation: these files import @convex-dev/auth/react but are not in the allow list:"
  echo "$VIOLATIONS"
  exit 1
fi

echo "✅ Auth boundary clean."
```

**Step 2:** Manually re-run the script after chmod +x:

```bash
chmod +x scripts/check-auth-boundaries.sh
./scripts/check-auth-boundaries.sh
```

Expected: `✅ Auth boundary clean.`

Wire the script into `package.json` and re-confirm via npm:

```json
{
  "scripts": {
    "check-auth": "bash scripts/check-auth-boundaries.sh"
  }
}
```

```bash
npm run check-auth    # → exits 0
```

**Step 3:** Smoke test the script's enforcement by deliberately adding a
forbidden import (then revert):

```bash
echo "import { Authenticated } from 'convex/react';" >> components/_test.tsx
npm run check-auth    # should now exit non-zero and report the file
```

Revert the change:

```bash
rm components/_test.tsx
npm run check-auth    # → exits 0
```

**Step 4:** Run the existing domain boundary check + lint + tests:

```bash
npm run check-domains
npm run lint
npx tsc --noEmit
npm run test
```

Expected: zero new failures versus the Phase 2 baseline.

**Step 5:** If everything passes, commit:

```bash
git add scripts/check-auth-boundaries.sh package.json
git commit -m "phase 3: task-05 — auth boundary verification script"
```

## Files to create
- `scripts/check-auth-boundaries.sh`

## Files to modify
- `package.json` — add `check-auth` script

## Acceptance criteria
- `bash scripts/check-auth-boundaries.sh` exits 0
- `npm run check-auth` exits 0
- The allow lists in the script match the post-Task-04 reality (verify by
  deliberately adding a fake import, running the script, observing the
  violation exit code, then removing the import)
- `npx tsc --noEmit` passes
- `npm run lint` and `npm run check-domains` pass

## Notes for agent
- If the test suite still has references to `useAuthClient`, they are
  acceptable. The deprecated shim is allowed to exist for one more phase.
- Some test files (`test-setup.ts`) mock `@convex-dev/auth/react` already;
  those mock paths are fine.
- Do NOT add other files to the allow list without explicit approval —
  the allow list is the contract Block A delivers.
