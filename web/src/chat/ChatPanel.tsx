/**
 * ChatPanel — the M1b chat surface (DESIGN §5.1; ADR 0027 D6) with the
 * ADR 0032 multi-conversation plane. One component over the repo's
 * Sheet primitive (Mantine Drawer: right 440px side panel ≥sm, bottom
 * sheet on mobile, focus trap + restore, Esc/scrim close) rendering:
 *
 *   - the CONVERSATION SWITCHER (ADR 0032 D1): a desktop left column
 *     inside the sheet / a mobile in-sheet list view — active +
 *     archived sections, New chat, per-row rename/archive/restore/
 *     delete; the bound row is marked; switching loads the target's
 *     snapshot (the controller's one consistent read) and never mixes
 *     histories;
 *   - the archived read view: an honest banner + restore control, the
 *     composer disabled WITH its justification, proposal review still
 *     accessible; an active run of an archived conversation keeps
 *     streaming to completion;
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
 *     disabled while a run is active OR the conversation is archived;
 *     cancel while active.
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
  ActionIcon,
  Alert,
  Badge,
  Box,
  Button,
  Group,
  Loader,
  Modal,
  ScrollArea,
  Stack,
  Text,
  Textarea,
  TextInput,
  Title,
  UnstyledButton,
} from '@mantine/core';
import {
  Archive,
  ArrowCounterClockwise,
  ArrowUp,
  Check,
  List,
  PencilSimple,
  Plus,
  Trash,
  Warning,
  X,
} from '@phosphor-icons/react';
import { useMediaQuery } from '@mantine/hooks';
import { Sheet } from '../shell/Sheet';
import { t } from '../copy/en';
import type { AiConversation, AiMessage } from './api';
import { conversationLabel, isArchived } from './conversations';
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
  borderRadius: '14px 14px 4px 14px',
  padding: '8px 12px',
  backgroundColor: 'var(--rz-accent)',
  color: 'var(--rz-accent-fg)',
  whiteSpace: 'pre-wrap',
  overflowWrap: 'anywhere',
} as const;

const assistantBubbleStyle = {
  alignSelf: 'flex-start',
  maxWidth: '88%',
  borderRadius: '14px 14px 14px 4px',
  padding: '8px 12px',
  backgroundColor: 'var(--rz-surface-2)',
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
        <Text size="sm" style={{ whiteSpace: 'pre-wrap', color: 'inherit' }}>{msg.content}</Text>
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
                {tc.tool}: {toolStatusCopy(tc.status)}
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

// ---------- the conversation switcher (ADR 0032 D1) ----------

/** One conversation's row: the label (the title, or the shared untitled
 *  copy), the archived badge, and the four row actions — rename,
 *  archive/restore, delete. The bound row is marked (data-current) and
 *  its select target carries the conversation id for the e2e. */
function ConversationRow({
  conv,
  current,
  busy,
  onSelect,
  onRename,
  onArchive,
  onRestore,
  onDelete,
}: {
  conv: AiConversation;
  current: boolean;
  busy: boolean;
  onSelect: () => void;
  onRename: () => void;
  onArchive: () => void;
  onRestore: () => void;
  onDelete: () => void;
}) {
  const archived = isArchived(conv);
  const label = conversationLabel(conv, t('chat.untitled'));
  return (
    <Group
      wrap="nowrap"
      gap={2}
      data-testid="chat-conv"
      data-conv-id={conv.id}
      data-current={current ? 'true' : 'false'}
      style={{
        borderRadius: 8,
        padding: '2px 4px',
        backgroundColor: current ? 'var(--rz-surface-2)' : undefined,
      }}
    >
      <UnstyledButton
        flex={1}
        style={{ minWidth: 0, textAlign: 'left' }}
        onClick={onSelect}
        aria-label={label}
        data-testid="chat-conv-select"
        disabled={busy}
      >
        <Text size="sm" truncate fw={current ? 600 : 400} data-testid="chat-conv-label">
          {label}
        </Text>
      </UnstyledButton>
      {archived && (
        <Badge size="xs" variant="light" data-testid="chat-conv-archived-badge">
          {t('chat.archivedBadge')}
        </Badge>
      )}
      <ActionIcon
        size="sm"
        variant="subtle"
        aria-label={t('chat.rename')}
        onClick={onRename}
        disabled={busy}
        data-testid="chat-conv-rename"
      >
        <PencilSimple size={13} />
      </ActionIcon>
      {archived ? (
        <ActionIcon
          size="sm"
          variant="subtle"
          aria-label={t('chat.restore')}
          onClick={onRestore}
          disabled={busy}
          data-testid="chat-conv-restore"
        >
          <ArrowCounterClockwise size={13} />
        </ActionIcon>
      ) : (
        <ActionIcon
          size="sm"
          variant="subtle"
          aria-label={t('chat.archive')}
          onClick={onArchive}
          disabled={busy}
          data-testid="chat-conv-archive"
        >
          <Archive size={13} />
        </ActionIcon>
      )}
      <ActionIcon
        size="sm"
        variant="subtle"
        color="red"
        aria-label={t('chat.conversationDelete')}
        onClick={onDelete}
        disabled={busy}
        data-testid="chat-conv-delete"
      >
        <Trash size={13} />
      </ActionIcon>
    </Group>
  );
}

