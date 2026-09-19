import { useMonthDetail, defaultMonthKey } from '@/domains/finance/hooks';
import {
  formatFinanceAmount,
  formatFinanceMonthLabel,
  formatFinanceRelativeDay,
  formatFinanceSignedAmount,
  formatFinanceTransactionAmount,
} from '@/domains/finance/utils';
import { t } from '@/i18n';
import { Button } from '@/shared/ui/components';
import { Screen } from '@/shared/ui/layout';
import { TouchableOpacity, View } from 'react-native';
import { useState } from 'react';
import type { MonthlySummaryRecord } from '@/lib/repositories/finance/dashboardRepository';
import type { TransactionKind, TransactionRow } from '@/lib/types/finance';

import { Card, CardContent, CardHeader, CardTitle } from './ui/card';
import { Separator } from './ui/separator';
import { Text } from './ui/text';

const KIND_LABELS: Record<TransactionKind, string> = {
  income: 'finance.kind_income',
  expense: 'finance.kind_expense',
  transfer: 'finance.kind_transfer',
  initial_balance: 'finance.kind_initial_balance',
};

type SummaryEntry = { id: string; name: string; amount: number };

function AmountRow({ name, amount }: { name: string; amount: number }) {
  return (
    <View className="flex-row items-center justify-between gap-4 py-1">
      <Text variant="small" className="flex-1" numberOfLines={1}>
        {name}
      </Text>
      <Text variant="small" className="text-subtext">
        {formatFinanceAmount(amount)}
      </Text>
    </View>
  );
}

function EntrySection({
  title,
  entries,
  emptyMessage,
}: {
  title: string;
  entries: SummaryEntry[];
  emptyMessage: string;
}) {
  return (
    <View className="gap-1">
      <Text variant="large">{title}</Text>
      {entries.length === 0 ? (
        <Text variant="muted">{emptyMessage}</Text>
      ) : (
        entries.map((entry) => <AmountRow key={entry.id} name={entry.name} amount={entry.amount} />)
      )}
    </View>
  );
}

function MovementRow({ tx }: { tx: TransactionRow }) {
  const name = tx.name?.trim() || t(KIND_LABELS[tx.kind] ?? 'finance.name');
  return (
    <View className="flex-row items-center justify-between gap-4 py-1">
      <Text variant="small" className="flex-1" numberOfLines={1}>
        {name}
      </Text>
      <Text variant="small" className="text-subtext">
        {formatFinanceRelativeDay(tx.dayKey)}
      </Text>
      <Text variant="small" className={tx.kind === 'income' ? 'text-success' : 'text-danger'}>
        {formatFinanceTransactionAmount(tx.amount, tx.kind)}
      </Text>
    </View>
  );
}

function MonthCard({ summary }: { summary: MonthlySummaryRecord }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{formatFinanceMonthLabel(summary.monthKey)}</CardTitle>
      </CardHeader>
      <CardContent className="gap-4">
        <EntrySection
          title={t('finance.monthly_summary_categories')}
          entries={summary.categoryTotals.map((c) => ({ id: c.categoryId, name: c.name, amount: c.amount }))}
          emptyMessage={t('finance.monthly_summary_no_entries')}
        />
        <Separator />
        <EntrySection
          title={t('finance.monthly_summary_recurring')}
          entries={summary.recurringTransactions.map((r) => ({ id: r.recurringId, name: r.name, amount: r.amount }))}
          emptyMessage={t('finance.monthly_summary_no_entries')}
        />
        <Separator />
        <EntrySection
          title={t('finance.monthly_summary_loans')}
          entries={summary.loanPayments.map((l) => ({ id: l.loanId, name: l.name, amount: l.amount }))}
          emptyMessage={t('finance.monthly_summary_no_entries')}
        />
        <Separator />
        <EntrySection
          title={t('finance.monthly_summary_savings')}
          entries={summary.savingContributions.map((s) => ({ id: s.savingId, name: s.name, amount: s.amount }))}
          emptyMessage={t('finance.monthly_summary_savings_empty')}
        />
        <Separator />
        <EntrySection
          title={t('finance.monthly_summary_account_movements')}
          entries={summary.accountMovements.map((a) => ({ id: a.accountId, name: a.name, amount: a.movement }))}
          emptyMessage={t('finance.monthly_summary_account_movements_empty')}
        />
      </CardContent>
    </Card>
  );
}

const COLUMNS = [
  { key: 'month', labelKey: 'finance.monthly_summary_month', header: true },
  { key: 'income', labelKey: 'finance.monthly_summary_income', header: false },
  { key: 'expense', labelKey: 'finance.monthly_summary_expense', header: false },
  { key: 'creditExpense', labelKey: 'finance.monthly_summary_credit_expense', header: false },
  { key: 'netBalance', labelKey: 'finance.monthly_summary_net', header: false },
] as const;

