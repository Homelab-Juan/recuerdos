import { t } from '@/i18n';
import { Caption } from '@/shared/ui/components';
import { DataCard } from '@/shared/ui/components/DataCard';
import { Pencil, Trash2 } from 'lucide-react-native';
import React from 'react';
import { Pressable, View } from 'react-native';
import { formatDate } from '../../healthFormatting';

type InjectionCycleCardProps = {
  cycle: {
    injection: {
      _id: string;
      dayKey: string;
      medication: string;
      doseMg: number;
      cycleLength: number;
    };
    dayStatuses: { cycleDay: number; effectsCount: number; reached: boolean }[];
  };
  optionLabel: (domain: "medication" | "effects" | "injection_sites", value: string) => string;
  onPressDay: (injectionEventId: string, cycleDay: number) => void;
  onPressEditCycle: (injectionEventId: string) => void;
  onPressDeleteCycle: (injectionEventId: string) => void;
  selectedCycleDay?: number | null;
  isActiveCycle?: boolean;
  isTodayCycle?: boolean;
};

export function InjectionCycleCard({
  cycle,
  optionLabel,
  onPressDay,
  onPressEditCycle,
  onPressDeleteCycle,
  selectedCycleDay = null,
  isActiveCycle = false,
  isTodayCycle = false,
}: InjectionCycleCardProps) {
  const dateText = formatDate(cycle.injection.dayKey);

  return (
    <DataCard
      density="compact"
      actionsDirection="row"
      title={dateText}
      subtitle={optionLabel("medication", cycle.injection.medication)}
      meta={[
        { label: t('health.dose').toUpperCase(), value: `${cycle.injection.doseMg} ${t("common.unit_mg")}` },
        { label: t('health.injection_cycles').toUpperCase(), value: String(cycle.injection.cycleLength) },
      ]}
      actions={[
        {
          icon: <Pencil size={16} />,
          tone: 'edit',
          onPress: () => onPressEditCycle(cycle.injection._id),
          accessibilityLabel: t('common.edit'),
        },
        {
          icon: <Trash2 size={16} />,
          tone: 'danger',
          onPress: () => onPressDeleteCycle(cycle.injection._id),
          accessibilityLabel: t('common.delete'),
        },
      ]}
      accessibilityLabel={dateText}
    >
      <View className="flex-row flex-wrap gap-2">
        {cycle.dayStatuses.map((day) => {
          const isSelected =
            selectedCycleDay === day.cycleDay ||
            (selectedCycleDay == null && (isActiveCycle || isTodayCycle) && day.cycleDay === 1);
          const toneClass = isSelected
            ? 'bg-action-edit'
            : !day.reached
            ? 'bg-background'
            : day.effectsCount > 0
            ? 'bg-danger-soft'
            : 'bg-success-soft';
          const textColor = isSelected
            ? 'primary'
            : !day.reached
            ? 'subtext'
            : day.effectsCount > 0
            ? 'danger'
            : 'success';
          const borderClass = isSelected
            ? 'border-primary'
            : day.effectsCount > 0
            ? 'border-danger'
            : day.reached
            ? 'border-success'
            : 'border-border';

          return (
            <Pressable
              key={`${cycle.injection._id}-${day.cycleDay}`}
              onPress={() => onPressDay(cycle.injection._id, day.cycleDay)}
              className={`rounded-xl border ${toneClass} ${borderClass}`}
              style={{
                minWidth: 44,
                paddingVertical: 8,
                paddingHorizontal: 12,
                borderWidth: 1.5,
              }}
            >
              <Caption color={textColor} className="text-center font-bold">D{day.cycleDay}</Caption>
            </Pressable>
          );
        })}
      </View>
    </DataCard>
  );
}
