import React from "react";
import { StyleSheet, Text, TextInput, TouchableOpacity, View } from "react-native";
import { t } from "../../../src/i18n";
import { healthSharedStyles as shared } from "./styles";

type HealthEffectsActionCardProps = {
  sideEffects: readonly string[];
  effectSelection: string[];
  onToggleEffect: (effect: string) => void;
  effectNotes: string;
  onChangeEffectNotes: (value: string) => void;
  onSave: () => void;
  optionLabel: (domain: "effects", value: string) => string;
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

export function HealthEffectsActionCard({
  sideEffects,
  effectSelection,
  onToggleEffect,
  effectNotes,
  onChangeEffectNotes,
  onSave,
  optionLabel,
}: HealthEffectsActionCardProps) {
  return (
    <View style={shared.card}>
      <Text style={shared.cardTitle}>{t("health.log_side_effects")}</Text>
      <View style={[shared.chipRow, styles.chipRowSpacing]}>
        {sideEffects.map((effect) => (
          <Chip
            key={effect}
            label={optionLabel("effects", effect)}
            selected={effectSelection.includes(effect)}
            onPress={() => onToggleEffect(effect)}
          />
        ))}
      </View>
      <TextInput
        style={[shared.input, styles.topInput]}
        value={effectNotes}
        onChangeText={onChangeEffectNotes}
        placeholder={t("common.notes")}
      />
      <TouchableOpacity style={shared.primaryBtn} onPress={onSave}>
        <Text style={shared.primaryBtnText}>{t("common.save")}</Text>
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  chipRowSpacing: {
    marginTop: 8,
  },
  topInput: {
    marginTop: 10,
  },
});
