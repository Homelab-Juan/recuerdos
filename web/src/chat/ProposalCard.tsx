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
import { Badge, Button, Card, Group, Stack, Text, Title } from '@mantine/core';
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
    <Group justify="space-between" wrap="nowrap" gap="xs" data-testid="chat-proposal-row">
      <Stack gap={0} style={{ minWidth: 0 }}>
        <Text size="sm">{changeLine(change)}</Text>
        {args !== '' && (
          <Text size="xs" c="dimmed" style={{ overflowWrap: 'anywhere' }}>{args}</Text>
        )}
        {view.kind === 'applied' && (
          <Group gap={4} mt={2} flex="none">
            <Check size={13} />
            <Text size="xs" c="green" data-testid="chat-proposal-outcome">
              {t('chat.proposalApplied')}
            </Text>
          </Group>
        )}
        {view.kind === 'rejected' && (
          <Text size="xs" c="dimmed" mt={2} data-testid="chat-proposal-outcome">
            {t('chat.proposalRejected')}
          </Text>
        )}
        {view.kind === 'conflict' && (
          <Text size="xs" c="orange" mt={2} data-testid="chat-proposal-outcome">
            {/* The write's own honest text rides the outcome — never a
                generic label (the coach's ToolStopError rule). */}
            {view.message !== '' ? view.message : t('chat.proposalConflict')}
          </Text>
        )}
      </Stack>
      {!view.settled && (
        <Group gap={4} wrap="nowrap">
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
        </Group>
      )}
    </Group>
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
    <Card withBorder data-testid="chat-proposal">
      <Stack gap="sm">
        <Group justify="space-between" wrap="nowrap">
          <Title order={3}>{t('chat.proposalHeadline')}</Title>
          {proposal.status === 'stale' && (
            <Badge size="sm" variant="light" color="orange" data-testid="chat-proposal-stale">
              {t('chat.proposalStale')}
            </Badge>
          )}
        </Group>
        {proposal.status === 'stale' && (
          <Text size="xs" c="dimmed" data-testid="chat-proposal-stale-hint">
            {t('chat.proposalStaleHint')}
          </Text>
        )}
        {review && (
          <Stack gap={2} data-testid="chat-proposal-review">
            <Text size="xs" c="dimmed" style={{ overflowWrap: 'anywhere' }}>
              {t('chat.proposalReview')}
              {': '}
              {review.verdict === 'unavailable'
                ? t('chat.proposalReviewUnavailable')
                : review.verdict}
              {review.note !== '' ? ` — ${review.note}` : ''}
            </Text>
            {review.flags.map((f, i) => (
              <Text
                key={i}
                size="xs"
                c="dimmed"
                style={{ overflowWrap: 'anywhere' }}
                data-testid="chat-proposal-review-flag"
              >
                {f.kind}
                {f.note !== '' ? `: ${f.note}` : ''}
              </Text>
            ))}
            {review.moreFlags > 0 && (
              <Text size="xs" c="dimmed" data-testid="chat-proposal-review-more">
                +{review.moreFlags} more
              </Text>
            )}
          </Stack>
        )}
        <Stack gap="xs">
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
        </Stack>
        {decidable && (
          <Group justify="flex-end" gap="xs">
            <Button
              size="xs"
              onClick={() => onResolve(proposal.id, accepted, rejected)}
              loading={busy}
              disabled={busy || (accepted.length === 0 && rejected.length === 0)}
              data-testid="chat-proposal-confirm"
            >
              {t('chat.proposalConfirm')}
            </Button>
          </Group>
        )}
      </Stack>
    </Card>
  );
}
