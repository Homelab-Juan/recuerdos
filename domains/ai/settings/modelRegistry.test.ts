import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { InferenceProvider } from '@/lib/ai/v2/providers';
import type { CloudEndpointConfig } from '@/lib/ai/v2/providers/cloud';

/**
 * The engine registry — the API a settings screen is built against.
 *
 * The store and the provider seam are doubled, because what is under test is the
 * *selection* logic: what is offered, what a selection resolves to, and what a
 * turn gets told when the thing the user picked could not run.
 */
const state = vi.hoisted(() => ({
  store: {} as Record<string, unknown>,
  endpoints: [] as CloudEndpointConfig[],
  provider: null as { id: string; label: string; available: boolean } | null,
}));

vi.mock('@/lib/kvStore', () => ({
  getItem: vi.fn((key: string) => state.store[key]),
  setItem: vi.fn((key: string, value: unknown) => {
    state.store[key] = value;
    return true;
  }),
  getStringItem: vi.fn(() => undefined),
  setStringItem: vi.fn(() => true),
  removeItem: vi.fn(() => true),
}));

vi.mock('@/lib/ai/v2/providers/endpointStore', () => ({
  listEndpoints: vi.fn(() =>
    state.endpoints.map(({ apiKey, ...rest }) => ({
      ...rest,
      hasApiKey: !!apiKey,
      isDefault: false,
    })),
  ),
  getEndpoint: vi.fn((id: string) => state.endpoints.find((endpoint) => endpoint.id === id) ?? null),
}));

vi.mock('@/lib/ai/v2/providers', () => ({
  getInferenceProvider: vi.fn(async (): Promise<InferenceProvider> => {
    const probe = state.provider;
    return {
      id: probe?.id ?? 'rules',
      label: probe?.label ?? 'On-device rules',
      available: probe?.available ?? false,
      async generateQuery() {
        return { sql: '' };
      },
    };
  }),
}));

const { createCloudProvider } = vi.hoisted(() => ({ createCloudProvider: vi.fn() }));
vi.mock('@/lib/ai/v2/providers/cloud', () => ({ createCloudProvider }));

const {
  AUTO_ENGINE_ID,
  LOCAL_MODEL_ENGINE_ID,
  RULES_ENGINE_ID,
  describeEngineKind,
  getActiveEngine,
  getSelectedEngineId,
  listEngines,
  resetActiveEngine,
  resolveQueryProvider,
  setActiveEngine,
  rulesEngineDescriptor,
  unavailableEngine,
} = await import('./modelRegistry');

const { t } = await import('@/i18n');

const localModel = (available: boolean) => {
  state.provider = { id: 'llama-rn', label: 'Qwen2.5 3B', available };
};

beforeEach(() => {
  state.store = {};
  state.endpoints = [];
  state.provider = null;
  createCloudProvider.mockReset();
  createCloudProvider.mockReturnValue({ id: 'cloud:home', label: 'Home', available: true, endpoint: {} });
});

describe('listEngines', () => {
  it('offers automatic, the two local engines, and nothing remote by default', async () => {
    const engines = await listEngines();
    expect(engines.map((engine) => engine.id)).toEqual([AUTO_ENGINE_ID, RULES_ENGINE_ID, LOCAL_MODEL_ENGINE_ID]);
    expect(engines.every((engine) => engine.scope !== 'remote')).toBe(true);
  });

  it('adds one row per configured endpoint, with its model as the detail', async () => {
    state.endpoints = [
      { id: 'home', label: 'Home', format: 'openai', baseUrl: 'http://nas:8080', model: 'qwen3', apiKey: 'secret' },
    ];
    const cloud = (await listEngines()).find((engine) => engine.kind === 'cloud');
    expect(cloud).toMatchObject({ id: 'cloud:home', scope: 'remote', available: true, detail: 'qwen3' });
    // The key never reaches a descriptor a settings row would render.
    expect(JSON.stringify(cloud)).not.toContain('secret');
  });

  it('shows the local model as selectable with a reason when none is installed', async () => {
    const model = (await listEngines()).find((engine) => engine.id === LOCAL_MODEL_ENGINE_ID)!;
    expect(model.available).toBe(false);
    expect(model.reasonKey).toBe('ai.engine_no_local_model');
    expect(model.reason).toBe(t('ai.engine_no_local_model'));
  });

  it('shows the local model with its display name when it is installed', async () => {
    localModel(true);
    const model = (await listEngines()).find((engine) => engine.id === LOCAL_MODEL_ENGINE_ID)!;
    expect(model.available).toBe(true);
    expect(model.detail).toBe('Qwen2.5 3B');
  });
});

