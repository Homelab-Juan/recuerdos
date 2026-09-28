import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import type { PlanContext } from '../planner/deterministic';
import { type ViewSpec, viewSpecSchema } from '../viewSpec';
import {
  createCloudProviderFromStore,
  registerCloudProvider,
  unconfiguredCloudProvider,
  unregisterCloudProvider,
} from './index';
import {
  type CloudEndpointConfig,
  CloudProviderError,
  type CloudProvider,
  createCloudProvider,
  extractJson,
  buildRequestUrl,
  GEMINI_SQL_JSON_SCHEMA,
  GEMINI_VIEW_JSON_SCHEMA,
  toGeminiSchema,
  zodToJsonSchema,
} from './cloud';
import { getDefaultEndpoint } from './endpointStore';

vi.mock('./endpointStore', () => ({
  getDefaultEndpoint: vi.fn(() => null),
}));

const ctx: PlanContext = {
  userId: 'u1',
  now: new Date('2026-03-04T10:00:00.000Z'),
  locale: 'es-ES',
  question: '¿cuánto gasté?',
};

const openaiEndpoint: CloudEndpointConfig = {
  id: 'lan',
  label: 'Ollama on the NAS',
  format: 'openai',
  baseUrl: 'http://192.168.1.10:11434/v1',
  model: 'qwen2.5:7b',
  contextWindowTokens: 32_768,
};

const geminiEndpoint: CloudEndpointConfig = {
  id: 'gem',
  label: 'Gemini',
  format: 'gemini',
  baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
  apiKey: 'secret-key',
  model: 'gemini-3.5-flash-lite',
};

const validSpec: ViewSpec = {
  id: 'v1',
  title: 'Gasto total',
  summary: 'Has gastado 120 € este mes.',
  blocks: [{ id: 'kpi', type: 'kpi', label: 'Total', value: 120 }],
};

// ── fetch doubles ─────────────────────────────────────────────────────────────

type FetchCall = { url: string; init: RequestInit };

let calls: FetchCall[] = [];

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function openAiBody(text: string) {
  return { choices: [{ message: { role: 'assistant', content: text } }] };
}

function geminiBody(text: string) {
  return { candidates: [{ content: { parts: [{ text }] } }] };
}

function respondWith(...responses: Array<() => Response>) {
  return vi.fn(async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const next = responses[Math.min(calls.length - 1, responses.length - 1)];
    return next();
  });
}

function provider(
  config: CloudEndpointConfig = openaiEndpoint,
  options: Parameters<typeof createCloudProvider>[1] = {},
): CloudProvider {
  return createCloudProvider(config, options);
}

/** The request body the driver actually sent, parsed. */
function sentBody(index = 0): Record<string, unknown> {
  return JSON.parse(String(calls[index].init.body)) as Record<string, unknown>;
}

function sentPrompt(index = 0): string {
  const messages = sentBody(index).messages as Array<{ role: string; content: string }>;
  return messages.map((message) => message.content).join('\n');
}

beforeEach(() => {
  calls = [];
});

afterEach(() => {
  vi.unstubAllGlobals();
});

// ── URL normalisation ─────────────────────────────────────────────────────────

describe('buildRequestUrl', () => {
  it('adds /v1 to a bare origin for the OpenAI format', () => {
    expect(buildRequestUrl({ ...openaiEndpoint, baseUrl: 'http://localhost:11434' })).toBe(
      'http://localhost:11434/v1/chat/completions',
    );
  });

  it('keeps a version segment the user already typed', () => {
    expect(buildRequestUrl(openaiEndpoint)).toBe('http://192.168.1.10:11434/v1/chat/completions');
  });

  it('honours a full path verbatim', () => {
    expect(
      buildRequestUrl({ ...openaiEndpoint, baseUrl: 'https://openrouter.ai/api/v1/chat/completions' }),
    ).toBe('https://openrouter.ai/api/v1/chat/completions');
  });

  it('builds a Gemini generateContent URL with the key in the query', () => {
    expect(buildRequestUrl(geminiEndpoint)).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=secret-key',
    );
  });

  it('defaults the Gemini version segment to v1beta', () => {
    expect(buildRequestUrl({ ...geminiEndpoint, baseUrl: 'https://proxy.internal' })).toContain(
      '/v1beta/models/gemini-3.5-flash-lite:generateContent',
    );
  });

  it('does not double a trailing /models segment', () => {
    expect(
      buildRequestUrl({ ...geminiEndpoint, baseUrl: 'https://proxy.internal/v1/models' }),
    ).toBe('https://proxy.internal/v1/models/gemini-3.5-flash-lite:generateContent?key=secret-key');
  });
});

