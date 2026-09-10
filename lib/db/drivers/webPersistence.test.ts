import { describe, expect, it, vi } from 'vitest'
import { openWebDb } from './webPersistence'

interface FakeDb {
  id: string
}

function createDeps(overrides: Partial<Parameters<typeof openWebDb<FakeDb>>[0]> = {}) {
  const persistent: FakeDb = { id: 'persistent' }
  const fresh: FakeDb = { id: 'fresh' }
  const memory: FakeDb = { id: 'memory' }

  const deps = {
    hasOpfs: vi.fn(() => true),
    openPersistent: vi.fn().mockResolvedValueOnce(persistent).mockResolvedValueOnce(fresh),
    openMemory: vi.fn().mockResolvedValue(memory),
    close: vi.fn().mockResolvedValue(undefined),
    deletePersistent: vi.fn().mockResolvedValue(undefined),
    isIntegrityOk: vi.fn().mockResolvedValue(true),
    warn: vi.fn(),
    ...overrides,
  }

  return { deps, persistent, fresh, memory }
}

describe('openWebDb', () => {
  it('uses the persistent database when it is healthy', async () => {
    const { deps, persistent } = createDeps()

    const result = await openWebDb(deps)

    expect(result).toEqual({ db: persistent, mode: 'opfs' })
    expect(deps.openMemory).not.toHaveBeenCalled()
    expect(deps.deletePersistent).not.toHaveBeenCalled()
    expect(deps.close).not.toHaveBeenCalled()
  })

  it('recreates the persistent database when the integrity check fails', async () => {
    const { deps, fresh } = createDeps({
      isIntegrityOk: vi.fn().mockResolvedValue(false),
    })

    const result = await openWebDb(deps)

    expect(result).toEqual({ db: fresh, mode: 'opfs' })
    expect(deps.close).toHaveBeenCalledTimes(1)
    expect(deps.deletePersistent).toHaveBeenCalledTimes(1)
    expect(deps.openPersistent).toHaveBeenCalledTimes(2)
    expect(deps.openMemory).not.toHaveBeenCalled()
  })

  it('treats a throwing integrity check as an unhealthy database', async () => {
    const { deps, fresh } = createDeps({
      isIntegrityOk: vi.fn().mockRejectedValue(new Error('database disk image is malformed')),
    })

    const result = await openWebDb(deps)

    expect(result).toEqual({ db: fresh, mode: 'opfs' })
    expect(deps.deletePersistent).toHaveBeenCalledTimes(1)
  })

  it('falls back to memory when the persistent open fails', async () => {
    const { deps, memory } = createDeps({
      openPersistent: vi.fn().mockRejectedValue(new Error('NoModificationAllowedError')),
    })

    const result = await openWebDb(deps)

    expect(result).toEqual({ db: memory, mode: 'memory' })
    expect(deps.deletePersistent).not.toHaveBeenCalled()
    expect(deps.warn).toHaveBeenCalled()
  })

  it('falls back to memory when OPFS is unavailable', async () => {
    const { deps, memory } = createDeps({
      hasOpfs: vi.fn(() => false),
    })

    const result = await openWebDb(deps)

    expect(result).toEqual({ db: memory, mode: 'memory' })
    expect(deps.openPersistent).not.toHaveBeenCalled()
  })

  it('falls back to memory when recreating the persistent database also fails', async () => {
    const { deps, memory } = createDeps({
      isIntegrityOk: vi.fn().mockResolvedValue(false),
      openPersistent: vi
        .fn()
        .mockResolvedValueOnce({ id: 'persistent' })
        .mockRejectedValueOnce(new Error('cannot create file')),
    })

    const result = await openWebDb(deps)

    expect(result).toEqual({ db: memory, mode: 'memory' })
  })

  it('still falls back to memory when closing the unhealthy database fails', async () => {
    const { deps, fresh } = createDeps({
      isIntegrityOk: vi.fn().mockResolvedValue(false),
      close: vi.fn().mockRejectedValue(new Error('already closed')),
    })

    const result = await openWebDb(deps)

    expect(result).toEqual({ db: fresh, mode: 'opfs' })
    expect(deps.deletePersistent).toHaveBeenCalledTimes(1)
  })
})
