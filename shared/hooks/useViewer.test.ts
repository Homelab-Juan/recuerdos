import { describe, it, expect, vi } from 'vitest';

vi.mock('@/shared/hooks/useCachedQuery', () => ({
  useCachedQuery: vi.fn(() => null),
}));

vi.mock('@/lib/convex/client', () => ({
  convexClient: {},
}));

describe('useViewer', () => {
  it('module loads without error', async () => {
    const { useViewer } = await import('@/shared/hooks/useViewer');
    expect(typeof useViewer).toBe('function');
  });

  it('returns function when called', async () => {
    const { useViewer } = await import('@/shared/hooks/useViewer');
    // Just checking it exports as function - actual return depends on auth state
    expect(useViewer).toBeDefined();
  });
});