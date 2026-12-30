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
 *   - the truthful state row (data-testid="chat-state" + data-state,
 *     aria-live="polite") — text states first, never colour alone;
 *   - the composer: Textarea (Enter sends, Shift+Enter newline) + send,
 *     disabled while a run is active; cancel while active.
 *
 * No offline chat claims anywhere (DESIGN §5.1): no "saved on this
 * device", no queued/pending-sync badge — history errors render as
 * unavailable with a retry, network failures never imply durability.
 * Markdown-lite: assistant text renders as plain text with preserved
 * line breaks (no markdown dependency — AGENTS §3).
 */
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import {
  Alert, Badge, Box, Button, Group, Loader, ScrollArea, Stack, Text, Textarea,
} from '@mantine/core';
import { ArrowUp, Check, X } from '@phosphor-icons/react';
import { useMediaQuery } from '@mantine/hooks';
import { Sheet } from '../shell/Sheet';
import { t } from '../copy/en';
import type { AiMessage } from './api';
import { ProposalCard } from './ProposalCard';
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

function toolStatusCopy(status: 'running' | 'ok' | 'failed' | 'cancelled'): string {
  switch (status) {
    case 'running':
      return t('chat.toolRunning');
    case 'ok':
      return t('chat.toolDone');
    case 'failed':
      return t('chat.toolFailed');
    case 'cancelled':
      return t('chat.toolCancelled');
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
  whiteSpace: 'pre-wrap',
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

function MessageBubble({ msg }: { msg: AiMessage }) {
  const isUser = msg.role === 'user';
  return (
    <Box
      data-testid={isUser ? 'chat-msg-user' : 'chat-msg-assistant'}
      style={isUser ? userBubbleStyle : assistantBubbleStyle}
    >
      <Text size="sm" style={{ whiteSpace: 'pre-wrap' }}>{msg.content}</Text>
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
        <Text
          size="sm"
          c={run.retracted ? 'dimmed' : undefined}
          style={{ whiteSpace: 'pre-wrap' }}
        >
          {run.streamedText}
        </Text>
      </Box>
    </Stack>
  );
}

// ---------- the panel ----------

export function ChatPanel({ controller }: { controller: ChatController }) {
  // Same synchronous-first-render breakpoint posture as Sheet: flipping
  // the Drawer position/size after mount wedges its transition state.
  const mediaQuery = useMediaQuery('(min-width: 48em)');
  const [initialDesktop] = useState(
    () => typeof window === 'undefined' || window.matchMedia('(min-width: 48em)').matches,
  );
  const isDesktop = mediaQuery ?? initialDesktop;

  const [draft, setDraft] = useState('');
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
    run.streamedText,
    run.phase,
    run.toolCalls,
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
      <Stack gap="sm">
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
            // Mobile: a bottom-sheet message region; desktop: fill the
            // side panel above the composer (header + footer chrome is
            // ~210px, so the sheet's footer lands near the panel bottom).
            height: isDesktop ? 'calc(100dvh - 210px)' : '48dvh',
            minHeight: 220,
          }}
          viewportRef={viewportRef}
          viewportProps={{ onScroll: onViewportScroll }}
          type="auto"
        >
          <Stack gap="sm" p="xs">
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
          </Stack>
        </ScrollArea>
      </Stack>
    </Sheet>
  );
}
