/**
 * memory.test.ts — the M3 memory helpers' unit suite (the same rule as
 * proposal.test.ts: the decision/label logic is unit-tested, the
 * component only renders it). Pure functions over the wire shapes; no
 * React, no fetch.
 */
import { describe, expect, it } from 'vitest';
import type { AiMemory } from './api';
import {
  activeMemory,
  conflictingTopics,
  isForeignShared,
  isInferred,
  isPendingReview,
  isShared,
  reviewQueue,
  toMemoryItem,
  toMemoryItems,
  type MemoryItem,
} from './memory';

function wire(overrides: Partial<AiMemory> = {}): AiMemory {
  return {
    id: 'mem-1',
    topic_key: 'diet',
    kind: 'preference',
    status: 'live',
    revision: 1,
    origin: 'user_declared',
    visibility: 'private',
    statement: 'Prefers olive oil.',
    domain_scope: 'health',
    source_kind: 'user',
    owner_user_id: 'u-1',
    conflicting: false,
    recorded_at: '2026-12-30T00:00:00Z',
    updated_at: '2026-12-30T00:00:00Z',
    ...overrides,
  };
}

function item(overrides: Partial<MemoryItem> = {}): MemoryItem {
  return { ...toMemoryItem(wire()), ...overrides };
}

describe('toMemoryItem', () => {
  it('maps every field snake_case wire → camelCase client', () => {
    const mapped = toMemoryItem(
      wire({
        confidence: 'low',
        owner_name: 'alice',
        valid_from: '2026-01-01T00:00:00Z',
        valid_until: '2026-12-31T00:00:00Z',
        details: { a: 1 },
        entity_refs: ['r'],
        supersedes: 'mem-0',
        superseded_by: 'mem-2',
        source_run_id: 'run-1',
        source_conversation_id: 'conv-1',
        source_message_id: 'msg-1',
        source_tool: 'capture_memory',
        deleted_at: '2026-12-30T00:00:00Z',
      }),
    );
    expect(mapped).toEqual({
      id: 'mem-1',
      topicKey: 'diet',
      kind: 'preference',
      status: 'live',
      revision: 1,
      origin: 'user_declared',
      confidence: 'low',
      visibility: 'private',
      statement: 'Prefers olive oil.',
      domainScope: 'health',
      sourceKind: 'user',
      ownerUserId: 'u-1',
      ownerName: 'alice',
      conflicting: false,
      recordedAt: '2026-12-30T00:00:00Z',
      updatedAt: '2026-12-30T00:00:00Z',
      validFrom: '2026-01-01T00:00:00Z',
      validUntil: '2026-12-31T00:00:00Z',
    });
  });

  it('omits the optional fields the wire omits (no undefined-valued keys)', () => {
    const mapped = toMemoryItem(wire());
    expect('confidence' in mapped).toBe(false);
    expect('ownerName' in mapped).toBe(false);
    expect('validFrom' in mapped).toBe(false);
    expect('validUntil' in mapped).toBe(false);
  });

  it('maps a whole list in order (the server\'s order rides through)', () => {
    const mapped = toMemoryItems([
      wire({ id: 'a', status: 'pending', origin: 'ai_inferred' }),
      wire({ id: 'b' }),
    ]);
    expect(mapped.map((m) => m.id)).toEqual(['a', 'b']);
    expect(mapped[0]!.origin).toBe('ai_inferred');
  });
});

describe('reviewQueue / activeMemory', () => {
  it('splits by status and PRESERVES the server order (never re-sorts)', () => {
    // The server lists pending first, then live by recorded_at DESC.
    const list = [
      item({ id: 'p1', status: 'pending' }),
      item({ id: 'p2', status: 'pending' }),
      item({ id: 'l1', status: 'live' }),
      item({ id: 'l2', status: 'live' }),
    ];
    expect(reviewQueue(list).map((m) => m.id)).toEqual(['p1', 'p2']);
    expect(activeMemory(list).map((m) => m.id)).toEqual(['l1', 'l2']);
  });

  it('rejected/superseded/deleted items are in neither list (hidden ≡ missing)', () => {
    const list = [
      item({ id: 'r', status: 'rejected' }),
      item({ id: 's', status: 'superseded' }),
      item({ id: 'd', status: 'deleted' }),
    ];
    expect(reviewQueue(list)).toEqual([]);
    expect(activeMemory(list)).toEqual([]);
  });

  it('an empty list is empty (no null crash)', () => {
    expect(reviewQueue([])).toEqual([]);
    expect(activeMemory([])).toEqual([]);
  });
});

describe('item predicates', () => {
  it('pending review = the pending status only', () => {
    expect(isPendingReview(item({ status: 'pending', origin: 'ai_inferred' }))).toBe(true);
    expect(isPendingReview(item({ status: 'live' }))).toBe(false);
    expect(isPendingReview(item({ status: 'rejected' }))).toBe(false);
  });

  it('inferred = the ai_inferred origin (user-declared is asserted)', () => {
    expect(isInferred(item({ origin: 'ai_inferred' }))).toBe(true);
    expect(isInferred(item({ origin: 'user_declared' }))).toBe(false);
  });

  it('shared rides the server-derived visibility', () => {
    expect(isShared(item({ visibility: 'shared' }))).toBe(true);
    expect(isShared(item({ visibility: 'private' }))).toBe(false);
  });

  it('foreign shared = another owner\'s item (attribution, no mutation)', () => {
    const shared = item({ ownerUserId: 'u-2', visibility: 'shared' });
    expect(isForeignShared(shared, 'u-1')).toBe(true);
    expect(isForeignShared(item({ ownerUserId: 'u-1' }), 'u-1')).toBe(false);
  });
});

describe('conflictingTopics', () => {
  it('a topic with two live rows is a conflict — surfaced, never resolved', () => {
    const map = conflictingTopics([
      item({ id: 'a', topicKey: 'diet' }),
      item({ id: 'b', topicKey: 'diet' }),
    ]);
    expect(map.size).toBe(1);
    expect(map.get('diet')?.map((m) => m.id)).toEqual(['a', 'b']);
  });

  it('a single live row per topic is not a conflict', () => {
    const map = conflictingTopics([
      item({ id: 'a', topicKey: 'diet' }),
      item({ id: 'b', topicKey: 'training' }),
    ]);
    expect(map.size).toBe(0);
  });

  it('only LIVE rows count (pending/superseded leave the conflict math)', () => {
    const map = conflictingTopics([
      item({ id: 'a', topicKey: 'diet', status: 'live' }),
      item({ id: 'b', topicKey: 'diet', status: 'pending', origin: 'ai_inferred' }),
      item({ id: 'c', topicKey: 'diet', status: 'superseded' }),
    ]);
    expect(map.size).toBe(0);
  });

  it('the server-flagged conflicting marker rides through the mapping', () => {
    const mapped = toMemoryItem(wire({ conflicting: true }));
    expect(mapped.conflicting).toBe(true);
  });

  it('deterministic: the map follows the server list order', () => {
    const map = conflictingTopics([
      item({ id: 'z', topicKey: 'zebra' }),
      item({ id: 'z2', topicKey: 'zebra' }),
      item({ id: 'a', topicKey: 'apple' }),
      item({ id: 'a2', topicKey: 'apple' }),
    ]);
    expect(Array.from(map.keys())).toEqual(['zebra', 'apple']);
  });

  it('an empty list has no conflicts', () => {
    expect(conflictingTopics([]).size).toBe(0);
  });
});