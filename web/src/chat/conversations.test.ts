/**
 * conversations.test.ts — the multi-conversation plane's pure helpers:
 * the section split, the initial-selection rule (hint-wins-when-visible,
 * newest-active fallback, archived last, null when empty), the row
 * labels and the per-principal hint store (happy-dom's localStorage).
 */
// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import type { AiConversation } from './api';
import {
  clearConversationHint,
  conversationLabel,
  hintStorageKey,
  isArchived,
  pickInitialConversation,
  readConversationHint,
  removeConversation,
  splitConversations,
  upsertConversation,
  writeConversationHint,
} from './conversations';

function conv(id: string, over: Partial<AiConversation> = {}): AiConversation {
  return {
    id,
    created_at: '2026-12-30T00:00:00Z',
    updated_at: '2026-12-30T00:00:00Z',
    ...over,
  };
}

afterEach(() => {
  localStorage.clear();
});

describe('isArchived / splitConversations', () => {
  it('archived_at presence is the archive flag (empty string is not)', () => {
    expect(isArchived(conv('c1'))).toBe(false);
    expect(isArchived(conv('c2', { archived_at: '' }))).toBe(false);
    expect(isArchived(conv('c3', { archived_at: null }))).toBe(false);
    expect(isArchived(conv('c4', { archived_at: '2026-12-31T00:00:00Z' }))).toBe(true);
  });

  it('splits one list into sections, preserving the server order', () => {
    const a = conv('a');
    const b = conv('b', { archived_at: '2026-12-31T00:00:00Z' });
    const c = conv('c');
    const { active, archived } = splitConversations([a, b, c]);
    expect(active).toEqual([a, c]);
    expect(archived).toEqual([b]);
  });
});

describe('upsertConversation / removeConversation', () => {
  it('an updated row lands at its section head — the PATCH bumped updated_at (the server re-sorts newest first)', () => {
    const a = conv('a', { title: 'Old' });
    const b = conv('b');
    const c = conv('c');
    const out = upsertConversation([a, b, c], [], {
      ...c,
      title: 'New',
      updated_at: '2026-12-31T00:00:00Z',
    });
    expect(out.active.map((x) => x.id)).toEqual(['c', 'a', 'b']);
    expect(out.active[0].title).toBe('New');
    // No duplicate: the earlier copy was replaced, not appended.
    expect(out.active.filter((x) => x.id === 'c')).toHaveLength(1);
  });

  it('archiving moves the row across sections; un-archiving moves it back', () => {
    const a = conv('a');
    const b = conv('b');
    const archived = upsertConversation([a, b], [], { ...a, archived_at: '2026-12-31T00:00:00Z' });
    expect(archived.active.map((x) => x.id)).toEqual(['b']);
    expect(archived.archived.map((x) => x.id)).toEqual(['a']);
    const restored = upsertConversation(archived.active, archived.archived, {
      ...a,
      archived_at: null,
    });
    expect(restored.archived).toEqual([]);
    expect(restored.active.map((x) => x.id)).toEqual(['a', 'b']);
  });

  it('removes the row from both sections', () => {
    const a = conv('a');
    const b = conv('b', { archived_at: 'x' });
    const out = removeConversation([a], [b], 'a');
    expect(out.active).toEqual([]);
    expect(out.archived).toEqual([b]);
  });
});

describe('pickInitialConversation', () => {
  const newest = conv('newest');
  const older = conv('older');
  const archivedOnly = conv('arch-only', { archived_at: 'x' });
  const active = [newest, older];
  const archived = [archivedOnly];

  it('the hint wins when the hinted conversation is still visible', () => {
    expect(pickInitialConversation(active, archived, 'older')?.id).toBe('older');
    expect(pickInitialConversation(active, archived, 'arch-only')?.id).toBe('arch-only');
  });

  it('a stale hint falls through to the newest active', () => {
    expect(pickInitialConversation(active, archived, 'deleted-id')?.id).toBe('newest');
    expect(pickInitialConversation(active, archived, null)?.id).toBe('newest');
  });

  it('no active conversations: the newest archived one', () => {
    expect(pickInitialConversation([], archived, null)?.id).toBe('arch-only');
  });

  it('nothing at all: null (the honest empty state)', () => {
    expect(pickInitialConversation([], [], 'ghost')).toBeNull();
    expect(pickInitialConversation([], [], null)).toBeNull();
  });
});

describe('conversationLabel', () => {
  const UNTITLED = 'Untitled conversation';

  it('the title wins; blank/absent titles get the untitled copy', () => {
    expect(conversationLabel(conv('c', { title: 'Week plan' }), UNTITLED)).toBe('Week plan');
    expect(conversationLabel(conv('c', { title: '' }), UNTITLED)).toBe(UNTITLED);
    expect(conversationLabel(conv('c', { title: '   ' }), UNTITLED)).toBe(UNTITLED);
    expect(conversationLabel(conv('c'), UNTITLED)).toBe(UNTITLED);
  });
});

describe('the per-principal hint store', () => {
  it('is keyed by the user id (an account switch never reads another hint)', () => {
    expect(hintStorageKey('u1')).toBe('recuerdos.chat.lastConversation.u1');
    expect(hintStorageKey(null)).toBe('recuerdos.chat.lastConversation.anon');
    writeConversationHint('u1', 'conv-a');
    writeConversationHint('u2', 'conv-b');
    expect(readConversationHint('u1')).toBe('conv-a');
    expect(readConversationHint('u2')).toBe('conv-b');
  });

  it('an empty/absent hint reads as null; clear removes it', () => {
    expect(readConversationHint('u3')).toBeNull();
    writeConversationHint('u3', 'conv-c');
    expect(readConversationHint('u3')).toBe('conv-c');
    clearConversationHint('u3');
    expect(readConversationHint('u3')).toBeNull();
  });
});
