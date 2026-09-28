/**
 * The flow end to end, with every edge doubled.
 *
 * What is real: the state machine, the proposal mapping, the payload the
 * repository is asked to write, and the order of the gates. What is doubled: the
 * driver, the image processor, the picker, the three repositories and the auth
 * hook. That split is deliberate — the property worth testing is that the flow
 * refuses to write unless a proposal was shown, and that it says so plainly when
 * no model can read the image, neither of which needs a model file.
 */
import React, { createElement } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// ── Edges ─────────────────────────────────────────────────────────────────────

vi.mock('react-native', () => {
  const host = (tag: string) => {
    const Component = (props: Record<string, unknown>) => createElement(tag, props);
    Component.displayName = tag;
    return Component;
  };
  return {
    Platform: { OS: 'web', select: (o: Record<string, unknown>) => o.web },
    View: host('View'),
    Image: host('Image'),
  };
});

vi.mock('@/lib/auth', () => ({
  useCurrentUserId: () => 'user-1',
}));

const extractStructuredMock = vi.fn();
const isAvailableMock = vi.fn(async () => true);

vi.mock('@/lib/ai', () => ({
  getReceiptImageProcessor: async () => ({
    id: 'test',
    process: async (uri: string) => ({ processedUri: `${uri}#processed`, width: 100, height: 100, sizeBytes: 1 }),
  }),
  getLocalModelDriver: async () => driver(),
}));

function driver() {
  return {
    id: 'llama-rn',
    manifest: {
      id: 'gemma-4-e2b-it',
      displayName: 'Gemma 4 E2B',
      description: '',
      version: '1.0.0',
      files: [],
      driverId: 'llama-rn',
      contextWindowTokens: 4096,
      vision: true,
    },
    isAvailable: isAvailableMock,
    capabilities: () => ({ vision: true, streaming: false, contextWindowTokens: 4096 }),
    extractStructured: extractStructuredMock,
  };
}

const accountListMock = vi.fn(async () => [
  { id: 'acc-1', userId: 'user-1', name: 'Cuenta principal', type: 'checking', currency: 'EUR', initialBalance: 0, currentBalance: 0 },
]);
vi.mock('@/lib/repositories/finance/accountRepository', () => ({
  accountRepository: { list: () => accountListMock() },
}));

const categoryListMock = vi.fn(async () => [
  { id: 'cat-groceries', userId: 'user-1', name: 'Supermercado' },
]);
vi.mock('@/lib/repositories/finance/categoryRepository', () => ({
  categoryRepository: { listAll: () => categoryListMock() },
}));

const storeListMock = vi.fn(async () => [{ id: 'store-1', userId: 'user-1', name: 'Mercadona' }]);
vi.mock('@/lib/repositories/finance/storeRepository', () => ({
  storeRepository: { list: () => storeListMock() },
}));

const createMock = vi.fn(async (_data: unknown) => ({ id: 'tx-9' }));
vi.mock('@/lib/repositories/finance/transactionRepository', () => ({
  transactionRepository: { create: (data: unknown) => createMock(data) },
}));

const pickerMock = vi.fn(async (_options: unknown) => ({
  canceled: false,
  assets: [{ uri: 'file:///raw.jpg' }],
}));
vi.mock('expo-image-picker', () => ({
  requestCameraPermissionsAsync: async () => ({ status: 'granted' }),
  requestMediaLibraryPermissionsAsync: async () => ({ status: 'granted' }),
  launchCameraAsync: (options: unknown) => pickerMock(options),
  launchImageLibraryAsync: (options: unknown) => pickerMock(options),
}));

const { useReceiptCapture, pickReceiptTarget } = await import('./useReceiptCapture');
type UseReceiptCaptureReturn = import('./useReceiptCapture').UseReceiptCaptureReturn;

const EXTRACTION = {
  amount: 24.75,
  currency: 'EUR',
  date: '2026-03-07',
  time: '21:45',
  transactionType: 'expense',
  merchantName: 'Mercadona',
  suggestedCategory: 'Supermercado',
};

/** Mount the hook and hand back the latest return value. */
function mount(options: Parameters<typeof useReceiptCapture>[0] = {}) {
  const seen: { current: UseReceiptCaptureReturn | null } = { current: null };
  function Probe() {
    seen.current = useReceiptCapture(options);
    return null;
  }
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(<Probe />);
  });
  return {
    get flow(): UseReceiptCaptureReturn {
      if (!seen.current) throw new Error('hook not mounted');
      return seen.current;
    },
    unmount: () => act(() => renderer.unmount()),
  };
}

const ready = () => async () => ({
  ok: true as const,
  engine: { kind: 'localModel' as const, id: 'gemma-4-e2b-it', label: 'On-device model', reason: 'Gemma 4 E2B' },
  driver: driver() as never,
  manifest: driver().manifest as never,
});

