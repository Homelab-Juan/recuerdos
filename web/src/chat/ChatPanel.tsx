/**
 * ChatPanel — the M1b chat surface (DESIGN §5.1; ADR 0027 D6). One
 * component over the repo's Sheet primitive (Mantine Drawer: right
 * 440px side panel ≥sm, bottom sheet on mobile, focus trap + restore,
 * Esc/scrim close) rendering:
 *
 *   - the transcript (user right / assistant left) with tool+label
 *     citation chips (attribution, never "verified") and the
 *     invalidation marker on messages whose cited source moved;
 *   - the live draft bubble: streamed deltas, visibly marked RETRACTED
 *     when the run retracted (stays visible, never committed);
 *   - tool-call status lines (name + running/done/failed/cancelled);
 *   - the M1c write-proposal cards under the transcript (the model
 *     proposed; the card asks — per-row Yes/No + one confirm with a
 *     fresh Idempotency-Key; honest outcomes, stale labelled with
 *     actions disabled — API_CONTRACT §3.7);
 *   - the M3 memory review surface (ADR 0028): pending AI captures as
 *     review cards (approve/reject), asserted live items, conflicts
 *     surfaced never silently resolved, and the two DISTINCT
 *     destructive confirmations (delete memory / delete conversation)
 *     each carrying the exact Litestream disclosure;
 *   - the M4 safety plane (ADR 0029 D3): the run's fired hard stops
 *     render FIRST as fixed server-owned notices (never removable —
 *     the model may add warnings, never lift a hard stop) and the
 *     warnings carry the payload-free acknowledgment that gates the
 *     run's write proposals;
 *   - the M4 grounding record (ADR 0029 D4): cited claim IDs as
 *     attribution chips and the label discipline — "Evidence-verified"
 *     ONLY through the semantic verifier, "Cited" when support is
 *     unconfirmed, an honest unverified line when the mechanical
 *     check failed;
 *   - the truthful state row (data-testid="chat-state" + data-state,
 *     aria-live="polite") — text states first, never colour alone;
 *   - the composer: Textarea (Enter sends, Shift+Enter newline) + send,
 *     disabled while a run is active; cancel while active.
 *
 * No offline chat claims anywhere (DESIGN §5.1): no "saved on this
 * device", no queued/pending-sync badge — history errors render as
 * unavailable with a retry, network failures never imply durability.
 * Markdown (owner decision 2026-12-30): assistant answers render the
 * model's markdown through MarkdownText (react-markdown + remark-gfm,
 * exact-pinned — the seed skill shapes plans as tables); raw HTML is
 * skipped, link URLs scheme-guarded, no innerHTML. User bubbles stay
 * plain text (the person types plain text; the composer is a
 * Textarea).
 */
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import {
  Alert, Badge, Box, Button, Group, Loader, Modal, ScrollArea, Stack, Text, Textarea, Title,
} from '@mantine/core';
import { ArrowUp, Check, Warning, X } from '@phosphor-icons/react';
import { useMediaQuery } from '@mantine/hooks';
import { Sheet } from '../shell/Sheet';
import { t } from '../copy/en';
import type { AiMessage } from './api';
import { MemoryItemRow, MemoryReviewCard } from './MemoryReviewCard';
import { activeMemory, conflictingTopics, reviewQueue } from './memory';
import { ProposalCard } from './ProposalCard';
import { MarkdownText } from './markdown';
import { isRunActive, type ChatErrorKind, type ChatRunState } from './runtime';
import type { ChatController } from './useChat';

// ---------- state row derivation (pure; copy via t()) ----------

