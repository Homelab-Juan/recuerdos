/**
 * ProposalCard — the M1c chat proposal card (ADR 0027 D6; ADR 0026 S5b
 * reused through the harness): one run's write proposals waiting for
 * the person's decision. The model proposed; the card asks. It mirrors
 * the coach's ProposalCard decision shape (per-row Yes/No + one
 * confirm), harness-local:
 *
 *   - headline "Waiting for your confirmation" while the proposal is
 *     pending; per-change rows carry the server's card line (the
 *     description) plus a bounded args preview (the honest summary);
 *   - confirm sends ONE decision with a FRESH Idempotency-Key (the
 *     controller generates it per click — the server replays
 *     same-key + same-payload, never double-settles);
 *   - honest outcomes: applied/rejected settle the row terminally; a
 *     conflict carries the write's own text and the row keeps its
 *     decision (confirm again — no re-apply-on-latest flow);
 *   - stale: labelled, actions disabled — the run retracted; retry
 *     starts a new run (DESIGN §5.1: never silently discarded);
 *   - M7 background review (ADR 0027 D6): ONE honest line (plus the
 *     bounded flag lines) when the review record exists — the review
 *     INFORMS, the card still asks; a failed record says unavailable
 *     (never a silent pass); no record means no line.
 *
 * Proposal state lives in the controller (useChat), not the run-event
 * stream: the card loads with the transcript and refreshes after each
 * terminal run (API_CONTRACT §3.7). The pure decision helpers live in
 * proposal.ts (unit-tested); this file renders them.
 */
import { useEffect, useState } from 'react';
import { Badge, Button } from '@mantine/core';
import { Check } from '@phosphor-icons/react';
import { t } from '../copy/en';
import type { AiProposal, AiProposalChange, AiProposalOutcome } from './api';
import {
  argsSummary,
  changeLine,
  decisionPayload,
  initialSelection,
  isDecidable,
  outcomeView,
  reviewView,
  type ProposalSelection,
} from './proposal';

/**
 * The per-change accept/reject list (the coach's useSelection rule):
 * undecided rows start accepted; decided rows pre-fill from their
 * outcome. The selection re-initialises whenever the server's proposal
 * changes (a resolve answer, a panel-open load) — the server is the
 * authority on what stands.
 */
function useProposalSelection(proposal: AiProposal) {
  const [selection, setSelection] = useState<ProposalSelection>({});
  // The selection resets when the proposal's DECISION STATE changes —
  // a decision landed (applied/rejected/conflict), a change joined the
  // proposal — NOT when the same state arrives as fresh objects (the
  // server is the authority: a background refresh must never wipe the
  // person's in-progress decision; the M7 delayed refresh exposed
  // exactly that race). The fingerprint is the honest reset key.
  const decidedKey = proposal.changes
    .map((c) => `${c.id}:${proposal.outcomes[c.id]?.outcome ?? ''}`)
    .join('|');
  useEffect(() => {
    setSelection(initialSelection(proposal));
  }, [proposal.id, decidedKey]);
  const set = (id: string, value: 'accepted' | 'rejected') =>
    setSelection((s) => ({ ...s, [id]: value }));
  const { accepted, rejected } = decisionPayload(proposal, selection);
  return { selection, set, accepted, rejected };
}

/** One proposed change's row: the server's card line + the bounded args
 *  preview, the Yes/No decision while the row is undecided, and the
 *  honest outcome line once it settled (or conflicted). */
