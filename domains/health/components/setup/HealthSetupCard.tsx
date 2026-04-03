import { t } from '@/i18n';
import { Body, Button, Card, Chip, Input } from '@/ui/components';
import { Stack } from '@/ui/layout';
import { useTheme } from '@/ui/theme';
import React from 'react';
import { View } from 'react-native';

type HealthSetupCardProps = {
  currentWeight: string;
  onChangeCurrentWeight: (value: string) => void;
  dailyStepsGoal: string;
  onChangeDailyStepsGoal: (value: string) => void;
  dailyCaloriesGoal: string;
  onChangeDailyCaloriesGoal: (value: string) => void;
  goalWeight: string;
  onChangeGoalWeight: (value: string) => void;
  medication: string;
  onSelectMedication: (value: string) => void;
  medications: readonly string[];
  measurementFields: string[];
  onToggleMeasurementField: (field: string) => void;
  availableMeasurements: readonly string[];
  lossRate: string;
  onChangeLossRate: (value: string) => void;
  autoFocusDailyStepsGoal?: boolean;
  savingSetup: boolean;
  onSave: () => void;
  optionLabel: (domain: "medication" | "measurements", value: string) => string;
};



export function HealthSetupCard({
  currentWeight,
  onChangeCurrentWeight,
  dailyStepsGoal,
  onChangeDailyStepsGoal,
  dailyCaloriesGoal,
  onChangeDailyCaloriesGoal,
  goalWeight,
  onChangeGoalWeight,
  medication,
  onSelectMedication,
  medications,
  measurementFields,
  onToggleMeasurementField,
  availableMeasurements,
  lossRate,
  onChangeLossRate,
  autoFocusDailyStepsGoal = false,
  savingSetup,
  onSave,
  optionLabel,
}: HealthSetupCardProps) {
  const { colors } = useTheme();

  return (
    <Card>
      <Stack space={12}>
        <Input
          label={`${t("health.current_weight")} (${t("common.unit_kg")})`}
          value={currentWeight}
          onChangeText={onChangeCurrentWeight}
          keyboardType="decimal-pad"
          placeholder="88"
        />

        <Input
          label={t("health.set_monthly_goal")}
          value={dailyStepsGoal}
          onChangeText={onChangeDailyStepsGoal}
          keyboardType="number-pad"
          placeholder="9000"
          autoFocus={autoFocusDailyStepsGoal}
        />

        <Input
          label={t("health.daily_calorie_goal")}
          value={dailyCaloriesGoal}
          onChangeText={onChangeDailyCaloriesGoal}
          keyboardType="number-pad"
          placeholder="2000"
        />

        <Input
          label={`${t("health.goal_weight")} (${t("common.unit_kg")})`}
          value={goalWeight}
          onChangeText={onChangeGoalWeight}
          keyboardType="decimal-pad"
          placeholder="50"
        />

        <View className="gap-3">
          <Body>{t("health.medication")}</Body>
          <View className="flex-row flex-wrap gap-2">
            {medications.map((item) => (
              <Chip key={item} selected={medication === item} onPress={() => onSelectMedication(item)}>
                {optionLabel('medication', item)}
              </Chip>
            ))}
          </View>
        </View>

        <View className="gap-3">
          <Body>{t("health.track_measurements")}</Body>
          <View className="flex-row flex-wrap gap-2">
            {availableMeasurements.map((field) => (
              <Chip key={field} selected={measurementFields.includes(field)} onPress={() => onToggleMeasurementField(field)}>
                {optionLabel('measurements', field)}
              </Chip>
            ))}
          </View>
        </View>

        <Input
          label={`${t("health.weekly_target")} (${t("common.unit_kg")}/${t("common.week")})`}
        value={lossRate}
        onChangeText={onChangeLossRate}
        keyboardType="decimal-pad"
        placeholder="0.5"
      />

        <View className="flex-row items-center justify-between">
          <Button label={savingSetup ? `${t("common.save")}...` : t("common.save")} onPress={onSave} disabled={savingSetup} fullWidth={false} variant="edit" />
        </View>
      </Stack>
    </Card>
  );
}
