export type WebDbMode = 'opfs' | 'memory'

export interface OpenWebDbDeps<T> {
  hasOpfs(): boolean
  openPersistent(): Promise<T>
  openMemory(): Promise<T>
  close(db: T): Promise<void>
  deletePersistent(): Promise<void>
  isIntegrityOk(db: T): Promise<boolean>
  warn(message: string, error?: unknown): void
}

export interface OpenedWebDb<T> {
  db: T
  mode: WebDbMode
}

/**
 * Opens the web SQLite database in OPFS, falling back to the previous
 * `:memory:` behavior when OPFS is unavailable, the file cannot be opened, or
 * its integrity check fails. An unhealthy persistent file is closed, deleted
 * and recreated; losing it is safe because restore state is per user and Convex
 * re-pulls on the next cycle.
 *
 * All side effects are injected so every failure path is unit-testable without
 * importing expo-sqlite.
 */
export async function openWebDb<T>(deps: OpenWebDbDeps<T>): Promise<OpenedWebDb<T>> {
  if (deps.hasOpfs()) {
    try {
      const db = await deps.openPersistent()
      let healthy: boolean
      try {
        healthy = await deps.isIntegrityOk(db)
      } catch (error) {
        deps.warn('integrity check failed; recreating web database', error)
        healthy = false
      }
      if (healthy) return { db, mode: 'opfs' }

      deps.warn('web SQLite integrity check failed; recreating database')
      try {
        await deps.close(db)
      } catch (error) {
        deps.warn('failed to close unhealthy web database', error)
      }
      await deps.deletePersistent()
      const fresh = await deps.openPersistent()
      return { db: fresh, mode: 'opfs' }
    } catch (error) {
      deps.warn('persistent web SQLite unavailable; using in-memory database', error)
    }
  } else {
    deps.warn('OPFS unavailable; using in-memory database')
  }

  const db = await deps.openMemory()
  return { db, mode: 'memory' }
}
