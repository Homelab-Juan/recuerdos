import { Pressable, StyleSheet, View } from 'react-native';

import { t } from '@/i18n';
import { Body, Caption, ThemedCard } from '@/ui/components';
import { useTheme } from '@/ui/theme';

import { formatFinanceAmount } from '../../utils';
import { RealPlannedPendingBar } from './PillarListView';
import { SharedBadge } from './SharedBadge';
import type { PillarView, PillarViewRow } from '../../hooks/usePillarBubbleView';

export type PillarCategoryListProps = {
  pillar: 'income' | 'expense' | 'savings' | 'investment';
  rows: PillarViewRow[];
  view: PillarView;
  onBack: () => void;
  onRowPress: (row: PillarViewRow) => void;
  /**
   * If set, only rows whose `categoryId` matches this id (or that
   * belong to a child of this category) are rendered. Used by the
   * parent drill-down flow.
   */
  parentFilter?: {
    parentId: string;
    childCategoryIds: string[];
  };
  parentFilterName?: string;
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

function goalStatusLabel(status: 'on_track' | 'behind' | 'ahead' | undefined): string | null {
  if (!status) return null;
  switch (status) {
    case 'on_track':
      return t('finance.goal_status_on_track');
    case 'behind':
      return t('finance.goal_status_behind');
    case 'ahead':
      return t('finance.goal_status_ahead');
  }
}

function CategoryRowItem({
  row,
  accentColor,
  onPress,
}: {
  row: PillarViewRow;
  accentColor: string;
  onPress: (row: PillarViewRow) => void;
}) {
  const { colors } = useTheme();
  const isGoal = !!row.goalId;
  const isShared = row.isShared === true;
  const status = goalStatusLabel(row.goalStatus);

  return (
    <Pressable
      onPress={onPress ? () => onPress(row) : undefined}
      style={({ pressed }) => [pressed && styles.rowPressed]}
    >
      <ThemedCard style={styles.rowCard}>
        <View style={styles.rowTop}>
          <View style={styles.rowLeftContent}>
            <View style={[styles.colorBar, { backgroundColor: accentColor }]} />
            <View style={styles.rowTextBlock}>
              <View style={styles.rowNameRow}>
                <Body style={styles.rowName}>{row.name}</Body>
                {isGoal ? (
                  <Caption color="primary" style={styles.goalPill}>
                    {t('finance.goal_kind_label')}
                  </Caption>
                ) : null}
                {isShared ? <SharedBadge compact /> : null}
              </View>
              {isGoal ? (
                <Caption color="subtext" style={styles.rowSubtitle}>
                  {row.monthsUntilTarget !== undefined
                    ? `${row.monthsUntilTarget}m`
                    : ''}
                  {status ? ` · ${status}` : ''}
                </Caption>
              ) : null}
            </View>
          </View>
          <View style={styles.rowAmounts}>
            {isGoal ? (
              <>
                <Body
                  numberOfLines={1}
                  adjustsFontSizeToFit={true}
                  style={[styles.rowRealized, { maxWidth: 140 }]}
                >
                  {formatFinanceAmount(row.realized)}{' '}
                  <Caption color="subtext">/ {formatFinanceAmount(row.planned)}</Caption>
                </Body>
                <Caption color="subtext" style={styles.rowPlanned}>
                  {t('finance.list_view_saved')} / {t('finance.list_view_target')}
                </Caption>
              </>
            ) : (
              <>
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
                  {t('finance.list_view_planned')} {formatFinanceAmount(row.planned)}
                </Caption>
              </>
            )}
          </View>
        </View>
        {isGoal ? (
          <View
            style={[
              styles.barTrack,
              { backgroundColor: colors.border },
            ]}
          >
            <View
              style={[
                styles.barFill,
                {
                  width: `${
                    row.planned > 0
                      ? Math.min(100, Math.round((row.realized / row.planned) * 100))
                      : 0
                  }%`,
                  backgroundColor: accentColor,
                },
              ]}
            />
          </View>
        ) : (
          <RealPlannedPendingBar
            realized={row.realized}
            planned={row.planned}
            pending={row.pending}
            accent={accentColor}
          />
        )}
      </ThemedCard>
    </Pressable>
  );
}

export function PillarCategoryList({
  pillar,
  rows,
  view,
  onBack,
  onRowPress,
  parentFilter,
  parentFilterName,
}: PillarCategoryListProps) {
  const { colors } = useTheme();
  const accent = PILLAR_COLORS[pillar];
  const baseLeafRows = rows.filter((r) => !r.isContainer && r.pillar === pillar);
  const leafRows = parentFilter
    ? baseLeafRows.filter((r) =>
        r.categoryId ? parentFilter.childCategoryIds.includes(r.categoryId) : false,
      )
    : baseLeafRows;
  const totals = view.totalsByPillar[pillar];

  const title = parentFilterName ?? pillarLabel(pillar);

  return (
    <View style={styles.container}>
      <View style={styles.headerRow}>
        <Pressable
          onPress={onBack}
          hitSlop={8}
          style={styles.backButton}
          accessibilityLabel={t('finance.list_view_back_to_pillars')}
        >
          <Body style={[styles.backChevron, { color: colors.primary }]}>{'‹'}</Body>
        </Pressable>
        <View style={styles.headerTitleBlock}>
          <Body style={styles.headerTitle}>{title}</Body>
          <Caption color="subtext" style={styles.headerSubtitle}>
            {formatFinanceAmount(totals.realized)} / {formatFinanceAmount(totals.planned)}{' '}
            · {t('finance.list_view_categories_count').replace('{n}', String(leafRows.length))}
          </Caption>
        </View>
      </View>

      {leafRows.length === 0 ? (
        <View style={styles.emptyContainer}>
          <Body color="subtext" style={styles.emptyText}>
            {t('finance.list_view_no_categories_for_pillar').replace('{pillar}', title)}
          </Body>
        </View>
      ) : (
        <View>
          {leafRows.map((row) => (
            <CategoryRowItem
              key={row.id}
              row={row}
              accentColor={accent}
              onPress={onRowPress}
            />
          ))}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    paddingHorizontal: 12,
    paddingBottom: 24,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 8,
    marginBottom: 8,
  },
  backButton: {
    width: 32,
    height: 32,
    alignItems: 'center',
    justifyContent: 'center',
  },
  backChevron: {
    fontSize: 24,
    fontWeight: '700',
  },
  headerTitleBlock: {
    flex: 1,
    paddingLeft: 4,
  },
  headerTitle: {
    fontWeight: '700',
    fontSize: 18,
  },
  headerSubtitle: {
    marginTop: 2,
    fontSize: 12,
  },
  rowCard: {
    marginVertical: 4,
    borderRadius: 12,
  },
  rowPressed: {
    opacity: 0.85,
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
  colorBar: {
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
  goalPill: {
    fontSize: 10,
    fontWeight: '700',
    paddingHorizontal: 4,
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
    marginTop: 6,
  },
  barFill: {
    height: '100%',
  },
  emptyContainer: {
    paddingHorizontal: 16,
    paddingVertical: 32,
    alignItems: 'center',
  },
  emptyText: {
    textAlign: 'center',
  },
});