// ── JSON extraction ───────────────────────────────────────────────────────────

describe('extractJson', () => {
  it('reads a bare object', () => {
    expect(extractJson('{"a":1}')).toEqual({ ok: true, value: { a: 1 } });
  });

  it('reads a fenced block', () => {
    expect(extractJson('```json\n{"a":1}\n```')).toEqual({ ok: true, value: { a: 1 } });
  });

  it('skips leading prose and trailing commentary', () => {
    expect(extractJson('Sure! {"a":1} hope that helps')).toEqual({ ok: true, value: { a: 1 } });
  });

  it('reports empty output separately from unparsable output', () => {
    expect(extractJson('   ')).toEqual({ ok: false, reason: 'empty' });
    expect(extractJson('not json at all')).toEqual({ ok: false, reason: 'unparsable' });
  });
});

// ── Schema conversion ─────────────────────────────────────────────────────────

describe('zod → JSON Schema', () => {
  it('does not mark optional or defaulted fields as required', () => {
    const schema = zodToJsonSchema(
      z.object({ a: z.string(), b: z.number().default(1), c: z.string().optional() }),
    ) as { required: string[] };

    expect(schema.required).toEqual(['a']);
  });

  it('represents the block union as anyOf for OpenAI-compatible servers', () => {
    const schema = zodToJsonSchema(viewSpecSchema) as {
      properties: { blocks: { items: Record<string, unknown> } };
    };
    expect(Array.isArray(schema.properties.blocks.items.anyOf)).toBe(true);
  });

  it('flattens the union into a type enum for Gemini', () => {
    const blocks = GEMINI_VIEW_JSON_SCHEMA.properties as {
      blocks: { items: { properties: { type: { enum: string[] } } } };
    };
    const types = blocks.blocks.items.properties.type.enum;
    expect(types).toContain('kpi');
    expect(types).toContain('table');
    expect(types).toHaveLength(10);
  });

  it('keeps the fields of every union branch after flattening', () => {
    const blocks = GEMINI_VIEW_JSON_SCHEMA.properties as {
      blocks: { items: { properties: Record<string, unknown> } };
    };
    const props = blocks.blocks.items.properties;
    expect(props).toHaveProperty('series');
    expect(props).toHaveProperty('columns');
    expect(props).toHaveProperty('entries');
    expect(props).toHaveProperty('insight');
  });

  it('never emits a keyword Gemini rejects', () => {
    const serialised = JSON.stringify(toGeminiSchema(viewSpecSchema));
    for (const keyword of ['anyOf', 'oneOf', 'allOf', 'const', 'additionalProperties', '$ref']) {
      expect(serialised).not.toContain(`"${keyword}"`);
    }
  });
});

// ── generateQuery ─────────────────────────────────────────────────────────────