function SummaryTable({
  summaries,
  selectedMonthKey,
  onSelect,
}: {
  summaries: MonthlySummaryRecord[];
  selectedMonthKey: string;
  onSelect: (monthKey: string) => void;
}) {
  return (
    <View
      role="table"
      aria-label={t('finance.monthly_summary_table_label')}
      className="border-border overflow-hidden rounded-xl border"
    >
      <View role="rowgroup" className="bg-surface-container-low">
        <View role="row" className="flex-row">
          {COLUMNS.map((column) => (
            <View
              key={column.key}
              role="columnheader"
              className={`flex-1 px-3 py-2 ${column.header ? 'min-w-[120px] flex-[1.4]' : ''}`}
            >
              <Text variant="small">{t(column.labelKey)}</Text>
            </View>
          ))}
        </View>
      </View>
      <View role="rowgroup">
        {summaries.map((summary) => {
          const selected = summary.monthKey === selectedMonthKey;
          return (
            <View
              key={summary.monthKey}
              role="row"
              className={`border-border border-t flex-row ${selected ? 'bg-surface-container' : ''}`}
            >
              <View role="rowheader" className={`min-w-[120px] flex-[1.4] px-3 py-2 ${selected ? 'border-border border-l-2 border-l-primary' : ''}`}>
                <TouchableOpacity
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  accessibilityLabel={t('finance.monthly_summary_select_month', { month: formatFinanceMonthLabel(summary.monthKey) })}
                  onPress={() => onSelect(summary.monthKey)}
                >
                  <Text variant="small">{formatFinanceMonthLabel(summary.monthKey)}</Text>
                </TouchableOpacity>
              </View>
              <View role="cell" className="flex-1 px-3 py-2">
                <Text variant="small">{formatFinanceAmount(summary.income)}</Text>
              </View>
              <View role="cell" className="flex-1 px-3 py-2">
                <Text variant="small">{formatFinanceAmount(summary.expense)}</Text>
              </View>
              <View role="cell" className="flex-1 px-3 py-2">
                <Text variant="small">{formatFinanceAmount(summary.creditExpense)}</Text>
              </View>
              <View role="cell" className="flex-1 px-3 py-2">
                <Text variant="small">{formatFinanceSignedAmount(summary.netBalance)}</Text>
              </View>
            </View>
          );
        })}
      </View>
    </View>
  );
}

export function MonthlySummaryView() {
  const [selectedMonthKey, setSelectedMonthKey] = useState<string | undefined>(undefined);
  const [expanded, setExpanded] = useState(false);

  const monthKey = selectedMonthKey ?? defaultMonthKey();
  const { summaries, summary, transactions, isLoading, isRefreshing, hasData, error } = useMonthDetail(monthKey, {
    withTransactions: expanded,
  });

  return (
    <Screen scrollable contentClassName="gap-6">
      <View className="gap-1">
        <Text variant="h1" className="text-left">
          {t('finance.monthly_summary_title')}
        </Text>
        <Text variant="muted">{t('finance.monthly_summary_subtitle')}</Text>
      </View>

      {error ? <Text variant="muted">{t('finance.monthly_summary_empty')}</Text> : null}

      {isLoading && !hasData ? (
        <Text variant="muted">{t('finance.monthly_summary_empty')}</Text>
      ) : summaries.length === 0 ? (
        <Text variant="muted">{t('finance.monthly_summary_empty')}</Text>
      ) : (
        <>
          <SummaryTable
            summaries={summaries}
            selectedMonthKey={monthKey}
            onSelect={(next) => {
              setSelectedMonthKey(next);
              setExpanded(false);
            }}
          />
          {summary ? (
            <>
              <MonthCard summary={summary} />
              <View className="gap-2">
                <Button
                  label={t('finance.monthly_summary_view_movements')}
                  variant="secondary"
                  onPress={() => setExpanded((value) => !value)}
                  accessibilityLabel={t('finance.monthly_summary_view_movements')}
                />
                {expanded ? (
                  <Card>
                    <CardContent className="gap-1">
                      {isRefreshing && transactions.length === 0 ? (
                        <Text variant="muted">{t('finance.monthly_summary_no_movements')}</Text>
                      ) : transactions.length === 0 ? (
                        <Text variant="muted">{t('finance.monthly_summary_no_movements')}</Text>
                      ) : (
                        transactions.map((tx) => <MovementRow key={tx.id} tx={tx} />)
                      )}
                    </CardContent>
                  </Card>
                ) : null}
              </View>
            </>
          ) : (
            <Text variant="muted">{t('finance.monthly_summary_select_month')}</Text>
          )}
        </>
      )}
    </Screen>
  );
}
