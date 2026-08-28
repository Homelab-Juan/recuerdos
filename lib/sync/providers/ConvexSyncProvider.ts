import { convexClient } from '@/lib/convex/client'
import { api } from '@/convex/_generated/api'
import type { SyncProvider, SyncChange, SyncResult, PullResult } from '../SyncProvider'
import { payloadCrypto } from '../crypto'
import { loadEncryptionKey } from '../keyStore'
import { logSyncEvent } from '../logger'
import { measurePerformance } from '@/lib/performance/diagnostics'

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

// Truncate ids to a short prefix so logs stay compact and never leak full ids.
function shortId(id: string): string {
  return id.length <= 8 ? id : id.slice(0, 8)
}

// Cap for per-record logging series: at most 50 individual rows, then one aggregate.
const PER_RECORD_LOG_CAP = 50

export class ConvexSyncProvider implements SyncProvider {
  async push(changes: SyncChange[]): Promise<SyncResult> {
    // The DB stores payload as a JSON string (or encrypted ciphertext envelope).
    // The Convex mutation expects an object, so we must parse/decrypt each
    // payload before sending. This mirrors the decryption in pull().
    const keyB64 = await loadEncryptionKey()

    const parsedChanges = await Promise.all(changes.map(async (change) => {
      const raw = change.payload

      if (typeof raw === 'string') {
        if (isEnvelope(raw)) {
          if (!keyB64) {
            logSyncEvent({
              level: 'warn',
              event: 'ciphertext_no_key',
              tableName: change.tableName,
              recordId: shortId(change.recordId),
              data: { phase: 'push' },
            })
            return { ...change, payload: {} }
          }
          try {
            const plaintext = await payloadCrypto.decrypt(keyB64, raw)
            return { ...change, payload: JSON.parse(plaintext) }
          } catch (err) {
            logSyncEvent({
              level: 'warn',
              event: 'payload_decrypt_failed',
              tableName: change.tableName,
              recordId: shortId(change.recordId),
              data: { phase: 'push', err: String(err) },
            })
            return { ...change, payload: {} }
          }
        }
        // Plaintext JSON string — parse it
        try {
          return { ...change, payload: JSON.parse(raw) }
        } catch {
          logSyncEvent({
            level: 'warn',
            event: 'payload_shape_unexpected',
            tableName: change.tableName,
            recordId: shortId(change.recordId),
            data: { phase: 'push' },
          })
          return change
        }
      }

      // Already an object — pass through
      return change
    }))

    const result = await measurePerformance('sync.push.remote', () => convexClient.mutation(
      api['sync/index'].applyChanges,
      { changes: parsedChanges },
    ), { rows: changes.length })

    return {
      pushed: result.accepted.length,
      pulled: 0,
      conflicts: result.rejected.length,
      accepted: result.accepted,
      rejected: result.rejected,
      insertIdMap: result.insertIdMap,
    }
  }

  async pull(since: number, cursor?: string): Promise<PullResult> {
    const result = await measurePerformance('sync.pull.remote', () => convexClient.action(api['sync/index'].getChangesSince, {
      since,
      cursor: cursor ?? null,
      batchSize: 200,
    }), { since, batchSize: 200 })

    const keyB64 = await loadEncryptionKey()

    const changes: SyncChange[] = []
    let skippedCiphertextCount = 0
    let minSkippedTimestamp = Infinity
    let ciphertextNoKeyLogCount = 0
    let decryptFailedLogCount = 0
    for (const r of result.results) {
      let payload: Record<string, unknown>
      const raw = r.payload

      if (typeof raw === 'string' && isEnvelope(raw)) {
        if (!keyB64) {
          skippedCiphertextCount++
          if (r.serverTimestamp < minSkippedTimestamp) {
            minSkippedTimestamp = r.serverTimestamp
          }
          ciphertextNoKeyLogCount++
          if (ciphertextNoKeyLogCount <= PER_RECORD_LOG_CAP) {
            logSyncEvent({
              level: 'warn',
              event: 'ciphertext_no_key',
              tableName: r.tableName,
              recordId: shortId(r.convexId),
              data: { phase: 'pull' },
            })
          }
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
          decryptFailedLogCount++
          if (decryptFailedLogCount <= PER_RECORD_LOG_CAP) {
            logSyncEvent({
              level: 'warn',
              event: 'payload_decrypt_failed',
              tableName: r.tableName,
              recordId: shortId(r.convexId),
              data: { phase: 'pull', err: String(err) },
            })
          }
          continue
        }
      } else if (typeof raw === 'object' && raw !== null) {
        // Legacy plaintext payload from pre-Phase-3 cloud data.
        payload = raw as Record<string, unknown>
      } else {
        logSyncEvent({
          level: 'warn',
          event: 'payload_shape_unexpected',
          tableName: r.tableName,
          recordId: shortId(r.convexId),
          data: { phase: 'pull' },
        })
        continue
      }

      changes.push({
        tableName: r.tableName,
        recordId: r.convexId,
        operation: r.operation ?? 'insert',
        payload,
        clientId: '',
        clientTimestamp: r.serverTimestamp,
      })
    }

    if (ciphertextNoKeyLogCount > PER_RECORD_LOG_CAP) {
      logSyncEvent({
        level: 'warn',
        event: 'ciphertext_no_key_aggregate',
        data: { count: ciphertextNoKeyLogCount },
      })
    }
    if (decryptFailedLogCount > PER_RECORD_LOG_CAP) {
      logSyncEvent({
        level: 'warn',
        event: 'payload_decrypt_failed_aggregate',
        data: { count: decryptFailedLogCount },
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
      logSyncEvent({
        level: 'debug',
        event: 'watermark_received',
        data: {
          changed,
          wsConnected: convexClient.connectionState().isWebSocketConnected,
        },
      })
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
