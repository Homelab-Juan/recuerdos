/**
 * conversations.ts — the multi-conversation plane's PURE helpers
 * (ADR 0032 D1/D6): the list split, the initial-selection rule, the
 * row labels and the per-principal last-selected hint. No React, no
 * fetch: every function here is deterministic over its arguments so
 * the selection rule is unit-testable (the hint store is the only
 * I/O, and it degrades to null when localStorage is absent).
 *
 * The server's list order is the contract (newest first) — the helpers
 * NEVER re-sort; they pick from the given order.
 */
import type { AiConversation } from './api';

/** A conversation is archived exactly when its archived_at stamp is
 *  present (archive is reversible metadata — ADR 0032 D1). */
export function isArchived(conv: AiConversation): boolean {
  return conv.archived_at != null && conv.archived_at !== '';
}

/** Split one list (the server's order preserved, newest first) into
 *  the active and archived sections. */
export function splitConversations(convs: AiConversation[]): {
  active: AiConversation[];
  archived: AiConversation[];
} {
  const active: AiConversation[] = [];
  const archived: AiConversation[] = [];
  for (const conv of convs) {
    (isArchived(conv) ? archived : active).push(conv);
  }
  return { active, archived };
}

/**
 * Put one (possibly changed) conversation into the right section: the
 * row REPLACES any earlier copy and lands at its section's head — a
 * PATCH bumps updated_at, and the server's list order is newest-first
 * by updated_at, so a client-side update mirrors the same order (a
 * rename/archive never leaves a duplicate behind).
 */
export function upsertConversation(
  active: AiConversation[],
  archived: AiConversation[],
  conv: AiConversation,
): { active: AiConversation[]; archived: AiConversation[] } {
  const strip = (list: AiConversation[]) => list.filter((c) => c.id !== conv.id);
  const nextActive = strip(active);
  const nextArchived = strip(archived);
  if (isArchived(conv)) return { active: nextActive, archived: [conv, ...nextArchived] };
  return { active: [conv, ...nextActive], archived: nextArchived };
}

/** Remove one conversation from both sections (the deletion path). */
export function removeConversation(
  active: AiConversation[],
  archived: AiConversation[],
  id: string,
): { active: AiConversation[]; archived: AiConversation[] } {
  return {
    active: active.filter((c) => c.id !== id),
    archived: archived.filter((c) => c.id !== id),
  };
}

/**
 * The initial-selection rule (ADR 0032 D1/D6): the per-principal hint
 * wins WHEN the hinted conversation is still visible (in either
 * section); otherwise the newest ACTIVE conversation; otherwise the
 * newest archived one; null when there are none. `hint` is the stored
 * conversation id (or null/unknown) — a stale hint never wedges the
 * bootstrap.
 */
export function pickInitialConversation(
  active: AiConversation[],
  archived: AiConversation[],
  hint: string | null,
): AiConversation | null {
  if (hint) {
    const hinted =
      active.find((c) => c.id === hint) ?? archived.find((c) => c.id === hint);
    if (hinted) return hinted;
  }
  return active[0] ?? archived[0] ?? null;
}

/**
 * The row label: the conversation's title when it carries one (the
 * server's deterministic first-message excerpt or an explicit rename),
 * the shared "untitled" copy otherwise. The copy rides in as an
 * argument — the helper stays pure over its inputs.
 */
export function conversationLabel(conv: AiConversation, untitled: string): string {
  const title = conv.title?.trim();
  return title !== undefined && title !== '' ? title : untitled;
}

// ---------- the per-principal last-selected hint (localStorage) ----------
//
// A principal-safe HINT ONLY (an opaque conversation id — never a
// transcript fragment), keyed by the authenticated user id so an
// account switch never replays another user's selection. Absent
// storage (SSR / a privacy-hardened browser) degrades to null: the
// bootstrap then falls to the newest-active rule.

const HINT_PREFIX = 'recuerdos.chat.lastConversation.';

export function hintStorageKey(userId: string | null | undefined): string {
  return `${HINT_PREFIX}${userId ?? 'anon'}`;
}

export function readConversationHint(userId: string | null | undefined): string | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const v = localStorage.getItem(hintStorageKey(userId));
    return v !== null && v !== '' ? v : null;
  } catch {
    return null;
  }
}

export function writeConversationHint(userId: string | null | undefined, convId: string): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(hintStorageKey(userId), convId);
  } catch {
    /* a lost hint degrades to the newest-active rule — never fatal */
  }
}

export function clearConversationHint(userId: string | null | undefined): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.removeItem(hintStorageKey(userId));
  } catch {
    /* best-effort */
  }
}
