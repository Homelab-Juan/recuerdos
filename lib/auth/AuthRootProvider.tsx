import { ConvexAuthProvider } from '@convex-dev/auth/react';
import type { ReactNode } from 'react';

export interface AuthRootProviderProps {
  client: Parameters<typeof ConvexAuthProvider>[0]['client'];
  storage: Parameters<typeof ConvexAuthProvider>[0]['storage'];
  children: ReactNode;
}

/**
 * Root auth provider wrapper. Re-exports `ConvexAuthProvider` so that
 * `app/_layout.tsx` and other UI files do not need to import
 * `@convex-dev/auth/react` directly. Only `lib/auth/` is allowed to
 * touch that package.
 */
export function AuthRootProvider({ client, storage, children }: AuthRootProviderProps) {
  return (
    <ConvexAuthProvider client={client} storage={storage}>
      {children}
    </ConvexAuthProvider>
  );
}
