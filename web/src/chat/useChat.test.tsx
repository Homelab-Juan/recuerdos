/**
 * useChat.test.tsx — the multi-conversation controller at its fetch
 * boundary (ADR 0032 D1/D6): the ONE-snapshot bootstrap, per-
 * conversation keyed state (switching never mixes histories), the
 * strict-after SSE re-attach with reducer dedup, the per-principal
 * last-selected hint, New chat's reuse rule and the archived
 * conversation's honest 409. happy-dom + React's act (the repo's suite
 * pattern); fetch + EventSource are the mocked boundaries.
 */
// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setCsrfToken } from '../auth/client';
import type { AiConversation, AiConversationSnapshot, AiMessage } from './api';
import { useChat, type ChatController } from './useChat';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// ---------- the mocked boundaries ----------

/** The EventSource stand-in: records every constructed URL and lets
 *  the test emit frames (the hook's dedup/reducer is the real one). */
class FakeEventSource {
  static CLOSED = 2;
  static instances: FakeEventSource[] = [];
  readonly url: string;
  readyState = 0;
  closed = false;
  onerror: ((e: unknown) => void) | null = null;
  private listeners = new Map<string, Array<(e: MessageEvent) => void>>();

  constructor(url: string) {
    this.url = url;
    FakeEventSource.instances.push(this);
  }

  addEventListener(type: string, fn: (e: MessageEvent) => void): void {
    const list = this.listeners.get(type) ?? [];
    list.push(fn);
    this.listeners.set(type, list);
  }

  close(): void {
    this.closed = true;
    this.readyState = FakeEventSource.CLOSED;
  }

  /** Emit one frame the way the browser would (wire id "<runID>:<seq>"). */
  emit(type: string, payload: Record<string, unknown>, lastEventId: string): void {
    const ev = { type, data: JSON.stringify(payload), lastEventId } as MessageEvent;
    for (const fn of this.listeners.get(type) ?? []) fn(ev);
  }
}

function conv(id: string, over: Partial<AiConversation> = {}): AiConversation {
  return {
    id,
    created_at: `2026-12-30T00:00:0${id === 'c1' ? 0 : 1}Z`,
    updated_at: '2026-12-30T00:00:00Z',
    ...over,
  };
}

function msg(id: string, conversationId: string, seq: number, content: string): AiMessage {
  return {
    id,
    conversation_id: conversationId,
    seq,
    role: seq % 2 === 1 ? 'user' : 'assistant',
    content,
    redacted: false,
    created_at: '2026-12-30T00:00:00Z',
  };
}

function snapshot(
  conversation: AiConversation,
  messages: AiMessage[],
  over: Partial<AiConversationSnapshot> = {},
): AiConversationSnapshot {
  return {
    conversation,
    messages,
    proposals: [],
    run: null,
    last_event_id: null,
    transcript_high_water: messages.length,
    ...over,
  };
}

interface Server {
  convs: AiConversation[];
  snapshots: Record<string, AiConversationSnapshot>;
  /** POST /conversations answers (the New chat path). */
  createCount: number;
}