function ChangeRow({
  change,
  outcome,
  value,
  onSet,
  disabled,
}: {
  change: AiProposalChange;
  outcome: AiProposalOutcome | undefined;
  value: 'accepted' | 'rejected' | undefined;
  onSet: (v: 'accepted' | 'rejected') => void;
  disabled: boolean;
}) {
  const view = outcomeView(outcome);
  const args = argsSummary(change);
  return (
    <div className="rz-chat-change" data-testid="chat-proposal-row">
      <div className="rz-chat-change-main">
        <span className="rz-chat-change-line">{changeLine(change)}</span>
        {args !== '' && (
          <span className="rz-chat-card-muted rz-wrap-anywhere">{args}</span>
        )}
        {view.kind === 'applied' && (
          <span className="rz-chat-outcome" data-testid="chat-proposal-outcome">
            <Check size={13} aria-hidden="true" />
            {t('chat.proposalApplied')}
          </span>
        )}
        {view.kind === 'rejected' && (
          <span
            className="rz-chat-outcome rz-chat-outcome-muted"
            data-testid="chat-proposal-outcome"
          >
            {t('chat.proposalRejected')}
          </span>
        )}
        {view.kind === 'conflict' && (
          <span
            className="rz-chat-outcome rz-chat-outcome-warn"
            data-testid="chat-proposal-outcome"
          >
            {/* The write's own honest text rides the outcome — never a
                generic label (the coach's ToolStopError rule). */}
            {view.message !== '' ? view.message : t('chat.proposalConflict')}
          </span>
        )}
      </div>
      {!view.settled && (
        <div className="rz-chat-change-actions">
          <Button
            size="xs"
            variant={value === 'accepted' ? 'filled' : 'default'}
            color="green"
            aria-pressed={value === 'accepted'}
            onClick={() => onSet('accepted')}
            disabled={disabled}
            data-testid="chat-proposal-accept"
          >
            {t('chat.proposalAccept')}
          </Button>
          <Button
            size="xs"
            variant={value === 'rejected' ? 'filled' : 'default'}
            color="red"
            aria-pressed={value === 'rejected'}
            onClick={() => onSet('rejected')}
            disabled={disabled}
            data-testid="chat-proposal-reject"
          >
            {t('chat.proposalReject')}
          </Button>
        </div>
      )}
    </div>
  );
}

/** One conversation write proposal. `onResolve` receives the decision's
 *  two change-id lists; the controller supplies the fresh
 *  Idempotency-Key and the server is the authority on the answer. */
export function ProposalCard({
  proposal,
  busy,
  onResolve,
}: {
  proposal: AiProposal;
  busy: boolean;
  onResolve: (proposalId: string, accepted: string[], rejected: string[]) => void;
}) {
  const decidable = isDecidable(proposal);
  const { selection, set, accepted, rejected } = useProposalSelection(proposal);
  // The M7 background second opinion (ADR 0027 D6): ONE honest line
  // (plus the bounded flag lines) when a review record exists. The
  // review INFORMS — the card still asks; a failed record says
  // unavailable (never a silent pass); no record means no line.
  const review = reviewView(proposal.review);

  return (
    <section className="rz-chat-card" data-testid="chat-proposal">
      <div className="rz-chat-card-head">
        <h3 className="rz-chat-card-title">{t('chat.proposalHeadline')}</h3>
        {proposal.status === 'stale' && (
          <Badge size="sm" variant="light" color="orange" data-testid="chat-proposal-stale">
            {t('chat.proposalStale')}
          </Badge>
        )}
      </div>
      {proposal.status === 'stale' && (
        <p className="rz-chat-card-muted" data-testid="chat-proposal-stale-hint">
          {t('chat.proposalStaleHint')}
        </p>
      )}
      {review && (
        <div className="rz-chat-review" data-testid="chat-proposal-review">
          <p className="rz-chat-card-muted">
            {t('chat.proposalReview')}:{' '}
            {review.verdict === 'unavailable'
              ? t('chat.proposalReviewUnavailable')
              : review.verdict}
            {review.note !== '' ? ` (${review.note})` : ''}
          </p>
          {review.flags.map((f, i) => (
            <p
              key={i}
              className="rz-chat-card-muted rz-wrap-anywhere"
              data-testid="chat-proposal-review-flag"
            >
              {f.kind}
              {f.note !== '' ? `: ${f.note}` : ''}
            </p>
          ))}
          {review.moreFlags > 0 && (
            <p className="rz-chat-card-muted" data-testid="chat-proposal-review-more">
              +{review.moreFlags} more
            </p>
          )}
        </div>
      )}
      <div className="rz-chat-changes">
        {proposal.changes.map((change) => (
          <ChangeRow
            key={change.id}
            change={change}
            outcome={proposal.outcomes[change.id]}
            value={selection[change.id]}
            onSet={(v) => set(change.id, v)}
            disabled={!decidable || busy}
          />
        ))}
      </div>
      {decidable && (
        <div className="rz-chat-card-actions">
          <Button
            size="xs"
            onClick={() => onResolve(proposal.id, accepted, rejected)}
            loading={busy}
            disabled={busy || (accepted.length === 0 && rejected.length === 0)}
            data-testid="chat-proposal-confirm"
          >
            {t('chat.proposalConfirm')}
          </Button>
        </div>
      )}
    </section>
  );
}