describe('selection', () => {
  it('defaults to automatic and round-trips a valid choice', async () => {
    expect(getSelectedEngineId()).toBe(AUTO_ENGINE_ID);

    expect(setActiveEngine(RULES_ENGINE_ID)).toBe(true);
    expect(getSelectedEngineId()).toBe(RULES_ENGINE_ID);

    expect(setActiveEngine(LOCAL_MODEL_ENGINE_ID)).toBe(true);
    expect(getSelectedEngineId()).toBe(LOCAL_MODEL_ENGINE_ID);

    expect(resetActiveEngine()).toBe(true);
    expect(getSelectedEngineId()).toBe(AUTO_ENGINE_ID);
  });

  it('refuses an id no engine answers to, and does not store it', async () => {
    expect(setActiveEngine('cloud:nothing')).toBe(false);
    expect(getSelectedEngineId()).toBe(AUTO_ENGINE_ID);
    expect(setActiveEngine('made-up')).toBe(false);
    expect(getSelectedEngineId()).toBe(AUTO_ENGINE_ID);
  });

  it('ignores a corrupt stored value rather than trusting it', () => {
    state.store['ai.engine.selection.v1'] = { id: 42 };
    expect(getSelectedEngineId()).toBe(AUTO_ENGINE_ID);
  });
});

describe('getActiveEngine', () => {
  it('prefers the local model under automatic when one is installed', async () => {
    localModel(true);
    expect((await getActiveEngine()).kind).toBe('localModel');
  });

  it('falls back to the rules under automatic when none is installed', async () => {
    expect((await getActiveEngine()).kind).toBe('rules');
  });

  it('records the substitution when an explicitly chosen model is not installed', async () => {
    setActiveEngine(LOCAL_MODEL_ENGINE_ID);
    const engine = await getActiveEngine();
    // Answers anyway, and says what it really used.
    expect(engine.kind).toBe('rules');
    expect(engine.substitutedFor).toBe(LOCAL_MODEL_ENGINE_ID);
  });

  it('honours the rules when they are the explicit choice, with no substitution', async () => {
    localModel(true);
    setActiveEngine(RULES_ENGINE_ID);
    const engine = await getActiveEngine();
    expect(engine.kind).toBe('rules');
    expect(engine.substitutedFor).toBeUndefined();
  });

  it('resolves a configured endpoint to that endpoint', async () => {
    state.endpoints = [{ id: 'home', label: 'Home', format: 'openai', baseUrl: 'http://nas:8080', model: 'qwen3' }];
    setActiveEngine('cloud:home');
    const engine = await getActiveEngine();
    expect(engine.kind).toBe('cloud');
    expect(engine.id).toBe('cloud:home');
  });

  it('falls back when a selected endpoint has since been deleted', async () => {
    // Selected while it existed, then removed underneath us.
    state.endpoints = [{ id: 'home', label: 'Home', format: 'openai', baseUrl: 'http://nas:8080', model: 'qwen3' }];
    expect(setActiveEngine('cloud:home')).toBe(true);
    state.endpoints = [];

    const engine = await getActiveEngine();
    expect(engine.kind).toBe('rules');
    expect(engine.substitutedFor).toBe('cloud:home');
  });
});

describe('resolveQueryProvider', () => {
  it('hands back no provider for the rules, so the common path never calls a model', async () => {
    const resolved = await resolveQueryProvider();
    expect(resolved.provider).toBeNull();
    expect(resolved.engine.kind).toBe('rules');
  });

  it('hands back the local provider when a model is installed', async () => {
    localModel(true);
    const resolved = await resolveQueryProvider();
    expect(resolved.provider).not.toBeNull();
    expect(resolved.engine.kind).toBe('localModel');
  });

  it('builds the cloud provider for the selected endpoint, not just the default one', async () => {
    state.endpoints = [{ id: 'home', label: 'Home', format: 'openai', baseUrl: 'http://nas:8080', model: 'qwen3' }];
    setActiveEngine('cloud:home');
    const resolved = await resolveQueryProvider();
    expect(createCloudProvider).toHaveBeenCalledWith(state.endpoints[0]);
    expect(resolved.engine.kind).toBe('cloud');
    expect(resolved.provider).not.toBeNull();
  });

  it('reports no engine rather than a broken one when the endpoint vanished', async () => {
    state.endpoints = [{ id: 'home', label: 'Home', format: 'openai', baseUrl: 'http://nas:8080', model: 'qwen3' }];
    setActiveEngine('cloud:home');
    state.endpoints = [];

    const resolved = await resolveQueryProvider();
    expect(resolved.provider).toBeNull();
    expect(resolved.engine.substitutedFor).toBe('cloud:home');
  });
});

describe('descriptors', () => {
  it('names each engine kind with a localized label', () => {
    for (const kind of ['rules', 'localModel', 'cloud', 'unavailable'] as const) {
      const { labelKey, label } = describeEngineKind(kind);
      expect(label).toBe(t(labelKey));
      expect(label).not.toBe(labelKey);
    }
  });

  it('describes the rules as a complete answer, not a degraded one', () => {
    expect(rulesEngineDescriptor()).toMatchObject({ kind: 'rules', available: true, scope: 'none' });
  });

  it('never claims an engine that is not there', () => {
    const engine = unavailableEngine();
    expect(engine.kind).toBe('unavailable');
    expect(engine.available).toBe(false);
    expect(engine.reason).toBe(t('ai.engine_unavailable_reason'));
  });
});