function jsonResponse(obj: unknown, status = 200): Response {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function installFetch(server: Server): ReturnType<typeof vi.fn> {
  return vi.fn(async (path: string, init?: RequestInit) => {
    const method = (init?.method ?? 'GET').toUpperCase();
    // The list (status filter included).
    if (path === '/api/v1/ai/conversations?status=all') {
      return jsonResponse({ conversations: server.convs });
    }
    if (path === '/api/v1/ai/conversations' && method === 'POST') {
      server.createCount += 1;
      const created = conv(`new-${server.createCount}`);
      server.convs = [created, ...server.convs];
      server.snapshots[created.id] = snapshot(created, []);
      return jsonResponse(created, 201);
    }
    if (path === '/api/v1/ai/memory') return jsonResponse({ memory: [] });
    // PATCH /conversations/{id} (rename + archive/restore) and the
    // single-row GET (the admission/terminal row re-pull: the server
    // stamps the deterministic auto-title at run start).
    const patch = path.match(/^\/api\/v1\/ai\/conversations\/([^/]+)$/);
    if (patch && method === 'GET') {
      const id = decodeURIComponent(patch[1]);
      const found = server.convs.find((c) => c.id === id);
      if (!found) return jsonResponse({ code: 'not_found', message: 'gone' }, 404);
      return jsonResponse(found);
    }
    if (patch && method === 'PATCH') {
      const id = decodeURIComponent(patch[1]);
      const body = JSON.parse(String(init?.body ?? '{}')) as {
        title?: string;
        archived?: boolean;
      };
      server.convs = server.convs.map((c) =>
        c.id === id
          ? {
              ...c,
              ...(body.title !== undefined ? { title: body.title } : {}),
              ...(body.archived !== undefined
                ? { archived_at: body.archived ? '2026-12-31T00:00:00Z' : null }
                : {}),
              updated_at: '2026-12-31T00:00:00Z',
            }
          : c,
      );
      const updated = server.convs.find((c) => c.id === id)!;
      const snap = server.snapshots[id];
      if (snap) server.snapshots[id] = { ...snap, conversation: updated };
      return jsonResponse(updated);
    }
    if (patch && method === 'DELETE') {
      const id = decodeURIComponent(patch[1]);
      server.convs = server.convs.filter((c) => c.id !== id);
      return jsonResponse({ deleted: true });
    }
    // The ONE snapshot read per conversation.
    const snapMatch = path.match(/^\/api\/v1\/ai\/conversations\/([^/]+)\/snapshot$/);
    if (snapMatch) {
      const id = decodeURIComponent(snapMatch[1]);
      const snap = server.snapshots[id];
      if (!snap) return jsonResponse({ code: 'not_found', message: 'gone' }, 404);
      return jsonResponse(snap);
    }
    // The transcript/proposal probes (the snapshot must not need them).
    const msgMatch = path.match(/^\/api\/v1\/ai\/conversations\/([^/]+)\/messages$/);
    if (msgMatch) {
      const id = decodeURIComponent(msgMatch[1]);
      return jsonResponse({ messages: server.snapshots[id]?.messages ?? [] });
    }
    const propMatch = path.match(/^\/api\/v1\/ai\/conversations\/([^/]+)\/proposals$/);
    if (propMatch) {
      const id = decodeURIComponent(propMatch[1]);
      return jsonResponse({ proposals: server.snapshots[id]?.proposals ?? [] });
    }
    // Run start: an archived conversation answers 409 conversation_archived.
    const runMatch = path.match(/^\/api\/v1\/ai\/conversations\/([^/]+)\/runs$/);
    if (runMatch && method === 'POST') {
      const id = decodeURIComponent(runMatch[1]);
      const target = server.convs.find((c) => c.id === id);
      if (target?.archived_at) {
        return jsonResponse(
          { code: 'conversation_archived', message: 'restore the conversation first' },
          409,
        );
      }
      return jsonResponse(
        {
          id: `run-${id}`,
          conversation_id: id,
          user_message_id: 'm-u',
          status: 'queued',
          last_seq: 0,
          created_at: 'x',
          updated_at: 'y',
        },
        201,
      );
    }
    return jsonResponse({ code: 'not_found', message: `unrouted ${method} ${path}` }, 404);
  });
}

// ---------- the render harness ----------

function Harness({ onController }: { onController: (c: ChatController) => void }) {
  const c = useChat(undefined, 'user-1');
  onController(c);
  return null;
}

let root: Root;
let container: HTMLDivElement;
let server: Server;
let fetchMock: ReturnType<typeof vi.fn>;

/** Render the hook; the returned getter always reads the LATEST
 *  controller (every render re-captures it). */
async function renderChat() {
  let latest: ChatController | null = null;
  await act(async () => {
    root.render(<Harness onController={(c) => { latest = c; }} />);
  });
  return { get: () => latest as ChatController };
}

/** Let the pending promise chains settle inside act. */
async function flush() {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}

function paths(): string[] {
  return fetchMock.mock.calls.map((c) => c[0] as string);
}

beforeEach(() => {
  FakeEventSource.instances = [];
  vi.stubGlobal('EventSource', FakeEventSource);
  server = { convs: [], snapshots: {}, createCount: 0 };
  fetchMock = installFetch(server);
  vi.stubGlobal('fetch', fetchMock);
  setCsrfToken('csrf-test');
  localStorage.clear();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  container.remove();
  vi.unstubAllGlobals();
  setCsrfToken(null);
  localStorage.clear();
});

describe('useChat — the snapshot bootstrap (ADR 0032 D6)', () => {
  it('opens on the newest active conversation via ONE snapshot (no separate probes)', async () => {
    const c2 = conv('c2', { title: 'Chat two' });
    const c1 = conv('c1', { title: 'Chat one' });
    server.convs = [c2, c1]; // the server's order: newest first
    server.snapshots = {
      c2: snapshot(c2, [msg('m2u', 'c2', 1, 'two-user'), msg('m2a', 'c2', 2, 'two-assistant')]),
      c1: snapshot(c1, [msg('m1u', 'c1', 1, 'one-user')]),
    };
    const chat = await renderChat();
    await act(async () => {
      chat.get().openPanel();
    });
    await flush();

    expect(chat.get().conversationId).toBe('c2');
    expect(chat.get().historyStatus).toBe('ready');
    expect(chat.get().messages.map((m) => m.content)).toEqual(['two-user', 'two-assistant']);
    // The one consistent read: the snapshot route was used, and NEITHER
    // the messages NOR the proposals probe rode along.
    expect(paths()).toContain('/api/v1/ai/conversations/c2/snapshot');
    expect(paths().filter((p) => p.endsWith('/messages'))).toHaveLength(0);
    expect(paths().filter((p) => p.endsWith('/proposals'))).toHaveLength(0);
    // Both sections load (the switcher needs them).
    expect(chat.get().conversations.map((c) => c.id)).toEqual(['c2', 'c1']);
    expect(chat.get().archivedConversations).toHaveLength(0);
  });

  it('an archived conversation with no active ones still binds (newest archived)', async () => {
    const a1 = conv('a1', { archived_at: '2026-12-31T00:00:00Z', title: 'Old chat' });
    server.convs = [a1];
    server.snapshots = { a1: snapshot(a1, [msg('m1u', 'a1', 1, 'old-user')]) };
    const chat = await renderChat();
    await act(async () => {
      chat.get().openPanel();
    });
    await flush();
    expect(chat.get().conversationId).toBe('a1');
    expect(chat.get().archivedConversations.map((c) => c.id)).toEqual(['a1']);
    expect(chat.get().currentConversation?.archived_at).toBe('2026-12-31T00:00:00Z');
  });
});

describe('useChat — switching never mixes histories', () => {
  it('select loads the target snapshot; switching back restores the first', async () => {
    const c2 = conv('c2');
    const c1 = conv('c1');
    server.convs = [c2, c1];
    server.snapshots = {
      c2: snapshot(c2, [msg('m2u', 'c2', 1, 'two-user')]),
      c1: snapshot(c1, [msg('m1u', 'c1', 1, 'one-user'), msg('m1a', 'c1', 2, 'one-assistant')]),
    };
    const chat = await renderChat();
    await act(async () => {
      chat.get().openPanel();
    });
    await flush();
    expect(chat.get().messages.map((m) => m.content)).toEqual(['two-user']);

    await act(async () => {
      chat.get().selectConversation('c1');
    });
    await flush();
    expect(chat.get().conversationId).toBe('c1');
    expect(chat.get().messages.map((m) => m.content)).toEqual(['one-user', 'one-assistant']);

    // Back to c2: its OWN transcript — c1's messages never leak in.
    await act(async () => {
      chat.get().selectConversation('c2');
    });
    await flush();
    expect(chat.get().messages.map((m) => m.content)).toEqual(['two-user']);
    // The hint follows the selection (per-principal key).
    expect(localStorage.getItem('recuerdos.chat.lastConversation.user-1')).toBe('c2');
  });
});

describe('useChat — the reload/switch SSE re-attach (strict-after)', () => {
  it('re-attaches an active run AFTER the snapshot cursor; the reducer dedupes the replay', async () => {
    const c2 = conv('c2');
    server.convs = [c2];
    server.snapshots = {
      c2: snapshot(c2, [msg('m2u', 'c2', 1, 'two-user')], {
        run: {
          id: 'r2',
          conversation_id: 'c2',
          user_message_id: 'm2u',
          status: 'running',
          last_seq: 5,
          created_at: 'x',
          updated_at: 'y',
        },
        last_event_id: 'r2:5',
      }),
    };
    const chat = await renderChat();
    await act(async () => {
      chat.get().openPanel();
    });
    await flush();

    // The observer re-attaches strictly after the cursor (the initial
    // subscribe carries it as ?after= — ADR 0032 D6).
    expect(FakeEventSource.instances).toHaveLength(1);
    expect(FakeEventSource.instances[0].url).toBe('/api/v1/ai/runs/r2/events?after=r2%3A5');
    // The run state derives honestly: live, watermarked at the cursor.
    expect(chat.get().run.phase).toBe('streaming');
    expect(chat.get().run.watermark).toBe(5);
    expect(chat.get().active).toBe(true);

    const es = FakeEventSource.instances[0];
    // A replayed frame at/below the watermark changes NOTHING (dedup).
    await act(async () => {
      es.emit('message.delta', { text: 'stale ' }, 'r2:5');
    });
    expect(chat.get().run.streamedText).toBe('');
    // A strictly-newer frame applies.
    await act(async () => {
      es.emit('message.delta', { text: 'fresh ' }, 'r2:6');
    });
    expect(chat.get().run.streamedText).toBe('fresh ');
    // The terminal event closes the stream and reloads the transcript.
    await act(async () => {
      es.emit('run.finished', { finish_reason: 'stop' }, 'r2:7');
    });
    await flush();
    expect(es.closed).toBe(true);
    expect(chat.get().run.phase).toBe('completed');
    expect(chat.get().run.committed).toBe(true);
    expect(chat.get().active).toBe(false);
    // The committed answer reloads the transcript (the server is the
    // authority) — the probe AND the list-row re-pull ride the terminal
    // event (the row's updated_at moved; the first run stamped its
    // auto-title at admission).
    expect(paths()).toContain('/api/v1/ai/conversations/c2/messages');
    expect(paths()).toContain('/api/v1/ai/conversations/c2');
  });
});

describe('useChat — the per-principal last-selected hint', () => {
  it('a stale hint falls through; a visible hint wins across a remount', async () => {
    const c2 = conv('c2');
    const c1 = conv('c1');
    server.convs = [c2, c1];
    server.snapshots = {
      c2: snapshot(c2, [msg('m2u', 'c2', 1, 'two-user')]),
      c1: snapshot(c1, [msg('m1u', 'c1', 1, 'one-user')]),
    };
    // A hint for a conversation that no longer exists: the newest
    // active wins (never a wedge).
    localStorage.setItem('recuerdos.chat.lastConversation.user-1', 'ghost');
    const chat = await renderChat();
    await act(async () => {
      chat.get().openPanel();
    });
    await flush();
    expect(chat.get().conversationId).toBe('c2');

    // The user picks the older conversation; a REMOUNT (reload) reopens
    // on it — the hint is the only client-side selection memory.
    await act(async () => {
      chat.get().selectConversation('c1');
    });
    await flush();
    expect(localStorage.getItem('recuerdos.chat.lastConversation.user-1')).toBe('c1');

    await act(async () => {
      root.unmount();
    });
    container.remove();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    const chat2 = await renderChat();
    await act(async () => {
      chat2.get().openPanel();
    });
    await flush();
    expect(chat2.get().conversationId).toBe('c1');
    expect(chat2.get().messages.map((m) => m.content)).toEqual(['one-user']);
  });
});

describe('useChat — New chat + the archived conversation', () => {
  it('New chat creates an explicit empty conversation and selects it', async () => {
    const c1 = conv('c1');
    server.convs = [c1];
    server.snapshots = { c1: snapshot(c1, [msg('m1u', 'c1', 1, 'one-user')]) };
    const chat = await renderChat();
    await act(async () => {
      chat.get().openPanel();
    });
    await flush();

    await act(async () => {
      await chat.get().newConversation();
    });
    await flush();
    expect(server.createCount).toBe(1);
    const newId = chat.get().conversationId!;
    expect(newId).toBe('new-1');
    expect(chat.get().conversations.map((c) => c.id)).toEqual(['new-1', 'c1']);
    expect(chat.get().messages).toHaveLength(0); // an honest empty chat
    expect(chat.get().historyStatus).toBe('ready');
  });

  it('New chat REUSES an empty bound conversation (no litter; the nonce still fires)', async () => {
    const c1 = conv('c1');
    server.convs = [c1];
    server.snapshots = { c1: snapshot(c1, []) };
    const chat = await renderChat();
    await act(async () => {
      chat.get().openPanel();
    });
    await flush();
    const nonceBefore = chat.get().newChatNonce;
    await act(async () => {
      await chat.get().newConversation();
    });
    await flush();
    expect(server.createCount).toBe(0); // reuse — no second empty row
    expect(chat.get().newChatNonce).toBe(nonceBefore + 1); // the draft still clears
  });

  it('the FIRST send creates the conversation, resolves it READY and re-pulls its row at admission', async () => {
    server.convs = [];
    server.snapshots = {};
    const chat = await renderChat();
    await act(async () => {
      chat.get().openPanel();
    });
    await flush();
    expect(chat.get().conversationId).toBeNull(); // the honest empty bootstrap

    let sent = false;
    await act(async () => {
      sent = await chat.get().send('hello');
    });
    await flush();
    expect(sent).toBe(true);
    expect(chat.get().conversationId).toBe('new-1');
    expect(chat.get().conversations.map((c) => c.id)).toEqual(['new-1']);
    // The send-created state resolves to READY — the 'loading' default
    // has nothing to load (no snapshot will ever come) and must never
    // wedge the panel on a phantom loader.
    expect(chat.get().historyStatus).toBe('ready');
    // The admission re-pulls the LIST ROW (the server stamps the
    // deterministic auto-title there) and starts the run.
    expect(paths()).toContain('/api/v1/ai/conversations/new-1');
    expect(paths()).toContain('/api/v1/ai/conversations/new-1/runs');
    // The hint follows the first selection (per-principal).
    expect(localStorage.getItem('recuerdos.chat.lastConversation.user-1')).toBe('new-1');
  });

  it('an archived conversation: listed in the archived section, send answers the honest 409', async () => {
    const c1 = conv('c1');
    const c2 = conv('c2', { archived_at: '2026-12-31T00:00:00Z' });
    server.convs = [c1, c2];
    server.snapshots = {
      c1: snapshot(c1, [msg('m1u', 'c1', 1, 'one-user')]),
      c2: snapshot(c2, [msg('m2u', 'c2', 1, 'two-user')]),
    };
    const chat = await renderChat();
    await act(async () => {
      chat.get().openPanel();
    });
    await flush();
    expect(chat.get().conversationId).toBe('c1'); // newest ACTIVE binds

    await act(async () => {
      chat.get().selectConversation('c2');
    });
    await flush();
    expect(chat.get().archivedConversations.map((c) => c.id)).toEqual(['c2']);
    expect(chat.get().currentConversation?.archived_at).toBe('2026-12-31T00:00:00Z');
    // The read view still shows the transcript (archive is readable).
    expect(chat.get().messages.map((m) => m.content)).toEqual(['two-user']);

    // A send on the archived conversation: the server's honest 409
    // (conversation_archived) — never a silent drop, never a queued
    // durability claim.
    let sent = true;
    await act(async () => {
      sent = await chat.get().send('more');
    });
    await flush();
    expect(sent).toBe(false);
    expect(chat.get().sendError?.kind).toBe('generic');
    expect(paths()).toContain('/api/v1/ai/conversations/c2/runs');
  });

  it('archive + restore move the row across the sections (the PATCH answers)', async () => {
    const c1 = conv('c1');
    server.convs = [c1];
    server.snapshots = { c1: snapshot(c1, [msg('m1u', 'c1', 1, 'one-user')]) };
    const chat = await renderChat();
    await act(async () => {
      chat.get().openPanel();
    });
    await flush();

    await act(async () => {
      await chat.get().archiveConversation('c1');
    });
    await flush();
    expect(chat.get().conversations).toHaveLength(0);
    expect(chat.get().archivedConversations.map((c) => c.id)).toEqual(['c1']);
    // The bound conversation STAYS bound (its read view + a finishing
    // run keep displaying — archive never cancels).
    expect(chat.get().conversationId).toBe('c1');

    await act(async () => {
      await chat.get().restoreConversation('c1');
    });
    await flush();
    expect(chat.get().archivedConversations).toHaveLength(0);
    expect(chat.get().conversations.map((c) => c.id)).toEqual(['c1']);
  });
});
