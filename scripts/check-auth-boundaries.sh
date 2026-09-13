#!/usr/bin/env bash
set -euo pipefail

# Auth-only modules are the boundary. Nothing outside them may import
# either of these packages for auth purposes.
ALLOW_CONVEX_REACT='^(\./)?(lib/convex/(client|queries|mutations)\.ts|lib/sync/(providers/ConvexSyncProvider|keyStore)\.ts|shared/hooks/useCachedQuery\.ts|lib/auth/(useAuthState|useCurrentUserId|useSignIn|useSignOut)\.ts)$'
ALLOW_CONVEX_AUTH='^(\./)?(lib/auth/(useSignIn|useSignOut|devTestLogin)\.ts|lib/auth/AuthRootProvider\.tsx)$'

# Find every file that imports convex/react for non-allow-listed reasons.
VIOLATIONS=$(rg -l "from ['\"]convex/react['\"]" \
  -g '*.ts' -g '*.tsx' . \
  | rg -v "$ALLOW_CONVEX_REACT" || true)

if [ -n "$VIOLATIONS" ]; then
  echo "❌ Auth boundary violation: these files import convex/react but are not in the allow list:"
  echo "$VIOLATIONS"
  exit 1
fi

VIOLATIONS=$(rg -l "from ['\"]@convex-dev/auth/react['\"]" \
  -g '*.ts' -g '*.tsx' . \
  | rg -v "$ALLOW_CONVEX_AUTH" || true)

if [ -n "$VIOLATIONS" ]; then
  echo "❌ Auth boundary violation: these files import @convex-dev/auth/react but are not in the allow list:"
  echo "$VIOLATIONS"
  exit 1
fi

echo "✅ Auth boundary clean."