const noEngine = () => async () => ({
  ok: false as const,
  engine: { kind: 'unavailable' as const, id: 'unavailable', label: 'No engine', reason: 'No vision model is installed.' },
  reason: 'no_local_model' as const,
});

beforeEach(() => {
  extractStructuredMock.mockReset();
  extractStructuredMock.mockResolvedValue(EXTRACTION);
  isAvailableMock.mockClear();
  accountListMock.mockClear();
  accountListMock.mockResolvedValue([
    { id: 'acc-1', userId: 'user-1', name: 'Cuenta principal', type: 'checking', currency: 'EUR', initialBalance: 0, currentBalance: 0 },
  ]);
  createMock.mockClear();
  pickerMock.mockClear();
  pickerMock.mockResolvedValue({ canceled: false, assets: [{ uri: 'file:///raw.jpg' }] });
});

describe('the happy path, with a vision model installed', () => {
  it('captures, extracts and proposes without writing anything', async () => {
    const view = mount({ resolveEngine: ready(), commitDeps: { create: createMock } });
    await act(async () => {
      await view.flow.attach('library');
    });

    const state = view.flow.state;
    expect(state.kind).toBe('proposal');
    if (state.kind !== 'proposal') return;
    expect(state.proposal.amount).toBe(24.75);
    expect(state.proposal.dayKey).toBe('2026-03-07');
    expect(state.proposal.categoryId).toBe('cat-groceries');
    // The engine that read the photo is attributed to the turn, not the rules.
    expect(state.engine.kind).toBe('localModel');
    expect(state.engine.reason).toBe('Gemma 4 E2B');
    // A proposal is not a write.
    expect(createMock).not.toHaveBeenCalled();
    view.unmount();
  });

  it('gives the model the reader own categories and stores as context', async () => {
    const view = mount({ resolveEngine: ready(), commitDeps: { create: createMock } });
    await act(async () => {
      await view.flow.attach('library');
    });

    const input = extractStructuredMock.mock.calls[0]?.[0] as { imageUri: string; text?: string };
    expect(input.imageUri).toContain('processed');
    expect(input.text).toContain('Supermercado');
    expect(input.text).toContain('Mercadona');
    view.unmount();
  });

  it('writes once, and only on confirm', async () => {
    const view = mount({ resolveEngine: ready(), commitDeps: { create: createMock } });
    await act(async () => {
      await view.flow.attach('library');
    });
    expect(createMock).not.toHaveBeenCalled();

    await act(async () => {
      await view.flow.confirm();
    });

    expect(createMock).toHaveBeenCalledTimes(1);
    expect(createMock.mock.calls[0]?.[0]).toMatchObject({
      userId: 'user-1',
      accountId: 'acc-1',
      amount: 24.75,
      dayKey: '2026-03-07',
      kind: 'expense',
      receiptPath: expect.stringContaining('processed'),
    });
    expect(view.flow.state.kind).toBe('saved');
    if (view.flow.state.kind !== 'saved') return;
    // The conversation can point at what was written.
    expect(view.flow.state.saved.id).toBe('tx-9');
    expect(view.flow.state.saved.route).toBe('/finance');
    view.unmount();
  });

  it('names the account the receipt will land in', async () => {
    const view = mount({ resolveEngine: ready(), commitDeps: { create: createMock } });
    await act(async () => {
      await view.flow.attach('library');
    });
    expect(view.flow.accountName).toBe('Cuenta principal');
    view.unmount();
  });
});

describe('a cancelled attachment is not a failure', () => {
  it('returns the tray to rest and reads nothing', async () => {
    pickerMock.mockResolvedValueOnce({ canceled: true, assets: [] } as never);
    const view = mount({ resolveEngine: ready(), commitDeps: { create: createMock } });

    await act(async () => {
      await view.flow.attach('library');
    });

    expect(view.flow.state).toEqual({ kind: 'idle' });
    expect(extractStructuredMock).not.toHaveBeenCalled();
    expect(createMock).not.toHaveBeenCalled();
    view.unmount();
  });
});

describe('no vision model available', () => {
  it('says so before anything is read, and offers the manual path', async () => {
    const view = mount({ resolveEngine: noEngine(), commitDeps: { create: createMock } });
    await act(async () => {
      await Promise.resolve();
    });

    expect(view.flow.availability.kind).toBe('unavailable');
    expect(view.flow.availability.kind === 'unavailable' && view.flow.availability.reasonKey).toBe(
      'ai.receipt_no_vision_model',
    );
    view.unmount();
  });

  it('never claims to have read an image, and never writes', async () => {
    const view = mount({ resolveEngine: noEngine(), commitDeps: { create: createMock } });
    await act(async () => {
      await view.flow.attach('library');
    });

    // The photo is captured, then refused — not silently treated as read.
    expect(view.flow.state.kind).toBe('needs_model');
    expect(extractStructuredMock).not.toHaveBeenCalled();
    expect(createMock).not.toHaveBeenCalled();
    view.unmount();
  });

  it('is not offered as a confirmable proposal', async () => {
    const view = mount({ resolveEngine: noEngine(), commitDeps: { create: createMock } });
    await act(async () => {
      await view.flow.attach('library');
    });
    await act(async () => {
      await view.flow.confirm();
    });
    expect(createMock).not.toHaveBeenCalled();
    view.unmount();
  });
});

