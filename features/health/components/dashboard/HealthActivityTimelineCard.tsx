import { t } from '@/src/i18n';
import { Body, Caption, Card, EmptyState, TitleM } from '@/ui/components';
import { Stack } from '@/ui/layout';
import { useTheme } from '@/ui/theme';
import React from 'react';
import { Pressable, View } from 'react-native';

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
  const { colors } = useTheme();

  if (items.length === 0) {
    return <EmptyState title={t('health.dashboard_empty_title')} description={t('health.history_open_prompt')} />;
  }

  return (
    <Card>
      <Card.Header>
        <TitleM>{t('health.activity_title')}</TitleM>
      </Card.Header>
      <Card.Content>
        <Stack space={12}>
          {items.map((item) => (
            <Pressable
              key={item.eventId}
              onPress={() => onPressItem?.(item.eventId)}
              accessibilityRole="button"
              className="gap-1 rounded-xl border p-3"
              style={({ pressed }) => ({
                borderColor: colors.border,
                opacity: pressed ? 0.75 : 1,
              })}
            >
              <View className="flex-row items-start justify-between gap-3">
                <Body>{item.title}</Body>
                <Caption color="subtext">{formatDateTime(item.occurredAt)}</Caption>
              </View>
              <Caption color="subtext">{item.summary}</Caption>
              <View className="items-end">
                <Caption color="subtext">{t('common.edit')} {'>'}</Caption>
              </View>
            </Pressable>
          ))}
        </Stack>
      </Card.Content>
    </Card>
  );
}
