/**
 * The "today" hero — the single focal point of the home screen.
 *
 * Everything else on the screen is quieter than this card: one headline, the
 * steps gauge (the one number that benefits from a visual), then at most
 * `MAX_BRIEFING_ROWS` tappable rows ordered by urgency. Each row is a
 * complete target on its own (min-height 44) and deep-links to the surface
 * that can act on it, so the screen is read once and acted on from there.
 *
 * Rows arrive already localized (`useHomeData` owns the i18n calls), so this
 * component is pure presentation.
 */
import { Badge } from '@/shared/ui/components/Badge';
import { Body, Caption, Micro, TitleL, TitleM } from '@/shared/ui/components/Typography';
import { Card } from '@/shared/ui/components/Card';
import { useTheme } from '@/shared/ui/theme';
import { ChevronRight } from 'lucide-react-native';
import React from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { t } from '@/i18n';

import type { Briefing, BriefingTone } from '../briefing';
import { MAX_BRIEFING_ROWS } from '../briefing';
import type { HomeBriefingRow } from '../hooks/useHomeData';

const TONE_BADGE: Record<BriefingTone, 'danger' | 'primary' | 'success' | 'neutral'> = {
  critical: 'danger',
  warning: 'primary',
  positive: 'success',
  neutral: 'neutral',
};

function formatCount(value: number): string {
  return new Intl.NumberFormat('es-ES', { maximumFractionDigits: 0 }).format(value);
}

type TodayBriefingProps = {
  briefing: Briefing;
  rows: readonly HomeBriefingRow[];
  dateLabel: string;
  isLoading: boolean;
  onOpen: (href: string) => void;
};

export function TodayBriefing({ briefing, rows, dateLabel, isLoading, onOpen }: TodayBriefingProps) {
  const { colors, tokens } = useTheme();
  const headline = t(briefing.headlineKey, briefing.headlineVars);
  // Never render rows beside a loading headline: a stale scope must not show
  // the previous user's or a stale day's signals.
  const visibleRows = isLoading ? [] : rows.slice(0, MAX_BRIEFING_ROWS);
  const steps = isLoading ? null : briefing.steps;
  const showEmpty = !briefing.hasAnyData && !isLoading;

  return (
    <Card testID="home-briefing" style={[styles.card, { borderColor: colors.border }]}>
      <View style={styles.eyebrowRow}>
        <Micro color="subtext">{t('home.brief.eyebrow')}</Micro>
        <Caption color="subtext">{dateLabel}</Caption>
      </View>

      {isLoading ? (
        <TitleM testID="home-briefing-headline" accessibilityRole="header" color="subtext">
          {t('home.brief.loading')}
        </TitleM>
      ) : (
        <TitleL testID="home-briefing-headline" accessibilityRole="header" numberOfLines={2}>
          {headline}
        </TitleL>
      )}

      {showEmpty ? (
        <>
          <Body color="subtext">{t('home.brief.headline_no_data_hint')}</Body>
          <Pressable
            onPress={() => onOpen('/finance')}
            accessibilityRole="button"
            accessibilityLabel={t('home.brief.empty_cta')}
            testID="home-briefing-empty-cta"
            style={({ pressed }) => [
              styles.emptyCta,
              {
                backgroundColor: colors.primarySoft,
                borderRadius: tokens.radius.md,
                opacity: pressed ? tokens.opacity.pressed : 1,
              },
            ]}
          >
            <Body color="primary">{t('home.brief.empty_cta')}</Body>
            <ChevronRight size={16} color={colors.primary} />
          </Pressable>
        </>
      ) : null}

      {steps && steps.ratio !== null ? (
        <View
          style={styles.gauge}
          testID="home-briefing-steps"
          accessibilityRole="progressbar"
          accessibilityLabel={t('home.brief.progress_steps', {
            value: formatCount(steps.value),
            goal: formatCount(steps.goal ?? 0),
          })}
          accessibilityValue={{ min: 0, max: 100, now: Math.round(steps.ratio * 100) }}
        >
          <View style={[styles.gaugeTrack, { backgroundColor: colors.cardAlt }]}>
            <View
              style={[
                styles.gaugeFill,
                {
                  backgroundColor: steps.metGoal ? colors.success : colors.primary,
                  width: `${Math.max(3, Math.round(steps.ratio * 100))}%`,
                },
              ]}
            />
          </View>
          <Caption color="subtext">
            {t('home.brief.progress_steps', {
              value: formatCount(steps.value),
              goal: formatCount(steps.goal ?? 0),
            })}
          </Caption>
        </View>
      ) : null}

      <View>
        {visibleRows.map((row) => (
          <BriefingRowItem key={row.id} row={row} onPress={() => onOpen(row.href)} />
        ))}
      </View>
    </Card>
  );
}

function BriefingRowItem({ row, onPress }: { row: HomeBriefingRow; onPress: () => void }) {
  const { colors, tokens } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={row.accessibilityLabel}
      testID={`home-briefing-row-${row.id}`}
      style={({ pressed }) => [
        styles.row,
        {
          borderTopColor: colors.border,
          backgroundColor: pressed ? colors.cardAlt : 'transparent',
          borderRadius: tokens.radius.sm,
        },
      ]}
    >
      <View style={styles.rowMain}>
        <View style={styles.rowLabels}>
          <Micro color="subtext">{row.label}</Micro>
          <Body numberOfLines={2}>{row.value}</Body>
        </View>
        {/* The badge only carries meaning for tones that are not the default —
            four identical "for info" pills would be noise, not hierarchy. */}
        {row.tone === 'neutral' ? null : (
          <Badge label={t(`home.brief.tone_${row.tone}`)} tone={TONE_BADGE[row.tone]} />
        )}
      </View>
      <ChevronRight size={16} color={colors.subtext} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: { gap: 10, borderWidth: 1 },
  emptyCta: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    minHeight: 44,
    paddingHorizontal: 12,
  },
  eyebrowRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    flexWrap: 'wrap',
  },
  gauge: { gap: 6, paddingTop: 2 },
  gaugeTrack: { height: 8, borderRadius: 4, overflow: 'hidden' },
  gaugeFill: { height: 8, borderRadius: 4 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 56,
    paddingVertical: 8,
    paddingHorizontal: 4,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  rowMain: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8 },
  rowLabels: { flex: 1, gap: 2 },
});
