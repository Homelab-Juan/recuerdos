import { t } from '@/i18n';
import { Caption } from '@/shared/ui/components';
import { DataCard } from '@/shared/ui/components/DataCard';
import { useTheme } from '@/shared/ui/theme';
import { Pencil, Trash2 } from 'lucide-react-native';
import React from 'react';
import { Pressable, View } from 'react-native';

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
  const { colors, tokens } = useTheme();
  const dateText = (() => {
    try {
      return new Intl.DateTimeFormat(undefined, { day: '2-digit', month: 'short', year: 'numeric' }).format(
        new Date(`${cycle.injection.dayKey}T12:00:00`),
      );
    } catch {
      return cycle.injection.dayKey;
    }
  })();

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
          const tone = isSelected
            ? colors.actionEdit
            : !day.reached
            ? colors.background
            : day.effectsCount > 0
            ? colors.dangerSoft
            : colors.successSoft;
          const textTone = isSelected
            ? colors.primary
            : !day.reached
            ? colors.subtext
            : day.effectsCount > 0
            ? colors.danger
            : colors.success;

          return (
            <Pressable
              key={`${cycle.injection._id}-${day.cycleDay}`}
              onPress={() => onPressDay(cycle.injection._id, day.cycleDay)}
              style={{
                minWidth: 44,
                borderRadius: tokens.radius.xl,
                paddingVertical: 8,
                paddingHorizontal: 12,
                backgroundColor: tone,
                borderWidth: 1.5,
                borderColor: isSelected ? colors.primary : day.effectsCount > 0 ? colors.danger : day.reached ? colors.success : colors.border,
              }}
            >
              <Caption style={{ color: textTone, fontWeight: '700', textAlign: 'center' }}>D{day.cycleDay}</Caption>
            </Pressable>
          );
        })}
      </View>
    </DataCard>
  );
}
