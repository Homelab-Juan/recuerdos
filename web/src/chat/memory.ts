/**
 * memory.ts — the M3 memory surface's pure helpers (ADR 0028; the M3b
 * review UI). Pure TypeScript: no React, no fetch, no copy imports —
 * the components map the shapes onto t() copy, exactly as proposal.ts
 * does for the M1c card (unit-tested here, rendered there).
 *
 * Two responsibilities:
 *
 *   - toMemoryItem/toMemoryItems: the snake_case WIRE shape (api.ts's
 *     AiMemory, mirroring openapi.yaml) onto the camelCase CLIENT
 *     shape the components consume — one mapping point, so a wire
 *     rename is a one-file change;
 *   - the review/display semantics mirroring the server: the review
 *     queue is the pending items, the active memory the live ones, and
 *     a topic carrying two live rows is a CONFLICT surfaced for
 *     review — never silently resolved (ADR 0028 §1.3).
 *
 * Ordering rule (the server is the authority): ListMemory returns
 * pending first, then recorded_at DESC, id ASC. These helpers SPLIT
 * the list by status and never re-sort it — the server's order rides
 * through untouched.
 */
import type {
  AiMemory,
  AiMemoryConfidence,
  AiMemoryKind,
  AiMemoryOrigin,
  AiMemoryStatus,
  AiMemoryVisibility,
} from './api';

/** The camelCase client shape of one memory revision. */
export interface MemoryItem {
  id: string;
  topicKey: string;
  kind: AiMemoryKind;
  status: AiMemoryStatus;
  revision: number;
  origin: AiMemoryOrigin;
  /** Inferred items only; approval never inherits it. */
  confidence?: AiMemoryConfidence;
  visibility: AiMemoryVisibility;
  statement: string;
  domainScope: string;
  sourceKind: 'user' | 'conversation';
  ownerUserId: string;
  /** Attribution for shared items (never private metadata). */
  ownerName?: string;
  /** A second live row on the same topic — surfaced, never resolved. */
  conflicting: boolean;
  recordedAt: string;
  updatedAt: string;
  validFrom?: string;
  validUntil?: string;
}

/** The one wire→client mapping point (snake_case → camelCase). */
export function toMemoryItem(wire: AiMemory): MemoryItem {
  const item: MemoryItem = {
    id: wire.id,
    topicKey: wire.topic_key,
    kind: wire.kind,
    status: wire.status,
    revision: wire.revision,
    origin: wire.origin,
    visibility: wire.visibility,
    statement: wire.statement,
    domainScope: wire.domain_scope,
    sourceKind: wire.source_kind,
    ownerUserId: wire.owner_user_id,
    conflicting: wire.conflicting,
    recordedAt: wire.recorded_at,
    updatedAt: wire.updated_at,
  };
  if (wire.confidence !== undefined) item.confidence = wire.confidence;
  if (wire.owner_name !== undefined) item.ownerName = wire.owner_name;
  if (wire.valid_from !== undefined) item.validFrom = wire.valid_from;
  if (wire.valid_until !== undefined) item.validUntil = wire.valid_until;
  return item;
}

export function toMemoryItems(wire: AiMemory[]): MemoryItem[] {
  return wire.map(toMemoryItem);
}

/**
 * The review queue: the pending items (AI captures awaiting the
 * person's decision — ADR 0028 §1.9). Server order preserved (the
 * server lists pending first); never re-sorted client-side.
 */
export function reviewQueue(items: MemoryItem[]): MemoryItem[] {
  return items.filter((item) => item.status === 'pending');
}

/**
 * The active memory: the live items (the asserted ones + other
 * members' shared ones). Server order preserved.
 */
export function activeMemory(items: MemoryItem[]): MemoryItem[] {
  return items.filter((item) => item.status === 'live');
}

/** True while the item is a pending AI capture awaiting review. */
export function isPendingReview(item: MemoryItem): boolean {
  return item.status === 'pending';
}

/** True when the item is an AI-suggested capture (the inferred label +
 *  the default-private marker ride on this; user-declared items are
 *  asserted and never confidence-scored). */
export function isInferred(item: MemoryItem): boolean {
  return item.origin === 'ai_inferred';
}

/** True when the item carries household visibility (server-derived;
 *  shared items render with the owner's attribution). */
export function isShared(item: MemoryItem): boolean {
  return item.visibility === 'shared';
}

/** True when the item belongs to someone else (a member's shared
 *  item): the UI shows attribution, never the owner's private data,
 *  and offers no mutation (owner-only rights — the M3 default). */
export function isForeignShared(item: MemoryItem, selfUserId: string): boolean {
  return item.ownerUserId !== selfUserId;
}

/**
 * Conflicts, surfaced never silently resolved: the live items grouped
 * by topic; only topics carrying MORE THAN ONE live row survive (a
 * conflict to review — resolve by revising or rejecting one row).
 * Insertion-ordered (the server's list order), so the render is
 * deterministic.
 */
export function conflictingTopics(items: MemoryItem[]): Map<string, MemoryItem[]> {
  const byTopic = new Map<string, MemoryItem[]>();
  for (const item of items) {
    if (item.status !== 'live') continue;
    const list = byTopic.get(item.topicKey);
    if (list) list.push(item);
    else byTopic.set(item.topicKey, [item]);
  }
  for (const topic of Array.from(byTopic.keys())) {
    if ((byTopic.get(topic)?.length ?? 0) < 2) byTopic.delete(topic);
  }
  return byTopic;
}