describe('createCloudProvider — generateQuery', () => {
  it('returns the SQL and answer from an OpenAI-compatible endpoint', async () => {
    const fetchImpl = respondWith(() =>
      jsonResponse(openAiBody('{"sql":"SELECT 1 FROM finance_transactions","answer":"120 €"}')),
    );
    vi.stubGlobal('fetch', fetchImpl);

    const result = await provider().generateQuery('¿cuánto gasté?', ctx);

    expect(result).toEqual({
      sql: 'SELECT 1 FROM finance_transactions',
      answer: '120 €',
    });
    expect(calls[0].url).toBe('http://192.168.1.10:11434/v1/chat/completions');
  });

  it('asks the OpenAI format for JSON and carries the schema in the prompt', async () => {
    const fetchImpl = respondWith(() => jsonResponse(openAiBody('{"sql":"SELECT 1 FROM health_events"}')));
    vi.stubGlobal('fetch', fetchImpl);

    await provider().generateQuery('pasos', ctx);

    const body = sentBody();
    expect(body.response_format).toEqual({ type: 'json_object' });
    expect(body.model).toBe('qwen2.5:7b');
    expect(sentPrompt()).toContain('"sql"');
    expect(sentPrompt()).toContain('user_id');
  });

  it('sends a bearer token and a Gemini responseSchema for the gemini format', async () => {
    const fetchImpl = respondWith(() => jsonResponse(geminiBody('{"sql":"SELECT 1 FROM health_events"}')));
    vi.stubGlobal('fetch', fetchImpl);

    await provider(geminiEndpoint).generateQuery('pasos', ctx);

    const headers = calls[0].init.headers as Record<string, string>;
    expect(headers.Authorization).toBe('Bearer secret-key');
    const config = sentBody().generationConfig as Record<string, unknown>;
    expect(config.responseMimeType).toBe('application/json');
    expect(config.responseSchema).toEqual(GEMINI_SQL_JSON_SCHEMA);
    expect(calls[0].url).toContain('key=secret-key');
  });

  it('never leaks the API key into an error', async () => {
    const fetchImpl = respondWith(() => new Response('nope', { status: 401 }));
    vi.stubGlobal('fetch', fetchImpl);

    const error = await provider(geminiEndpoint)
      .generateQuery('pasos', ctx)
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(CloudProviderError);
    expect((error as CloudProviderError).code).toBe('unauthorized');
    expect(String(error)).not.toContain('secret-key');
  });

  it('recovers from a malformed response on the retry', async () => {
    const fetchImpl = respondWith(
      () => jsonResponse(openAiBody('I think the answer is 120')),
      () => jsonResponse(openAiBody('```json\n{"sql":"SELECT 1 FROM finance_transactions"}\n```')),
    );
    vi.stubGlobal('fetch', fetchImpl);

    const result = await provider().generateQuery('¿cuánto gasté?', ctx);

    expect(result.sql).toBe('SELECT 1 FROM finance_transactions');
    expect(calls).toHaveLength(2);
    expect(sentPrompt(1)).toContain('not valid JSON');
  });

  it('gives up with a typed error once the attempts are exhausted', async () => {
    const fetchImpl = respondWith(() => jsonResponse(openAiBody('still not json')));
    vi.stubGlobal('fetch', fetchImpl);

    const error = await provider()
      .generateQuery('¿cuánto gasté?', ctx)
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(CloudProviderError);
    expect((error as CloudProviderError).code).toBe('invalid_json');
    expect(calls).toHaveLength(2);
  });

  it('does not retry a 401', async () => {
    const fetchImpl = respondWith(() => new Response('bad key', { status: 401 }));
    vi.stubGlobal('fetch', fetchImpl);

    await expect(provider().generateQuery('pasos', ctx)).rejects.toMatchObject({ code: 'unauthorized' });
    expect(calls).toHaveLength(1);
  });

  it('retries a 500', async () => {
    const fetchImpl = respondWith(
      () => new Response('boom', { status: 500 }),
      () => jsonResponse(openAiBody('{"sql":"SELECT 1 FROM health_events"}')),
    );
    vi.stubGlobal('fetch', fetchImpl);

    const result = await provider().generateQuery('pasos', ctx);
    expect(result.sql).toBe('SELECT 1 FROM health_events');
    expect(calls).toHaveLength(2);
  });

  it('rejects a response with no sql', async () => {
    const fetchImpl = respondWith(() => jsonResponse(openAiBody('{"answer":"maybe"}')));
    vi.stubGlobal('fetch', fetchImpl);

    const error = await provider()
      .generateQuery('pasos', ctx)
      .catch((e: unknown) => e);
    expect((error as CloudProviderError).code).toBe('sql_missing');
  });

  it('passes the abort signal to fetch and stops on abort', async () => {
    const controller = new AbortController();
    const fetchImpl = vi.fn(async (_url: string, init: RequestInit) => {
      expect(init.signal).toBe(controller.signal);
      controller.abort();
      const error = new Error('aborted');
      error.name = 'AbortError';
      throw error;
    });
    vi.stubGlobal('fetch', fetchImpl);

    await expect(
      provider().generateQuery('pasos', ctx, { signal: controller.signal }),
    ).rejects.toMatchObject({ code: 'aborted' });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('refuses to start when the signal is already aborted', async () => {
    const fetchImpl = respondWith(() => jsonResponse(openAiBody('{"sql":"SELECT 1 FROM health_events"}')));
    vi.stubGlobal('fetch', fetchImpl);
    const controller = new AbortController();
    controller.abort();

    await expect(
      provider().generateQuery('pasos', ctx, { signal: controller.signal }),
    ).rejects.toMatchObject({ code: 'aborted' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('reports a network failure as a typed error', async () => {
    const fetchImpl = vi.fn(async () => {
      throw new TypeError('fetch failed');
    });
    vi.stubGlobal('fetch', fetchImpl);

    await expect(provider().generateQuery('pasos', ctx)).rejects.toMatchObject({ code: 'network' });
  });
});

describe('createCloudProvider — generateText tool protocol', () => {
  it('returns a protocol string from the strict JSON response envelope', async () => {
    const fetchImpl = respondWith(() => jsonResponse(openAiBody(JSON.stringify({
      response: '[TOOL_CALL]{"name":"getBalance","arguments":{}}[/TOOL_CALL]',
    }))));
    vi.stubGlobal('fetch', fetchImpl);

    const result = await provider().generateText!('Use getBalance.');

    expect(result).toContain('[TOOL_CALL]');
    expect(sentPrompt()).toContain('single string property named response');
    expect(calls).toHaveLength(1);
  });

  it('passes abort signals and retries invalid response envelopes', async () => {
    const controller = new AbortController();
    const fetchImpl = respondWith(
      () => jsonResponse(openAiBody('{"wrong":"shape"}')),
      () => jsonResponse(openAiBody('{"response":"plain answer"}')),
    );
    vi.stubGlobal('fetch', fetchImpl);

    await expect(provider().generateText!('Read tools.', { signal: controller.signal })).resolves.toBe('plain answer');
    expect(calls).toHaveLength(2);
    expect(calls[0]?.init.signal).toBe(controller.signal);
  });
});

// ── generateViewSpec ──────────────────────────────────────────────────────────

describe('createCloudProvider — generateViewSpec', () => {
  const request = {
    question: '¿cuánto gasté por categoría?',
    ctx,
    sql: 'SELECT category, total FROM finance_transactions',
    rows: [
      { category: 'Comida', total: 80 },
      { category: 'Gasolina', total: 40 },
    ],
  };

  it('returns a validated ViewSpec', async () => {
    const fetchImpl = respondWith(() => jsonResponse(openAiBody(JSON.stringify(validSpec))));
    vi.stubGlobal('fetch', fetchImpl);

    const spec = await provider().generateViewSpec(request);

    expect(spec.id).toBe('v1');
    expect(spec.blocks[0].type).toBe('kpi');
    expect(sentPrompt()).toContain('Comida');
    expect(sentPrompt()).toContain('Rows (2 of 2)');
  });

  it('unwraps a {"spec": …} envelope', async () => {
    const fetchImpl = respondWith(() => jsonResponse(openAiBody(JSON.stringify({ spec: validSpec }))));
    vi.stubGlobal('fetch', fetchImpl);

    const spec = await provider().generateViewSpec(request);
    expect(spec.title).toBe('Gasto total');
  });

  it('retries once with the validation issues appended', async () => {
    const broken = { ...validSpec, blocks: [{ id: 'kpi', type: 'kpi', label: 'Total' }] };
    const fetchImpl = respondWith(
      () => jsonResponse(openAiBody(JSON.stringify(broken))),
      () => jsonResponse(openAiBody(JSON.stringify(validSpec))),
    );
    vi.stubGlobal('fetch', fetchImpl);

    const spec = await provider().generateViewSpec(request);

    expect(spec.blocks).toHaveLength(1);
    expect(calls).toHaveLength(2);
    expect(sentPrompt(1)).toContain('previous attempt was rejected');
    expect(sentPrompt(1)).toContain('blocks.0');
  });

  it('gives up with invalid_spec and the issues after the retry', async () => {
    const broken = { ...validSpec, blocks: [] };
    const fetchImpl = respondWith(() => jsonResponse(openAiBody(JSON.stringify(broken))));
    vi.stubGlobal('fetch', fetchImpl);

    const error = await provider()
      .generateViewSpec(request)
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(CloudProviderError);
    expect((error as CloudProviderError).code).toBe('invalid_spec');
    expect((error as CloudProviderError).details?.issues).toEqual(expect.any(Array));
    expect(calls).toHaveLength(2);
  });

  it('honours a per-call attempt budget', async () => {
    const broken = { ...validSpec, blocks: [] };
    const fetchImpl = respondWith(() => jsonResponse(openAiBody(JSON.stringify(broken))));
    vi.stubGlobal('fetch', fetchImpl);

    await expect(provider(openaiEndpoint, { maxAttempts: 1 }).generateViewSpec(request)).rejects.toMatchObject({
      code: 'invalid_spec',
    });
    expect(calls).toHaveLength(1);
  });

  it('bounds the rows it sends according to the context window', async () => {
    const fetchImpl = respondWith(() => jsonResponse(openAiBody(JSON.stringify(validSpec))));
    vi.stubGlobal('fetch', fetchImpl);

    const rows = Array.from({ length: 200 }, (_, index) => ({ bucket: `2026-01-${index}`, total: index }));
    await provider({ ...openaiEndpoint, contextWindowTokens: 2_048 }).generateViewSpec({ ...request, rows });

    expect(sentPrompt()).toContain('Rows (12 of 200)');
    expect(sentPrompt()).toContain('Dropped 188 further rows');
  });

  it('sends the current spec and the instruction when refining', async () => {
    const fetchImpl = respondWith(() => jsonResponse(openAiBody(JSON.stringify(validSpec))));
    vi.stubGlobal('fetch', fetchImpl);

    await provider().generateViewSpec({
      ...request,
      previous: validSpec,
      instruction: 'ponlo en barras',
    });

    expect(sentPrompt()).toContain('ponlo en barras');
    expect(sentPrompt()).toContain('"id":"v1"');
    expect(sentPrompt()).toContain('COMPLETE updated spec');
  });

  it('aborts the spec generation on signal', async () => {
    const fetchImpl = vi.fn(async () => {
      const error = new Error('aborted');
      error.name = 'AbortError';
      throw error;
    });
    vi.stubGlobal('fetch', fetchImpl);

    const controller = new AbortController();
    controller.abort();

    await expect(
      provider().generateViewSpec(request, { signal: controller.signal }),
    ).rejects.toMatchObject({ code: 'aborted' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('surfaces a Gemini block as content_blocked', async () => {
    const fetchImpl = respondWith(() => jsonResponse({ promptFeedback: { blockReason: 'SAFETY' } }));
    vi.stubGlobal('fetch', fetchImpl);

    await expect(provider(geminiEndpoint).generateViewSpec(request)).rejects.toMatchObject({
      code: 'content_blocked',
    });
  });

  it('joins Gemini multi-part text', async () => {
    const fetchImpl = respondWith(() =>
      jsonResponse({ candidates: [{ content: { parts: [{ text: '{"sql":"SELECT 1 FROM health_events"' }, { text: '}' }] } }] }),
    );
    vi.stubGlobal('fetch', fetchImpl);

    const result = await provider(geminiEndpoint).generateQuery('pasos', ctx);
    expect(result.sql).toBe('SELECT 1 FROM health_events');
  });
});

// ── Provider identity ─────────────────────────────────────────────────────────

describe('createCloudProvider — identity', () => {
  it('namespaces the id and reports availability', () => {
    const configured = provider();
    expect(configured.id).toBe('cloud:lan');
    expect(configured.label).toBe('Ollama on the NAS');
    expect(configured.available).toBe(true);

    const broken = provider({ ...openaiEndpoint, model: '  ' });
    expect(broken.available).toBe(false);
    expect(broken.unavailableReason).toBeTruthy();
  });
});

// ── Registration seam ─────────────────────────────────────────────────────────

describe('registerCloudProvider', () => {
  afterEach(() => {
    unregisterCloudProvider('test');
  });

  it('returns null when no endpoint is configured', async () => {
    vi.mocked(getDefaultEndpoint).mockReturnValue(null);
    await expect(createCloudProviderFromStore()).resolves.toBeNull();
  });

  it('builds a provider from the default endpoint', async () => {
    vi.mocked(getDefaultEndpoint).mockReturnValue(geminiEndpoint);
    const resolved = await createCloudProviderFromStore();

    expect(resolved?.id).toBe('cloud:gem');
    expect(resolved?.endpoint.model).toBe('gemini-3.5-flash-lite');
  });

  it('prefers a registered factory over the built-in driver', async () => {
    vi.mocked(getDefaultEndpoint).mockReturnValue(geminiEndpoint);
    const replacement = provider(openaiEndpoint);
    registerCloudProvider('test', () => replacement);

    expect(await createCloudProviderFromStore()).toBe(replacement);
  });

  it('falls back to the built-in driver when the factory declines', async () => {
    vi.mocked(getDefaultEndpoint).mockReturnValue(geminiEndpoint);
    registerCloudProvider('test', () => null);

    expect((await createCloudProviderFromStore())?.id).toBe('cloud:gem');
  });

  it('unregisters a factory', async () => {
    vi.mocked(getDefaultEndpoint).mockReturnValue(geminiEndpoint);
    registerCloudProvider('test', () => provider(openaiEndpoint));

    expect(unregisterCloudProvider('test')).toBe(true);
    expect(unregisterCloudProvider('test')).toBe(false);
  });
});

describe('unconfiguredCloudProvider', () => {
  it('is unavailable, explains itself and throws a typed error', async () => {
    const placeholder = unconfiguredCloudProvider();

    expect(placeholder.available).toBe(false);
    expect(placeholder.unavailableReason).toBeTruthy();
    await expect(placeholder.generateQuery('pasos', ctx)).rejects.toBeInstanceOf(CloudProviderError);
    await expect(placeholder.generateQuery('pasos', ctx)).rejects.toMatchObject({ code: 'not_configured' });
  });
});
