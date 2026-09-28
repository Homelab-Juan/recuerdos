import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { CloudEndpointConfig } from '@/lib/ai/v2/providers/cloud';

import {
  DEFAULT_TEST_TIMEOUT_MS,
  connectionOutcomeTitleKey,
  isConnectionProblem,
  testEndpointConnection,
} from './connectionTest';

/**
 * The connection probe.
 *
 * `fetch` is doubled the way `cloud.test.ts` does it — a real `Response`, real
 * status codes — because the whole point is that the *transport's* answer decides
 * the verdict, and a stub returning `{ok: false}` would skip the exact mapping
 * under test. The real `createCloudProvider` builds the request, so a key in the
 * config really does end up on the wire and the retry policy really is one
 * attempt.
 *
 * Every fixture key here is obviously fake. No real credential belongs in a test
 * file, and none of these are sent anywhere.
 */

const openaiEndpoint: CloudEndpointConfig = {
  id: 'nas',
  label: 'NAS',
  format: 'openai',
  baseUrl: 'http://192.168.1.10:11434/v1',
  apiKey: 'fake-key-not-real',
  model: 'qwen2.5:7b',
};

type FetchCall = { url: string; init: RequestInit };
let calls: FetchCall[] = [];

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function openAiBody(text: string) {
  return { choices: [{ message: { role: 'assistant', content: text } }] };
}

/** A minimal, valid query object — what a working model would answer. */
const VALID_SQL = "SELECT 1 AS ok FROM finance_transactions WHERE user_id = 'settings-probe'";

function respondWith(handler: (call: number) => Response | Promise<Response>) {
  return vi.fn(async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return handler(calls.length);
  }) as unknown as typeof fetch;
}

/** Honours the abort signal, so a timeout and a cancel are genuinely interruptible. */
function respondNever(): typeof fetch {
  return vi.fn(
    (_url: string, init: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        const signal = init.signal;
        if (!signal) return;
        const fail = () => {
          const error = new Error('aborted');
          error.name = 'AbortError';
          reject(error);
        };
        if (signal.aborted) fail();
        else signal.addEventListener('abort', fail);
      }),
  ) as unknown as typeof fetch;
}

