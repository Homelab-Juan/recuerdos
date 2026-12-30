/**
 * proposal.test.ts — the M1c card helpers' unit suite (the coach's
 * selectionRows/toolLine rule: the decision-list logic is unit-tested,
 * the component only renders it). Pure functions over the wire shapes;
 * no React, no fetch.
 */
import { describe, expect, it } from 'vitest';
import type { AiProposal, AiReview } from './api';
import {
  argsSummary,
  changeLine,
  decisionPayload,
  initialSelection,
  isDecidable,
  outcomeView,
  reviewView,
} from './proposal';

function proposal(overrides: Partial<AiProposal> = {}): AiProposal {
  return {
    id: 'prop-1',
    run_id: 'run-1',
    conversation_id: 'conv-1',
    status: 'pending',
    changes: [
      { id: 'ch-1', tool: 'create_plan', description: 'Create a plan', args: { name: 'My plan', exercises: [{ id: '1' }] } },
      { id: 'ch-2', tool: 'set_preference', description: 'Set a preference', args: { kind: 'equipment', subject: 'bench' } },
    ],
    outcomes: {},
    created_at: '2026-12-30T00:00:00Z',
    ...overrides,
  };
}

describe('isDecidable', () => {
  it('pending is decidable; stale and resolved are not', () => {
    expect(isDecidable(proposal())).toBe(true);
    expect(isDecidable(proposal({ status: 'stale' }))).toBe(false);
    expect(isDecidable(proposal({ status: 'resolved' }))).toBe(false);
  });
});

describe('initialSelection', () => {
  it('undecided rows start accepted — the proposal is the default yes', () => {
    expect(initialSelection(proposal())).toEqual({ 'ch-1': 'accepted', 'ch-2': 'accepted' });
  });

  it('decided rows pre-fill from their outcome (the record stands)', () => {
    const p = proposal({
      outcomes: {
        'ch-1': { outcome: 'applied' },
        'ch-2': { outcome: 'rejected' },
      },
    });
    expect(initialSelection(p)).toEqual({ 'ch-1': 'accepted', 'ch-2': 'rejected' });
  });

  it('a conflict keeps the row decidable (starts accepted)', () => {
    const p = proposal({ outcomes: { 'ch-1': { outcome: 'conflict', message: 'stale' } } });
    expect(initialSelection(p)['ch-1']).toBe('accepted');
  });
});

describe('decisionPayload', () => {
  it('sends every undecided row at its current selection', () => {
    const p = proposal();
    expect(decisionPayload(p, { 'ch-1': 'accepted', 'ch-2': 'rejected' })).toEqual({
      accepted: ['ch-1'],
      rejected: ['ch-2'],
    });
  });

  it('never re-sends a decided row (applied/rejected stand)', () => {
    const p = proposal({
      outcomes: { 'ch-1': { outcome: 'applied' }, 'ch-2': { outcome: 'rejected' } },
    });
    expect(decisionPayload(p, { 'ch-1': 'rejected', 'ch-2': 'accepted' })).toEqual({
      accepted: [],
      rejected: [],
    });
  });

  it('a row outside the selection stays pending (the proposal does not resolve)', () => {
    const p = proposal();
    expect(decisionPayload(p, { 'ch-1': 'accepted' })).toEqual({
      accepted: ['ch-1'],
      rejected: [],
    });
  });

  it('a conflicted row is still decidable — it rides the next decision', () => {
    const p = proposal({ outcomes: { 'ch-1': { outcome: 'conflict', message: 'stale plan revision' } } });
    expect(decisionPayload(p, { 'ch-1': 'accepted', 'ch-2': 'rejected' })).toEqual({
      accepted: ['ch-1'],
      rejected: ['ch-2'],
    });
  });
});

describe('outcomeView', () => {
  it('maps the four outcomes onto their row shape', () => {
    expect(outcomeView(undefined)).toEqual({ settled: false, kind: 'pending', message: '' });
    expect(outcomeView({ outcome: 'pending' })).toEqual({ settled: false, kind: 'pending', message: '' });
    expect(outcomeView({ outcome: 'applied' })).toEqual({ settled: true, kind: 'applied', message: '' });
    expect(outcomeView({ outcome: 'rejected' })).toEqual({ settled: true, kind: 'rejected', message: '' });
  });

  it('a conflict is NOT settled and carries the write\'s own text', () => {
    const view = outcomeView({ outcome: 'conflict', message: 'stale plan revision' });
    expect(view.settled).toBe(false);
    expect(view.kind).toBe('conflict');
    expect(view.message).toBe('stale plan revision');
  });

  it('a conflict without a message degrades to empty (the copy fills in)', () => {
    expect(outcomeView({ outcome: 'conflict' }).message).toBe('');
  });
});

