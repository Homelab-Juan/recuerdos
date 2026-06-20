import { useCallback, useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

import { t } from '@/i18n';
import { Body } from '@/ui/components';
import { useTheme } from '@/ui/theme';

import { formatFinanceAmount } from '../../utils';
import type { PillarView, PillarViewRow } from '../../hooks/usePillarBubbleView';

import { PillarCardsView } from './PillarCardsView';
import { PillarCategoryList } from './PillarCategoryList';
import { PillarRowItem, PILLAR_COLORS } from './PillarRowItem';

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

  if (mode.kind === 'category-list' || mode.kind === 'parent-list') {
    return (
      <Animated.View style={animatedStyle}>
        <PillarCategoryList
          pillar={mode.pillar}
          rows={view.rows}
          view={view}
          onBack={handleBack}
          onRowPress={(row) => onRowPress?.(row)}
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
// still reference PillarListView's section types. Kept so the module
// shape remains stable for imports elsewhere in the app.
export type PillarRowSectionProps = {
  pillar: 'income' | 'expense' | 'savings' | 'investment';
  rows: PillarViewRow[];
  totals: { planned: number; realized: number; pending: number };
  onRowPress?: (row: PillarViewRow) => void;
};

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
});
