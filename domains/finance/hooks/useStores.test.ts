import fs from 'fs'
import path from 'path'
import { describe, expect, it } from 'vitest'

const HOOK_PATH = path.resolve(__dirname, 'useStores.ts')

describe('useStores query runtime migration', () => {
  it('uses the user-scoped runtime key and anonymous fallback', () => {
    const source = fs.readFileSync(HOOK_PATH, 'utf8')

    expect(source).toContain('user:${userId}:finance.stores:v1')
    expect(source).toContain("'finance.stores:anonymous:v1'")
  })

  it('preserves the repository loader and exact invalidation scopes', () => {
    const source = fs.readFileSync(HOOK_PATH, 'utf8')

    expect(source).toContain('storeRepository.list(userId)')
    expect(source).toContain("scopes: ['finance_stores', 'share_grants']")
    expect(source).toContain('queryRuntime.invalidate({ key: runtimeKey })')
    expect(source).toContain('useSwipeableTab([\'finance_stores\'])')
  })

  it('preserves the stores and loading result shape', () => {
    const source = fs.readFileSync(HOOK_PATH, 'utf8')

    expect(source).toContain('stores: snapshot?.data ?? []')
    expect(source).toContain('isLoading: snapshot?.data === undefined')
  })
})
