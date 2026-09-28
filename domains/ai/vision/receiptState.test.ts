/**
 * The confirm/cancel state machine.
 *
 * This is the test that makes "never auto-write" a checked property rather than
 * an intention. The machine is pure, so every case here is reachable without a
 * driver, a database or a renderer: the question each case asks is *can this
 * action produce a write, and from what state?*
 */
import { describe, expect, it } from 'vitest';

import type { TurnEngine } from '../hooks/conversationState';
import type { ReceiptProposal } from './receiptProposal';
import {
  CONFIRMABLE_STATES,
  holdsProposal,
  isReceiptCaptureBusy,
  receiptCaptureReducer,
  type ReceiptCaptureAction,
  type ReceiptCaptureState,
} from './receiptState';

const ENGINE: TurnEngine = { kind: 'localModel', id: 'gemma-4-e2b-it', label: 'On-device model', reason: 'Gemma 4 E2B' };

const PROPOSAL: ReceiptProposal = {
  amount: 24.75,
  currency: 'EUR',
  dayKey: '2026-03-07',
  occurredAt: new Date(2026, 2, 7, 21, 45).getTime(),
  transactionTime: '21:45',
  kind: 'expense',
  merchantName: 'Mercadona',
  categoryId: 'cat-groceries',
  categoryName: 'Supermercado',
  receiptPath: 'file:///receipt.jpg',
  assumptions: [],
};

/** Every state the machine can be in, so "no path" claims are exhaustive. */
const ALL_STATES: Record<string, ReceiptCaptureState> = {
  idle: { kind: 'idle' },
  picking: { kind: 'picking' },
  preparing: { kind: 'preparing' },
  extracting: { kind: 'extracting', imageUri: 'file:///receipt.jpg' },
  proposal: { kind: 'proposal', proposal: PROPOSAL, engine: ENGINE },
  editing: { kind: 'editing', proposal: PROPOSAL, engine: ENGINE },
  saving: { kind: 'saving', proposal: PROPOSAL },
  saved: {
    kind: 'saved',
    saved: { id: 'tx-1', dayKey: '2026-03-07', amount: 24.75, currency: 'EUR', kind: 'expense', name: 'Mercadona', route: '/finance' },
  },
  needs_model: { kind: 'needs_model', engine: ENGINE, reasonKey: 'ai.receipt_no_api_key' },
  error: { kind: 'error', messageKey: 'errors.generic', message: 'nope', retry: 'extract' },
};

function reduce(state: ReceiptCaptureState, ...actions: ReceiptCaptureAction[]): ReceiptCaptureState {
  return actions.reduce(receiptCaptureReducer, state);
}

describe('the happy path', () => {
  it('walks capture → prepare → extract → proposal → saving → saved', () => {
    const afterCapture = reduce(ALL_STATES.idle, { type: 'pick' }, { type: 'picked', uri: 'file:///raw.jpg' });
    expect(afterCapture).toEqual({ kind: 'preparing' });

    const afterPrepare = reduce(afterCapture, { type: 'prepared', imageUri: 'file:///receipt.jpg' });
    expect(afterPrepare).toEqual({ kind: 'extracting', imageUri: 'file:///receipt.jpg' });

    const proposalState = reduce(afterPrepare, { type: 'proposal', proposal: PROPOSAL, engine: ENGINE });
    expect(proposalState).toEqual({ kind: 'proposal', proposal: PROPOSAL, engine: ENGINE });

    // A proposal on its own writes nothing: `proposal` is the resting state.
    expect(proposalState.kind).toBe('proposal');

    const saving = reduce(proposalState, { type: 'save', proposal: PROPOSAL });
    expect(saving).toEqual({ kind: 'saving', proposal: PROPOSAL });

    const saved = reduce(saving, {
      type: 'saved',
      saved: { id: 'tx-1', dayKey: '2026-03-07', amount: 24.75, currency: 'EUR', kind: 'expense', name: 'Mercadona', route: '/finance' },
    });
    expect(saved.kind).toBe('saved');
  });
});

describe('a write can only be requested from a proposal', () => {
  it('ignores `save` in every state that is not holding a proposal', () => {
    for (const [name, state] of Object.entries(ALL_STATES)) {
      if (name === 'proposal' || name === 'editing') continue;
      const next = receiptCaptureReducer(state, { type: 'save', proposal: PROPOSAL });
      expect(next, `\`save\` acted from ${name}`).toEqual(state);
    }
  });

  it('names exactly the two states a confirm is legal in', () => {
    expect([...CONFIRMABLE_STATES]).toEqual(['proposal', 'editing']);
    for (const [name, state] of Object.entries(ALL_STATES)) {
      expect(holdsProposal(state), `${name} should hold a proposal`).toBe(
        name === 'proposal' || name === 'editing',
      );
    }
  });

  it('reports a saved transaction only while a save is actually in flight', () => {
    // A late `saved` from a superseded attempt must not overwrite a fresh proposal.
    const withProposal = ALL_STATES.proposal;
    const late = reduce(withProposal, {
      type: 'saved',
      saved: { id: 'stale', dayKey: '2026-03-07', amount: 1, currency: 'EUR', kind: 'expense', name: null, route: '/finance' },
    });
    expect(late).toEqual(withProposal);

    const fresh = reduce(ALL_STATES.saving, {
      type: 'saved',
      saved: { id: 'tx-2', dayKey: '2026-03-07', amount: 24.75, currency: 'EUR', kind: 'expense', name: 'Mercadona', route: '/finance' },
    });
    expect(fresh.kind).toBe('saved');
  });
});