function stateLine(run: ChatRunState): { state: string; text: string } {
  const active = isRunActive(run.phase);
  if (active && run.reconnecting) {
    return { state: 'reconnecting', text: t('chat.stateReconnecting') };
  }
  if (active && run.streamUnavailable) {
    return { state: 'unavailable', text: t('chat.unavailable') };
  }
  switch (run.phase) {
    case 'pending':
      return { state: 'pending', text: t('chat.statePending') };
    case 'streaming':
      // No deltas yet: the model is composing — "Thinking…", not a fake answer.
      return run.streamedText === ''
        ? { state: 'streaming', text: t('chat.thinking') }
        : { state: 'streaming', text: t('chat.stateStreaming') };
    case 'tool-running': {
      const running = run.toolCalls.find((tc) => tc.status === 'running');
      return { state: 'tool-running', text: t('chat.stateTool', { tool: running?.tool ?? '' }) };
    }
    case 'completed':
      return { state: 'completed', text: t('chat.stateCompleted') };
    case 'cancelled':
      return { state: 'cancelled', text: t('chat.stateCancelled') };
    case 'failed':
      return { state: 'failed', text: t('chat.stateFailed') };
    case 'retracted':
      return { state: 'retracted', text: t('chat.stateRetracted') };
    case 'interrupted':
      return { state: 'interrupted', text: t('chat.stateInterrupted') };
    default:
      return { state: 'idle', text: '' };
  }
}

function stateColor(state: string): string | undefined {
  switch (state) {
    case 'failed':
    case 'retracted':
    case 'interrupted':
    case 'unavailable':
      return 'orange';
    case 'completed':
    case 'cancelled':
    case 'idle':
      return 'dimmed';
    default:
      return undefined;
  }
}

function sendErrorCopy(kind: ChatErrorKind): string {
  switch (kind) {
    case 'provider_unconfigured':
      return t('chat.providerUnconfigured');
    case 'conversation_busy':
      return t('chat.conversationBusy');
    case 'unavailable':
      return t('chat.unavailable');
    case 'unauthenticated':
      return t('chat.sessionExpired');
    default:
      return t('chat.sendFailed');
  }
}

function toolStatusCopy(status: 'running' | 'ok' | 'failed' | 'cancelled' | 'blocked'): string {
  switch (status) {
    case 'running':
      return t('chat.toolRunning');
    case 'ok':
      return t('chat.toolDone');
    case 'failed':
      return t('chat.toolFailed');
    case 'cancelled':
      return t('chat.toolCancelled');
    case 'blocked':
      return t('chat.toolBlocked');
  }
}

// ---------- bubbles ----------

const userBubbleStyle = {
  alignSelf: 'flex-end',
  maxWidth: '88%',
  borderRadius: 12,
  padding: '8px 12px',
  backgroundColor: 'var(--rz-surface-2)',
  whiteSpace: 'pre-wrap',
  overflowWrap: 'anywhere',
} as const;

const assistantBubbleStyle = {
  alignSelf: 'flex-start',
  maxWidth: '88%',
  borderRadius: 12,
  padding: '8px 12px',
  border: '1px solid var(--rz-border)',
  // No white-space here: the markdown renderer OWNS the whitespace
  // (its .rz-md paragraphs carry the model's line breaks — pre-line);
  // overflow-wrap stays (long tokens wrap inside the bubble).
  overflowWrap: 'anywhere',
} as const;

/** Tool+label citations as attribution chips (labels only, never payloads). */
function CitationChips({ refs }: { refs: NonNullable<AiMessage['source_refs']> }) {
  const tools = Array.from(new Set(refs.map((r) => r.tool).filter((tool) => tool !== '')));
  if (tools.length === 0) return null;
  return (
    <Group gap={4} mt={6} data-testid="chat-citations">
      <Text size="xs" c="dimmed">{t('chat.sources')}</Text>
      {tools.map((tool) => (
        <Badge key={tool} size="sm" variant="outline" data-testid="chat-citation">
          {tool}
        </Badge>
      ))}
    </Group>
  );
}

