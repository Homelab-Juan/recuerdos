import { convexClient } from '@/lib/convex/client'
import { api } from '@/convex/_generated/api'
import type { SyncProvider, SyncChange, SyncResult, PullResult } from '../SyncProvider'

export class ConvexSyncProvider implements SyncProvider {
  async push(changes: SyncChange[]): Promise<SyncResult> {
    const result = await convexClient.mutation(api['sync/index'].applyChanges, { changes })
    return {
      pushed: result.accepted.length,
      pulled: 0,
      conflicts: result.rejected.length,
    }
  }

  async pull(since: number, cursor?: string): Promise<PullResult> {
    // Action (not query) so Convex does not treat this as a reactive
    // subscription re-executing on every write to 23 tables. The actual DB
    // work lives in `internal["sync/index"].getChangesSinceImpl`.
    const result = await convexClient.action(api['sync/index'].getChangesSince, {
      since,
      ...(cursor ? { cursor } : {}),
      batchSize: 200,
    })
    const changes: SyncChange[] = result.results.map((r) => ({
      tableName: r.tableName,
      recordId: r.convexId,
      operation: 'insert' as const,
      payload: r.payload,
      clientId: '',
      clientTimestamp: r.serverTimestamp,
    }))
    const timestamp = changes.length > 0
      ? Math.max(...changes.map((c) => c.clientTimestamp))
      : Date.now()
    return { changes, timestamp, cursor: result.cursor, hasMore: result.hasMore }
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
