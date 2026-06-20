import { useCallback, useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

import { t } from '@/i18n';
import { Body, Caption, ThemedCard } from '@/ui/components';
import { useTheme } from '@/ui/theme';

import { formatFinanceAmount } from '../../utils';
import type { PillarView, PillarViewRow } from '../../hooks/usePillarBubbleView';

import { PillarCardsView } from './PillarCardsView';
import { PillarCategoryList } from './PillarCategoryList';
import { SharedBadge } from './SharedBadge';

export type PillarListViewProps = {
  view: PillarView;
  onRowPress?: (row: PillarViewRow) => void;
};

type ListMode =
  | { kind: 'pillars' }
  | { kind: 'category-list'; pillar: 'income' | 'expense' | 'savings' | 'investment' }
  | {
      kind: 'parent-list';
      pillar: 'income' | 'expense' | 'savings' | 'investment';
      parentId: string;
      parentName: string;
      childCategoryIds: string[];
    };

const PILLAR_COLORS: Record<'income' | 'expense' | 'savings' | 'investment', string> = {
  income: '#22C55E',
  expense: '#EF4444',
  savings: '#3B82F6',
  investment: '#F59E0B',
};

function pillarLabel(pillar: 'income' | 'expense' | 'savings' | 'investment'): string {
  switch (pillar) {
    case 'income':
      return t('finance.income');
    case 'expense':
      return t('finance.expense');
    case 'savings':
      return t('finance.budget_savings');
    case 'investment':
      return t('finance.budget_investments');
  }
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

export function PillarListView({ view, onRowPress }: PillarListViewProps) {
  const [mode, setMode] = useState<ListMode>({ kind: 'pillars' });

  const opacity = useSharedValue(1);

  useEffect(() => {
    opacity.value = 0;
    opacity.value = withTiming(1, { duration: 150 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    mode.kind,
    mode.kind === 'category-list' ? mode.pillar : null,
    mode.kind === 'parent-list' ? mode.parentId : null,
  ]);

  const animatedStyle = useAnimatedStyle(() => ({ opacity: opacity.value }));

  const handlePillarPress = useCallback(
    (pillar: 'income' | 'expense' | 'savings' | 'investment') => {
      setMode({ kind: 'category-list', pillar });
    },
    [],
  );

  const handleBack = useCallback(() => {
    if (mode.kind === 'parent-list') {
      setMode({ kind: 'category-list', pillar: mode.pillar });
    } else {
      setMode({ kind: 'pillars' });
    }
  }, [mode]);

  // When the engine emits new rows, the parent rows tell us which
  // children to drill into. We pre-compute a parentId -> children
  // map from the synthetic parent rows in view.rows.
  const parentChildMap = useMemo(() => {
    const m = new Map<string, string[]>();
    for (const r of view.rows) {
      if (!r.isContainer) continue;
      if (!r.id.startsWith('__parent__::') && !r.id.startsWith('__shared_parent__::')) continue;
      if (!r.categoryId) continue;
      // Find child rows for this parent + pillar by categoryId.
      const childIds = view.rows
        .filter(
          (rr) =>
            !rr.isContainer &&
            rr.pillar === r.pillar &&
            rr.categoryId !== undefined,
        )
        .map((rr) => rr.categoryId!) ?? [];
      m.set(r.categoryId, childIds);
    }
    return m;
  }, [view.rows]);

  const handleParentPress = useCallback(
    (parentId: string, parentName: string, pillar: 'income' | 'expense' | 'savings' | 'investment') => {
      const childIds = parentChildMap.get(parentId) ?? [];
      setMode({
        kind: 'parent-list',
        pillar,
        parentId,
        parentName,
        childCategoryIds: childIds,
      });
    },
    [parentChildMap],
  );

  if (mode.kind === 'category-list' || mode.kind === 'parent-list') {
    return (
      <Animated.View style={animatedStyle}>
        <PillarCategoryList
          pillar={mode.pillar}
          rows={view.rows}
          view={view}
          onBack={handleBack}
          onRowPress={(row) => {
            // Parent row in this view → drill into the parent-list.
            if (
              row.isContainer &&
              row.id.startsWith('__parent__::') &&
              row.categoryId
            ) {
              handleParentPress(row.categoryId, row.name, row.pillar);
              return;
            }
            onRowPress?.(row);
          }}
          parentFilter={
            mode.kind === 'parent-list'
              ? { parentId: mode.parentId, childCategoryIds: mode.childCategoryIds }
              : undefined
          }
          parentFilterName={mode.kind === 'parent-list' ? mode.parentName : undefined}
        />
      </Animated.View>
    );
  }

  return (
    <Animated.View style={animatedStyle}>
      <PillarCardsView view={view} onPillarPress={handlePillarPress} />
    </Animated.View>
  );
}

// Legacy flat-section re-exports for backward-compat consumers that
// still reference PillarListView's section types. These are not used
// by the rewritten 2-level view but are kept so the module shape
// remains stable for imports elsewhere in the app.
export type PillarRowSectionProps = {
  pillar: 'income' | 'expense' | 'savings' | 'investment';
  rows: PillarViewRow[];
  totals: { planned: number; realized: number; pending: number };
  onRowPress?: (row: PillarViewRow) => void;
};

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
          <View style={styles.rowLeftContent}>
            <View style={[styles.rowColorBar, { backgroundColor: accentColor }]} />
            <View style={styles.rowTextBlock}>
              <View style={styles.rowNameRow}>
                <Body style={styles.rowName}>{row.name}</Body>
                {row.isShared ? <SharedBadge compact /> : null}
              </View>
              {hasGoal ? (
                <Caption color="subtext" style={styles.rowSubtitle}>
                  {goalPaceLabel} {statusLabel ? `· ${statusLabel}` : ''}
                </Caption>
              ) : null}
            </View>
          </View>
          <View style={styles.rowAmounts}>
            <Body
              numberOfLines={1}
              adjustsFontSizeToFit={true}
              style={[
                styles.rowRealized,
                {
                  maxWidth: 140,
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

function PillarSection({
  pillar,
  rows,
  totals,
  onRowPress,
}: PillarRowSectionProps) {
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
          {pillarLabel(pillar).toUpperCase()}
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

export { PillarSection };

const styles = StyleSheet.create({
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
    flexWrap: 'wrap',
    alignItems: 'flex-start',
    rowGap: 8,
    columnGap: 10,
  },
  rowLeftContent: {
    flexDirection: 'row',
    flex: 1,
    minWidth: '55%',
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
  rowNameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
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
