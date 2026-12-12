/**
 * Stable PoC namespace contract (see docs/poc/slice2-tanstack-report.md).
 *
 * These names are part of the durable on-device format: renaming a storage
 * namespace orphans that principal's persisted rows/outbox. Collection IDs,
 * the executor registry key, and the mutation function name must stay stable
 * across app upgrades, or ships with an explicit migration.
 */

export const POC_COLLECTION_ID = 'poc-notes';
export const POC_SCHEMA_VERSION = 1;
/** Key under which the collection is registered with the offline executor. */
export const POC_REGISTRY_KEY = 'pocNotes';
/** Named offline mutation function. Must never be renamed without migration. */
export const POC_MUTATION_FN_NAME = 'createPocNote';

const PRINCIPAL_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;

export function isValidPrincipal(principal: string): boolean {
  return PRINCIPAL_RE.test(principal);
}

/** OPFS SQLite database file name, scoped to the principal. */
export function pocDatabaseName(principal: string): string {
  return `recuerdos-poc-${principal}.sqlite`;
}

/** BrowserCollectionCoordinator channel name, scoped to the principal. */
export function pocCoordinatorName(principal: string): string {
  return `recuerdos-poc-${principal}`;
}

/** IndexedDB database holding this principal's offline outbox. */
export function pocOutboxDbName(principal: string): string {
  return `recuerdos-poc-outbox-${principal}`;
}

/** TanStack Query key (in-memory only), scoped to the principal. */
export function pocQueryKey(principal: string): readonly string[] {
  return ['poc-notes', principal] as const;
}
