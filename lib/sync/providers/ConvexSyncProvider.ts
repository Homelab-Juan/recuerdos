import { convexClient } from '@/lib/convex/client'
import { api } from '@/convex/_generated/api'
import type { SyncProvider, SyncChange, SyncResult } from '../SyncProvider'

export class ConvexSyncProvider implements SyncProvider {
  async push(changes: SyncChange[]): Promise<SyncResult> {
    const result = await convexClient.mutation(api['sync/index'].applyChanges, { changes })
    return {
      pushed: result.accepted.length,
      pulled: 0,
      conflicts: result.rejected.length,
    }
  }

  async pull(since: number): Promise<{ changes: SyncChange[]; timestamp: number }> {
    const records = await convexClient.query(api['sync/index'].getChangesSince, { since })
    const changes: SyncChange[] = records.map((r) => ({
      tableName: r.tableName,
      recordId: r.convexId,
      operation: 'insert' as const,
      payload: r.payload,
      clientId: '',
      clientTimestamp: r.serverTimestamp,
    }))
    const timestamp = records.length > 0
      ? Math.max(...records.map((r) => r.serverTimestamp))
      : Date.now()
    return { changes, timestamp }
  }

  subscribe(_callback: (changes: SyncChange[]) => void): () => void {
    return () => {}
  }

  async authenticate(_token: string): Promise<void> {
    return Promise.resolve()
  }

  isOnline(): boolean {
    return convexClient.connectionState().isWebSocketConnected
  }
}
