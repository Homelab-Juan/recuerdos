import { useMonthlySummaries } from '@/domains/finance/hooks';
import { formatFinanceAmount, formatFinanceMonthLabel, formatFinanceSignedAmount } from '@/domains/finance/utils';
import { t } from '@/i18n';
import { Screen } from '@/shared/ui/layout';
import { View } from 'react-native';
import type { MonthlySummaryRecord } from '@/lib/repositories/finance/dashboardRepository';

import { Card, CardContent, CardHeader, CardTitle } from './ui/card';
import { Separator } from './ui/separator';
import { Text } from './ui/text';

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

function SummaryTable({ summaries }: { summaries: MonthlySummaryRecord[] }) {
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
        {summaries.map((summary) => (
          <View
            key={summary.monthKey}
            role="row"
            className="border-border border-t flex-row"
          >
            <View role="rowheader" className="min-w-[120px] flex-[1.4] px-3 py-2">
              <Text variant="small">{formatFinanceMonthLabel(summary.monthKey)}</Text>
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
        ))}
      </View>
    </View>
  );
}

export function MonthlySummaryView() {
  const summaries = useMonthlySummaries();

  return (
    <Screen scrollable contentClassName="gap-6">
      <View className="gap-1">
        <Text variant="h1" className="text-left">
          {t('finance.monthly_summary_title')}
        </Text>
        <Text variant="muted">{t('finance.monthly_summary_subtitle')}</Text>
      </View>

      {summaries && summaries.length === 0 ? (
        <Text variant="muted">{t('finance.monthly_summary_empty')}</Text>
      ) : null}

      {summaries && summaries.length > 0 ? (
        <>
          <SummaryTable summaries={summaries} />
          <View className="flex-row flex-wrap gap-4">
            {summaries.map((summary) => (
              <View key={summary.monthKey} className="min-w-[300px] flex-1">
                <MonthCard summary={summary} />
              </View>
            ))}
          </View>
        </>
      ) : null}
    </Screen>
  );
}
