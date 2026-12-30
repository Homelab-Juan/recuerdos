/**
 * proposal.ts — the chat proposal card's pure helpers (M1c, ADR 0027
 * D6; ADR 0026 S5b). Pure TypeScript: no React, no fetch, no copy
 * imports — the card component maps the shapes onto t() copy, exactly
 * as runtime.ts does for the run state machine (unit-tested here,
 * rendered there; the coach's selectionRows/toolLine rule).
 *
 * The decision semantics mirror the server (harness_runtime.go
 * ResolveProposal): the model proposed, the person decides; an applied
 * or rejected change stands (a decision is terminal per change), a
 * conflict keeps the proposal decidable, and a stale proposal is not
 * decidable at all (retry starts a new run — DESIGN §5.1).
 */
import type { AiProposal, AiProposalChange, AiProposalOutcome, AiReview } from './api';

export type ProposalSelection = Record<string, 'accepted' | 'rejected'>;

/** True while the proposal awaits the person's decision. A stale or
 *  resolved proposal is not decidable (stale: the run retracted;
 *  resolved: every change is settled). */
export function isDecidable(proposal: AiProposal): boolean {
  return proposal.status === 'pending';
}

/**
 * The initial per-row selection. Undecided rows start accepted — the
 * model's proposal is the default yes and the person flips rows (the
 * coach's useSelection rule). A decided row pre-fills from its outcome:
 * applied → accepted, rejected → rejected (the record stands; the row
 * simply shows what happened).
 */
export function initialSelection(proposal: AiProposal): ProposalSelection {
  const selection: ProposalSelection = {};
  for (const change of proposal.changes) {
    const outcome = proposal.outcomes[change.id]?.outcome;
    selection[change.id] = outcome === 'rejected' ? 'rejected' : 'accepted';
  }
  return selection;
}

/**
 * The decision payload for one confirm click: every row WITHOUT a
 * terminal outcome (applied/rejected), at its current selection.
 * Decided rows are never re-sent — their record stands. A row the
 * person left undecided (not in the selection at all) stays pending:
 * the proposal simply does not resolve while it waits.
 */
export function decisionPayload(
  proposal: AiProposal,
  selection: ProposalSelection,
): { accepted: string[]; rejected: string[] } {
  const accepted: string[] = [];
  const rejected: string[] = [];
  for (const change of proposal.changes) {
    const outcome = proposal.outcomes[change.id]?.outcome;
    if (outcome === 'applied' || outcome === 'rejected') continue;
    const value = selection[change.id];
    if (value === 'accepted') accepted.push(change.id);
    else if (value === 'rejected') rejected.push(change.id);
  }
  return { accepted, rejected };
}

/** What a change's outcome means on the card row. `settled` rows are
 *  decided (applied/rejected) and offer no buttons; a conflict is NOT
 *  settled — it carries the write's own honest text and the row keeps
 *  its decision (confirm again; no re-apply-on-latest flow). */
export function outcomeView(outcome: AiProposalOutcome | undefined): {
  settled: boolean;
  kind: 'applied' | 'rejected' | 'conflict' | 'pending';
  message: string;
} {
  switch (outcome?.outcome) {
    case 'applied':
      return { settled: true, kind: 'applied', message: '' };
    case 'rejected':
      return { settled: true, kind: 'rejected', message: '' };
    case 'conflict':
      return { settled: false, kind: 'conflict', message: outcome.message?.trim() ?? '' };
    default:
      return { settled: false, kind: 'pending', message: '' };
  }
}

/**
 * One line describing a proposed change: the description the server
 * attached (the card line, describeProposedTool's harness vocabulary),
 * else the tool's own name — honest, never a wrong guess (the coach's
 * toolLine rule).
 */
export function changeLine(change: AiProposalChange): string {
  const desc = change.description?.trim();
  return desc !== undefined && desc !== '' ? desc : change.tool;
}

/** The review record's view on the card (M7, ADR 0027 D6). `verdict`
 *  is the record's own vocabulary (supports/concerns/unclear — data,
 *  like the flag kinds and notes) or `unavailable` for a failed
 *  record (the honest absence — never a silent pass). Flags are
 *  display-bounded (3) with the remainder counted; the server's cap
 *  (8) is the record's bound, this is the card's. */
export interface ReviewView {
  verdict: string;
  note: string;
  flags: { kind: string; note: string }[];
  moreFlags: number;
}

/**
 * The proposal's review line, or null when no record exists (absent ≡
 * not yet reviewed — no line, the honest empty state). The review
 * INFORMS: the card still asks (the review never decides).
 */
export function reviewView(review: AiReview | null | undefined): ReviewView | null {
  if (!review) return null;
  if (review.state !== 'ok') {
    return { verdict: 'unavailable', note: '', flags: [], moreFlags: 0 };
  }
  const valid = (review.flags ?? []).filter((f) => f.kind.trim() !== '');
  const flags = valid.slice(0, 3).map((f) => ({ kind: f.kind.trim(), note: (f.note ?? '').trim() }));
  const note = (review.note ?? '').trim();
  return {
    verdict: review.verdict ?? 'unclear',
    note,
    flags,
    moreFlags: Math.max(0, valid.length - flags.length),
  };
}

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? '' : 's'}`;
}

/**
 * A bounded, honest preview of a change's args for the card row: what
 * the write is about (the plan name + exercise count), the target
 * plan/revision when the write edits one, the preference's kind +
 * subject, the annotation's session. Unknown shapes degrade to '' —
 * the description carries the row (the args are never the whole story).
 */
export function argsSummary(change: AiProposalChange): string {
  const args = change.args ?? {};
  const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
  const parts: string[] = [];

  const name = text(args.name);
  if (name !== '') parts.push(`“${name}”`);
  if (Array.isArray(args.exercises)) {
    parts.push(plural(args.exercises.length, 'exercise'));
  }

  const planId = text(args.plan_id);
  if (planId !== '') parts.push(`plan ${planId}`);
  if (typeof args.revision === 'number' && Number.isInteger(args.revision)) {
    parts.push(`rev ${args.revision}`);
  }

  const kind = text(args.kind);
  const subject = text(args.subject);
  if (kind !== '' || subject !== '') {
    parts.push([kind, subject].filter((s) => s !== '').join(' · '));
  }

  // The M3 capture_memory proposal: the topic + the statement's shape
  // (a bounded preview — the statement itself is the card's subject,
  // the topic is what the row is ABOUT).
  const topic = text(args.topic);
  if (topic !== '') parts.push(`topic “${topic}”`);

  const sessionId = text(args.session_id);
  if (sessionId !== '') parts.push(`session ${sessionId}`);

  return parts.join(' · ');
}
