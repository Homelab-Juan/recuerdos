import { t } from '@/src/i18n';
import { Body, Caption, TitleM } from '@/ui/components';
import { useTheme } from '@/ui/theme';
import { OrnateCard } from '@/ui/victorian';
import { Pencil, Trash2 } from 'lucide-react-native';
import React from "react";
import { Pressable, StyleSheet, View } from 'react-native';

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
};

export function InjectionCycleCard({
  cycle,
  optionLabel,
  onPressDay,
  onPressEditCycle,
  onPressDeleteCycle,
}: InjectionCycleCardProps) {
  const { colors, tokens } = useTheme();
  const dateText = new Date(`${cycle.injection.dayKey}T12:00:00`).toLocaleDateString(undefined, {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });

  return (
    <OrnateCard>
      <View className="gap-4">
        <View className="gap-2">
          <View className="flex-row items-start justify-between gap-3">
            <View className="flex-1 gap-1">
              <TitleM>{dateText}</TitleM>
              <Caption>{optionLabel("medication", cycle.injection.medication)}</Caption>
            </View>
            <View className="flex-row gap-2">
              <Pressable
                onPress={() => onPressEditCycle(cycle.injection._id)}
                accessibilityLabel={t("common.edit")}
                style={iccStyles.editBtn}
              >
                <Pencil size={16} color={colors.primary} />
              </Pressable>
              <Pressable
                onPress={() => onPressDeleteCycle(cycle.injection._id)}
                accessibilityLabel={t("common.delete")}
                style={iccStyles.deleteBtn}
              >
                <Trash2 size={16} color={colors.danger} />
              </Pressable>
            </View>
          </View>
          <Body style={{ fontWeight: '600' }}>{cycle.injection.doseMg} {t("common.unit_mg")}</Body>
        </View>

        <View className="flex-row flex-wrap gap-2">
          {cycle.dayStatuses.map((day) => {
            const tone = !day.reached ? colors.background : day.effectsCount > 0 ? colors.dangerSoft : colors.successSoft;
            const textTone = !day.reached ? colors.subtext : day.effectsCount > 0 ? colors.danger : colors.success;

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
                  borderColor: day.effectsCount > 0 ? colors.danger : day.reached ? colors.success : colors.border,
                }}
              >
                <Caption style={{ color: textTone, fontWeight: '700', textAlign: 'center' }}>D{day.cycleDay}</Caption>
              </Pressable>
            );
          })}
        </View>

      </View>
    </OrnateCard>
  );
}

const iccStyles = StyleSheet.create({
  editBtn: {
    width: 36, height: 36,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: '#a8d5cf',
    backgroundColor: '#E0F2F1',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  deleteBtn: {
    width: 36, height: 36,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: '#f0b8cc',
    backgroundColor: '#FCE4EC',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
});
