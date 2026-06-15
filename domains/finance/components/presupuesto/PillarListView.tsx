import { useMemo } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { t } from '@/i18n';
import { Body, Caption, ThemedCard } from '@/ui/components';
import { useTheme } from '@/ui/theme';

import { formatFinanceAmount } from '../../utils';
import {
  groupRowsByPillar,
  PILLARS,
  type Pillar,
  type PillarView,
  type PillarViewRow,
} from '../../hooks/usePillarBubbleView';

export type PillarListViewProps = {
  view: PillarView;
  onRowPress?: (row: PillarViewRow) => void;
};

const PILLAR_LABELS: Record<Pillar, string> = {
  income: t('finance.income'),
  expense: t('finance.expense'),
  savings: t('finance.budget_savings'),
  investment: t('finance.budget_investments'),
};

const PILLAR_COLORS: Record<Pillar, string> = {
  income: '#22C55E',
  expense: '#EF4444',
  savings: '#3B82F6',
  investment: '#F59E0B',
};

export function PillarListView({ view, onRowPress }: PillarListViewProps) {
  const grouped = useMemo(() => groupRowsByPillar(view.rows), [view.rows]);

  return (
    <View style={styles.container}>
      {PILLARS.map((pillar) => {
        const rows = grouped[pillar];
        const totals = view.totalsByPillar[pillar];
        return (
          <PillarSection
            key={pillar}
            pillar={pillar}
            rows={rows}
            totals={totals}
            onRowPress={onRowPress}
          />
        );
      })}
    </View>
  );
}

type PillarSectionProps = {
  pillar: Pillar;
  rows: PillarViewRow[];
  totals: { planned: number; realized: number; pending: number };
  onRowPress?: (row: PillarViewRow) => void;
};

function PillarSection({
  pillar,
  rows,
  totals,
  onRowPress,
}: PillarSectionProps) {
  const { colors } = useTheme();
  const accentColor = PILLAR_COLORS[pillar];

  if (rows.length === 0) {
    return null;
  }

  return (
    <View style={styles.section}>
      <View
        style={[
          styles.sectionHeader,
          { borderBottomColor: colors.border },
        ]}
      >
        <View style={[styles.pillarDot, { backgroundColor: accentColor }]} />
        <Body style={[styles.pillarLabel, { color: colors.text }]}>
          {PILLAR_LABELS[pillar].toUpperCase()}
        </Body>
        <View style={styles.spacer} />
        <Body style={[styles.totalsLabel, { color: colors.subtext }]}>
          {formatFinanceAmount(totals.realized)} / {formatFinanceAmount(totals.planned)}
        </Body>
      </View>

      {rows
        .filter((r) => !r.isContainer)
        .map((row) => (
          <PillarRowItem
            key={row.id}
            row={row}
            accentColor={accentColor}
            onPress={onRowPress}
          />
        ))}
    </View>
  );
}

function PillarRowItem({
  row,
  accentColor,
  onPress,
}: {
  row: PillarViewRow;
  accentColor: string;
  onPress?: (row: PillarViewRow) => void;
}) {
  const { colors } = useTheme();
  const hasGoal = row.goalId !== undefined;
  const goalPaceLabel =
    hasGoal && row.monthsUntilTarget !== undefined
      ? `${row.monthsUntilTarget}m`
      : undefined;
  const statusLabel = row.goalStatus;

  return (
    <Pressable
      onPress={onPress ? () => onPress(row) : undefined}
      disabled={!onPress}
      style={({ pressed }) => [pressed && styles.rowPressed]}
    >
      <ThemedCard style={styles.rowCard} contentStyle={styles.rowContent}>
        <View style={styles.rowTop}>
          <View style={[styles.rowColorBar, { backgroundColor: accentColor }]} />
          <View style={styles.rowTextBlock}>
            <Body style={styles.rowName}>{row.name}</Body>
            {hasGoal ? (
              <Caption color="subtext" style={styles.rowSubtitle}>
                {goalPaceLabel} {statusLabel ? `· ${statusLabel}` : ''}
              </Caption>
            ) : null}
          </View>
          <View style={styles.rowAmounts}>
            <Body
              style={[
                styles.rowRealized,
                {
                  color:
                    row.realized < 0
                      ? colors.danger
                      : row.realized > 0
                      ? colors.success
                      : colors.text,
                },
              ]}
            >
              {formatFinanceAmount(row.realized)}
            </Body>
            <Caption color="subtext" style={styles.rowPlanned}>
              {t('finance.budget_p')} {formatFinanceAmount(row.planned)}
              {row.pending !== 0
                ? ` · ${t('finance.budget_pending')} ${formatFinanceAmount(Math.abs(row.pending))}`
                : ''}
            </Caption>
          </View>
        </View>
        <RealPlannedPendingBar
          realized={row.realized}
          planned={row.planned}
          pending={row.pending}
          accent={accentColor}
        />
      </ThemedCard>
    </Pressable>
  );
}

export function RealPlannedPendingBar({
  realized,
  planned,
  pending,
  accent,
}: {
  realized: number;
  planned: number;
  pending: number;
  accent: string;
}) {
  const { colors } = useTheme();
  const plannedAbs = Math.abs(planned);
  const realizedAbs = Math.min(Math.abs(realized), plannedAbs);
  const pendingAbs = Math.abs(pending);
  const total = plannedAbs + pendingAbs;
  if (total <= 0) return null;
  const realizedRatio = plannedAbs > 0 ? realizedAbs / total : 0;
  const pendingRatio = pendingAbs / total;

  return (
    <View
      style={[
        styles.barTrack,
        { backgroundColor: colors.border },
      ]}
    >
      <View
        style={[
          styles.barSegment,
          {
            width: `${Math.round(realizedRatio * 100)}%`,
            backgroundColor: accent,
          },
        ]}
      />
      <View
        style={[
          styles.barSegment,
          {
            width: `${Math.round(pendingRatio * 100)}%`,
            backgroundColor: accent + '60',
          },
        ]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    paddingHorizontal: 12,
    paddingBottom: 24,
  },
  section: {
    marginBottom: 16,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 4,
    paddingVertical: 8,
    borderBottomWidth: 1,
    marginBottom: 8,
    gap: 8,
  },
  pillarDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  pillarLabel: {
    fontWeight: '700',
    letterSpacing: 1,
    fontSize: 13,
  },
  spacer: {
    flex: 1,
  },
  totalsLabel: {
    fontWeight: '600',
    fontSize: 12,
  },
  rowCard: {
    marginVertical: 4,
    borderRadius: 12,
  },
  rowPressed: {
    opacity: 0.85,
  },
  rowContent: {
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 8,
  },
  rowTop: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
  },
  rowColorBar: {
    width: 3,
    alignSelf: 'stretch',
    borderRadius: 1.5,
  },
  rowTextBlock: {
    flex: 1,
  },
  rowName: {
    fontWeight: '600',
  },
  rowSubtitle: {
    marginTop: 2,
  },
  rowAmounts: {
    alignItems: 'flex-end',
  },
  rowRealized: {
    fontWeight: '700',
  },
  rowPlanned: {
    marginTop: 2,
    fontSize: 11,
  },
  barTrack: {
    flexDirection: 'row',
    height: 4,
    borderRadius: 2,
    overflow: 'hidden',
  },
  barSegment: {
    height: '100%',
  },
});
