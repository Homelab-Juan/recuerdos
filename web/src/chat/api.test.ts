import { afterEach, describe, expect, it, vi } from 'vitest';
import { setCsrfToken } from '../auth/client';
import {
  acknowledgeWarnings,
  cancelRun,
  chatErrorFrom,
  createConversation,
  getConversationSnapshot,
  listConversations,
  listMessages,
  listProposals,
  renameConversation,
  resolveProposal,
  runEventsUrl,
  setConversationArchived,
  startRun,
  ChatApiError,
  type AiProposal,
  type AiRun,
} from './api';

const RUN: AiRun = {
  id: 'run-1',
  conversation_id: 'conv-1',
  user_message_id: 'msg-u1',
  status: 'queued',
  last_seq: 0,
  created_at: '2026-12-30T00:00:00Z',
  updated_at: '2026-12-30T00:00:00Z',
};

/** The last fetch call's (path, init) — for header/body assertions. */
function lastCall(fetchMock: ReturnType<typeof vi.fn>): { path: string; init: RequestInit } {
  const [path, init] = fetchMock.mock.calls.at(-1) as [string, RequestInit];
  return { path, init };
}

afterEach(() => {
  vi.unstubAllGlobals();
  setCsrfToken(null);
});

describe('chat api client', () => {
  it('listConversations unwraps the { conversations } envelope', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(
          JSON.stringify({ conversations: [{ id: 'c1', created_at: 'x', updated_at: 'y' }] }),
          { status: 200 },
        ),
      ),
    );
    await expect(listConversations()).resolves.toEqual([
      { id: 'c1', created_at: 'x', updated_at: 'y' },
    ]);
  });

  it('listConversations carries the status filter (active default, archived, all)', async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(JSON.stringify({ conversations: [] }), { status: 200 }),
    );
    vi.stubGlobal('fetch', fetchMock);
    await listConversations();
    expect(lastCall(fetchMock).path).toBe('/api/v1/ai/conversations?status=active');
    await listConversations('archived');
    expect(lastCall(fetchMock).path).toBe('/api/v1/ai/conversations?status=archived');
    await listConversations('all');
    expect(lastCall(fetchMock).path).toBe('/api/v1/ai/conversations?status=all');
  });

  it('renameConversation PATCHes the bounded title (CSRF on the unsafe method)', async () => {
    setCsrfToken('csrf-1');
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({ id: 'c1', title: 'Week plan', created_at: 'x', updated_at: 'y' }),
        { status: 200 },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);
    const conv = await renameConversation('c1', 'Week plan');
    expect(conv.title).toBe('Week plan');
    const { path, init } = lastCall(fetchMock);
    expect(path).toBe('/api/v1/ai/conversations/c1');
    expect(init.method).toBe('PATCH');
    const headers = new Headers(init.headers);
    expect(headers.get('X-CSRF-Token')).toBe('csrf-1');
    expect(JSON.parse(init.body as string)).toEqual({ title: 'Week plan' });
  });

  it('setConversationArchived PATCHes the reversible archive flag', async () => {
    setCsrfToken('csrf-1');
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          id: 'c1',
          archived_at: '2026-12-31T00:00:00Z',
          created_at: 'x',
          updated_at: 'y',
        }),
        { status: 200 },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);
    const conv = await setConversationArchived('c1', true);
    expect(conv.archived_at).toBe('2026-12-31T00:00:00Z');
    const { path, init } = lastCall(fetchMock);
    expect(path).toBe('/api/v1/ai/conversations/c1');
    expect(init.method).toBe('PATCH');
    expect(JSON.parse(init.body as string)).toEqual({ archived: true });
    await setConversationArchived('c1', false);
    expect(JSON.parse(lastCall(fetchMock).init.body as string)).toEqual({ archived: false });
  });

  it('getConversationSnapshot passes the consistent-read bundle through', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          conversation: { id: 'c1', created_at: 'x', updated_at: 'y' },
          messages: [
            { id: 'm1', conversation_id: 'c1', seq: 1, role: 'user', content: 'hi', redacted: false, created_at: 'x' },
          ],
          proposals: [],
          run: { ...RUN, conversation_id: 'c1', status: 'running', last_seq: 4 },
          last_event_id: 'run-1:4',
          transcript_high_water: 1,
        }),
        { status: 200 },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);
    const snap = await getConversationSnapshot('c1');
    expect(lastCall(fetchMock).path).toBe('/api/v1/ai/conversations/c1/snapshot');
    expect(snap.conversation.id).toBe('c1');
    expect(snap.messages).toHaveLength(1);
    expect(snap.run?.status).toBe('running');
    expect(snap.last_event_id).toBe('run-1:4');
    expect(snap.transcript_high_water).toBe(1);
  });

  it('runEventsUrl builds the SSE URL — optional after cursor, encoded', () => {
    expect(runEventsUrl('run 1')).toBe('/api/v1/ai/runs/run%201/events');
    expect(runEventsUrl('run-1', null)).toBe('/api/v1/ai/runs/run-1/events');
    expect(runEventsUrl('run-1', '')).toBe('/api/v1/ai/runs/run-1/events');
    expect(runEventsUrl('run-1', 'run-1:7')).toBe('/api/v1/ai/runs/run-1/events?after=run-1%3A7');
  });

  it('listMessages unwraps the { messages } envelope (snake_case wire fields)', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            messages: [
              {
                id: 'm1',
                conversation_id: 'c1',
                seq: 1,
                role: 'assistant',
                content: 'hi',
                source_refs: [{ tool: 'weekly_summary', labels: ['truncated'] }],
                redacted: false,
                created_at: 'x',
              },
            ],
          }),
          { status: 200 },
        ),
      ),
    );
    const msgs = await listMessages('c1');
    expect(msgs[0].source_refs?.[0].tool).toBe('weekly_summary');
    expect(msgs[0].conversation_id).toBe('c1');
  });

  it('createConversation POSTs an optional bounded title', async () => {
    const fetchMock = vi.fn(
      async () => new Response(JSON.stringify({ id: 'c1', created_at: 'x', updated_at: 'y' }), { status: 201 }),
    );
    vi.stubGlobal('fetch', fetchMock);
    await createConversation();
    expect(lastCall(fetchMock).init.body).toBe('{}');
    await createConversation('Week chat');
    expect(JSON.parse((lastCall(fetchMock).init.body as string)).title).toBe('Week chat');
  });

  it('startRun carries the Idempotency-Key header and the JSON body', async () => {
    setCsrfToken('csrf-1');
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(RUN), { status: 201 }));
    vi.stubGlobal('fetch', fetchMock);
    const run = await startRun('conv-1', 'how was my week?', 'key-abc');
    expect(run.id).toBe('run-1');
    const { path, init } = lastCall(fetchMock);
    expect(path).toBe('/api/v1/ai/conversations/conv-1/runs');
    expect(init.method).toBe('POST');
    const headers = new Headers(init.headers);
    expect(headers.get('Idempotency-Key')).toBe('key-abc');
    // authedFetch adds the in-memory CSRF token on unsafe methods.
    expect(headers.get('X-CSRF-Token')).toBe('csrf-1');
    expect(JSON.parse(init.body as string)).toEqual({ content: 'how was my week?' });
  });

  it('cancelRun POSTs to the run cancel route', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ ...RUN, status: 'cancelled' }), { status: 200 }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const run = await cancelRun('run-1');
    expect(run.status).toBe('cancelled');
    expect(lastCall(fetchMock).path).toBe('/api/v1/ai/runs/run-1/cancel');
  });

  it('acknowledgeWarnings POSTs payload-free and returns the stamped run', async () => {
    setCsrfToken('csrf-1');
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({ ...RUN, warnings_acknowledged_at: '2026-12-30T12:00:00Z' }),
        { status: 200 },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);
    const run = await acknowledgeWarnings('run-1');
    // The client reads the stamped acknowledgment from the answer (the
    // ack is a REST mutation, never a stream event).
    expect(run.warnings_acknowledged_at).toBe('2026-12-30T12:00:00Z');
    const { path, init } = lastCall(fetchMock);
    expect(path).toBe('/api/v1/ai/runs/run-1/acknowledge-warnings');
    expect(init.method).toBe('POST');
    const headers = new Headers(init.headers);
    expect(headers.get('X-CSRF-Token')).toBe('csrf-1');
    // Payload-free: the body carries no data (the idempotency is the
    // server's state, never a key).
    expect(JSON.parse(init.body as string)).toEqual({});
  });

  it('listMessages carries the M4 grounding record (wire fields as-is)', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            messages: [
              {
                id: 'm1',
                conversation_id: 'c1',
                seq: 1,
                role: 'assistant',
                content: 'hi',
                redacted: false,
                grounding: {
                  cited_claims: ['MON-07'],
                  mechanical: 'passed',
                  semantic: { status: 'verified', supported: true, strength: 'strong' },
                  label: 'verified',
                },
                created_at: 'x',
              },
            ],
          }),
          { status: 200 },
        ),
      ),
    );
    const msgs = await listMessages('c1');
    expect(msgs[0].grounding?.cited_claims).toEqual(['MON-07']);
    expect(msgs[0].grounding?.label).toBe('verified');
    expect(msgs[0].grounding?.semantic?.status).toBe('verified');
  });

  it('maps the honest error shapes onto ChatApiError kinds', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({ code: 'conversation_busy', message: 'this conversation already has an active run' }),
            { status: 409 },
          ),
      ),
    );
    const err = await startRun('c1', 'x', 'k').catch((e) => e);
    expect(err).toBeInstanceOf(ChatApiError);
    expect((err as ChatApiError).kind).toBe('conversation_busy');
    expect((err as ChatApiError).status).toBe(409);
  });

  it('chatErrorFrom maps a network failure to unavailable — never queued durability', () => {
    expect(chatErrorFrom(new TypeError('failed to fetch'))).toEqual({
      kind: 'unavailable',
      message: 'the server could not be reached',
    });
    expect(chatErrorFrom(new ChatApiError(503, 'provider_unconfigured', 'nope')).kind).toBe(
      'provider_unconfigured',
    );
  });

  it('listProposals unwraps the { proposals } envelope (snake_case wire fields)', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            proposals: [
              {
                id: 'prop-1',
                run_id: 'run-1',
                conversation_id: 'conv-1',
                status: 'pending',
                changes: [{ id: 'ch-1', tool: 'create_plan', idempotencyKey: 'fp-1' }],
                outcomes: {},
                created_at: 'x',
              },
            ],
          }),
          { status: 200 },
        ),
      ),
    );
    const props = await listProposals('conv-1');
    expect(props[0].id).toBe('prop-1');
    expect(props[0].status).toBe('pending');
    // The change's fields are camelCase (the shared ProposedTool shape).
    expect(props[0].changes[0].idempotencyKey).toBe('fp-1');
  });

  it('resolveProposal carries the Idempotency-Key header and both decision lists', async () => {
    setCsrfToken('csrf-1');
    const prop: AiProposal = {
      id: 'prop-1',
      run_id: 'run-1',
      conversation_id: 'conv-1',
      status: 'resolved',
      changes: [{ id: 'ch-1', tool: 'create_plan' }],
      outcomes: { 'ch-1': { outcome: 'applied' } },
      created_at: 'x',
      decided_at: 'y',
    };
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ proposal: prop }), { status: 200 }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const out = await resolveProposal('prop-1', ['ch-1'], [], 'key-xyz');
    expect(out.proposal.status).toBe('resolved');
    const { path, init } = lastCall(fetchMock);
    expect(path).toBe('/api/v1/ai/proposals/prop-1/resolve');
    expect(init.method).toBe('POST');
    const headers = new Headers(init.headers);
    expect(headers.get('Idempotency-Key')).toBe('key-xyz');
    expect(headers.get('X-CSRF-Token')).toBe('csrf-1');
    expect(JSON.parse(init.body as string)).toEqual({ accepted: ['ch-1'], rejected: [] });
  });
});
