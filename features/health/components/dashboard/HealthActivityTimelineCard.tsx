import { t } from '@/src/i18n';
import { Body, Caption, Card, EmptyState, TitleM } from '@/ui/components';
import { Stack } from '@/ui/layout';
import React from 'react';
import { View } from 'react-native';

type HealthActivityItem = {
  eventId: unknown;
  dayKey: string;
  occurredAt: number;
  trackerType: string;
  entryType: string;
  subType?: string;
  data: Record<string, unknown>;
};

type HealthActivityTimelineCardProps = {
  items: HealthActivityItem[];
  optionLabel: (domain: 'medication' | 'effects' | 'measurements' | 'injection_sites', value: string) => string;
};

function formatDateTime(ts: number): string {
  const date = new Date(ts);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString(undefined, {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatSummary(item: HealthActivityItem): string {
  const note = typeof item.data.note === 'string' ? item.data.note : '';
  return note || t('health.activity_summary_generic');
}

function formatTitle(item: HealthActivityItem): string {
  if (item.entryType === 'weight') return t('health.log_weight');
  if (item.entryType === 'injection') return t('health.log_injection');
  if (item.entryType === 'measurements') return t('health.log_measurements');
  return t('health.activity_entry_generic');
}

export function HealthActivityTimelineCard({ items }: HealthActivityTimelineCardProps) {
  if (items.length === 0) {
    return <EmptyState title={t('health.activity_empty')} />;
  }

  return (
    <Card>
      <Card.Header>
        <TitleM>{t('health.activity_title')}</TitleM>
      </Card.Header>
      <Card.Content>
        <Stack space={12}>
          {items.map((item) => (
            <View key={String(item.eventId)} className="gap-1 rounded-xl border p-3" style={{ borderColor: '#e3e8f5' }}>
              <View className="flex-row items-start justify-between gap-3">
                <Body>{formatTitle(item)}</Body>
                <Caption color="subtext">{formatDateTime(item.occurredAt)}</Caption>
              </View>
              <Caption color="subtext">{formatSummary(item)}</Caption>
            </View>
          ))}
        </Stack>
      </Card.Content>
    </Card>
  );
}