/**
 * The M4 grounding record (ADR 0029 D4): cited claim IDs as
 * attribution chips (labels only, never payloads) and the LABEL
 * discipline — "Evidence-verified" ONLY when the label says so (the
 * label itself is earned through the semantic verifier), "Cited" when
 * attribution passed but support is unconfirmed, and an honest
 * unverified line when the mechanical check failed. An uncited answer
 * carries no record at all: absence is the truth, never a silent
 * "verified".
 */
function GroundingBlock({ grounding }: { grounding: NonNullable<AiMessage['grounding']> }) {
  return (
    <Stack gap={4} mt={6} align="flex-start">
      {grounding.cited_claims.length > 0 && (
        <Group gap={4} data-testid="chat-claims">
          <Text size="xs" c="dimmed">{t('chat.claims')}</Text>
          {grounding.cited_claims.map((id) => (
            <Badge key={id} size="sm" variant="outline" data-testid="chat-claim">
              {id}
            </Badge>
          ))}
        </Group>
      )}
      {grounding.label === 'verified' && (
        <Badge
          size="sm"
          color="teal"
          variant="light"
          data-testid="chat-grounding-verified"
        >
          {t('chat.groundingVerified')}
        </Badge>
      )}
      {grounding.label === 'cited' && (
        <>
          <Badge size="sm" variant="outline" data-testid="chat-grounding-cited">
            {t('chat.groundingCited')}
          </Badge>
          {grounding.semantic?.status === 'unsupported' && (
            <Text size="xs" c="orange" data-testid="chat-grounding-unsupported">
              {t('chat.groundingUnsupported')}
            </Text>
          )}
        </>
      )}
      {grounding.label === 'ungrounded' && (
        <Text size="xs" c="orange" data-testid="chat-grounding-ungrounded">
          {t('chat.groundingUngrounded')}
        </Text>
      )}
    </Stack>
  );
}

function MessageBubble({ msg }: { msg: AiMessage }) {
  const isUser = msg.role === 'user';
  return (
    <Box
      data-testid={isUser ? 'chat-msg-user' : 'chat-msg-assistant'}
      style={isUser ? userBubbleStyle : assistantBubbleStyle}
    >
      {isUser ? (
        // User bubbles stay PLAIN text — the person types plain text
        // (the composer is a Textarea); no markdown interpretation.
        <Text size="sm" style={{ whiteSpace: 'pre-wrap' }}>{msg.content}</Text>
      ) : (
        <Text size="sm" component="div">
          <MarkdownText text={msg.content} />
        </Text>
      )}
      {!isUser && msg.grounding && <GroundingBlock grounding={msg.grounding} />}
      {!isUser && msg.source_refs && msg.source_refs.length > 0 && (
        <CitationChips refs={msg.source_refs} />
      )}
      {!isUser && msg.invalidated_at && (
        <Text size="xs" c="orange" mt={4} data-testid="chat-msg-invalidated">
          {t('chat.invalidated')}
        </Text>
      )}
    </Box>
  );
}

/**
 * The live draft bubble: deltas accumulated for the uncommitted turn.
 * Retracted output stays visible but is marked (badge + dimmed) and is
 * never presented as final. Tool status lines ride above it.
 */
function DraftBubble({ run }: { run: ChatRunState }) {
  return (
    <Stack gap={6} style={{ alignSelf: 'flex-start', maxWidth: '88%' }}>
      {run.toolCalls.length > 0 && (
        <Stack gap={2} data-testid="chat-tool-status">
          {run.toolCalls.map((tc) => (
            <Group key={tc.callSeq} gap={6} flex="none">
              {tc.status === 'running' ? (
                <Loader size={12} />
              ) : tc.status === 'ok' ? (
                <Check size={13} />
              ) : tc.status === 'blocked' ? (
                // The M4 write gate held the call (ADR 0029 D3): the
                // run continues (reading B), the write did not happen.
                <Warning size={13} />
              ) : (
                <X size={13} />
              )}
              <Text size="xs" c="dimmed">
                {tc.tool} — {toolStatusCopy(tc.status)}
              </Text>
            </Group>
          ))}
        </Stack>
      )}
      <Box data-testid="chat-msg-assistant-draft" style={assistantBubbleStyle}>
        {run.retracted && (
          <Badge
            size="sm"
            color="orange"
            variant="light"
            mb={6}
            data-testid="chat-retracted-badge"
          >
            {t('chat.retractedBadge')}
          </Badge>
        )}
        <Text size="sm" component="div" c={run.retracted ? 'dimmed' : undefined}>
          <MarkdownText text={run.streamedText} />
        </Text>
      </Box>
    </Stack>
  );
}

