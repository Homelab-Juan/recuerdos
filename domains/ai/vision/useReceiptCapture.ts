/**
 * The receipt flow's effects: probe the engine, read what the proposal needs,
 * run the extraction, and write only on an explicit confirm.
 *
 * Every side effect lives here; every state transition lives in
 * `receiptState.ts`. That split is what lets the safety property be tested without
 * a database, a driver or a renderer, and it is why this hook never decides
 * anything on its own — it resolves inputs, hands results to the reducer, and
 * refuses.
 *
 * The reads it needs are the reader's own: their categories and stores, so a
 * recognised receipt can be matched to something real, and their accounts, so the
 * write lands in a real account. Nothing is inferred from the conversation.
 */
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';

import {
  ApiKeyMissingError,
  ExtractionAbortedError,
  ExtractionSchemaError,
  LocalModelError,
  ModelUnavailableError,
  type LocalModelDriver,
} from '@/lib/ai/types';
import { useCurrentUserId } from '@/lib/auth';
import { accountRepository } from '@/lib/repositories/finance/accountRepository';
import { categoryRepository } from '@/lib/repositories/finance/categoryRepository';
import { storeRepository } from '@/lib/repositories/finance/storeRepository';
import { t } from '@/i18n';
import { resolveErrorMessage } from '@/shared/utils/resolveErrorMessage';
import type { AccountRow } from '@/lib/types/finance';

// The finance-owned extraction schema. Reused, not re-declared: a second schema
// here would be a second set of amount/date rules silently drifting from the one
// the finance receipt flow validates against.
import { ReceiptExtraction } from '@/domains/finance/types/receiptExtraction';
import type { CategoryCandidate, StoreCandidate } from '@/domains/finance/utils/receiptResolver';

import type { TurnEngine } from '../hooks/conversationState';
import {
  commitReceiptProposal,
  ReceiptCommitError,
  type ReceiptCommitDeps,
  type ReceiptTarget,
} from './commitReceipt';
import {
  buildReceiptProposal,
  parseReceiptProposal,
  withReceiptEdits,
  type ReceiptEdits,
} from './receiptProposal';
import {
  holdsProposal,
  isReceiptCaptureBusy,
  receiptCaptureReducer,
  type ReceiptCaptureState,
} from './receiptState';
import {
  captureImage,
  prepareImage,
  useClipboardImagePaste,
  type CaptureSource,
} from './imageCapture';
import { resolveVisionEngine, type VisionEngineStatus } from './visionEngine';

/** What the composer needs to annotate the attach control before it is pressed. */
export type VisionAvailability =
  | { kind: 'probing' }
  | { kind: 'ready'; engine: TurnEngine }
  | { kind: 'unavailable'; engine: TurnEngine; reasonKey: string };

export type UseReceiptCaptureOptions = {
  /** Injected by tests. Defaults to the real repository. */
  commitDeps?: ReceiptCommitDeps;
  /** Injected by tests. Defaults to the shared resolver. */
  resolveEngine?: () => Promise<VisionEngineStatus>;
};

export type UseReceiptCaptureReturn = {
  state: ReceiptCaptureState;
  availability: VisionAvailability;
  /** The account a confirm will write to, named in the preview. */
  accountName: string | null;
  attach: (source: CaptureSource) => Promise<void>;
  /**
   * Write the proposal on screen. `edits` is what the editor currently holds, so
   * the correction is validated in the same breath as the write — a value the
   * reader typed but has not committed yet must never be written silently.
   */
  confirm: (edits?: ReceiptEdits) => Promise<void>;
  cancel: () => void;
  dismiss: () => void;
  beginEdit: () => void;
  endEdit: () => void;
  busy: boolean;
};

const NO_ENGINE: TurnEngine = { kind: 'unavailable', id: 'unavailable', label: '' };

function unavailableEngine(reasonKey: string): TurnEngine {
  return {
    kind: 'unavailable',
    id: 'unavailable',
    label: t('ai.engine_unavailable'),
    reason: t(reasonKey),
  };
}

/**
 * The account a confirmed receipt lands in.
 *
 * Prefers an account the reader owns, then a checking account, because a
 * receipt is nearly always an everyday expense. A reader with no account of
 * their own still gets a shared one — the same resolution the finance transaction
 * form performs — and the row is written under the account owner's id, because
 * that is who the ledger row belongs to.
 */
