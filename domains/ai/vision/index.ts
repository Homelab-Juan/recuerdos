/**
 * The assistant's receipt flow.
 *
 * `lib/ai/` owns the model drivers, `lib/ai/imageProcessorFactory.ts` owns
 * preprocessing, and finance owns the extraction schema and the fuzzy
 * store/category match. This folder owns the one thing none of them do: turning
 * a photo into a *proposal a person confirms* and, only then, a transaction.
 *
 * The write goes through `transactionRepository`. It does not go through
 * `lib/ai/v2/sql/`, which is read-only by design (ADR 0005), and there is no raw
 * SQL anywhere in this folder.
 */
export {
  captureImage,
  prepareImage,
  readClipboardImage,
  useClipboardImagePaste,
  type CaptureFailure,
  type CaptureOutcome,
  type CaptureSource,
} from './imageCapture';
export {
  commitReceiptProposal,
  receiptWritePayload,
  ReceiptCommitError,
  RECEIPT_ROUTE,
  type ReceiptCommitDeps,
  type ReceiptCommitErrorCode,
  type ReceiptSaved,
  type ReceiptTarget,
  type ReceiptWritePayload,
} from './commitReceipt';
export {
  buildReceiptProposal,
  occurredAtFor,
  parseReceiptProposal,
  receiptKindSchema,
  receiptProposalSchema,
  withReceiptEdits,
  FALLBACK_CURRENCY,
  RECEIPT_ASSUMPTIONS,
  type ProposalContext,
  type ProposalResult,
  type ReceiptAssumption,
  type ReceiptEdits,
  type ReceiptProposal,
} from './receiptProposal';
export { receiptProposalSpec } from './receiptProposalSpec';
export {
  holdsProposal,
  isReceiptCaptureBusy,
  receiptCaptureReducer,
  CONFIRMABLE_STATES,
  type ConfirmableState,
  type ReceiptCaptureAction,
  type ReceiptCaptureState,
} from './receiptState';
export {
  pickReceiptTarget,
  useReceiptCapture,
  type UseReceiptCaptureOptions,
  type UseReceiptCaptureReturn,
  type VisionAvailability,
} from './useReceiptCapture';
export {
  resolveVisionEngine,
  type VisionEngineDeps,
  type VisionEngineStatus,
  type VisionUnavailableReason,
} from './visionEngine';
