import React from "react";
import { Text, TextInput, TouchableOpacity, View } from "react-native";
import { t } from "../../../src/i18n";
import { healthSharedStyles as shared } from "./styles";

type HealthInjectionActionCardProps = {
  medications: readonly string[];
  sideEffects: readonly string[];
  injMedication: string;
  onSelectMedication: (value: string) => void;
  injDose: string;
  onChangeDose: (value: string) => void;
  injSite: string;
  onSelectSite: (value: string) => void;
  injEffects: string[];
  onToggleEffect: (effect: string) => void;
  injNotes: string;
  onChangeNotes: (value: string) => void;
  onSave: () => void;
  optionLabel: (domain: "medication" | "effects" | "injection_sites", value: string) => string;
};

function Chip({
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

export function HealthInjectionActionCard({
  medications,
  sideEffects,
  injMedication,
  onSelectMedication,
  injDose,
  onChangeDose,
  injSite,
  onSelectSite,
  injEffects,
  onToggleEffect,
  injNotes,
  onChangeNotes,
  onSave,
  optionLabel,
}: HealthInjectionActionCardProps) {
  return (
    <View style={shared.card}>
      <Text style={shared.cardTitle}>{t("health.log_injection")}</Text>
      <Text style={shared.label}>{t("health.medication")}</Text>
      <View style={shared.chipRow}>
        {medications.map((item) => (
          <Chip
            key={item}
            label={optionLabel("medication", item)}
            selected={injMedication === item}
            onPress={() => onSelectMedication(item)}
          />
        ))}
      </View>

      <Text style={shared.label}>{t("health.dose")} ({t("common.unit_mg")})</Text>
      <TextInput
        style={shared.input}
        value={injDose}
        onChangeText={onChangeDose}
        keyboardType="decimal-pad"
      />

      <Text style={shared.label}>{t("health.injection_site")}</Text>
      <View style={shared.chipRow}>
        {["stomach", "arm", "thigh", "other"].map((site) => (
          <Chip
            key={site}
            label={optionLabel("injection_sites", site)}
            selected={injSite === site}
            onPress={() => onSelectSite(site)}
          />
        ))}
      </View>

      <Text style={shared.label}>{t("health.side_effects")}</Text>
      <View style={shared.chipRow}>
        {sideEffects.map((effect) => (
          <Chip
            key={effect}
            label={optionLabel("effects", effect)}
            selected={injEffects.includes(effect)}
            onPress={() => onToggleEffect(effect)}
          />
        ))}
      </View>

      <TextInput
        style={shared.input}
        value={injNotes}
        onChangeText={onChangeNotes}
        placeholder={t("common.notes")}
      />

      <TouchableOpacity style={shared.primaryBtn} onPress={onSave}>
        <Text style={shared.primaryBtnText}>{t("common.save")}</Text>
      </TouchableOpacity>
    </View>
  );
}
