import { useCallback, useRef, useState } from 'react'
import { getLocalModelDriver } from '@/lib/ai'
import {
  ExtractionAbortedError,
  ExtractionSchemaError,
  LocalModelError,
  ModelUnavailableError,
} from '@/lib/ai/types'
import { ReceiptExtraction } from '../types/receiptExtraction'
import { resolveErrorMessage } from '@/shared/utils/resolveErrorMessage'
import { t } from '@/i18n'

export type ReceiptExtractionState =
  | { kind: 'idle' }
  | { kind: 'capturing' }
  | { kind: 'extracting' }
  | { kind: 'done'; extraction: ReceiptExtraction; receiptPath: string }
  | { kind: 'needs_model'; manifestId: string }
  | { kind: 'error'; message: string }

export interface UseReceiptExtractionReturn {
  state: ReceiptExtractionState
  cancel: () => void
  run: (imageUri: string) => Promise<void>
  reset: () => void
}

export function useReceiptExtraction(): UseReceiptExtractionReturn {
  const [state, setState] = useState<ReceiptExtractionState>({ kind: 'idle' })
  const abortRef = useRef<AbortController | null>(null)

  const cancel = useCallback(() => {
    abortRef.current?.abort()
    abortRef.current = null
    setState({ kind: 'idle' })
  }, [])

  const reset = useCallback(() => {
    abortRef.current?.abort()
    abortRef.current = null
    setState({ kind: 'idle' })
  }, [])

  const run = useCallback(async (imageUri: string) => {
    const ac = new AbortController()
    abortRef.current = ac
    setState({ kind: 'extracting' })

    try {
      const driver = await getLocalModelDriver()
      const extraction = await driver.extractStructured(
        { imageUri },
        ReceiptExtraction,
        { signal: ac.signal },
      )
      if (ac.signal.aborted) return
      setState({ kind: 'done', extraction, receiptPath: imageUri })
    } catch (e) {
      if (ac.signal.aborted) return
      if (e instanceof ExtractionAbortedError) { setState({ kind: 'idle' }); return }
      if (e instanceof ModelUnavailableError && e.routeToSettings) {
        setState({ kind: 'needs_model', manifestId: e.manifestId })
        return
      }
      const message =
        e instanceof ModelUnavailableError ? t('errors.ai_model_unavailable')
        : e instanceof ExtractionSchemaError ? t('errors.ai_schema_validation')
        : e instanceof LocalModelError
          ? (t(`errors.${e.code}`) !== `errors.${e.code}` ? t(`errors.${e.code}`) : t('errors.generic'))
          : resolveErrorMessage(e)
      setState({ kind: 'error', message })
    } finally {
      abortRef.current = null
    }
  }, [])

  return { state, cancel, run, reset }
}
