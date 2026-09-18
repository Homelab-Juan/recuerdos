import { t } from '@/i18n';
import { Card } from '@/shared/ui/components/Card';
import { IconButton } from '@/shared/ui/components/IconButton';
import { Body, Caption } from '@/shared/ui/components/Typography';
import { X } from 'lucide-react-native';
import { View } from 'react-native';

import { formatFinanceAmount } from '../utils';
import type { HourBucket } from '../spendingByHourStore';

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
            <Caption>{t('finance.spending_by_hour_store_column_hour')}</Caption>
          </View>
          <View role="columnheader" className="flex-1 px-3 py-2">
            <Caption>{t('finance.spending_by_hour_store_column_count')}</Caption>
          </View>
          <View role="columnheader" className="flex-1 px-3 py-2">
            <Caption>{t('finance.spending_by_hour_store_column_amount')}</Caption>
          </View>
        </View>
      </View>
      <View role="rowgroup">
        {rows.map((row) => (
          <View key={row.hour} role="row" className="border-border border-t flex-row">
            <View role="rowheader" className="flex-1 px-3 py-2">
              <Caption>{hourLabel(row.hour)}</Caption>
            </View>
            <View role="cell" className="flex-1 px-3 py-2">
              <Caption>{numberFormat.format(row.count)}</Caption>
            </View>
            <View role="cell" className="flex-1 px-3 py-2">
              <Caption>{formatFinanceAmount(row.amount)}</Caption>
            </View>
          </View>
        ))}
      </View>
    </View>
  );
}

type StoreDetailSectionProps = {
  storeName: string;
  amount: number;
  hours: HourBucket[];
  onClose: () => void;
};

export function StoreDetailSection({ storeName, amount, hours, onClose }: StoreDetailSectionProps) {
  return (
    <Card className="mt-3">
      <Card.Header>
        <View className="flex-row items-center justify-between">
          <View className="gap-1">
            <Body>{storeName}</Body>
            <Caption color="subtext">
              {t('finance.store_detail_spend', { amount: formatFinanceAmount(amount) })}
            </Caption>
          </View>
          <IconButton
            icon={<X size={16} />}
            tone="neutral"
            onPress={onClose}
            accessibilityLabel={t('common.close')}
          />
        </View>
      </Card.Header>
      <Card.Content className="gap-3">
        <Caption color="subtext">{t('finance.spending_by_hour_store_caveat')}</Caption>
        {hours.length > 0 ? (
          <HourTable rows={hours} />
        ) : (
          <Caption color="subtext">{t('finance.spending_by_hour_store_no_hour_data')}</Caption>
        )}
      </Card.Content>
    </Card>
  );
}
