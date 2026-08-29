import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/db/migrate', () => ({
  initializeDatabase: vi.fn().mockResolvedValue(undefined),
}))

describe('startup first-frame barrier', () => {
  beforeEach(() => {
    vi.resetModules()
  })

  it('does not release post-frame work when DB becomes ready first', async () => {
    const coordinator = await import('./startupCoordinator')

    await coordinator.startLocalBootstrap()
    expect(coordinator.getStartupSnapshot().stage).toBe('db_ready')

    let released = false
    const waiting = coordinator.waitForFirstFrame().then(() => { released = true })
    await Promise.resolve()
    expect(released).toBe(false)

    coordinator.markFirstFrame()
    await waiting

    expect(released).toBe(true)
    expect(coordinator.getStartupSnapshot().stage).toBe('first_frame')
  })
})
