import { Pressable, StyleSheet, View } from 'react-native';

import { t } from '@/i18n';
import { Body, Caption } from '@/ui/components';
import { useTheme } from '@/ui/theme';

import { formatFinanceAmount } from '../../utils';
import type { PillarView, PillarViewRow } from '../../hooks/usePillarBubbleView';
import { PillarRowItem, PILLAR_COLORS } from './PillarRowItem';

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
            <PillarRowItem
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
  emptyContainer: {
    paddingHorizontal: 16,
    paddingVertical: 32,
    alignItems: 'center',
  },
  emptyText: {
    textAlign: 'center',
  },
});
