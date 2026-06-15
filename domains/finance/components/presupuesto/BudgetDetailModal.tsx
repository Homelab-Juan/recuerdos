import { t } from '@/i18n';
import { Body, Button, Caption, ThemedCard } from '@/ui/components';
import { useTheme } from '@/ui/theme';
import { Pencil, X } from 'lucide-react-native';
import { useMemo } from 'react';
import { useWindowDimensions, View } from 'react-native';

import type { Id } from '@/lib/convex/queries';
import { formatFinanceAmount } from '../../utils';
import { SharedBadge } from './SharedBadge';
import type { PillarViewRow } from '../../hooks/usePillarBubbleView';

export type BudgetDetailModalProps = {
  visible: boolean;
  onClose: () => void;
  onEdit: () => void;
  onViewTransactions: () => void;
  row: PillarViewRow | null;
  monthKey: string;
};

const PILLAR_LABEL: Record<'income' | 'expense' | 'savings' | 'investment', string> = {
  income: 'finance.income',
  expense: 'finance.expense',
  savings: 'finance.budget_savings',
  investment: 'finance.budget_investments',
};

const FREQUENCY_LABEL: Record<string, string> = {
  daily: 'finance.frequency_daily',
  weekly: 'finance.frequency_weekly',
  semiMonthly: 'finance.frequency_semiMonthly',
  monthly: 'finance.frequency_monthly',
  intervalMonths: 'finance.every_n_months',
  yearly: 'finance.frequency_yearly',
  intervalYears: 'finance.every_n_years',
};

const STATUS_LABEL: Record<'on_track' | 'behind' | 'ahead', string> = {
  on_track: 'finance.goal_status_on_track',
  behind: 'finance.goal_status_behind',
  ahead: 'finance.goal_status_ahead',
};

export function BudgetDetailModal({
  visible,
  onClose,
  onEdit,
  onViewTransactions,
  row,
  monthKey,
}: BudgetDetailModalProps) {
  const { colors } = useTheme();
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const horizontalPadding = Math.max(12, Math.min(24, Math.round(windowWidth * 0.05)));
  const sheetWidth = Math.min(560, Math.max(320, windowWidth - horizontalPadding * 2));
  const sheetMaxHeight = Math.max(360, windowHeight - 24);

  const remaining = useMemo(() => {
    if (!row) return 0;
    return row.planned - row.realized;
  }, [row]);

  if (!row) return null;

  const isGoal = !!row.goalId;
  const isFixed = row.ruleKind === 'fixed' || row.ruleKind === 'one_month' || !row.ruleKind;

  return (
    <View
      style={[
        styles.scrim,
        { backgroundColor: 'rgba(0,0,0,0.4)' },
      ]}
      pointerEvents={visible ? 'auto' : 'none'}
    >
      <View
        style={[
          styles.sheet,
          {
            width: sheetWidth,
            maxHeight: sheetMaxHeight,
            backgroundColor: colors.card,
            borderColor: colors.border,
          },
        ]}
      >
        <View style={styles.header}>
          <View style={styles.headerText}>
            <Body style={styles.title}>{row.name}</Body>
            <View style={styles.pillarRow}>
              <Caption color="subtext">{t(PILLAR_LABEL[row.pillar])}</Caption>
              {row.isShared ? <SharedBadge compact /> : null}
            </View>
          </View>
          <Pressable
            onPress={onClose}
            hitSlop={8}
            style={styles.closeButton}
            accessibilityLabel={t('common.close')}
          >
            <X size={20} color={colors.text} />
          </Pressable>
        </View>

        <View style={styles.body}>
          <ThemedCard style={styles.block}>
            <Caption color="subtext">{t('finance.budget_rules_title')}</Caption>
            <Body style={styles.blockValue}>
              {isGoal
                ? t('finance.goal_kind_label')
                : row.ruleKind === 'one_month'
                ? t('finance.budget_kind_one_month')
                : row.ruleKind === 'fixed' && row.frequency
                ? `${t('finance.budget_kind_recurring')} · ${t(FREQUENCY_LABEL[row.frequency] ?? 'finance.frequency_monthly')}`
                : t('finance.budget_kind_recurring')}
            </Body>
          </ThemedCard>

          {isGoal ? (
            <ThemedCard style={styles.block}>
              <Caption color="subtext">{t('finance.goals_remaining')}</Caption>
              <Body style={styles.blockValue}>
                {row.monthsUntilTarget !== undefined
                  ? `${row.monthsUntilTarget}m`
                  : '—'}
                {row.goalStatus ? ` · ${t(STATUS_LABEL[row.goalStatus])}` : ''}
              </Body>
            </ThemedCard>
          ) : null}

          <ThemedCard style={styles.block}>
            <Caption color="subtext">{t('finance.budget_view_planned')}</Caption>
            <Body style={styles.blockValue}>{formatFinanceAmount(row.planned)}</Body>
          </ThemedCard>

          <ThemedCard style={styles.block}>
            <Caption color="subtext">{t('finance.budget_view_realized')}</Caption>
            <Body
              style={[
                styles.blockValue,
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
          </ThemedCard>

          {row.pending !== 0 ? (
            <ThemedCard style={styles.block}>
              <Caption color="subtext">{t('finance.budget_view_pending')}</Caption>
              <Body style={styles.blockValue}>{formatFinanceAmount(row.pending)}</Body>
            </ThemedCard>
          ) : null}

          <ThemedCard style={styles.block}>
            <Caption color="subtext">{t('finance.budget_view_remaining')}</Caption>
            <Body style={styles.blockValue}>{formatFinanceAmount(remaining)}</Body>
          </ThemedCard>

          {row.categoryId ? (
            <Caption color="subtext" style={styles.monthHint}>
              {monthKey}
            </Caption>
          ) : null}
        </View>

        <View style={styles.footer}>
          {row.categoryId ? (
            <View style={styles.footerRow}>
              <Button
                label={t('finance.budget_view_transactions')}
                variant="secondary"
                fullWidth
                onPress={onViewTransactions}
              />
            </View>
          ) : null}
          <View style={styles.footerRow}>
            <Button
              label={t('common.edit')}
              variant="primary"
              fullWidth
              leftIcon={<Pencil size={16} color="#fff" />}
              onPress={onEdit}
            />
          </View>
        </View>
      </View>
    </View>
  );
}

import { Pressable, StyleSheet } from 'react-native';

const styles = StyleSheet.create({
  scrim: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    justifyContent: 'flex-end',
    alignItems: 'center',
  },
  sheet: {
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    borderWidth: 1,
    paddingHorizontal: 20,
    paddingTop: 16,
    paddingBottom: 24,
    gap: 16,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  headerText: {
    flex: 1,
  },
  title: {
    fontWeight: '700',
    fontSize: 18,
  },
  pillarRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 2,
  },
  closeButton: {
    width: 32,
    height: 32,
    alignItems: 'center',
    justifyContent: 'center',
  },
  body: {
    gap: 10,
  },
  block: {
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 12,
    gap: 4,
  },
  blockValue: {
    fontWeight: '700',
    fontSize: 15,
  },
  monthHint: {
    textAlign: 'right',
  },
  footer: {
    gap: 10,
  },
  footerRow: {
    flexDirection: 'row',
  },
});
