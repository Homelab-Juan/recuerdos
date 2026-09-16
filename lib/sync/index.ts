export { generateId } from './idGenerator'
export { enqueueWrite } from './queue'
export { SyncEngine } from './SyncEngine'
export { getSyncEngine, setSyncEngine } from './SyncEngine'
export { ConvexSyncProvider } from './providers/ConvexSyncProvider'
export type { SyncChange, SyncResult, RemoteRecord, SyncProvider } from './SyncProvider'
export {
  getRestoreState,
  needsRestore,
  markRestorePending,
  markRestoreDone,
  markRestoreFailed,
} from './restoreState'
export type { RestoreState } from './restoreState'
export { hasLocalData } from '@/lib/db/localDataReadiness'
export { payloadCrypto, generateSaltB64 } from './crypto'
export type { PayloadCrypto } from './crypto'
export { loadEncryptionKey, ensureEncryptionKeyForUser, clearEncryptionKey } from './keyStore'
export { pruneSyncedQueue } from './prune'
export { getSyncMetaValue, setSyncMetaValue } from './syncMeta'
export { getSyncMetrics } from './syncMetrics'
export type { SyncMetrics } from './syncMetrics'
export {
  getCachedIngestionSecret,
  ensureExternalIngestionSecret,
  regenerateExternalIngestionSecret,
} from './ingestionSecret'
