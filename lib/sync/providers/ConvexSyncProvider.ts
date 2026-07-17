import { convexClient } from '@/lib/convex/client'
import { api } from '@/convex/_generated/api'
import type { SyncProvider, SyncChange, SyncResult, PullResult } from '../SyncProvider'
import { payloadCrypto } from '../crypto'
import { loadEncryptionKey } from '../keyStore'

/**
 * Returns true when `s` looks like an AES-256-GCM envelope
 * (`iv.ct.tag`), as produced by `payloadCrypto.encrypt`. Heuristic only.
 */
function isEnvelope(s: string): boolean {
  if (typeof s !== 'string') return false
  const parts = s.split('.')
  if (parts.length !== 3) return false
  // All three parts must decode as base64. Quick check: the chars are
  // in the base64 alphabet (including padding).
  return parts.every((p) => /^[A-Za-z0-9+/=]+$/.test(p))
}

export class ConvexSyncProvider implements SyncProvider {
  async push(changes: SyncChange[]): Promise<SyncResult> {
    // `changes[*].payload` is already a string:
    //   - Phase 3+ rows are ciphertext envelopes produced by enqueueWrite
    //     (lib/sync/queue.ts).
    //   - Legacy pre-Phase-3 rows are plaintext JSON.
    // We pass changes through unchanged so the wire format and the
    // cloud replica are both opaque ciphertext for any row encrypted
    // post-Phase-3. No re-encryption happens here; encryption lives at
    // the write boundary.
    const result = await convexClient.mutation(
      api['sync/index'].applyChanges,
      { changes },
    )

    return {
      pushed: result.accepted.length,
      pulled: 0,
      conflicts: result.rejected.length,
      accepted: result.accepted,
      rejected: result.rejected,
    }
  }

  async pull(since: number, cursor?: string): Promise<PullResult> {
    const result = await convexClient.action(api['sync/index'].getChangesSince, {
      since,
      cursor: cursor ?? null,
      batchSize: 200,
    })

    const keyB64 = await loadEncryptionKey()

    const changes: SyncChange[] = []
    let skippedCiphertextCount = 0
    let minSkippedTimestamp = Infinity
    for (const r of result.results) {
      let payload: Record<string, unknown>
      const raw = r.payload

      if (typeof raw === 'string' && isEnvelope(raw)) {
        if (!keyB64) {
          skippedCiphertextCount++
          if (r.serverTimestamp < minSkippedTimestamp) {
            minSkippedTimestamp = r.serverTimestamp
          }
          console.warn(
            '[sync] pull: ciphertext row received but no key loaded; skipping',
            { tableName: r.tableName, recordId: r.convexId },
          )
          continue
        }
        try {
          const plaintext = await payloadCrypto.decrypt(keyB64, raw)
          payload = JSON.parse(plaintext)
        } catch (err) {
          skippedCiphertextCount++
          if (r.serverTimestamp < minSkippedTimestamp) {
            minSkippedTimestamp = r.serverTimestamp
          }
          console.warn(
            '[sync] pull: decrypt failed; skipping row',
            { tableName: r.tableName, recordId: r.convexId, err: String(err) },
          )
          continue
        }
      } else if (typeof raw === 'object' && raw !== null) {
        // Legacy plaintext payload from pre-Phase-3 cloud data.
        payload = raw as Record<string, unknown>
      } else {
        console.warn(
          '[sync] pull: unexpected payload shape; skipping',
          { tableName: r.tableName, recordId: r.convexId },
        )
        continue
      }

      changes.push({
        tableName: r.tableName,
        recordId: r.convexId,
        operation: 'insert' as const,
        payload,
        clientId: '',
        clientTimestamp: r.serverTimestamp,
      })
    }

    // Timestamp determines where the next pull starts (lastPulledAt).
    // If any ciphertext rows were skipped, we must NOT advance past the
    // earliest skipped row, even if other rows in the page applied
    // successfully. Re-fetching already-applied rows is safe (upserts
    // are idempotent). If no rows were applied and none were skipped,
    // there's nothing new — use Date.now() as a no-op advancement.
    let timestamp: number
    if (skippedCiphertextCount > 0) {
      timestamp = minSkippedTimestamp - 1
    } else if (changes.length > 0) {
      timestamp = Math.max(...changes.map((c) => c.clientTimestamp))
    } else {
      timestamp = Date.now()
    }
    return { changes, timestamp, cursor: result.cursor, hasMore: result.hasMore }
  }

  subscribe(callback: () => void): () => void {
    // Subscribe to the watermark document. It only reads `sync_watermarks`
    // and `share_grants`, so it re-fires cheaply when the caller's own
    // watermark changes or when a sharer's watermark changes — without
    // subscribing to all 23+ domain tables.
    const watcher = convexClient.watchQuery(api['sync/watermark'].watch, {})
    let lastSnapshot = ''

    function buildSnapshot(result: { ts: number; ownerTs: Record<string, number> } | null): string {
      if (!result) return ''
      const ownerEntries = Object.entries(result.ownerTs).sort(([a], [b]) => a.localeCompare(b))
      return JSON.stringify({ ts: result.ts, ownerTs: ownerEntries })
    }

    const unsubscribe = watcher.onUpdate(() => {
      const result = watcher.localQueryResult()
      const snapshot = buildSnapshot(result)
      const changed = snapshot !== lastSnapshot
      if (changed && convexClient.connectionState().isWebSocketConnected) {
        lastSnapshot = snapshot
        callback()
      }
    })
    return unsubscribe
  }

  async authenticate(_token: string): Promise<void> {
    return Promise.resolve()
  }

  isOnline(): boolean {
    return convexClient.connectionState().isWebSocketConnected
  }
}
