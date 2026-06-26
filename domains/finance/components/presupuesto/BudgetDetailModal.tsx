import { t } from '@/i18n';
import { Body, Button, Caption } from '@/shared/ui/components';
import { DataCard } from '@/shared/ui/components/DataCard';
import { Pencil } from 'lucide-react-native';
import { useMemo } from 'react';

import type { Id } from '@/lib/convex/queries';
import { formatFinanceAmount } from '../../utils';
import { Sheet } from '@/shared/ui/components/sheets/Sheet';
import { SharedBadge } from './SharedBadge';
import type { Pillar } from './pillarColors';
import type { PillarViewRow } from '../../hooks/usePillarBubbleView';

export type BudgetDetailModalProps = {
  visible: boolean;
  onClose: () => void;
  onEdit: () => void;
  onViewTransactions: () => void;
  row: PillarViewRow | null;
  monthKey: string;
};

const PILLAR_LABEL: Record<Pillar, string> = {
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

  const detailActions: Array<{ label: string; onPress: () => void; variant: 'primary' | 'secondary' }> = [];
  if (row.categoryId) {
    detailActions.push({
      label: t('finance.budget_view_transactions'),
      onPress: onViewTransactions,
      variant: 'secondary',
    });
  }
  detailActions.push({
    label: t('common.edit'),
    onPress: onEdit,
    variant: 'primary',
  });

  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      mode="detail"
      title={row.name}
      subtitle={t(PILLAR_LABEL[row.pillar]) + (row.isShared ? ' · ' + t('finance.shared_badge') : '')}
      headerRight={row.isShared ? <SharedBadge compact /> : null}
      footerActions={{ actions: detailActions }}
    >
      <DataCard
        title={row.name}
        shared={row.isShared}
        meta={meta}
      />
      {row.categoryId ? (
        <Caption color="subtext" style={{ textAlign: 'right' }}>
          {monthKey}
        </Caption>
      ) : null}
    </Sheet>
  );
}
