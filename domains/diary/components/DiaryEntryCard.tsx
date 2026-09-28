/**
 * One day in the timeline.
 *
 * The entry renders **through the ViewSpec registry** whenever a spec could be
 * built (`entryToViewSpec`), because a synthesised entry is generated content and
 * the whole point of `lib/ai/v2/viewSpec.ts` is that generated content inherits
 * the app's accessibility floor instead of earning it per surface. The fallback
 * list below is the same facts in plain components, for the case where the
 * builder declined — an empty day, or a spec the validator rejected. It is a
 * degradation, not a second design.
 *
 * A11y notes:
 *  - the card is one `article` landmark with a header, so a screen-reader user
 *    can jump between days instead of reading the whole timeline linearly;
 *  - the day reads as a date and a completeness word, never as a colour;
 *  - the note count is spelled out, because "1" and "3" are not a signal.
 */
import { Body, Caption, Micro, TitleM } from '@/shared/ui/components/Typography';
import { Card } from '@/shared/ui/components/Card';
import { useTheme } from '@/shared/ui/theme';
import { ViewSpecRenderer } from '@/lib/ai/v2/blocks/registry';
import { t as tDiary } from '@/i18n';
import { BookOpenText, MessageSquare, Sparkles } from 'lucide-react-native';
import { useMemo } from 'react';
import { View } from 'react-native';

import { diaryLocale, formatDiaryMoney, formatDiaryNumber, type DiaryLocale } from '../format';
import { describeEntry, type DiaryEntry } from '../journal';
import { entryToViewSpec } from '../view';

export type DiaryEntryCardProps = {
  entry: DiaryEntry;
  locale?: DiaryLocale;
};

/** Status is a word, not a swatch — the word is what a screen reader gets. */
const STATUS_KEY: Record<DiaryEntry['status'], string> = {
  empty: 'diary.status.empty',
  sparse: 'diary.status.sparse',
  rich: 'diary.status.rich',
};

function DiaryEntryCard({ entry, locale = diaryLocale() }: DiaryEntryCardProps) {
  const { colors } = useTheme();

  // An empty day has no view to generate: a one-block insight saying "nothing
  // was recorded" is worse as a generated card than as a plain line, so the
  // list below handles it. The branch is also the fallback for a spec the shared
  // validator rejected, which must never reach the renderer.
  const spec = useMemo(
    () => (entry.status === 'empty' ? null : entryToViewSpec(entry, locale)),
    [entry, locale],
  );
  const description = useMemo(() => describeEntry(entry), [entry]);
  const statusLabel = tDiary(STATUS_KEY[entry.status]);

  return (
    <Card
      testID={`diary-entry-${entry.dayKey}`}
      accessible={false}
      style={{ borderLeftWidth: 3, borderLeftColor: entry.status === 'empty' ? colors.border : colors.primary }}
    >
      <View
        accessible
        accessibilityRole="header"
        accessibilityLabel={`${tDiary('diary.entry.day_label', { date: entry.dayKey })}. ${statusLabel}. ${description}`}
        className="gap-1"
      >
        <View className="flex-row items-center justify-between gap-2">
          <View className="flex-row items-center gap-2">
            <BookOpenText size={16} color={colors.subtext} />
            <TitleM>{entry.dayKey}</TitleM>
          </View>
          <Caption color="subtext">{statusLabel}</Caption>
        </View>
        <Caption className="text-subtext">{description}</Caption>
      </View>

      {spec ? (
        <View testID={`diary-entry-view-${entry.dayKey}`}>
          <ViewSpecRenderer spec={spec} />
        </View>
      ) : (
        <View testID={`diary-entry-fallback-${entry.dayKey}`} className="gap-1">
          {entry.activities.length === 0 ? (
            <Micro color="subtext">{tDiary('diary.entry.nothing_recorded')}</Micro>
          ) : (
            entry.activities.slice(0, 6).map((activity, index) => (
              <View
                key={`${activity.kind}-${index}`}
                className="flex-row items-center justify-between gap-2"
                accessible
                accessibilityRole="text"
                accessibilityLabel={`${activity.label}. ${tDiary(`diary.kind.${activity.kind}`)}`}
              >
                <Body numberOfLines={1} className="flex-1">
                  {activity.label}
                </Body>
                <Micro color="subtext">
                  {activity.unit === 'eur'
                    ? formatDiaryMoney(activity.value, locale)
                    : `${formatDiaryNumber(activity.value, locale)}${
                        activity.unit === 'none' ? '' : ` ${tDiary(`diary.unit.${activity.unit}`)}`
                      }`}
                </Micro>
              </View>
            ))
          )}
        </View>
      )}

      {entry.notes.length > 0 ? (
        <View
          testID={`diary-entry-notes-${entry.dayKey}`}
          className="flex-row items-center gap-2"
          accessible
          accessibilityRole="text"
          accessibilityLabel={tDiary('diary.entry.said_label', { count: entry.notes.length })}
          style={{ borderTopWidth: 1, borderTopColor: colors.border, paddingTop: 10, marginTop: 10 }}
        >
          <MessageSquare size={14} color={colors.accent} />
          <Micro color="subtext">
            {entry.notes.length === 1
              ? tDiary('diary.entry.said_one')
              : tDiary('diary.entry.said_other', { count: entry.notes.length })}
          </Micro>
        </View>
      ) : null}

      {entry.failed.length > 0 ? (
        <View
          testID={`diary-entry-partial-${entry.dayKey}`}
          className="flex-row items-center gap-2"
          accessible
          accessibilityRole="text"
          accessibilityLabel={tDiary('diary.entry.partial_label')}
          style={{ paddingTop: 8 }}
        >
          <Sparkles size={14} color={colors.warning} />
          <Micro color="warning">{tDiary('diary.entry.partial')}</Micro>
        </View>
      ) : null}
    </Card>
  );
}

export { DiaryEntryCard };
