import { useState, useCallback } from 'react'
import { Platform } from 'react-native'
import * as Clipboard from 'expo-clipboard'
import * as Sharing from 'expo-sharing'
import { File, Paths } from 'expo-file-system'
import { exportSyncLogsToNdjson } from '@/lib/sync/exportLogs'
import { readClientId } from '@/lib/sync/logger'

type ExportStatus = 'idle' | 'exporting' | 'shared' | 'copied' | 'downloaded' | 'error'

export interface SyncLogsExportOptions {
  sinceHours?: number
  errorsOnly?: boolean
  cycleId?: string
}

const CLIPBOARD_MAX_LINES = 500
const HOUR_MS = 3600_000

export function useSyncLogsExport() {
  const [status, setStatus] = useState<ExportStatus>('idle')
  const [error, setError] = useState<string | null>(null)

  const exportLogs = useCallback(async (opts?: SyncLogsExportOptions) => {
    setStatus('exporting')
    setError(null)

    try {
      const ndjson = await exportSyncLogsToNdjson({
        since: opts?.sinceHours ? Date.now() - opts.sinceHours * HOUR_MS : undefined,
        errorsOnly: opts?.errorsOnly,
        cycleId: opts?.cycleId,
      })
      const clientId = await readClientId()
      const timestamp = new Date().toISOString().replace(/[:.]/g, '-')
      const fileName = `sync-logs-${clientId.slice(0, 8)}-${timestamp}.ndjson`

      if (Platform.OS === 'web') {
        const blob = new Blob([ndjson], { type: 'application/x-ndjson' })
        const url = URL.createObjectURL(blob)
        const link = document.createElement('a')
        link.href = url
        link.download = fileName
        document.body.appendChild(link)
        link.click()
        document.body.removeChild(link)
        URL.revokeObjectURL(url)
        setStatus('downloaded')
      } else if (await Sharing.isAvailableAsync()) {
        const file = new File(Paths.cache, fileName)
        file.write(ndjson)
        await Sharing.shareAsync(file.uri, { mimeType: 'application/x-ndjson', dialogTitle: fileName })
        setStatus('shared')
      } else {
        const lineCount = ndjson.split('\n').length
        if (lineCount > CLIPBOARD_MAX_LINES) {
          throw new Error(`Export too large for clipboard (${lineCount} lines)`)
        }
        await Clipboard.setStringAsync(ndjson)
        setStatus('copied')
      }

      setTimeout(() => {
        setStatus('idle')
      }, 3000)
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error('[useSyncLogsExport] failed to export sync logs:', err)
      setError(err instanceof Error ? err.message : String(err))
      setStatus('error')
    }
  }, [])

  const resetStatus = useCallback(() => {
    setStatus('idle')
    setError(null)
  }, [])

  return { status, error, exportLogs, resetStatus }
}