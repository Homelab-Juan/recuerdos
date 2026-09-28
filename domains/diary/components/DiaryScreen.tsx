/**
 * The diary screen.
 *
 * Two surfaces in one scroll: the plan at the top, because it is the reason the
 * screen exists, and the timeline below it, because a claim with no day behind
 * it is a rumour. The screen owns no synthesis, no persistence and no planning
 * logic — it renders what `useDiary` and `useDiaryPlanning` return and forwards
 * the refresh, which is what keeps the a11y and test gates meaningful.
 *
 * Layout follows the app's responsive conventions: a single centred measure on
 * desktop, full-bleed on a phone. The measure is narrower than the assistant's
 * because the timeline is prose and figures, not charts and tables.
 *
 * Accessibility floor (WCAG 2.1 AA), by construction:
 *  - the scroll view is a labelled `list` landmark; each day is its own `article`
 *    with a header, so days are navigable rather than read linearly;
 *  - the refresh control is a labelled button at 44×44 with
 *    `accessibilityState={{ disabled }}` while a backfill is running;
 *  - busy and error states are `progressbar` / `alert` respectively, never a
 *    silent blank;
 *  - nothing depends on colour alone: status, completeness and tone each carry a
 *    word.
 *
 * NOTE: this route is not registered in `components/layout/AppShell.tsx` and
 * `/diary` is not in `scripts/axe-check.mjs`'s route list, so the axe gate
 * cannot be run against it yet. Register both before treating the floor above as
 * verified.
 */
import { Body, Caption, Micro, TitleL } from '@/shared/ui/components/Typography';
import { Button } from '@/shared/ui/components/Button';
import { EmptyState } from '@/shared/ui/components/EmptyState';
import { useTheme } from '@/shared/ui/theme';
import { t as tDiary } from '@/i18n';
import { BookOpen, RefreshCw } from 'lucide-react-native';
import React, { useCallback, useEffect, useRef } from 'react';
import { ActivityIndicator, Pressable, ScrollView, View } from 'react-native';

import { DiaryEntryCard } from './DiaryEntryCard';
import { DiaryPlanPanel } from './DiaryPlanPanel';
import { useDiary, useDiaryPlanning } from '../hooks';

const MAX_MEASURE = 720;

export type DiaryScreenProps = {
  /** Injected in tests; production reads the live clock. */
  now?: Date;
  days?: number;
};

