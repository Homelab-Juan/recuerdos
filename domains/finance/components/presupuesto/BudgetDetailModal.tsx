import { t } from '@/i18n';
import { Body, Button, Caption } from '@/ui/components';
import { DataCard } from '@/ui/components/DataCard';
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

  const rulesLabel = isGoal
    ? t('finance.goal_kind_label')
    : row.ruleKind === 'one_month'
      ? t('finance.budget_kind_one_month')
      : row.ruleKind === 'fixed' && row.frequency
        ? `${t('finance.budget_kind_recurring')} · ${t(FREQUENCY_LABEL[row.frequency] ?? 'finance.frequency_monthly')}`
        : t('finance.budget_kind_recurring');

  const goalStatusText = isGoal
    ? `${row.monthsUntilTarget !== undefined ? `${row.monthsUntilTarget}m` : '—'}${row.goalStatus ? ` · ${t(STATUS_LABEL[row.goalStatus])}` : ''}`
    : null;

  const meta: { label: string; value: string; valueColor?: 'text' | 'subtext' | 'primary' | 'danger' | 'success' }[] = [
    { label: t('finance.budget_rules_title').toUpperCase(), value: rulesLabel },
    ...(isGoal && goalStatusText
      ? [{ label: t('finance.goals_remaining').toUpperCase(), value: goalStatusText }]
      : []),
    { label: t('finance.budget_view_planned').toUpperCase(), value: formatFinanceAmount(row.planned) },
    {
      label: t('finance.budget_view_realized').toUpperCase(),
      value: formatFinanceAmount(row.realized),
      valueColor:
        row.realized < 0
          ? 'danger'
          : row.realized > 0
            ? 'success'
            : 'text',
    },
    ...(row.pending !== 0
      ? [{ label: t('finance.budget_view_pending').toUpperCase(), value: formatFinanceAmount(row.pending) }]
      : []),
    { label: t('finance.budget_view_remaining').toUpperCase(), value: formatFinanceAmount(remaining) },
  ];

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
          <DataCard
            title={row.name}
            shared={row.isShared}
            meta={meta}
            style={{ borderColor: colors.border, backgroundColor: colors.card }}
          />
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