/**
 * The switcher's list body (shared by the desktop column and the
 * mobile view): New chat, the honest list-error line, the ACTIVE
 * section and the ARCHIVED section (server order — newest first, never
 * re-sorted). `onPicked` fires after a row select (the mobile view
 * closes itself; the desktop column stays).
 */
function ConversationListBody({
  controller,
  onRenameRequest,
  onDeleteRequest,
  onPicked,
}: {
  controller: ChatController;
  onRenameRequest: (conv: AiConversation) => void;
  onDeleteRequest: (conv: AiConversation) => void;
  onPicked: () => void;
}) {
  const busy = controller.listBusy;
  const section = (convs: AiConversation[], archived: boolean) => (
    <Stack gap={2} data-testid={archived ? 'chat-conv-archived-list' : 'chat-conv-active-list'}>
      {convs.map((conv) => (
        <ConversationRow
          key={conv.id}
          conv={conv}
          current={conv.id === controller.conversationId}
          busy={busy}
          onSelect={() => {
            controller.selectConversation(conv.id);
            onPicked();
          }}
          onRename={() => onRenameRequest(conv)}
          onArchive={() => void controller.archiveConversation(conv.id)}
          onRestore={() => void controller.restoreConversation(conv.id)}
          onDelete={() => onDeleteRequest(conv)}
        />
      ))}
    </Stack>
  );
  const empty =
    controller.conversations.length === 0 && controller.archivedConversations.length === 0;
  return (
    <Stack gap="xs" style={{ minHeight: 0, flex: 1 }} data-testid="chat-conversation-list">
      <Button
        size="compact-xs"
        variant="light"
        leftSection={<Plus size={14} />}
        loading={busy}
        onClick={() => {
          void controller.newConversation();
          // New chat IS a pick: the mobile list view closes itself onto
          // the (new or reused) empty conversation; the desktop column
          // stays (its onPicked is a no-op).
          onPicked();
        }}
        data-testid="chat-new-btn"
      >
        {t('chat.newChat')}
      </Button>
      {controller.conversationsError && (
        <Alert
          color="yellow"
          onClose={controller.dismissConversationsError}
          data-testid="chat-conversations-error"
        >
          <Text size="sm">{t('chat.conversationsFailed')}</Text>
        </Alert>
      )}
      <ScrollArea style={{ flex: 1, minHeight: 0 }} type="auto">
        <Stack gap="xs" p="xs">
          {empty && (
            <Text size="sm" c="dimmed" data-testid="chat-no-conversations">
              {t('chat.noConversations')}
            </Text>
          )}
          {section(controller.conversations, false)}
          {controller.archivedConversations.length > 0 && (
            <>
              <Title order={5} c="dimmed" mt="sm" data-testid="chat-archived-headline">
                {t('chat.archivedSection')}
              </Title>
              {section(controller.archivedConversations, true)}
            </>
          )}
        </Stack>
      </ScrollArea>
    </Stack>
  );
}

// ---------- the panel ----------

/** The two DISTINCT destructive confirmations (the M3 deletion table):
 *  delete ONE memory vs delete a CONVERSATION (any row of the switcher,
 *  including the bound one) — different titles, different bodies, both
 *  carrying the exact Litestream disclosure (en.ts pins the text; the
 *  e2e asserts it). */