// ---------- the M4 safety notices ----------

/**
 * The M4 safety plane (ADR 0029 D3): the run's fired hard stops and
 * warnings, rendered FIRST in the transcript. The notices are the
 * rule table's FIXED server-owned text — the model may add warnings,
 * never remove or soften a hard stop. A hard stop carries no
 * acknowledgment (the person's decision surface resolves it, not the
 * model and not an ack); the warnings carry the payload-free ack that
 * gates the run's write proposals — the server's gate reads the same
 * state this control stamps (an ack made mid-run unblocks the run's
 * remaining writes).
 */
function SafetyNotices({
  run,
  controller,
}: {
  run: ChatRunState;
  controller: ChatController;
}) {
  if (run.hardStops.length === 0 && run.warnings.length === 0) return null;
  return (
    <Stack gap="xs" align="flex-start" data-testid="chat-safety">
      {run.hardStops.map((hs) => (
        <Alert key={hs.ruleId} color="red" data-testid="chat-hard-stop">
          <Text size="sm" fw={600}>{hs.title}</Text>
          <Text size="sm">{hs.notice}</Text>
        </Alert>
      ))}
      {run.warnings.map((w) => (
        <Alert key={w.ruleId} color="yellow" data-testid="chat-warning">
          <Text size="sm" fw={600}>{w.title}</Text>
          {w.detail !== '' && <Text size="xs">{w.detail}</Text>}
        </Alert>
      ))}
      {run.warnings.length > 0 &&
        (run.warningsAcknowledgedAt === null ? (
          <Group gap="xs" data-testid="chat-warnings-ack-row">
            <Button
              size="compact-xs"
              variant="light"
              loading={controller.ackBusy}
              onClick={() => void controller.ackWarnings()}
              data-testid="chat-warnings-ack"
            >
              {t('chat.warningsAck')}
            </Button>
            <Text size="xs" c="dimmed">{t('chat.warningsGated')}</Text>
          </Group>
        ) : (
          <Text size="xs" c="dimmed" data-testid="chat-warnings-acked">
            {t('chat.warningsAcked')}
          </Text>
        ))}
      {controller.ackError && (
        <Text size="xs" c="red" data-testid="chat-ack-error">
          {t('chat.ackFailed')}
        </Text>
      )}
    </Stack>
  );
}

// ---------- the panel ----------

/** The two DISTINCT destructive confirmations (the M3 deletion table):
 *  delete ONE memory vs delete the CONVERSATION — different titles,
 *  different bodies, both carrying the exact Litestream disclosure
 *  (en.ts pins the text; the e2e asserts it). */
type ConfirmDelete = { kind: 'memory'; id: string } | { kind: 'conversation' };

