import { beforeEach, describe, expect, it, vi } from 'vitest';

import { getItem, setItem } from '@/lib/kvStore';

import {
  addEndpoint,
  getDefaultEndpoint,
  getEndpoint,
  listEndpoints,
  removeEndpoint,
  setDefaultEndpoint,
  updateEndpoint,
} from './endpointStore';

const KEY = 'ai.cloud.endpoints.v1';

/** A real in-memory stand-in: the global test-setup mock makes kvStore a no-op. */
function useFakeKv() {
  const backing = new Map<string, string>();
  vi.mocked(getItem).mockImplementation((key: string) => {
    const raw = backing.get(key);
    return raw === undefined ? undefined : (JSON.parse(raw) as never);
  });
  vi.mocked(setItem).mockImplementation((key: string, value: unknown) => {
    backing.set(key, JSON.stringify(value));
    return true;
  });
  return backing;
}

const ollama = {
  label: 'Ollama on the NAS',
  format: 'openai' as const,
  baseUrl: 'http://192.168.1.10:11434/v1/',
  model: 'qwen2.5:7b',
  contextWindowTokens: 32_768,
};

const gemini = {
  label: 'Gemini Flash',
  format: 'gemini' as const,
  baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
  apiKey: 'secret-key',
  model: 'gemini-3.5-flash-lite',
};

beforeEach(() => {
  useFakeKv();
  vi.clearAllMocks();
});

describe('endpointStore — empty', () => {
  it('returns an empty list and no default when nothing is stored', () => {
    expect(listEndpoints()).toEqual([]);
    expect(getDefaultEndpoint()).toBeNull();
  });

  it('ignores a corrupt payload instead of throwing', () => {
    useFakeKv();
    vi.mocked(getItem).mockReturnValue('not an object' as never);
    expect(listEndpoints()).toEqual([]);
  });

  it('drops a single malformed entry and keeps the rest', () => {
    useFakeKv();
    vi.mocked(getItem).mockReturnValue({
      version: 1,
      defaultId: null,
      endpoints: [{ id: 'ok', label: 'Fine', format: 'openai', baseUrl: 'http://x', model: 'm' }, { nope: true }],
    } as never);

    expect(listEndpoints().map((endpoint) => endpoint.id)).toEqual(['ok']);
  });
});

describe('endpointStore — round trip', () => {
  it('adds, reads back and redacts the API key for display', () => {
    const created = addEndpoint(gemini);

    expect(created.id).toBe('gemini-flash');
    expect(created.baseUrl).toBe('https://generativelanguage.googleapis.com/v1beta');
    expect(getEndpoint('gemini-flash')?.apiKey).toBe('secret-key');

    const [summary] = listEndpoints();
    expect(summary.hasApiKey).toBe(true);
    expect('apiKey' in summary).toBe(false);
    expect(JSON.stringify(summary)).not.toContain('secret-key');
  });

  it('normalises a trailing slash and whitespace', () => {
    const created = addEndpoint({ ...ollama, baseUrl: '  http://192.168.1.10:11434/v1//  ', model: ' qwen ' });
    expect(created.baseUrl).toBe('http://192.168.1.10:11434/v1');
    expect(created.model).toBe('qwen');
  });

  it('makes the first endpoint the default and marks it in the list', () => {
    addEndpoint(ollama);
    addEndpoint(gemini);

    expect(listEndpoints().map((endpoint) => [endpoint.id, endpoint.isDefault])).toEqual([
      ['ollama-on-the-nas', true],
      ['gemini-flash', false],
    ]);
    expect(getDefaultEndpoint()?.id).toBe('ollama-on-the-nas');
  });

  it('keeps a single namespaced key so a partial write cannot dangle', () => {
    addEndpoint(ollama);
    expect(vi.mocked(setItem).mock.calls.map(([key]) => key)).toEqual([KEY]);
  });

  it('rejects a duplicate id', () => {
    addEndpoint({ ...ollama, id: 'nas' });
    expect(() => addEndpoint({ ...ollama, id: 'nas' })).toThrow(/already exists/);
  });

  it('rejects an unknown format', () => {
    expect(() => addEndpoint({ ...ollama, format: 'anthropic' as never })).toThrow(/Invalid endpoint/);
  });

  it('caps the number of endpoints', () => {
    for (let index = 0; index < 16; index += 1) {
      addEndpoint({ ...ollama, label: `Endpoint ${index}` });
    }
    expect(() => addEndpoint({ ...ollama, label: 'One too many' })).toThrow(/At most 16/);
  });
});

describe('endpointStore — update', () => {
  it('changes the model and keeps the key when the patch omits it', () => {
    addEndpoint(gemini);
    const updated = updateEndpoint('gemini-flash', { model: 'gemini-3.5-pro' });

    expect(updated?.model).toBe('gemini-3.5-pro');
    expect(updated?.apiKey).toBe('secret-key');
  });

  it('clears the key only on an explicit empty string', () => {
    addEndpoint(gemini);
    const cleared = updateEndpoint('gemini-flash', { apiKey: '' });

    expect(cleared?.apiKey).toBeUndefined();
    expect(listEndpoints()[0].hasApiKey).toBe(false);
  });

  it('returns null for an unknown id and leaves the store untouched', () => {
    addEndpoint(ollama);
    expect(updateEndpoint('nope', { model: 'x' })).toBeNull();
    expect(listEndpoints()).toHaveLength(1);
  });
});

describe('endpointStore — remove and default', () => {
  it('promotes the first survivor when the default is removed', () => {
    addEndpoint(ollama);
    addEndpoint(gemini);
    setDefaultEndpoint('gemini-flash');

    expect(removeEndpoint('gemini-flash')).toBe(true);
    expect(getDefaultEndpoint()?.id).toBe('ollama-on-the-nas');
  });

  it('clears the default when the last endpoint goes', () => {
    addEndpoint(ollama);
    removeEndpoint('ollama-on-the-nas');
    expect(getDefaultEndpoint()).toBeNull();
    expect(listEndpoints()).toEqual([]);
  });

  it('refuses to default an unknown id', () => {
    addEndpoint(ollama);
    expect(setDefaultEndpoint('nope')).toBe(false);
    expect(getDefaultEndpoint()?.id).toBe('ollama-on-the-nas');
  });

  it('clears the default on request without removing the endpoint', () => {
    addEndpoint(ollama);
    expect(setDefaultEndpoint(null)).toBe(true);
    expect(getDefaultEndpoint()).toBeNull();
    expect(listEndpoints()).toHaveLength(1);
  });

  it('returns false when removing an unknown id', () => {
    expect(removeEndpoint('nope')).toBe(false);
  });
});
