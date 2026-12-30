import { Badge, Group, Stack, Text } from '@mantine/core';
import type { ResolveResult } from '../vendor/opengym/speediance-resolve';

/**
 * One exercise row, painted through the Speediance→openGym map: openGym is
 * the render authority (owner decision 2026-12-30), Speediance is the input.
 *
 * - Mapped: openGym's canonical name with its muscles/equipment and the
 *   still picture; the Speediance name stays visible as secondary text (the
 *   owner lives in Speediance day-to-day).
 * - Unmapped / stale / custom (or the map chunk still loading): the
 *   Speediance-verbatim name with an honest "custom" marker — openGym's
 *   importer creates those names as custom exercises, nothing drops.
 *
 * The row wraps its content (a still + two text lines beside an action
 * button on a phone); the pages own the row's siblings (sets, buttons).
 */
export interface ExerciseRowProps {
  /** The Speediance exercise name — the resolver's input. */
  name: string;
  /** resolveExercise's answer: undefined while the map chunk is still
   *  loading, null when the name is unmapped or stale, a result otherwise
   *  (ex null on the custom tier). */
  resolved?: ResolveResult | null;
  /** The still's URL (ogMediaUrl(imgSrc(ex, figure))) for a mapped row. */
  still?: string | null;
  /** The row's own detail (the Speediance ID, a set summary…), rendered
   *  under the name — secondary on a mapped row, the only line otherwise. */
  detail?: string;
  /** Leading order number ("1. ") — the history modal's entry rows. */
  order?: number;
}

export function ExerciseRow({ name, resolved, still, detail, order }: ExerciseRowProps) {
  const ex = resolved?.ex;
  const prefix = order == null ? '' : `${order + 1}. `;
  if (ex) {
    const facts = [ex.tg, ex.eq].filter(Boolean).join(' · ');
    return (
      <Group gap="sm" align="flex-start" wrap="wrap" data-testid="exercise-row" style={{ flex: 1, minWidth: 0 }}>
        {still ? (
          <img
            src={still}
            alt=""
            aria-hidden="true"
            width={44}
            height={44}
            loading="lazy"
            style={{ objectFit: 'contain', borderRadius: 6, flexShrink: 0 }}
          />
        ) : null}
        <Stack gap={0} style={{ flex: 1, minWidth: 0 }}>
          <Text size="sm" fw={order == null ? undefined : 600}>
            {prefix}{ex.n || name}{facts ? ` · ${facts}` : ''}
          </Text>
          <Text size="xs" c="dimmed" style={{ overflowWrap: 'anywhere' }}>
            Speediance: {name}{detail ? ` · ${detail}` : ''}
          </Text>
        </Stack>
      </Group>
    );
  }
  // The map has landed and the row is a miss/custom: mark it honestly. While
  // it has not (resolved undefined), the name shows verbatim unmarked — a
  // pending resolve is not a miss (DESIGN §5: no fake states).
  const known = resolved !== undefined;
  return (
    <Group gap="sm" align="flex-start" wrap="wrap" data-testid="exercise-row" style={{ flex: 1, minWidth: 0 }}>
      <Stack gap={0} style={{ flex: 1, minWidth: 0 }}>
        <Group gap={6} wrap="wrap">
          <Text size="sm" fw={order == null ? undefined : 600} style={{ overflowWrap: 'anywhere' }}>
            {prefix}{name}
          </Text>
          {known ? <Badge size="xs" variant="light" color="gray">custom</Badge> : null}
        </Group>
        {detail ? <Text size="xs" c="dimmed" style={{ overflowWrap: 'anywhere' }}>{detail}</Text> : null}
      </Stack>
    </Group>
  );
}