export function pickReceiptTarget(
  accounts: AccountRow[],
  currentUserId: string,
): ReceiptTarget | null {
  const owned = accounts.filter((account) => String(account.userId) === currentUserId);
  const pool = owned.length > 0 ? owned : accounts;
  const preferred = ['checking', 'cash', 'savings'] as const;
  const chosen =
    preferred.map((type) => pool.find((account) => account.type === type)).find(Boolean) ??
    pool[0];
  return chosen ? { id: chosen.id, userId: chosen.userId } : null;
}

function visionReasonKey(status: Extract<VisionEngineStatus, { ok: false }>): string {
  return status.reason === 'no_api_key' ? 'ai.receipt_no_api_key' : 'ai.receipt_no_vision_model';
}

/** The reader's own vocabulary, so `suggestedCategory` can name something real. */
function contextForExtraction(categories: string[], stores: string[]): string | undefined {
  const parts: string[] = [];
  if (categories.length > 0) parts.push(`User categories: ${categories.join(', ')}`);
  if (stores.length > 0) parts.push(`Known stores: ${stores.join(', ')}`);
  return parts.length > 0 ? parts.join('\n') : undefined;
}

function namedCandidates<T>(rows: unknown[]): T[] {
  return rows.filter(
    (row): row is T =>
      typeof row === 'object' &&
      row !== null &&
      typeof (row as { id?: unknown }).id === 'string' &&
      typeof (row as { name?: unknown }).name === 'string',
  );
}

