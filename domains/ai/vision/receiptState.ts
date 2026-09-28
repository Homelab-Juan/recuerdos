/**
 * capture → extract → confirm → write, as a pure reducer.
 *
 * The state lives apart from the effects so the one property that matters can be
 * asserted on its own: **there is no path from an image to a write that does not
 * pass through `proposal` or `editing` and a `save` action.** `save` is a no-op in
 * every other state, so neither a driver that returns twice, a re-render, a
 * double-tap, nor a future refactor that calls `confirm()` eagerly can commit
 * anything the reader did not see.
 *
 * That is also why the machine carries no promises and touches no repositories:
 * `useReceiptCapture.ts` owns the effects and feeds this the results.
 */
import type { TurnEngine } from '../hooks/conversationState';
import type { ReceiptSaved } from './commitReceipt';
import { withReceiptEdits, type ReceiptEdits, type ReceiptProposal } from './receiptProposal';

/** The two states a write may be requested from. */
export const CONFIRMABLE_STATES = ['proposal', 'editing'] as const;
export type ConfirmableState = (typeof CONFIRMABLE_STATES)[number];
export type ReceiptCaptureState =
  | { kind: 'idle' }
  /** The system picker or the clipboard is open. */
  | { kind: 'picking' }
  /** Downscaling the image through the shared processor. */
  | { kind: 'preparing' }
  /** A vision driver is reading the image. */
  | { kind: 'extracting'; imageUri: string }
  /** A proposal is on screen. Nothing is written. */
  | { kind: 'proposal'; proposal: ReceiptProposal; engine: TurnEngine }
  /** Same, with the amount/name fields open for correction. */
  | { kind: 'editing'; proposal: ReceiptProposal; engine: TurnEngine }
  | { kind: 'saving'; proposal: ReceiptProposal }
  | { kind: 'saved'; saved: ReceiptSaved }
  /** No vision model, or no key for the cloud one. The manual path is offered. */
  | { kind: 'needs_model'; engine: TurnEngine; reasonKey: string }
  | {
      kind: 'error';
      messageKey: string;
      message: string;
      /** What the reader can try again. `null` when there is nothing to retry. */
      retry: 'extract' | 'save' | null;
    };

export type ReceiptCaptureAction =
  | { type: 'pick' }
  | { type: 'picked'; uri: string }
  | { type: 'prepared'; imageUri: string }
  | { type: 'proposal'; proposal: ReceiptProposal; engine: TurnEngine }
  | { type: 'edit' }
  | { type: 'endEdit' }
  /** Live correction from the editor. An invalid value is ignored, not applied. */
  | { type: 'patchEdits'; edits: ReceiptEdits }
  | { type: 'save'; proposal: ReceiptProposal }
  | { type: 'saved'; saved: ReceiptSaved }
  | { type: 'needsModel'; engine: TurnEngine; reasonKey: string }
  | { type: 'fail'; messageKey: string; message: string; retry: 'extract' | 'save' | null }
  | { type: 'cancel' };

/** The states that carry a proposal the reader has already been shown. */
export type ReceiptProposalState = Extract<
  ReceiptCaptureState,
  { kind: 'proposal' | 'editing' | 'saving' }
>;

/** True when the current state is holding a proposal the reader has seen. */
export function holdsProposal(
  state: ReceiptCaptureState,
): state is Extract<ReceiptCaptureState, { kind: ConfirmableState }> {
  return state.kind === 'proposal' || state.kind === 'editing';
}

/** True while something is in flight that the reader may want to interrupt. */
export function isReceiptCaptureBusy(state: ReceiptCaptureState): boolean {
  return state.kind === 'picking' || state.kind === 'preparing' || state.kind === 'extracting' || state.kind === 'saving';
}

/**
 * The reducer. Every action that could write is gated on `holdsProposal`, and
 * every action that could *lose* a proposal (`pick`) is an explicit replacement
 * rather than an implicit one, so starting a second attachment cannot leave two
 * proposals on screen.
 */
export function receiptCaptureReducer(
  state: ReceiptCaptureState,
  action: ReceiptCaptureAction,
): ReceiptCaptureState {
  switch (action.type) {
    case 'pick':
      // A new attachment supersedes whatever was on screen. `saving` is exempt:
      // a write in flight must not be abandoned half-way, so the pick is ignored
      // rather than leaving the UI claiming nothing happened.
      if (state.kind === 'saving') return state;
      return { kind: 'picking' };

    case 'picked':
      return state.kind === 'picking' ? { kind: 'preparing' } : state;

    case 'prepared':
      return state.kind === 'preparing' ? { kind: 'extracting', imageUri: action.imageUri } : state;

    case 'proposal':
      return { kind: 'proposal', proposal: action.proposal, engine: action.engine };

    case 'edit':
      return state.kind === 'proposal' ? { ...state, kind: 'editing' } : state;

    case 'endEdit':
      return state.kind === 'editing' ? { ...state, kind: 'proposal' } : state;

    case 'patchEdits': {
      if (!holdsProposal(state)) return state;
      // Re-validated by the same function the confirm path uses, so a
      // half-typed amount can never sit in the state the confirm button reads.
      const applied = withReceiptEdits(state.proposal, action.edits);
      return applied.ok ? { ...state, proposal: applied.proposal } : state;
    }

    case 'save':
      return holdsProposal(state) ? { kind: 'saving', proposal: action.proposal } : state;

    case 'saved':
      return state.kind === 'saving' ? { kind: 'saved', saved: action.saved } : state;

    case 'needsModel':
      return state.kind === 'extracting' || state.kind === 'preparing'
        ? { kind: 'needs_model', engine: action.engine, reasonKey: action.reasonKey }
        : state;

    case 'fail':
      return { kind: 'error', messageKey: action.messageKey, message: action.message, retry: action.retry };

    case 'cancel':
      return state.kind === 'saving' ? state : { kind: 'idle' };

    default:
      return state;
  }
}
