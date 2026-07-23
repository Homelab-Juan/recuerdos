export interface SyncChange {
  tableName: string
  recordId: string
  operation: 'insert' | 'update' | 'delete'
  payload: Record<string, unknown> | string
  clientId: string
  clientTimestamp: number
}

export interface SyncResult {
  pushed: number
  pulled: number
  conflicts: number
  accepted: string[]
  rejected: string[]
  /**
   * Maps client-generated recordId (UUID) → Convex-assigned _id for
   * insert operations that succeeded. The SyncEngine uses this to
   * update the local domain table's convexId so future operations
   * (delete, update) send the correct Convex _id.
   */
  insertIdMap?: Record<string, string>
}

export interface RemoteRecord {
  tableName: string
  recordId: string
  convexId: string
  operation: 'insert' | 'update' | 'delete'
  payload: Record<string, unknown>
  serverTimestamp: number
}

export interface PullResult {
  changes: SyncChange[]
  timestamp: number
  cursor: string | null
  hasMore: boolean
}

export interface SyncProvider {
  push(changes: SyncChange[]): Promise<SyncResult>
  pull(since: number, cursor?: string): Promise<PullResult>
  subscribe(callback: () => void): () => void
  authenticate(token: string): Promise<void>
  isOnline(): boolean
}