export function useReceiptCapture(
  options: UseReceiptCaptureOptions = {},
): UseReceiptCaptureReturn {
  const userId = useCurrentUserId();
  const [state, dispatch] = useReducer(receiptCaptureReducer, {
    kind: 'idle',
  } satisfies ReceiptCaptureState);
  const [availability, setAvailability] = useState<VisionAvailability>({ kind: 'probing' });
  const abortRef = useRef<AbortController | null>(null);
  const driverRef = useRef<LocalModelDriver | null>(null);
  const engineRef = useRef<TurnEngine>(NO_ENGINE);

  const commitDeps = options.commitDeps;
  // Memoised so the probe effect below does not re-run on every render when the
  // caller does not inject a resolver.
  const resolveEngine = useMemo(
    () => options.resolveEngine ?? (() => resolveVisionEngine()),
    [options.resolveEngine],
  );

  // ── Engine probe ────────────────────────────────────────────────────────────
  // Resolved once per mount, before any attachment, so the composer can say which
  // engine will do the work instead of discovering it after the photo is taken.
  useEffect(() => {
    let live = true;
    void resolveEngine()
      .then((status) => {
        if (!live) return;
        if (status.ok) {
          driverRef.current = status.driver;
          engineRef.current = status.engine;
          setAvailability({ kind: 'ready', engine: status.engine });
        } else {
          const reasonKey = visionReasonKey(status);
          engineRef.current = status.engine;
          setAvailability({ kind: 'unavailable', engine: status.engine, reasonKey });
        }
      })
      .catch(() => {
        if (!live) return;
        engineRef.current = unavailableEngine('ai.receipt_no_vision_model');
        setAvailability({
          kind: 'unavailable',
          engine: engineRef.current,
          reasonKey: 'ai.receipt_no_vision_model',
        });
      });
    return () => {
      live = false;
    };
  }, [resolveEngine]);

  // ── The account a write would land in ───────────────────────────────────────
  //
  // Loaded on demand, never on mount. The composer is on screen for the whole
  // session, and a query fired from a mount effect races the local migration on
  // a cold start — which surfaces as "database table is locked" and takes the
  // assistant down with it. The account is only needed once the reader attaches
  // something, so that is when it is read.
  const [targetAccount, setTargetAccount] = useState<AccountRow | null>(null);
  const accountRef = useRef<AccountRow | null>(null);
  const accountsResolvedRef = useRef(false);

  /**
   * The account a write will land in, read once and cached.
   *
   * `accountsResolvedRef` distinguishes "no account exists" from "not read yet",
   * so a confirm that arrives before any attachment is not refused for a list it
   * simply has not asked for.
   */
  const ensureAccount = useCallback(async (): Promise<AccountRow | null> => {
    if (!userId) return null;
    if (accountsResolvedRef.current) return accountRef.current;
    const rows = await accountRepository.list(userId).catch(() => [] as AccountRow[]);
    const resolved = pickReceiptTarget(rows, userId);
    const chosen = resolved ? (rows.find((row) => row.id === resolved.id) ?? null) : null;
    accountRef.current = chosen;
    accountsResolvedRef.current = true;
    setTargetAccount(chosen);
    return chosen;
  }, [userId]);

  // `null` until the account has been read, and `null` permanently when there is
  // no account to write into — which `confirm` reports rather than guessing one.
  const accountName = targetAccount?.name ?? null;

  const fail = useCallback((error: unknown, retry: 'extract' | 'save' | null) => {
    if (error instanceof ExtractionAbortedError) {
      dispatch({ type: 'cancel' });
      return;
    }
    // A missing key and an uninstalled model are both "no vision model", reported
    // with the reason so the reader can act on it. Neither is shown as a crash.
    if (error instanceof ApiKeyMissingError) {
      const reasonKey = 'ai.receipt_no_api_key';
      engineRef.current = unavailableEngine(reasonKey);
      dispatch({ type: 'needsModel', engine: engineRef.current, reasonKey });
      return;
    }
    if (error instanceof ModelUnavailableError && error.routeToSettings) {
      const reasonKey = 'ai.receipt_no_vision_model';
      engineRef.current = unavailableEngine(reasonKey);
      dispatch({ type: 'needsModel', engine: engineRef.current, reasonKey });
      return;
    }
    const messageKey =
      error instanceof ModelUnavailableError
        ? 'errors.ai_model_unavailable'
        : error instanceof ExtractionSchemaError
          ? 'errors.ai_schema_validation'
          : error instanceof LocalModelError
            ? `errors.${error.code}`
            : 'errors.generic';
    const localized = t(messageKey);
    dispatch({
      type: 'fail',
      messageKey,
      // `t` echoes the key back when it is unknown, so a code without a string
      // falls through to the generic message instead of showing a raw path.
      message: localized === messageKey ? resolveErrorMessage(error) : localized,
      retry,
    });
  }, []);

  // ── prepare → extract → propose ─────────────────────────────────────────────
  const runExtraction = useCallback(
    async (rawUri: string) => {
      dispatch({ type: 'picked', uri: rawUri });

      const prepared = await prepareImage(rawUri);
      if (!prepared.ok) {
        dispatch({
          type: 'fail',
          messageKey: 'errors.generic',
          message: t('ai.receipt_image_failed'),
          retry: 'extract',
        });
        return;
      }

      const driver = driverRef.current;
      if (!driver) {
        // The probe already refused. The photo is not read, and nothing claims
        // otherwise — the tray says so and offers the manual path instead.
        const reasonKey = availability.kind === 'unavailable' ? availability.reasonKey : 'ai.receipt_no_vision_model';
        engineRef.current = unavailableEngine(reasonKey);
        dispatch({ type: 'needsModel', engine: engineRef.current, reasonKey });
        return;
      }

      dispatch({ type: 'prepared', imageUri: prepared.uri });
      const controller = new AbortController();
      abortRef.current = controller;

      try {
        // Read together with the account, because the account fixes the currency
        // a receipt that does not state one is recorded in.
        const [categories, stores, account] = await Promise.all([
          categoryRepository.listAll().catch(() => [] as unknown[]),
          userId ? storeRepository.list(userId).catch(() => [] as unknown[]) : Promise.resolve([] as unknown[]),
          ensureAccount(),
        ]);
        if (controller.signal.aborted) return;
        const extraction = (await driver.extractStructured(
          {
            imageUri: prepared.uri,
            text: contextForExtraction(
              namedCandidates<{ name: string }>(categories).map((category) => category.name),
              namedCandidates<{ name: string }>(stores).map((store) => store.name),
            ),
          },
          // `extractStructured` is typed `ZodSchema<T>`, which cannot express a
          // schema whose input and output differ. `ReceiptExtraction` preprocesses
          // (amount/date/type), so the driver returns its *output* type; the cast
          // mirrors the finance receipt hook's, and `buildReceiptProposal`
          // re-validates before anything is proposed.
          ReceiptExtraction,
          { signal: controller.signal },
        )) as ReceiptExtraction;
        if (controller.signal.aborted) return;

        const built = buildReceiptProposal(extraction, {
          imageUri: prepared.uri,
          stores: namedCandidates<StoreCandidate>(stores),
          categories: namedCandidates<CategoryCandidate>(categories),
          ...(account?.currency ? { currency: account.currency } : {}),
        });
        if (!built.ok) {
          dispatch({
            type: 'fail',
            messageKey: 'errors.ai_schema_validation',
            message: t('ai.receipt_invalid_read'),
            retry: 'extract',
          });
          return;
        }
        if (controller.signal.aborted) return;

        dispatch({ type: 'proposal', proposal: built.proposal, engine: engineRef.current });
      } catch (error) {
        if (controller.signal.aborted) return;
        fail(error, 'extract');
      } finally {
        if (abortRef.current === controller) abortRef.current = null;
      }
    },
    [availability, ensureAccount, fail, userId],
  );

  const attach = useCallback(
    async (source: CaptureSource) => {
      dispatch({ type: 'pick' });
      const captured = await captureImage(source);
      if (!captured.ok) {
        // A cancelled picker is the reader changing their mind, not a failure, so
        // it returns the tray to rest instead of showing an error.
        if (captured.reason === 'cancelled') {
          dispatch({ type: 'cancel' });
          return;
        }
        dispatch({
          type: 'fail',
          messageKey: 'errors.generic',
          message: t('ai.receipt_capture_failed'),
          retry: 'extract',
        });
        return;
      }
      await runExtraction(captured.uri);
    },
    [runExtraction],
  );

  // Cmd/Ctrl+V on web feeds the same path as the explicit paste control.
  const handlePastedUri = useCallback((uri: string) => void runExtraction(uri), [runExtraction]);
  useClipboardImagePaste(handlePastedUri);

  // ── Confirm → write ─────────────────────────────────────────────────────────
  const confirm = useCallback(
    async (edits?: ReceiptEdits) => {
      // The one gate: outside a state that is holding a proposal the reader has
      // seen, there is nothing to confirm and nothing is written.
      if (!holdsProposal(state)) return;

      let proposal = state.proposal;
      if (edits) {
        const applied = withReceiptEdits(proposal, edits);
        if (!applied.ok) {
          dispatch({
            type: 'fail',
            messageKey: 'errors.generic',
            message: t('ai.receipt_invalid_amount'),
            retry: 'save',
          });
          return;
        }
        proposal = applied.proposal;
      }

      // Re-validated on the way in as well as on the way out of the editor: this
      // is the last point before a repository write.
      const validated = parseReceiptProposal(proposal);
      if (!validated.ok) {
        dispatch({
          type: 'fail',
          messageKey: 'errors.generic',
          message: t('ai.receipt_invalid_proposal'),
          retry: 'save',
        });
        return;
      }

      dispatch({ type: 'save', proposal: validated.proposal });
      try {
        // Resolved here rather than at mount: the account is a property of the
        // write, and reading it before the reader has attached anything is a
        // query the composer has no reason to make.
        const account = await ensureAccount();
        const saved = await commitReceiptProposal(
          validated.proposal,
          account ? { id: account.id, userId: account.userId } : null,
          commitDeps,
        );
        dispatch({ type: 'saved', saved });
      } catch (error) {
        if (error instanceof ReceiptCommitError && error.code === 'no_account') {
          dispatch({
            type: 'fail',
            messageKey: 'errors.generic',
            message: t('ai.receipt_no_account'),
            retry: null,
          });
          return;
        }
        dispatch({
          type: 'fail',
          messageKey: 'errors.generic',
          message: t('ai.receipt_save_failed'),
          retry: 'save',
        });
      }
    },
    [commitDeps, ensureAccount, state],
  );

  const cancel = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    dispatch({ type: 'cancel' });
  }, []);

  const beginEdit = useCallback(() => dispatch({ type: 'edit' }), []);
  const endEdit = useCallback(() => dispatch({ type: 'endEdit' }), []);

  useEffect(
    () => () => {
      abortRef.current?.abort();
    },
    [],
  );

  return {
    state,
    availability,
    accountName,
    attach,
    confirm,
    cancel,
    dismiss: cancel,
    beginEdit,
    endEdit,
    busy: isReceiptCaptureBusy(state),
  };
}