type ConfirmDelete = { kind: 'memory'; id: string } | { kind: 'conversation'; id: string };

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
  // The switcher's state: the rename modal's target (a list row) and
  // the mobile in-sheet list view (desktop renders the column beside
  // the transcript instead).
  const [renameTarget, setRenameTarget] = useState<AiConversation | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [showConvs, setShowConvs] = useState(false);
  const viewportRef = useRef<HTMLDivElement>(null);
  // Auto-follow the bottom on new events unless the user scrolled up.
  const followRef = useRef(true);
  const { run } = controller;

  // The draft is per conversation: switching (or a New chat request —
  // the nonce also covers the reuse of an empty current conversation)
  // clears it. One conversation's unsent words never leak into another.
  useEffect(() => {
    setDraft('');
  }, [controller.conversationId, controller.newChatNonce]);

  // The mobile list view closes with the sheet (the desktop column is
  // always visible — no state to close).
  useEffect(() => {
    if (!controller.opened) setShowConvs(false);
  }, [controller.opened]);

  useEffect(() => {
    if (controller.opened) followRef.current = true;
  }, [controller.opened, controller.conversationId]);

  useEffect(() => {
    const el = viewportRef.current;
    if (el && followRef.current) el.scrollTop = el.scrollHeight;
  }, [
    controller.opened,
    controller.conversationId,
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
  // The archived read view (ADR 0032 D1): the composer stays disabled
  // WITH its justification (the banner + the footer hint) — archive is
  // reversible metadata, never a silent lock.
  const archivedCurrent =
    controller.currentConversation !== null && isArchived(controller.currentConversation);
  const composerDisabled = controller.active || controller.sending || archivedCurrent;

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
      await controller.deleteConversation(confirmDelete.id);
    }
    setConfirmDelete(null);
  };

  /** The rename modal's open/save: the row's current title pre-fills
   *  the field; an empty name never saves (the server's deterministic
   *  excerpt stays — a rename is an explicit override). */
  const openRename = (conv: AiConversation) => {
    setRenameValue(conv.title ?? '');
    setRenameTarget(conv);
  };

  const saveRename = async () => {
    if (!renameTarget) return;
    const title = renameValue.trim();
    if (title === '') return;
    await controller.renameConversation(renameTarget.id, title);
    setRenameTarget(null);
  };

  const emptyState =
    controller.historyStatus === 'ready' &&
    controller.messages.length === 0 &&
    run.runId === null;

  // The archived read view's restore target (ADR 0032 D1): the bound
  // conversation's id when it is archived.
  const restoreId = controller.currentConversation?.id ?? null;

  // The conversation-scoped body (archived banner + honest states +
  // transcript), shared by the desktop column and the mobile chat view:
  // ONE transcript, ONE set of states — the switcher's chrome never
  // duplicates it.
  const chatBody = (
    <>
      {archivedCurrent && restoreId !== null && (
        <Group
          wrap="nowrap"
          gap="sm"
          data-testid="chat-archived-banner"
          style={{ alignItems: 'center' }}
        >
          <Text size="sm" c="dimmed" style={{ flex: 1 }}>
            {t('chat.archivedBanner')}
          </Text>
          <Button
            size="compact-xs"
            variant="light"
            leftSection={<ArrowCounterClockwise size={13} />}
            loading={controller.listBusy}
            onClick={() => void controller.restoreConversation(restoreId)}
            data-testid="chat-restore-btn"
          >
            {t('chat.restore')}
          </Button>
        </Group>
      )}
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
          {/* The honest empty state rides INSIDE the scroll area: above
              it, its panel would steal height from the pinned message
              region (chat e2e). */}
          {emptyState && (
            <Text size="sm" c="dimmed" data-testid="chat-empty">
              {t('chat.emptyHint')}
            </Text>
          )}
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
              state (the snapshot loads them with the transcript; a
              terminal run refreshes them); the card renders the
              decision. Review stays accessible in an archived
              conversation's read view (ADR 0032 D1). */}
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
              {t('chat.proposalStopped', { tool: controller.proposalStop.tool })}:{' '}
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
          {/* The bound conversation's own destructive action — DISTINCT
              from the memory deletion (the deletion table's second
              row; its own confirmation + disclosure). */}
          {controller.conversationId !== null && (
            <Group justify="flex-end" data-testid="chat-conversation-delete-row">
              <Button
                size="compact-xs"
                variant="subtle"
                color="red"
                disabled={controller.listBusy}
                onClick={() =>
                  setConfirmDelete({
                    kind: 'conversation',
                    id: controller.conversationId as string,
                  })
                }
                data-testid="chat-conversation-delete"
              >
                {t('chat.conversationDelete')}
              </Button>
            </Group>
          )}
        </Stack>
      </ScrollArea>
    </>
  );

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
          {/* The archived read view's justification (ADR 0032 D1): the
              composer is disabled because the conversation is archived,
              and the hint says what unlocks it — never a silent lock. */}
          {archivedCurrent && (
            <Text size="xs" c="dimmed" data-testid="chat-archived-hint">
              {t('chat.archivedHint')}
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
          the full screen and the composer lands at its bottom.
          ADR 0032 D1: the conversation switcher rides INSIDE the
          sheet — a desktop left column beside the transcript, a
          mobile in-sheet list view swapped in by the Conversations
          button (the geometry pins measure the closed state). */}
      <Stack gap="sm" style={{ flex: 1, minHeight: 0 }}>
        {isDesktop ? (
          <Group
            wrap="nowrap"
            align="stretch"
            gap="sm"
            data-testid="chat-desktop-body"
            style={{ height: 'calc(100dvh - 210px)', flex: 1, minHeight: 0 }}
          >
            <Box
              data-testid="chat-conversation-column"
              style={{
                width: 190,
                flexShrink: 0,
                height: '100%',
                borderRight: '1px solid var(--rz-border)',
                display: 'flex',
                flexDirection: 'column',
                minHeight: 0,
              }}
            >
              <ConversationListBody
                controller={controller}
                onRenameRequest={openRename}
                onDeleteRequest={(conv) =>
                  setConfirmDelete({ kind: 'conversation', id: conv.id })
                }
                onPicked={() => undefined}
              />
            </Box>
            <Box style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
              {chatBody}
            </Box>
          </Group>
        ) : showConvs ? (
          <Stack gap="xs" style={{ flex: 1, minHeight: 0 }} data-testid="chat-conversation-mobile">
            <Button
              size="compact-xs"
              variant="subtle"
              leftSection={<X size={14} />}
              onClick={() => setShowConvs(false)}
              data-testid="chat-convs-close"
              style={{ alignSelf: 'flex-start' }}
            >
              {t('chat.backToChat')}
            </Button>
            <ConversationListBody
              controller={controller}
              onRenameRequest={openRename}
              onDeleteRequest={(conv) =>
                setConfirmDelete({ kind: 'conversation', id: conv.id })
              }
              onPicked={() => setShowConvs(false)}
            />
          </Stack>
        ) : (
          <>
            {/* The mobile switcher's door: the bound conversation's
                label + the Conversations affordance (the list view
                swaps in; the geometry pins measure the closed state). */}
            <Group wrap="nowrap" gap="xs" data-testid="chat-convs-row">
              <Button
                size="compact-xs"
                variant="subtle"
                leftSection={<List size={14} />}
                onClick={() => setShowConvs(true)}
                data-testid="chat-convs-btn"
                style={{ maxWidth: '100%' }}
              >
                <Text size="sm" truncate style={{ maxWidth: 260 }}>
                  {controller.currentConversation !== null
                    ? conversationLabel(controller.currentConversation, t('chat.untitled'))
                    : t('chat.conversations')}
                </Text>
              </Button>
            </Group>
            {chatBody}
          </>
        )}
      </Stack>
      {/* The two DISTINCT destructive confirmations: delete ONE memory
          vs delete a CONVERSATION — different titles, different
          bodies, both carrying the exact Litestream disclosure (the
          e2e asserts the text in both). The busy flag follows the
          confirmation's kind (memory actions vs list actions). */}
      <Modal
        opened={confirmDelete !== null}
        onClose={() => {
          const busy =
            confirmDelete?.kind === 'conversation' ? controller.listBusy : controller.memoryBusy;
          if (!busy) setConfirmDelete(null);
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
              disabled={
                confirmDelete?.kind === 'conversation'
                  ? controller.listBusy
                  : controller.memoryBusy
              }
              data-testid="chat-confirm-cancel"
            >
              {t('common.cancel')}
            </Button>
            <Button
              color="red"
              loading={
                confirmDelete?.kind === 'conversation'
                  ? controller.listBusy
                  : controller.memoryBusy
              }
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
      {/* The switcher's rename modal (ADR 0032 D1): the row's current
          title pre-fills the field; an empty name never saves (the
          server's deterministic excerpt stays — a rename is an
          explicit override). The PATCH answer replaces the row. */}
      <Modal
        opened={renameTarget !== null}
        onClose={() => setRenameTarget(null)}
        title={t('chat.renameTitle')}
        size="sm"
        data-testid="chat-rename-modal"
        closeButtonProps={{ 'aria-label': 'Close' }}
      >
        <Stack gap="sm">
          <TextInput
            label={t('chat.renameLabel')}
            value={renameValue}
            onChange={(e) => setRenameValue(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                void saveRename();
              }
            }}
            data-testid="chat-rename-input"
            autoFocus
          />
          <Group justify="flex-end" gap="xs">
            <Button
              variant="default"
              onClick={() => setRenameTarget(null)}
              disabled={controller.listBusy}
              data-testid="chat-rename-cancel"
            >
              {t('common.cancel')}
            </Button>
            <Button
              onClick={() => void saveRename()}
              disabled={renameValue.trim() === ''}
              loading={controller.listBusy}
              data-testid="chat-rename-save"
            >
              {t('chat.renameSave')}
            </Button>
          </Group>
        </Stack>
      </Modal>
    </Sheet>
  );
}
