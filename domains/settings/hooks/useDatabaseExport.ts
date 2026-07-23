import { useState, useCallback } from 'react'
import { Platform } from 'react-native'
import * as Clipboard from 'expo-clipboard'
import { exportDatabaseToString } from '@/lib/db/exportDatabase'

type ExportStatus = 'idle' | 'exporting' | 'copied' | 'downloaded' | 'error'

export function useDatabaseExport() {
  const [status, setStatus] = useState<ExportStatus>('idle')
  const [error, setError] = useState<string | null>(null)

  const exportDatabase = useCallback(async () => {
    setStatus('exporting')
    setError(null)

    try {
      const dump = await exportDatabaseToString()
      const timestamp = new Date().toISOString().replace(/[:.]/g, '-')
      const fileName = `recuerdos-db-${timestamp}.json`

      if (Platform.OS === 'web') {
        const blob = new Blob([dump], { type: 'application/json' })
        const url = URL.createObjectURL(blob)
        const link = document.createElement('a')
        link.href = url
        link.download = fileName
        document.body.appendChild(link)
        link.click()
        document.body.removeChild(link)
        URL.revokeObjectURL(url)
        setStatus('downloaded')
      } else {
        await Clipboard.setStringAsync(dump)
        setStatus('copied')
      }

      setTimeout(() => {
        setStatus('idle')
      }, 3000)
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error('[useDatabaseExport] failed to export database:', err)
      setError(err instanceof Error ? err.message : String(err))
      setStatus('error')
    }
  }, [])

  const resetStatus = useCallback(() => {
    setStatus('idle')
    setError(null)
  }, [])

  return { status, error, exportDatabase, resetStatus }
}