beforeEach(() => {
  calls = [];
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('testEndpointConnection — reachable', () => {
  it('reports ok when the endpoint answers with a usable query', async () => {
    const fetchImpl = respondWith(() => jsonResponse(openAiBody(JSON.stringify({ sql: VALID_SQL }))));

    const outcome = await testEndpointConnection(openaiEndpoint, { fetchImpl });

    expect(outcome).toEqual({ status: 'ok', model: 'qwen2.5:7b' });
    expect(isConnectionProblem(outcome)).toBe(false);
  });

  it('really reaches the network through the provider, with the key on the wire', async () => {
    const fetchImpl = respondWith(() => jsonResponse(openAiBody(JSON.stringify({ sql: VALID_SQL }))));

    await testEndpointConnection(openaiEndpoint, { fetchImpl });

    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('http://192.168.1.10:11434/v1/chat/completions');
    expect((calls[0].init.headers as Record<string, string>).Authorization).toBe('Bearer fake-key-not-real');
  });

  it('treats "reached but unusable" as answered, not as a connection failure', async () => {
    // A 200 whose body is not a query proves host, key and model all work — the
    // only thing wrong is the answer. Reporting that as unreachable would send
    // the user hunting a network problem they do not have.
    const fetchImpl = respondWith(() => jsonResponse(openAiBody('I would rather not.')));

    const outcome = await testEndpointConnection(openaiEndpoint, { fetchImpl });

    expect(outcome.status).toBe('answered');
    expect(outcome.status === 'answered' && outcome.code).toBe('invalid_json');
    expect(outcome.status === 'answered' && outcome.message).not.toBe('');
    expect(isConnectionProblem(outcome)).toBe(true);
  });

  it('treats an empty but well-formed answer as answered too', async () => {
    const fetchImpl = respondWith(() => jsonResponse(openAiBody('{}')));

    const outcome = await testEndpointConnection(openaiEndpoint, { fetchImpl });

    expect(outcome.status).toBe('answered');
    expect(outcome.status === 'answered' && outcome.code).toBe('sql_missing');
  });
});

describe('testEndpointConnection — the four ways it fails', () => {
  it('names a rejected key as a key problem, not a generic failure', async () => {
    const fetchImpl = respondWith(() => jsonResponse({ error: 'unauthorized' }, 401));

    const outcome = await testEndpointConnection(openaiEndpoint, { fetchImpl });

    expect(outcome.status).toBe('failed');
    expect(outcome.status === 'failed' && outcome.code).toBe('unauthorized');
    expect(connectionOutcomeTitleKey(outcome)).toBe('ai_settings.test_wrong_key');
  });

  it('treats 403 as a rejected key too, since that is what it is', async () => {
    const fetchImpl = respondWith(() => jsonResponse({ error: 'forbidden' }, 403));
    const outcome = await testEndpointConnection(openaiEndpoint, { fetchImpl });
    expect(outcome.status === 'failed' && outcome.code).toBe('unauthorized');
  });

  it('names an unknown model as a model problem', async () => {
    const fetchImpl = respondWith(() => jsonResponse({ error: 'model not found' }, 404));

    const outcome = await testEndpointConnection(openaiEndpoint, { fetchImpl });

    expect(outcome.status === 'failed' && outcome.code).toBe('unknown_model');
    expect(connectionOutcomeTitleKey(outcome)).toBe('ai_settings.test_wrong_model');
  });

  it('names a dead host as unreachable', async () => {
    const fetchImpl = vi.fn(async () => {
      throw new TypeError('Network request failed');
    }) as unknown as typeof fetch;

    const outcome = await testEndpointConnection(openaiEndpoint, { fetchImpl });

    expect(outcome.status === 'failed' && outcome.code).toBe('network');
    expect(connectionOutcomeTitleKey(outcome)).toBe('ai_settings.test_unreachable');
  });

  it('keeps the provider status for anything else, without inventing a category', async () => {
    const fetchImpl = respondWith(() => jsonResponse({ error: 'slow down' }, 429));

    const outcome = await testEndpointConnection(openaiEndpoint, { fetchImpl });

    expect(outcome.status === 'failed' && outcome.code).toBe('rate_limited');
    expect(connectionOutcomeTitleKey(outcome)).toBe('ai_settings.test_failed');
    // The provider's own message survives, already localized.
    expect(outcome.status === 'failed' && outcome.message).not.toBe('');
  });

  it('does not retry: a connection test is one request, not two', async () => {
    const fetchImpl = respondWith(() => jsonResponse({ error: 'slow down' }, 429));

    await testEndpointConnection(openaiEndpoint, { fetchImpl });

    expect(calls).toHaveLength(1);
  });
});

describe('testEndpointConnection — stopping', () => {
  it('times out a hung endpoint instead of waiting on it forever', async () => {
    const fetchImpl = respondNever();

    const outcome = await testEndpointConnection(openaiEndpoint, { fetchImpl, timeoutMs: 40 });

    expect(outcome.status).toBe('timeout');
    // Whole seconds, because the deadline is reported to the user in seconds.
    expect(outcome.status === 'timeout' && Number.isInteger(outcome.seconds)).toBe(true);
  });

  it('waits 15 seconds by default, which is the copy the user reads', () => {
    expect(DEFAULT_TEST_TIMEOUT_MS).toBe(15_000);
  });

  it('reports a user cancel as cancelled, not as a timeout', async () => {
    const fetchImpl = respondNever();
    const controller = new AbortController();
    const pending = testEndpointConnection(openaiEndpoint, { fetchImpl, signal: controller.signal });
    controller.abort();

    expect(await pending).toEqual({ status: 'cancelled' });
    expect(connectionOutcomeTitleKey({ status: 'cancelled' })).toBe('ai_settings.test_cancelled');
  });

  it('cancels immediately when the signal is already aborted', async () => {
    const fetchImpl = respondNever();
    const controller = new AbortController();
    controller.abort();

    expect(await testEndpointConnection(openaiEndpoint, { fetchImpl, signal: controller.signal })).toEqual({
      status: 'cancelled',
    });
  });
});

describe('testEndpointConnection — gemini wire format', () => {
  it('asks the right URL and reads a gemini envelope', async () => {
    const fetchImpl = respondWith(() =>
      jsonResponse({ candidates: [{ content: { parts: [{ text: JSON.stringify({ sql: VALID_SQL }) }] } }] }),
    );

    const outcome = await testEndpointConnection(
      {
        id: 'gem',
        label: 'Gemini',
        format: 'gemini',
        baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
        apiKey: 'fake-key-not-real',
        model: 'gemini-3.5-flash-lite',
      },
      { fetchImpl },
    );

    expect(outcome.status).toBe('ok');
    expect(calls[0].url).toContain('/v1beta/models/gemini-3.5-flash-lite:generateContent');
  });
});