export function ChatPanel({
  controller,
  selfUserId,
}: {
  controller: ChatController;
  /** The signed-in principal's id (shared-item attribution: another
   *  member's item shows their name, never their private data). */
  selfUserId?: string;
}) {
  // Same synchronous-first-render breakpoint posture as Sheet: flipping
  // the Drawer position/size after mount wedges its transition state.
  const mediaQuery = useMediaQuery('(min-width: 48em)');
  const [initialDesktop] = useState(
    () => typeof window === 'undefined' || window.matchMedia('(min-width: 48em)').matches,
  );
  const isDesktop = mediaQuery ?? initialDesktop;

  const [draft, setDraft] = useState('');
  // The two DISTINCT destructive confirmations (M3 deletion table).
  const [confirmDelete, setConfirmDelete] = useState<ConfirmDelete | null>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  // Auto-follow the bottom on new events unless the user scrolled up.
  const followRef = useRef(true);
  const { run } = controller;

  useEffect(() => {
    if (controller.opened) followRef.current = true;
  }, [controller.opened]);

  useEffect(() => {
    const el = viewportRef.current;
    if (el && followRef.current) el.scrollTop = el.scrollHeight;
  }, [
    controller.opened,
    controller.messages,
    controller.proposals,
    controller.memory,
    run.streamedText,
    run.phase,
    run.toolCalls,
    run.hardStops,
    run.warnings,
  ]);

  const onViewportScroll = () => {
    const el = viewportRef.current;
    if (!el) return;
    followRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 64;
  };

  const line = stateLine(run);
  // The draft bubble: streamed text always stays truthful (retracted
  // output marked, partial output visible); an empty bubble adds noise.
  const showDraft = run.streamedText !== '';
  const composerDisabled = controller.active || controller.sending;

  const submit = async () => {
    const text = draft;
    if (text.trim() === '') return;
    const ok = await controller.send(text);
    if (ok) setDraft('');
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void submit();
    }
  };

  /** The confirmation's action: the controller carries it out (fresh
   *  Idempotency-Key per memory decision; the conversation deletion is
   *  keyless — the createConversation precedent) and the server is the
   *  authority on the answer. */
  const confirmDeleteAction = async () => {
    if (!confirmDelete) return;
    if (confirmDelete.kind === 'memory') {
      await controller.deleteMemoryItem(confirmDelete.id);
    } else {
      await controller.deleteConversation();
    }
    setConfirmDelete(null);
  };

  const emptyState =
    controller.historyStatus === 'ready' &&
    controller.messages.length === 0 &&
    run.runId === null;

  return (
    <Sheet
      opened={controller.opened}
      onClose={controller.closePanel}
      title={t('chat.title')}
      testId="chat-panel"
      fill
      footer={
        <Stack gap="xs">
          {/* The truthful state row: text + data-state for e2e, aria-live polite. */}
          <Box
            data-testid="chat-state"
            data-state={line.state}
            aria-live="polite"
            style={{ minHeight: 20 }}
          >
            {line.text !== '' && (
              <Text size="sm" c={stateColor(line.state)} style={{ display: 'inline' }}>
                {line.text}
              </Text>
            )}
          </Box>
          {run.retracted && run.retractionReason && (
            <Text size="xs" c="dimmed" data-testid="chat-retraction-reason">
              {t('chat.retractionReason', { reason: run.retractionReason })}
            </Text>
          )}
          <Group gap="xs" wrap="nowrap" style={{ alignItems: 'flex-end' }}>
            <Textarea
              data-testid="chat-input"
              placeholder={t('chat.placeholder')}
              aria-label={t('chat.placeholder')}
              value={draft}
              onChange={(e) => setDraft(e.currentTarget.value)}
              onKeyDown={onKeyDown}
              autosize
              minRows={1}
              maxRows={4}
              disabled={composerDisabled}
              style={{ flex: 1 }}
            />
            {controller.active && (
              <Button
                variant="subtle"
                data-testid="chat-cancel-btn"
                onClick={controller.cancel}
                leftSection={<X size={14} />}
                aria-label={t('chat.cancel')}
              >
                {t('chat.cancel')}
              </Button>
            )}
            <Button
              data-testid="chat-send-btn"
              disabled={!draft.trim() || composerDisabled}
              onClick={() => void submit()}
              aria-label={t('chat.send')}
              variant="filled"
              style={{ backgroundColor: 'var(--rz-accent)', color: 'var(--rz-accent-fg)' }}
            >
              <ArrowUp size={18} />
            </Button>
          </Group>
        </Stack>
      }
    >
      {/* The fill chain (owner decision 2026-12-30): on mobile the
          Sheet's body is a flex column; this Stack takes the remaining
          height and the transcript below fills it, so the sheet uses
          the full screen and the composer lands at its bottom. */}
      <Stack gap="sm" style={{ flex: 1, minHeight: 0 }}>
        {controller.historyStatus === 'error' && (
          <Alert color="red" data-testid="chat-history-error">
            <Group gap="sm" wrap="nowrap">
              <Text size="sm" style={{ flex: 1 }}>{t('chat.historyUnavailable')}</Text>
              <Button size="compact-xs" variant="subtle" onClick={controller.retryHistory}>
                {t('chat.retry')}
              </Button>
            </Group>
          </Alert>
        )}
        {controller.sendError && (
          <Alert
            color="yellow"
            onClose={controller.dismissSendError}
            data-testid="chat-send-error"
          >
            <Text size="sm">{sendErrorCopy(controller.sendError.kind)}</Text>
            {(controller.sendError.kind === 'validation' ||
              controller.sendError.kind === 'generic') &&
              controller.sendError.message !== '' && (
                <Text size="xs" c="dimmed">{controller.sendError.message}</Text>
              )}
          </Alert>
        )}
        {controller.historyStatus === 'loading' && (
          <Group gap="sm" data-testid="chat-loading">
            <Loader size="sm" />
            <Text size="sm" c="dimmed">{t('chat.loading')}</Text>
          </Group>
        )}
        {emptyState && (
          <Text size="sm" c="dimmed" data-testid="chat-empty">
            {t('chat.emptyHint')}
          </Text>
        )}
        <ScrollArea
          data-testid="chat-messages"
          style={{
            // Mobile: fill the sheet's middle via the Sheet fill flex
            // chain (owner decision 2026-12-30 — full-screen chat);
            // desktop: fill the side panel above the composer (header +
            // footer chrome is ~210px, so the sheet's footer lands near
            // the panel bottom).
            height: isDesktop ? 'calc(100dvh - 210px)' : undefined,
            flex: isDesktop ? undefined : 1,
            minHeight: 220,
          }}
          viewportRef={viewportRef}
          viewportProps={{ onScroll: onViewportScroll }}
          type="auto"
        >
          <Stack gap="sm" p="xs">
            {/* The M4 safety plane (ADR 0029 D3): the run's fired hard
                stops + warnings render FIRST — fixed server-owned
                notices; the acknowledgment gate's control rides with
                the warnings. */}
            <SafetyNotices run={run} controller={controller} />
            {controller.messages
              // Tool turns are the model's plumbing, not the conversation.
              .filter((m) => m.role === 'user' || m.role === 'assistant')
              .map((m) => (
                <MessageBubble key={m.id} msg={m} />
              ))}
            {showDraft && <DraftBubble run={run} />}
            {/* The conversation's write proposals (M1c): under the
                transcript, newest first. The controller owns their
                state (load with the transcript + refresh after each
                terminal run); the card renders the decision. */}
            {controller.proposals.map((proposal) => (
              <ProposalCard
                key={proposal.id}
                proposal={proposal}
                busy={controller.resolving}
                onResolve={(id, accepted, rejected) =>
                  void controller.resolveProposal(id, accepted, rejected)
                }
              />
            ))}
            {controller.resolveError && (
              <Alert
                color="yellow"
                onClose={controller.dismissResolveError}
                data-testid="chat-proposal-error"
              >
                <Text size="sm">{t('chat.proposalFailed')}</Text>
                {controller.resolveError.message !== '' && (
                  <Text size="xs" c="dimmed">{controller.resolveError.message}</Text>
                )}
              </Alert>
            )}
            {controller.proposalStop && (
              <Text size="xs" c="dimmed" data-testid="chat-proposal-stop">
                {t('chat.proposalStopped', { tool: controller.proposalStop.tool })} —{' '}
                {controller.proposalStop.message}
              </Text>
            )}

            {/* M3 memory (ADR 0028): the review queue (pending AI
                captures — approval creates the asserted user-declared
                revision) + the asserted memory. The controller owns
                the list (panel open + resolves + actions refresh it);
                the cards render the decisions. Conflicts are surfaced,
                never silently resolved. */}
            {controller.memory.length > 0 && (
              <Stack gap="xs" data-testid="chat-memory-section">
                <Title order={4}>{t('chat.memoryHeadline')}</Title>
                {reviewQueue(controller.memory).map((item) => (
                  <MemoryReviewCard
                    key={item.id}
                    item={item}
                    busy={controller.memoryBusy}
                    onApprove={(id) => void controller.approveMemory(id)}
                    onReject={(id) => void controller.rejectMemory(id)}
                  />
                ))}
                {activeMemory(controller.memory).map((item) => (
                  <MemoryItemRow
                    key={item.id}
                    item={item}
                    selfUserId={selfUserId ?? ''}
                    busy={controller.memoryBusy}
                    onDelete={(id) => setConfirmDelete({ kind: 'memory', id })}
                  />
                ))}
                {conflictingTopics(controller.memory).size > 0 && (
                  <Text size="xs" c="orange" data-testid="chat-memory-conflicts">
                    {t('chat.memoryConflict')}
                  </Text>
                )}
              </Stack>
            )}
            {controller.memoryError && (
              <Alert
                color="yellow"
                onClose={controller.dismissMemoryError}
                data-testid="chat-memory-error"
              >
                <Text size="sm">{t('chat.memoryFailed')}</Text>
                {controller.memoryError.message !== '' && (
                  <Text size="xs" c="dimmed">{controller.memoryError.message}</Text>
                )}
              </Alert>
            )}
            {/* The conversation's own destructive action — DISTINCT
                from the memory deletion (the deletion table's second
                row; its own confirmation + disclosure). */}
            {controller.conversationId !== null && (
              <Group justify="flex-end" data-testid="chat-conversation-delete-row">
                <Button
                  size="compact-xs"
                  variant="subtle"
                  color="red"
                  disabled={controller.memoryBusy}
                  onClick={() => setConfirmDelete({ kind: 'conversation' })}
                  data-testid="chat-conversation-delete"
                >
                  {t('chat.conversationDelete')}
                </Button>
              </Group>
            )}
          </Stack>
        </ScrollArea>
      </Stack>
      {/* The two DISTINCT destructive confirmations: delete ONE memory
          vs delete the CONVERSATION — different titles, different
          bodies, both carrying the exact Litestream disclosure (the
          e2e asserts the text in both). */}
      <Modal
        opened={confirmDelete !== null}
        onClose={() => {
          if (!controller.memoryBusy) setConfirmDelete(null);
        }}
        title={
          confirmDelete?.kind === 'conversation'
            ? t('chat.conversationDeleteTitle')
            : t('chat.memoryDeleteTitle')
        }
        size="sm"
        data-testid="chat-confirm-modal"
        closeButtonProps={{ 'aria-label': 'Close' }}
      >
        <Stack gap="sm">
          <Text size="sm" data-testid="chat-confirm-body">
            {confirmDelete?.kind === 'conversation'
              ? t('chat.conversationDeleteBody')
              : t('chat.memoryDeleteBody')}
          </Text>
          <Group justify="flex-end" gap="xs">
            <Button
              variant="default"
              onClick={() => setConfirmDelete(null)}
              disabled={controller.memoryBusy}
              data-testid="chat-confirm-cancel"
            >
              {t('chat.cancel')}
            </Button>
            <Button
              color="red"
              loading={controller.memoryBusy}
              onClick={() => void confirmDeleteAction()}
              data-testid="chat-confirm-ok"
            >
              {confirmDelete?.kind === 'conversation'
                ? t('chat.conversationDelete')
                : t('chat.memoryDelete')}
            </Button>
          </Group>
        </Stack>
      </Modal>
    </Sheet>
  );
}
