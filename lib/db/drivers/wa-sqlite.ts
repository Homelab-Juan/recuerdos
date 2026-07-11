export async function getWaSqliteDb(): Promise<never> {
  throw new Error('wa-sqlite not available in Phase 1. Web reads still use Convex.')
}
