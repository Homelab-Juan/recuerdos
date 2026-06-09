#!/usr/bin/env bash
# Usage: ./scripts/scaffold-domain.sh <domain-name>
# Example: ./scripts/scaffold-domain.sh sleep

set -euo pipefail

DOMAIN="${1:-}"
if [ -z "$DOMAIN" ]; then
  echo "Usage: $0 <domain-name>"
  exit 1
fi

DOMAIN_CAP="$(echo "$DOMAIN" | sed 's/.*/\u&/')"
ROOT="$(dirname "$0")/.."

echo "Scaffolding domain: $DOMAIN"

# ─── 1. Frontend domain ─────────────────────────────────────────────────────────
mkdir -p "$ROOT/domains/$DOMAIN/components" "$ROOT/domains/$DOMAIN/hooks" "$ROOT/domains/$DOMAIN/types"

# index.ts
cat > "$ROOT/domains/$DOMAIN/index.ts" <<EOF
export { ${DOMAIN_CAP}Screen } from './screen';
EOF

# screen.tsx
cat > "$ROOT/domains/$DOMAIN/screen.tsx" <<EOF
import { t } from '@/i18n';
import { Body, ScreenHeader } from '@/ui/components';
import { Screen, Stack } from '@/ui/layout';
import React from 'react';

export function ${DOMAIN_CAP}Screen() {
  return (
    <Screen scrollable>
      <Stack space={16}>
        <ScreenHeader title={t('${DOMAIN}.title')} variant="title" />
        <Body>{t('${DOMAIN}.coming_soon')}</Body>
      </Stack>
    </Screen>
  );
}
EOF

# types/<domain>.types.ts
cat > "$ROOT/domains/$DOMAIN/types/${DOMAIN}.types.ts" <<EOF
// Define domain-specific types here
export type ${DOMAIN_CAP}Entity = {
  id: string;
  name: string;
};
EOF

# ─── 2. Convex backend ────────────────────────────────────────────────────────
mkdir -p "$ROOT/convex/$DOMAIN"

cat > "$ROOT/convex/$DOMAIN/index.ts" <<EOF
// Re-export all public APIs from the ${DOMAIN} module
// Example:
// export { listAll, create } from './queries';
EOF

# ─── 3. Route files ───────────────────────────────────────────────────────────
mkdir -p "$ROOT/app/$DOMAIN"

cat > "$ROOT/app/$DOMAIN/index.tsx" <<EOF
import { ${DOMAIN_CAP}Screen } from '@/domains/$DOMAIN';
export default () => <${DOMAIN_CAP}Screen />;
EOF

cat > "$ROOT/app/$DOMAIN/_layout.tsx" <<EOF
import { ProtectedRoute } from '@/lib/auth/authClient';
import { RouteErrorBoundary } from '@/ui/components/RouteErrorBoundary';
import { t } from '@/i18n';
import { Slot } from 'expo-router';

export default function ${DOMAIN_CAP}Layout() {
  return (
    <ProtectedRoute>
      <RouteErrorBoundary contextLabel={t('${DOMAIN}.title')}>
        <Slot />
      </RouteErrorBoundary>
    </ProtectedRoute>
  );
}
EOF

# ─── 4. i18n keys ─────────────────────────────────────────────────────────────
# Add placeholder keys to en.ts and es.ts
# This is a simple sed-based insertion; review manually afterward.

for LANG_FILE in "$ROOT/i18n/en.ts" "$ROOT/i18n/es.ts"; do
  if ! grep -q "${DOMAIN}: {" "$LANG_FILE"; then
    # Insert before the final `};`
    sed -i "/^};$/i\  ${DOMAIN}: {\n    title: \"${DOMAIN_CAP}\",\n    coming_soon: \"Coming soon...\",\n  },\n" "$LANG_FILE"
  fi
done

echo "Domain '$DOMAIN' scaffolded. Next steps:"
echo "  1. Add table definitions to convex/schema.ts"
echo "  2. Add nav registration to lib/navigation.ts and components/layout/AppShell.tsx"
echo "  3. Run 'npx convex dev' to regenerate types"
