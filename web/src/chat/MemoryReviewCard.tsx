/**
 * MemoryReviewCard + MemoryItemRow — the M3 memory review surface
 * (ADR 0028 §1.9; M3b). Mirrors ProposalCard's honest posture:
 *
 *   - a pending AI capture renders as a review card ("AI suggested —
 *     pending review") carrying the inferred label, the confidence
 *     when the model offered one (inferred items only — the AI cannot
 *     raise it), the default-private marker and Approve/Reject.
 *     Approval creates the asserted user-declared revision (the
 *     server's NEW revision — origin flips via a new revision only,
 *     confidence is never inherited); rejection is terminal;
 *   - a live item renders as asserted ("Asserted by you"); shared
 *     visibility is labelled (server-derived) with the owner's
 *     attribution for another member's item — never their private
 *     data; conflicts are surfaced, never silently resolved;
 *   - owner-only mutation (the M3 default): another member's shared
 *     item offers NO actions — members see, the owner mutates.
 *
 * The two DISTINCT destructive confirmations (delete memory vs delete
 * conversation) + the exact Litestream disclosure live in ChatPanel.
 * The pure helpers live in memory.ts (unit-tested); this file renders
 * them.
 */
import { Badge, Button, Card, Group, Stack, Text, Title } from '@mantine/core';
import { t } from '../copy/en';
import { isForeignShared, isInferred, isShared, type MemoryItem } from './memory';

/** One pending AI capture awaiting the person's decision (the §1.9
 *  approval surface). `onApprove`/`onReject` receive the item id; the
 *  controller supplies the fresh Idempotency-Key and the server is the
 *  authority on the answer. */
export function MemoryReviewCard({
  item,
  busy,
  onApprove,
  onReject,
}: {
  item: MemoryItem;
  busy: boolean;
  onApprove: (id: string) => void;
  onReject: (id: string) => void;
}) {
  return (
    <Card withBorder data-testid="chat-memory-card">
      <Stack gap="sm">
        <Group justify="space-between" wrap="nowrap">
          <Title order={4} data-testid="chat-memory-pending-headline">
            {t('chat.memoryPendingHeadline')}
          </Title>
          {isInferred(item) && (
            <Badge size="sm" variant="light" color="blue" data-testid="chat-memory-inferred">
              {t('chat.memoryInferred')}
            </Badge>
          )}
        </Group>
        {item.confidence !== undefined && (
          <Text size="xs" c="dimmed" data-testid="chat-memory-confidence">
            {t('chat.memoryConfidence', { confidence: item.confidence })}
          </Text>
        )}
        <Text size="sm" style={{ overflowWrap: 'anywhere' }} data-testid="chat-memory-statement">
          {item.statement}
        </Text>
        {item.visibility === 'private' && (
          <Group gap={4} data-testid="chat-memory-markers">
            <Badge size="sm" variant="outline" data-testid="chat-memory-private">
              {t('chat.memoryPrivateDefault')}
            </Badge>
          </Group>
        )}
        <Group justify="flex-end" gap="xs">
          <Button
            size="xs"
            variant="default"
            color="red"
            onClick={() => onReject(item.id)}
            disabled={busy}
            data-testid="chat-memory-reject"
          >
            {t('chat.memoryReject')}
          </Button>
          <Button
            size="xs"
            color="green"
            onClick={() => onApprove(item.id)}
            disabled={busy}
            data-testid="chat-memory-approve"
          >
            {t('chat.memoryApprove')}
          </Button>
        </Group>
      </Stack>
    </Card>
  );
}

/** One live memory item: asserted (or, defensively, a live inferred
 *  item), shared visibility labelled with attribution when it is
 *  another member's, conflicts surfaced. `onDelete` opens ChatPanel's
 *  destructive confirmation (owner-only — a foreign shared item offers
 *  no actions at all). */
export function MemoryItemRow({
  item,
  selfUserId,
  busy,
  onDelete,
}: {
  item: MemoryItem;
  selfUserId: string;
  busy: boolean;
  onDelete: (id: string) => void;
}) {
  const foreign = isForeignShared(item, selfUserId);
  return (
    <Card withBorder data-testid="chat-memory-item">
      <Stack gap="xs">
        <Group justify="space-between" wrap="nowrap" gap="xs">
          <Text size="sm" style={{ flex: 1, overflowWrap: 'anywhere' }} data-testid="chat-memory-statement">
            {item.statement}
          </Text>
          {!foreign && (
            <Button
              size="compact-xs"
              variant="subtle"
              color="red"
              onClick={() => onDelete(item.id)}
              disabled={busy}
              data-testid="chat-memory-delete"
            >
              {t('chat.memoryDelete')}
            </Button>
          )}
        </Group>
        <Group gap={4} data-testid="chat-memory-markers">
          {item.origin === 'user_declared' && (
            <Badge size="sm" variant="light" data-testid="chat-memory-asserted">
              {t('chat.memoryAsserted')}
            </Badge>
          )}
          {isInferred(item) && (
            <Badge size="sm" variant="light" color="blue" data-testid="chat-memory-inferred">
              {t('chat.memoryInferred')}
            </Badge>
          )}
          {isShared(item) && (
            <Badge size="sm" variant="outline" data-testid="chat-memory-shared">
              {foreign && item.ownerName !== undefined && item.ownerName !== ''
                ? t('chat.memorySharedBy', { owner: item.ownerName })
                : t('chat.memoryShared')}
            </Badge>
          )}
          {item.conflicting && (
            <Badge size="sm" variant="light" color="orange" data-testid="chat-memory-conflict">
              {t('chat.memoryConflictBadge')}
            </Badge>
          )}
        </Group>
        {item.conflicting && (
          <Text size="xs" c="orange" data-testid="chat-memory-conflict-hint">
            {t('chat.memoryConflict')}
          </Text>
        )}
      </Stack>
    </Card>
  );
}