describe('changeLine', () => {
  it('prefers the server\'s card line', () => {
    expect(changeLine({ id: 'c', tool: 'create_plan', description: 'Create a plan' })).toBe('Create a plan');
  });

  it('falls back to the tool\'s own name — honest, never a wrong guess', () => {
    expect(changeLine({ id: 'c', tool: 'annotate_session' })).toBe('annotate_session');
    expect(changeLine({ id: 'c', tool: 'set_preference', description: '   ' })).toBe('set_preference');
  });
});

describe('argsSummary', () => {
  it('summarises a plan write: name + exercise count', () => {
    expect(
      argsSummary({ id: 'c', tool: 'create_plan', args: { name: 'My plan', exercises: [{ id: '1' }, { id: '2' }] } }),
    ).toBe('“My plan” · 2 exercises');
  });

  it('summarises an edit write: plan id + revision', () => {
    expect(
      argsSummary({ id: 'c', tool: 'update_plan', args: { plan_id: 'p-9', revision: 2 } }),
    ).toBe('plan p-9 · rev 2');
  });

  it('summarises a preference write: kind · subject', () => {
    expect(
      argsSummary({ id: 'c', tool: 'set_preference', args: { kind: 'equipment', subject: 'bench' } }),
    ).toBe('equipment · bench');
  });

  it('summarises an annotation write: the session', () => {
    expect(argsSummary({ id: 'c', tool: 'annotate_session', args: { session_id: 's-1' } })).toBe('session s-1');
  });

  it('summarises the M3 capture_memory write: kind · topic', () => {
    expect(
      argsSummary({
        id: 'c',
        tool: 'capture_memory',
        args: { topic: 'diet', kind: 'preference', statement: 'Prefers olive oil.' },
      }),
    ).toBe('preference · topic “diet”');
  });

  it('unknown shapes degrade to empty — the description carries the row', () => {
    expect(argsSummary({ id: 'c', tool: 'whatever' })).toBe('');
    expect(argsSummary({ id: 'c', tool: 'whatever', args: { nested: { deep: 1 } } })).toBe('');
  });
});

// ---------- the M7 review line (ADR 0027 D6) ----------

function review(overrides: Partial<AiReview> = {}): AiReview {
  return {
    id: 'rev-1',
    target_kind: 'proposal',
    target_id: 'prop-1',
    state: 'ok',
    verdict: 'supports',
    flags: [],
    note: 'the proposal follows the answer',
    provider_class: 'fake',
    model_id: 'fake-model',
    created_at: '2026-12-30T00:00:00Z',
    updated_at: '2026-12-30T00:00:00Z',
    ...overrides,
  };
}

describe('reviewView', () => {
  it('no record means no line (absent ≡ not yet reviewed)', () => {
    expect(reviewView(undefined)).toBeNull();
    expect(reviewView(null)).toBeNull();
  });

  it('a failed record is the honest absence — unavailable, never a silent pass', () => {
    const view = reviewView(review({ state: 'failed', verdict: undefined, note: '', failure_class: 'provider' }));
    expect(view).not.toBeNull();
    expect(view?.verdict).toBe('unavailable');
    expect(view?.note).toBe('');
    expect(view?.flags).toEqual([]);
  });

  it('an ok record carries the verdict, the note and the flags as-is', () => {
    const view = reviewView(
      review({
        verdict: 'concerns',
        flags: [{ kind: 'scope', note: 'exceeds the question' }],
        note: 'one concern',
      }),
    );
    expect(view?.verdict).toBe('concerns');
    expect(view?.note).toBe('one concern');
    expect(view?.flags).toEqual([{ kind: 'scope', note: 'exceeds the question' }]);
    expect(view?.moreFlags).toBe(0);
  });

  it('the flags are display-bounded with the remainder counted', () => {
    const flags = Array.from({ length: 8 }, (_, i) => ({ kind: `k${i}`, note: `n${i}` }));
    const view = reviewView(review({ verdict: 'concerns', flags }));
    expect(view?.flags).toHaveLength(3);
    expect(view?.moreFlags).toBe(5);
  });

  it('a flag without a kind is dropped (the record keeps it; the card does not)', () => {
    const view = reviewView(
      review({ verdict: 'concerns', flags: [{ kind: '  ', note: 'x' }, { kind: 'scope' }] }),
    );
    expect(view?.flags).toEqual([{ kind: 'scope', note: '' }]);
  });
});
