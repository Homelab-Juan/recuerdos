import { t } from '@/i18n';
import { useSpendingByHourStore } from '@/domains/finance/hooks';
import { formatFinanceAmount } from '@/domains/finance/utils';
import { Screen } from '@/shared/ui/layout';
import { View } from 'react-native';

import type { HourBucket, StoreBucket } from '@/domains/finance/spendingByHourStore';

import { Card, CardContent } from './ui/card';
import { Text } from './ui/text';

const numberFormat = new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 });

function hourLabel(hour: number): string {
  return `${String(hour).padStart(2, '0')}:00`;
}

function HourTable({ rows }: { rows: HourBucket[] }) {
  return (
    <View
      role="table"
      aria-label={t('finance.spending_by_hour_store_table_hour')}
      className="border-border overflow-hidden rounded-xl border"
    >
      <View role="rowgroup" className="bg-surface-container-low">
        <View role="row" className="flex-row">
          <View role="columnheader" className="flex-1 px-3 py-2">
            <Text variant="small">{t('finance.spending_by_hour_store_column_hour')}</Text>
          </View>
          <View role="columnheader" className="flex-1 px-3 py-2">
            <Text variant="small">{t('finance.spending_by_hour_store_column_count')}</Text>
          </View>
          <View role="columnheader" className="flex-1 px-3 py-2">
            <Text variant="small">{t('finance.spending_by_hour_store_column_amount')}</Text>
          </View>
        </View>
      </View>
      <View role="rowgroup">
        {rows.map((row) => (
          <View key={row.hour} role="row" className="border-border border-t flex-row">
            <View role="rowheader" className="flex-1 px-3 py-2">
              <Text variant="small">{hourLabel(row.hour)}</Text>
            </View>
            <View role="cell" className="flex-1 px-3 py-2">
              <Text variant="small">{numberFormat.format(row.count)}</Text>
            </View>
            <View role="cell" className="flex-1 px-3 py-2">
              <Text variant="small">{formatFinanceAmount(row.amount)}</Text>
            </View>
          </View>
        ))}
      </View>
    </View>
  );
}

function StoreTable({ rows }: { rows: StoreBucket[] }) {
  return (
    <View
      role="table"
      aria-label={t('finance.spending_by_hour_store_table_store')}
      className="border-border overflow-hidden rounded-xl border"
    >
      <View role="rowgroup" className="bg-surface-container-low">
        <View role="row" className="flex-row">
          <View role="columnheader" className="flex-1 px-3 py-2">
            <Text variant="small">{t('finance.spending_by_hour_store_column_store')}</Text>
          </View>
          <View role="columnheader" className="flex-1 px-3 py-2">
            <Text variant="small">{t('finance.spending_by_hour_store_column_count')}</Text>
          </View>
          <View role="columnheader" className="flex-1 px-3 py-2">
            <Text variant="small">{t('finance.spending_by_hour_store_column_amount')}</Text>
          </View>
        </View>
      </View>
      <View role="rowgroup">
        {rows.map((row) => (
          <View key={row.storeId} role="row" className="border-border border-t flex-row">
            <View role="rowheader" className="flex-1 px-3 py-2">
              <Text variant="small">{row.name || t('finance.spending_by_hour_store_unknown_store')}</Text>
            </View>
            <View role="cell" className="flex-1 px-3 py-2">
              <Text variant="small">{numberFormat.format(row.count)}</Text>
            </View>
            <View role="cell" className="flex-1 px-3 py-2">
              <Text variant="small">{formatFinanceAmount(row.amount)}</Text>
            </View>
          </View>
        ))}
      </View>
    </View>
  );
}

export function SpendingByHourStoreView() {
  const result = useSpendingByHourStore();
  const data = result.data;

  return (
    <Screen scrollable contentClassName="gap-6">
      <View className="gap-1">
        <Text variant="h1" className="text-left">
          {t('finance.spending_by_hour_store_title')}
        </Text>
        <Text variant="muted">{t('finance.spending_by_hour_store_subtitle')}</Text>
        <Text variant="muted">{t('finance.spending_by_hour_store_caveat')}</Text>
      </View>

      {data ? (
        data.hasAny ? (
          <>
            <View className="gap-1">
              <Text variant="muted">
                {t('finance.spending_by_hour_store_coverage_time', {
                  covered: numberFormat.format(data.withTime),
                  total: numberFormat.format(data.total),
                })}
              </Text>
              <Text variant="muted">
                {t('finance.spending_by_hour_store_coverage_store', {
                  covered: numberFormat.format(data.withStore),
                  total: numberFormat.format(data.total),
                })}
              </Text>
            </View>

            <View className="gap-3">
              <Text variant="h2" className="text-left">
                {t('finance.spending_by_hour_store_section_hour')}
              </Text>
              <Card>
                <CardContent>
                  {data.hours.length > 0 ? (
                    <HourTable rows={data.hours} />
                  ) : (
                    <Text variant="muted">{t('finance.spending_by_hour_store_no_hour_data')}</Text>
                  )}
                </CardContent>
              </Card>
            </View>

            <View className="gap-3">
              <Text variant="h2" className="text-left">
                {t('finance.spending_by_hour_store_section_store')}
              </Text>
              <Card>
                <CardContent>
                  {data.stores.length > 0 ? (
                    <StoreTable rows={data.stores} />
                  ) : (
                    <Text variant="muted">{t('finance.spending_by_hour_store_no_store_data')}</Text>
                  )}
                </CardContent>
              </Card>
            </View>
          </>
        ) : (
          <Card>
            <CardContent>
              <Text variant="muted">{t('finance.spending_by_hour_store_no_transactions')}</Text>
            </CardContent>
          </Card>
        )
      ) : null}
    </Screen>
  );
}