describe('a driver that fails', () => {
  it('reports the failure and leaves the composer usable', async () => {
    const { ModelUnavailableError } = await import('@/lib/ai/types');
    extractStructuredMock.mockRejectedValueOnce(
      new ModelUnavailableError('gemma-4-e2b-it', ['model.gguf'], true),
    );
    const view = mount({ resolveEngine: ready(), commitDeps: { create: createMock } });

    await act(async () => {
      await view.flow.attach('library');
    });

    expect(view.flow.state.kind).toBe('needs_model');
    expect(createMock).not.toHaveBeenCalled();
    expect(view.flow.busy).toBe(false);
    view.unmount();
  });

  it('surfaces an unrecognised error as a message, never as a write', async () => {
    extractStructuredMock.mockRejectedValueOnce(new Error('boom'));
    const view = mount({ resolveEngine: ready(), commitDeps: { create: createMock } });

    await act(async () => {
      await view.flow.attach('library');
    });

    expect(view.flow.state.kind).toBe('error');
    expect(createMock).not.toHaveBeenCalled();
    view.unmount();
  });
});

describe('cancel', () => {
  it('discards a proposal without writing, and the composer is reusable', async () => {
    const view = mount({ resolveEngine: ready(), commitDeps: { create: createMock } });
    await act(async () => {
      await view.flow.attach('library');
    });
    act(() => view.flow.cancel());

    expect(view.flow.state).toEqual({ kind: 'idle' });
    expect(createMock).not.toHaveBeenCalled();

    // A second attachment works, so a cancel is not a dead end.
    await act(async () => {
      await view.flow.attach('library');
    });
    expect(view.flow.state.kind).toBe('proposal');
    view.unmount();
  });
});

describe('an edit that does not parse', () => {
  it('refuses the write and says why', async () => {
    const view = mount({ resolveEngine: ready(), commitDeps: { create: createMock } });
    await act(async () => {
      await view.flow.attach('library');
    });
    act(() => view.flow.beginEdit());

    await act(async () => {
      await view.flow.confirm({ amountText: 'abc', nameText: '' });
    });

    expect(createMock).not.toHaveBeenCalled();
    expect(view.flow.state.kind).toBe('error');
    if (view.flow.state.kind !== 'error') return;
    expect(view.flow.state.retry).toBe('save');
    view.unmount();
  });

  it('writes the corrected amount when the edit is valid', async () => {
    const view = mount({ resolveEngine: ready(), commitDeps: { create: createMock } });
    await act(async () => {
      await view.flow.attach('library');
    });
    act(() => view.flow.beginEdit());

    await act(async () => {
      await view.flow.confirm({ amountText: '31,40', nameText: 'Mercadona Centro' });
    });

    expect(createMock.mock.calls[0]?.[0]).toMatchObject({
      amount: 31.4,
      name: 'Mercadona Centro',
    });
    view.unmount();
  });
});

describe('no account to write into', () => {
  it('refuses the write rather than guessing an account', async () => {
    accountListMock.mockResolvedValue([]);
    const view = mount({ resolveEngine: ready(), commitDeps: { create: createMock } });
    await act(async () => {
      await Promise.resolve();
    });
    await act(async () => {
      await view.flow.attach('library');
    });
    await act(async () => {
      await view.flow.confirm();
    });

    expect(createMock).not.toHaveBeenCalled();
    expect(view.flow.state.kind).toBe('error');
    if (view.flow.state.kind !== 'error') return;
    // No retry: there is nothing to retry until an account exists.
    expect(view.flow.state.retry).toBeNull();
    view.unmount();
  });
});

describe('pickReceiptTarget', () => {
  const account = (id: string, userId: string, type: string) =>
    ({ id, userId, name: id, type, currency: 'EUR', initialBalance: 0, currentBalance: 0 }) as never;

  it('prefers an account the reader owns, checking before savings', () => {
    const target = pickReceiptTarget(
      [account('shared', 'other', 'checking'), account('savings', 'me', 'savings'), account('mine', 'me', 'checking')],
      'me',
    );
    expect(target).toEqual({ id: 'mine', userId: 'me' });
  });

  it('falls back to a shared account, owned by its owner', () => {
    const target = pickReceiptTarget([account('shared', 'other', 'checking')], 'me');
    expect(target).toEqual({ id: 'shared', userId: 'other' });
  });

  it('is null with no accounts at all', () => {
    expect(pickReceiptTarget([], 'me')).toBeNull();
  });
});
