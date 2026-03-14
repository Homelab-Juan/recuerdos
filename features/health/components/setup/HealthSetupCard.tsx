import { healthSharedStyles as shared } from '@/features/health/styles/health.styles';
import { t } from '@/src/i18n';
import React from "react";
import { Text, TextInput, TouchableOpacity, View } from "react-native";

type HealthSetupCardProps = {
  currentWeight: string;
  onChangeCurrentWeight: (value: string) => void;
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
  savingSetup: boolean;
  onSave: () => void;
  optionLabel: (domain: "medication" | "measurements", value: string) => string;
};

function SetupChip({
  label,
  selected,
  onPress,
}: {
  label: string;
  selected: boolean;
  onPress: () => void;
}) {
  return (
    <TouchableOpacity
      style={[shared.chip, selected && shared.chipSelected]}
      onPress={onPress}
      activeOpacity={0.8}
    >
      <Text style={[shared.chipText, selected && shared.chipTextSelected]}>{label}</Text>
    </TouchableOpacity>
  );
}

export function HealthSetupCard({
  currentWeight,
  onChangeCurrentWeight,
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
  savingSetup,
  onSave,
  optionLabel,
}: HealthSetupCardProps) {
  return (
    <View style={shared.card}>
      <Text style={shared.cardTitle}>{t("health.setup_title")}</Text>
      <Text style={shared.cardSubtitle}>{t("health.setup_subtitle")}</Text>

      <Text style={shared.label}>{t("health.current_weight")} ({t("common.unit_kg")})</Text>
      <TextInput
        style={shared.input}
        value={currentWeight}
        onChangeText={onChangeCurrentWeight}
        keyboardType="decimal-pad"
        placeholder="88"
      />

      <Text style={shared.label}>{t("health.goal_weight")} ({t("common.unit_kg")})</Text>
      <TextInput
        style={shared.input}
        value={goalWeight}
        onChangeText={onChangeGoalWeight}
        keyboardType="decimal-pad"
        placeholder="50"
      />

      <Text style={shared.label}>{t("health.medication")}</Text>
      <View style={shared.chipRow}>
        {medications.map((item) => (
          <SetupChip
            key={item}
            label={optionLabel("medication", item)}
            selected={medication === item}
            onPress={() => onSelectMedication(item)}
          />
        ))}
      </View>

      <Text style={shared.label}>{t("health.track_measurements")}</Text>
      <View style={shared.chipRow}>
        {availableMeasurements.map((field) => (
          <SetupChip
            key={field}
            label={optionLabel("measurements", field)}
            selected={measurementFields.includes(field)}
            onPress={() => onToggleMeasurementField(field)}
          />
        ))}
      </View>

      <Text style={shared.label}>{t("health.weekly_target")} ({t("common.unit_kg")}/{t("common.week")})</Text>
      <TextInput
        style={shared.input}
        value={lossRate}
        onChangeText={onChangeLossRate}
        keyboardType="decimal-pad"
        placeholder="0.5"
      />

      <TouchableOpacity
        style={[shared.primaryBtn, savingSetup && shared.primaryBtnDisabled]}
        onPress={onSave}
        disabled={savingSetup}
      >
        <Text style={shared.primaryBtnText}>{savingSetup ? `${t("common.save")}...` : t("common.save")}</Text>
      </TouchableOpacity>
    </View>
  );
}