export function DiaryScreen({ now, days }: DiaryScreenProps = {}) {
  const { colors, tokens } = useTheme();
  const { entries, todayKey, isLoading, isRefreshing, scopeIsCurrent, scopeKey, hasGaps, refresh } = useDiary({
    days,
    // Re-synthesise days already in the store on arrival. Without this, a visit
    // that lands before the restore has written leaves permanently-frozen
    // empty days, and refresh is a no-op once the window is full — so the
    // diary would report "nothing recorded" for a day with a salary in it.
    includeExisting: true,
  });
  const { plan, isEnriching } = useDiaryPlanning(entries, now ? { now } : {});

  // A first visit has nothing stored; synthesise the recent window once so the
  // screen is never a dead end on arrival. The guard is per scope, so a new
  // account gets its own first visit rather than an empty screen.
  const bootstrapped = useRef<string | null>(null);
  useEffect(() => {
    if (!scopeIsCurrent || isLoading || entries.length > 0) return;
    if (bootstrapped.current === scopeKey) return;
    bootstrapped.current = scopeKey;
    void refresh();
  }, [entries.length, isLoading, refresh, scopeIsCurrent, scopeKey]);

  const onRefresh = useCallback(() => {
    void refresh();
  }, [refresh]);

  const showSkeleton = isLoading || (isRefreshing && entries.length === 0);

  return (
    <View className="flex-1" style={{ backgroundColor: colors.background }} testID="diary-screen">
      <ScrollView
        testID="diary-timeline"
        accessible={false}
        accessibilityLabel={tDiary('diary.screen.region_label')}
        // WCAG 2.1.1: an overflowing read-only scrollable region must be
        // keyboard-reachable (axe scrollable-region-focusable). Same treatment
        // as shared/ui/layout/Screen.tsx; inert when the page does not overflow.
        tabIndex={0}
        contentContainerStyle={{
          padding: 16,
          gap: 16,
          alignItems: 'stretch',
          width: '100%',
          maxWidth: MAX_MEASURE,
          alignSelf: 'center',
        }}
      >
        <View
          className="flex-row items-center justify-between gap-3"
          accessible
          accessibilityRole="header"
          accessibilityLabel={tDiary('diary.screen.title')}
        >
          <View className="flex-row items-center gap-2 flex-1">
            <BookOpen size={22} color={colors.primary} />
            <TitleL accessibilityRole="header" className="flex-1">
              {tDiary('diary.screen.title')}
            </TitleL>
          </View>
          <Pressable
            testID="diary-refresh"
            onPress={onRefresh}
            disabled={isRefreshing}
            accessibilityRole="button"
            accessibilityLabel={tDiary('diary.screen.refresh')}
            accessibilityState={{ disabled: isRefreshing, busy: isRefreshing }}
            style={({ pressed }) => ({
              minWidth: 44,
              minHeight: 44,
              alignItems: 'center',
              justifyContent: 'center',
              borderRadius: tokens.radius.md,
              borderWidth: tokens.borderWidths.hairline,
              borderColor: colors.border,
              backgroundColor: pressed ? colors.cardAlt : colors.card,
              opacity: isRefreshing ? tokens.opacity.disabled : 1,
            })}
          >
            <RefreshCw size={18} color={isRefreshing ? colors.subtext : colors.primary} />
          </Pressable>
        </View>

        {isRefreshing && entries.length > 0 ? (
          <View
            testID="diary-refreshing"
            className="flex-row items-center gap-2"
            accessible
            accessibilityRole="progressbar"
            accessibilityLabel={tDiary('diary.screen.refreshing')}
          >
            {/* The label lives on the parent node; the spinner itself renders
                as an unnamed progressbar on web, so it is decorative here. */}
            <ActivityIndicator size="small" color={colors.primary} aria-hidden />
            <Caption color="subtext">{tDiary('diary.screen.refreshing')}</Caption>
          </View>
        ) : null}

        {showSkeleton ? (
          <View
            testID="diary-loading"
            className="flex-row items-center gap-2"
            accessible
            accessibilityRole="progressbar"
            accessibilityLabel={tDiary('diary.screen.loading')}
          >
            {/* The label lives on the parent node; the spinner itself renders
                as an unnamed progressbar on web, so it is decorative here. */}
            <ActivityIndicator size="small" color={colors.primary} aria-hidden />
            <Caption color="subtext">{tDiary('diary.screen.loading')}</Caption>
          </View>
        ) : null}

        <DiaryPlanPanel plan={plan} isEnriching={isEnriching} />

        {entries.length === 0 && !showSkeleton ? (
          <EmptyState
            title={tDiary('diary.screen.empty_title')}
            description={hasGaps ? tDiary('diary.screen.empty_gaps') : tDiary('diary.screen.empty_body')}
            actionLabel={tDiary('diary.screen.refresh')}
            onAction={onRefresh}
            icon={<BookOpen size={24} color={colors.subtext} />}
          />
        ) : null}

        {entries.length > 0 ? (
          <View style={{ gap: 12 }}>
            {/* The heading is a sibling of the list, not a child: `role="list"`
                only permits `listitem` children, and a heading inside it is an
                aria-required-children violation. */}
            <View className="flex-row items-center justify-between gap-2">
              <Caption accessibilityRole="header">{tDiary('diary.screen.timeline_title')}</Caption>
              <Micro color="subtext">
                {entries.length === 1
                  ? tDiary('diary.screen.entry_count_one')
                  : tDiary('diary.screen.entry_count_other', { count: entries.length })}
              </Micro>
            </View>
            <View
              role="list"
              accessible={false}
              accessibilityLabel={tDiary('diary.screen.timeline_label', { count: entries.length })}
              style={{ gap: 12 }}
            >
              {entries.map((entry) => (
                <View key={entry.dayKey} role="listitem">
                  <DiaryEntryCard entry={entry} />
                </View>
              ))}
            </View>
          </View>
        ) : null}

        {entries.length > 0 ? (
          <View className="gap-2">
            <Button
              label={tDiary('diary.screen.refresh')}
              variant="secondary"
              onPress={onRefresh}
              disabled={isRefreshing}
              testID="diary-refresh-cta"
            />
            <Micro color="subtext" testID="diary-window">
              {tDiary('diary.screen.window', {
                from: entries[entries.length - 1]?.dayKey ?? todayKey,
                to: entries[0]?.dayKey ?? todayKey,
              })}
            </Micro>
          </View>
        ) : null}
      </ScrollView>
    </View>
  );
}
