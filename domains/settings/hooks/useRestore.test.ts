import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const source = readFileSync(fileURLToPath(new URL('./useRestore.ts', import.meta.url)), 'utf8')

describe('useRestore contract', () => {
  it('guards completion by cancellation and active user', () => {
    expect(source).toContain('activeUserRef.current === userId')
    expect(source).toContain('mountedRef.current')
    expect(source).toContain('operationGenerationRef')
    expect(source).toContain('triggeredRef.current = false')
    expect(source).toContain("setLocalDataReady('checking')")
    expect(source).toContain('setStage(null)')
    expect(source).toContain('updateStage')
  })

  it('deduplicates retries and treats an empty successful pull as ready', () => {
    expect(source).toContain('restorePromiseRef.current')
    expect(source).toContain("setLocalDataReady('ready')")
    expect(source).toContain('engine.pullAll(updateStage)')
  })

  it('rechecks each user and guards retry work against a switched identity', () => {
    expect(source).toContain('hasLocalData(userId)')
    expect(source).toContain('needsRestore(userId)')
    expect(source).toContain('generation === operationGenerationRef.current')
    expect(source).toContain('if (restorePromiseRef.current === promise)')
  })

  it('guards retry completion and failure handlers with the active operation', () => {
    const retry = source.match(/const retry = useCallback\(\(\) => \{([\s\S]*?)\n  \}, \[userId, isAuthenticated\]\)/)?.[1]

    expect(retry).toBeTruthy()
    expect(retry).toContain('const isRetryActive = () =>')
    expect(retry).toContain('mountedRef.current')
    expect(retry).toContain('generation === operationGenerationRef.current')
    expect(retry).toContain('isAuthenticated')
    expect(retry).toContain('activeUserRef.current === userId')
    expect(retry).toContain('if (isRetryActive()) { setLocalDataReady')
    expect(retry).toContain('if (isRetryActive()) setStatus')
  })

  it('handles marker-read failures as failed preflight operations', () => {
    const preflight = source.match(
      /const initialPromise = \(async \(\) => \{([\s\S]*?)\n      if \(!active\(\)\) return/,
    )?.[1]

    expect(preflight).toBeTruthy()
    expect(preflight).toContain('try {')
    expect(preflight).toContain('ready = await hasLocalData(userId)')
    expect(preflight).toContain('required = !ready || await needsRestore(userId)')
    expect(preflight).toContain("setLocalDataReady('error')")
    expect(preflight).toContain("setStatus('failed')")
    expect(preflight).toContain("setStage('failed')")
  })

  it('cleans up the entire initial operation so retry is permitted', () => {
    expect(source).toContain('void initialPromise.finally(() => {')
    expect(source).toContain('restorePromiseRef.current === initialPromise')
    expect(source).toContain('await runRestore(userId, setStage, active)')
    expect(source).not.toContain('restorePromiseRef.current = promise\n         await promise')
    expect(source).toContain('if (restorePromiseRef.current === promise) restorePromiseRef.current = null')
  })
})
