/**
 * Production principal-scoped storage naming (M6).
 *
 * Future finance collections must derive their persisted namespaces from
 * the authenticated user + household established by the server session
 * BEFORE any user-specific collection initializes — exactly as the PoC
 * did per demo principal (web/src/poc/namespaces.ts), now keyed by real
 * IDs. Names are stable across releases; renaming orphans stored rows.
 *
 * Cache policy on logout/account switch: live collections are detached
 * (components unmount and runtimes dispose), in-memory CSRF is cleared,
 * and persisted per-principal stores are left on the device untouched
 * (they are only ever opened under that same principal's session, so a
 * different login cannot read or replay them). Browser-local stores are
 * NOT an encrypted vault (OFFLINE_AND_SYNC §8): anyone with access to
 * this device profile before cache eviction could inspect them.
 */

export interface PrincipalScope {
  userId: string;
  householdId: string;
}

const SAFE = /^[a-zA-Z0-9][a-zA-Z0-9-]{0,127}$/;

function assertSafeId(kind: string, id: string): void {
  if (!SAFE.test(id)) throw new Error(`${kind} id is not safe for a storage namespace`);
}

/** Stable namespace stem for a principal's persisted stores. */
export function scopedNamespace(scope: PrincipalScope): string {
  assertSafeId('user', scope.userId);
  assertSafeId('household', scope.householdId);
  return `recuerdos-u${scope.userId}-h${scope.householdId}`;
}

/** OPFS SQLite file name for a future user-scoped collection set. */
export function scopedDatabaseName(scope: PrincipalScope, collectionId: string): string {
  return `${scopedNamespace(scope)}-${collectionId}.sqlite`;
}

/**
 * Short OPFS database name for a principal (M9 fix): the wa-sqlite
 * CoopSyncVFS in `@tanstack/browser-db-sqlite-persistence` rejects
 * `sqlite3_open_v2` for database names above ~56 chars (measured:
 * 56 opens, 64 fails — Chrome system + Playwright Chromium, local
 * diag 2026-12-12). The legacy scoped name above is 95 chars and
 * never opened in that environment (finance collections silently
 * degraded to memory-only since M7). This format is 44 chars:
 * `recuerdos-<16 hex of sha256(namespace)>-<label>.sqlite`.
 */
export async function scopedShortDatabaseName(scope: PrincipalScope, label: string): Promise<string> {
  assertSafeId('label', label);
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(scopedNamespace(scope)));
  const hex = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
  return `recuerdos-${hex.slice(0, 16)}-${label}.sqlite`;
}

/** IndexedDB outbox database name for a principal. */
export function scopedOutboxDbName(scope: PrincipalScope): string {
  return `${scopedNamespace(scope)}-outbox`;
}

/** BrowserCollectionCoordinator channel name for a principal. */
export function scopedCoordinatorName(scope: PrincipalScope): string {
  return scopedNamespace(scope);
}

/** TanStack Query key prefix (in-memory only) for a principal. */
export function scopedQueryKey(scope: PrincipalScope, collectionId: string): readonly string[] {
  return [collectionId, scope.userId, scope.householdId] as const;
}