describe('cancel never writes', () => {
  it('returns to rest from every state except an in-flight write', () => {
    for (const [name, state] of Object.entries(ALL_STATES)) {
      if (name === 'saving') continue;
      expect(receiptCaptureReducer(state, { type: 'cancel' }), `cancel from ${name}`).toEqual({
        kind: 'idle',
      });
    }
  });

  it('refuses to abandon a write that is already in flight', () => {
    // Abandoning mid-write would leave the UI claiming nothing happened while a
    // row landed in the ledger.
    const saving = ALL_STATES.saving;
    expect(receiptCaptureReducer(saving, { type: 'cancel' })).toBe(saving);
  });

  it('refuses a new attachment while a write is in flight', () => {
    expect(receiptCaptureReducer(ALL_STATES.saving, { type: 'pick' })).toEqual(ALL_STATES.saving);
  });
});

describe('the editor', () => {
  it('only opens from a proposal, and only closes back into one', () => {
    expect(receiptCaptureReducer(ALL_STATES.proposal, { type: 'edit' }).kind).toBe('editing');
    expect(receiptCaptureReducer(ALL_STATES.editing, { type: 'endEdit' }).kind).toBe('proposal');
    expect(receiptCaptureReducer(ALL_STATES.idle, { type: 'edit' })).toEqual(ALL_STATES.idle);
    expect(receiptCaptureReducer(ALL_STATES.proposal, { type: 'endEdit' })).toEqual(ALL_STATES.proposal);
  });

  it('applies a live correction to the proposal on screen', () => {
    const edited = receiptCaptureReducer(ALL_STATES.editing, {
      type: 'patchEdits',
      edits: { amountText: '31,40', nameText: '' },
    });
    expect(edited.kind === 'editing' && edited.proposal.amount).toBe(31.4);
  });

  it('ignores a correction it cannot validate, leaving the proposal untouched', () => {
    for (const amountText of ['abc', '0', '-2', '.']) {
      const next = receiptCaptureReducer(ALL_STATES.editing, {
        type: 'patchEdits',
        edits: { amountText, nameText: '' },
      });
      expect(next, `"${amountText}" was applied`).toEqual(ALL_STATES.editing);
    }
  });

  it('ignores a correction made with no proposal on screen', () => {
    for (const state of [ALL_STATES.idle, ALL_STATES.extracting, ALL_STATES.saved]) {
      expect(
        receiptCaptureReducer(state, { type: 'patchEdits', edits: { amountText: '9', nameText: '' } }),
      ).toEqual(state);
    }
  });

  it('carries the corrected amount into the write, not the original', () => {
    const corrected = receiptCaptureReducer(ALL_STATES.proposal, {
      type: 'patchEdits',
      edits: { amountText: '31,40', nameText: '' },
    });
    const saving = receiptCaptureReducer(corrected, {
      type: 'save',
      proposal: corrected.kind === 'proposal' ? corrected.proposal : PROPOSAL,
    });
    expect(saving.kind === 'saving' && saving.proposal.amount).toBe(31.4);
  });
});

describe('no vision model available', () => {
  it('reports it from the states where an image was actually in flight', () => {
    for (const state of [ALL_STATES.extracting, ALL_STATES.preparing]) {
      const next = receiptCaptureReducer(state, {
        type: 'needsModel',
        engine: ENGINE,
        reasonKey: 'ai.receipt_no_api_key',
      });
      expect(next).toEqual({ kind: 'needs_model', engine: ENGINE, reasonKey: 'ai.receipt_no_api_key' });
    }
  });

  it('never reports it from a state where no image was being read', () => {
    for (const [name, state] of Object.entries(ALL_STATES)) {
      if (name === 'extracting' || name === 'preparing') continue;
      expect(
        receiptCaptureReducer(state, { type: 'needsModel', engine: ENGINE, reasonKey: 'ai.receipt_no_api_key' }),
        `needs_model acted from ${name}`,
      ).toEqual(state);
    }
  });

  it('carries the reason, so the UI can offer the manual path instead of pretending', () => {
    const refused = receiptCaptureReducer(ALL_STATES.extracting, {
      type: 'needsModel',
      engine: ENGINE,
      reasonKey: 'ai.receipt_no_vision_model',
    });
    expect(refused.kind === 'needs_model' && refused.reasonKey).toBe('ai.receipt_no_vision_model');
  });
});

describe('busy', () => {
  it('is true only while something is in flight, and false at rest', () => {
    for (const [name, state] of Object.entries(ALL_STATES)) {
      expect(isReceiptCaptureBusy(state), `${name} busy`).toBe(
        ['picking', 'preparing', 'extracting', 'saving'].includes(name),
      );
    }
  });
});
