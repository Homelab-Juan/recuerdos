/**
 * A diary entry as a ViewSpec.
 *
 * The point of `lib/ai/v2/viewSpec.ts` is that a screen never hand-rolls a card
 * for generated content: generation emits data, the registry renders it, and the
 * a11y floor comes for free. That is exactly the diary's situation — an entry is
 * synthesised, not typed, so it gets the same treatment.
 *
 * There is no extra read here. The spec is derived from the `DiaryEntry` that is
 * already in hand, which keeps the entry a pure function of its day and means
 * the rendered view can never disagree with the stored facts. Specs go through
 * the same `parseViewSpec` validation the model's output does, so a bug in this
 * builder surfaces as a returned `null` rather than as a broken block.
 */
import { t as tDiary } from '@/i18n';
import { parseViewSpec, type Block, type ViewSpec } from '@/lib/ai/v2/viewSpec';

import { diaryLocale, formatDiaryMoney, formatDiaryNumber, type DiaryLocale } from './format';
import { describeEntry, type DiaryEntry, type DiaryUnit } from './journal';

function toneFor(entry: DiaryEntry): 'neutral' | 'positive' | 'warning' {
  if (entry.status === 'empty') return 'neutral';
  if (entry.status === 'sparse') return 'neutral';
  return 'positive';
}

/**
 * The insight line states *how complete* the day is in words, not in colour, so
 * it survives greyscale and a screen reader. An empty day says so instead of
 * being dressed up.
 */
function insightText(entry: DiaryEntry): string {
  switch (entry.status) {
    case 'empty':
      return tDiary('diary.spec.no_data');
    case 'sparse':
      return tDiary('diary.spec.sparse');
    default:
      return tDiary('diary.spec.rich');
  }
}

/**
 * Build the spec for one entry, or `null` when the entry cannot produce a valid
 * one. Never throws: a diary entry must render even if the builder is wrong.
 */
export function entryToViewSpec(entry: DiaryEntry, locale: DiaryLocale = diaryLocale()): ViewSpec | null {
  const blocks: Block[] = [];

  if (entry.metrics.length > 0) {
    blocks.push({
      id: 'diary-stats',
      type: 'statGroup',
      stats: entry.metrics.slice(0, 6).map((metric) => ({
        label: tDiary(`diary.metric.${metric.key}`),
        value: metric.value,
        display: formatMetric(metric.unit, metric.value, locale),
        unit: metric.unit === 'none' ? undefined : tDiary(`diary.unit.${metric.unit}`),
      })),
    });
  }

  if (entry.activities.length > 0) {
    blocks.push({
      id: 'diary-activities',
      type: 'list',
      title: tDiary('diary.spec.activities'),
      items: entry.activities.slice(0, 12).map((activity) => ({
        title: activity.label,
        subtitle: tDiary(`diary.kind.${activity.kind}`),
        value: formatMetric(activity.unit, activity.value, locale),
        tone: activity.kind === 'income' ? ('positive' as const) : ('neutral' as const),
      })),
    });
  }

  blocks.push({
    id: 'diary-insight',
    type: 'insight',
    insight: { tone: toneFor(entry), text: insightText(entry) },
  });

  const parsed = parseViewSpec({
    id: `diary-${entry.dayKey}`,
    title: tDiary('diary.spec.title'),
    summary: describeEntry(entry),
    blocks,
    // A day with a failed query is genuinely partial; the spec says so rather
    // than presenting a half-read day as a complete one.
    partial: entry.failed.length > 0,
  });
  return parsed.ok ? parsed.spec : null;
}

function formatMetric(unit: DiaryUnit, value: number, locale: DiaryLocale): string {
  if (unit === 'eur') return formatDiaryMoney(value, locale);
  return formatDiaryNumber(value, locale);
}
