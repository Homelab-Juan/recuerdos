import { t } from '@/src/i18n';
import { Badge, Button, Caption, Card, TitleM } from '@/ui/components';
import { useTheme } from '@/ui/theme';
import React from "react";
import { Pressable, View } from "react-native";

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

  return (
    <Card>
      <View className="gap-4">
        <View className="flex-row items-start justify-between gap-3">
          <View className="flex-1 gap-1">
            <TitleM>{optionLabel("medication", cycle.injection.medication)}</TitleM>
            <Caption>
            {cycle.injection.doseMg} {t("common.unit_mg")} · {cycle.injection.dayKey}
            </Caption>
          </View>
          <View className="flex-row gap-2">
            <Button label={t("common.edit")} variant="secondary" fullWidth={false} onPress={() => onPressEditCycle(cycle.injection._id)} />
            <Button label={t("common.delete")} variant="danger" fullWidth={false} onPress={() => onPressDeleteCycle(cycle.injection._id)} />
          </View>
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
                  borderWidth: 1,
                  borderColor: day.effectsCount > 0 ? colors.danger : day.reached ? colors.success : colors.border,
                }}
              >
                <Caption style={{ color: textTone, fontWeight: '700', textAlign: 'center' }}>D{day.cycleDay}</Caption>
              </Pressable>
            );
          })}
        </View>

        <View className="flex-row gap-2">
          <Badge label={t('health.days_logged')} tone="primary" />
          <Caption>{cycle.dayStatuses.filter((day) => day.reached).length}</Caption>
        </View>
      </View>
    </Card>
  );
}
