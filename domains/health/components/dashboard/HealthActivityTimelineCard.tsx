import { t } from '@/i18n';
import { Caption } from '@/shared/ui/components';
import { DataCard, DataCardSection } from '@/shared/ui/components/DataCard';
import React from 'react';
import { View } from 'react-native';

type HealthActivityItem = {
  eventId: string;
  occurredAt: number;
  title: string;
  summary: string;
};

type HealthActivityTimelineCardProps = {
  items: HealthActivityItem[];
  onPressItem?: (eventId: string) => void;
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

export function HealthActivityTimelineCard({ items, onPressItem }: HealthActivityTimelineCardProps) {
  if (items.length === 0) {
    return (
      <DataCardSection>
        <Caption color="subtext">{t('health.dashboard_empty_title')}</Caption>
      </DataCardSection>
    );
  }

  return (
    <DataCardSection title={t('health.activity_title')}>
      <View style={{ gap: 12 }}>
        {items.map((item) => (
          <DataCard
            key={item.eventId}
            density="compact"
            title={item.title}
            subtitle={formatDateTime(item.occurredAt)}
            hint={item.summary}
            onPress={() => onPressItem?.(item.eventId)}
            accessibilityLabel={item.title}
          />
        ))}
      </View>
    </DataCardSection>
  );
}
