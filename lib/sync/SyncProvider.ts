export interface SyncChange {
  tableName: string
  recordId: string
  operation: 'insert' | 'update' | 'delete'
  payload: Record<string, unknown>
  clientId: string
  clientTimestamp: number
}

export interface SyncResult {
  pushed: number
  pulled: number
  conflicts: number
}

export interface RemoteRecord {
  tableName: string
  recordId: string
  convexId: string
  payload: Record<string, unknown>
  serverTimestamp: number
}

export interface SyncProvider {
  push(changes: SyncChange[]): Promise<SyncResult>
  pull(since: number): Promise<{ changes: SyncChange[]; timestamp: number }>
  subscribe(callback: (changes: SyncChange[]) => void): () => void
  authenticate(token: string): Promise<void>
  isOnline(): boolean
}
