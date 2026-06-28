import { DataCard } from '@/shared/ui/components/DataCard';
import { EmptyState } from '@/shared/ui/components/EmptyState';
import { t } from '@/i18n';
import { Stack } from '@/shared/ui/layout';
import { Pencil, Trash2 } from 'lucide-react-native';
import React from 'react';

import {
  formatDate,
  formatDateTime,
  healthMeasurementTypeLabel,
  formatHealthMeasurementValue,
  optionLabel,
} from '../../healthFormatting';

type HistoryListItem = {
  id: string;
  title: string;
  subtitle?: string;
  meta: { label: string; value: string }[];
  hint?: string;
};

type HistoryListProps = {
  items: HistoryListItem[];
  emptyText: string;
  onPressItem: (id: string) => void;
  onPressEdit: (id: string) => void;
  onPressDelete: (id: string) => void;
  editLabel: string;
  deleteLabel: string;
};

export function HistoryList({
  items,
  emptyText,
  onPressItem,
  onPressEdit,
  onPressDelete,
  editLabel,
  deleteLabel,
}: HistoryListProps) {
  if (items.length === 0) {
    return <EmptyState title={emptyText} />;
  }

  return (
    <Stack space={12}>
      {items.map((item) => (
        <DataCard
          key={item.id}
          density="compact"
          actionsDirection="row"
          title={item.title}
          subtitle={item.subtitle}
          meta={item.meta}
          hint={item.hint}
          onPress={() => onPressItem(item.id)}
          accessibilityLabel={item.title}
          actions={[
            {
              icon: <Pencil size={16} />,
              tone: 'edit',
              onPress: () => onPressEdit(item.id),
              accessibilityLabel: editLabel,
            },
            {
              icon: <Trash2 size={16} />,
              tone: 'danger',
              onPress: () => onPressDelete(item.id),
              accessibilityLabel: deleteLabel,
            },
          ]}
        />
      ))}
    </Stack>
  );
}

export function buildWeightHistoryItems(
  rows: Array<{
    eventId: string;
    dayKey: string;
    weight: number;
    note?: string | null;
  }> | undefined,
  weightUnit: string,
): HistoryListItem[] {
  if (!rows) return [];
  return rows.map((entry) => ({
    id: String(entry.eventId),
    title: formatDate(entry.dayKey),
    subtitle: entry.note ?? undefined,
    meta: [
      { label: t('health.weight_value').toUpperCase(), value: `${entry.weight} ${weightUnit}` },
    ],
  }));
}

export function buildMeasurementHistoryItems(
  rows: Array<{
    eventId: string;
    dayKey: string;
    values: Record<string, number | string>;
    note?: string | null;
  }> | undefined,
  countLabel: (count: number) => string,
): HistoryListItem[] {
  if (!rows) return [];
  return rows.map((entry) => {
    const entries = Object.entries(entry.values);
    const visible = entries.slice(0, 4);
    const overflow = entries.length - visible.length;
    const meta = visible.map(([field, value]) => ({
      label: optionLabel('measurements', field).toUpperCase(),
      value: String(value),
    }));
    if (overflow > 0) {
      meta.push({ label: '+', value: String(overflow) });
    }
    return {
      id: String(entry.eventId),
      title: formatDate(entry.dayKey),
      subtitle: countLabel(entries.length),
      meta,
      hint: entry.note ?? undefined,
    };
  });
}

export function buildHealthMeasurementHistoryItems(
  rows: Array<{
    eventId: string;
    type: 'blood_pressure' | 'glucose';
    occurredAt: number;
    values: Record<string, number | undefined>;
    unit: string;
    note?: string | null;
  }> | undefined,
): HistoryListItem[] {
  if (!rows) return [];
  return rows.map((entry) => {
    const subtitleParts = [healthMeasurementTypeLabel(entry.type)];
    if (entry.note) subtitleParts.push(entry.note);
    return {
      id: String(entry.eventId),
      title: formatDateTime(entry.occurredAt),
      subtitle: subtitleParts.join(' · '),
      meta: [
        {
          label: entry.type === 'blood_pressure'
            ? t('health.history_tab_blood_pressure').toUpperCase()
            : t('health.history_tab_blood_glucose').toUpperCase(),
          value: formatHealthMeasurementValue(entry),
        },
      ],
    };
  });
}
