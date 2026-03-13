import React from "react";
import { StyleSheet, Text, TextInput, TouchableOpacity, View } from "react-native";
import { t } from "../../../src/i18n";
import { healthSharedStyles as shared } from "./styles";

type HealthMeasurementsActionCardProps = {
  selectedMeasurementFields: string[];
  measurementValues: Record<string, string>;
  onChangeMeasurementValue: (field: string, value: string) => void;
  measurementNote: string;
  onChangeMeasurementNote: (value: string) => void;
  onSave: () => void;
  optionLabel: (domain: "measurements", value: string) => string;
};

export function HealthMeasurementsActionCard({
  selectedMeasurementFields,
  measurementValues,
  onChangeMeasurementValue,
  measurementNote,
  onChangeMeasurementNote,
  onSave,
  optionLabel,
}: HealthMeasurementsActionCardProps) {
  return (
    <View style={shared.card}>
      <Text style={shared.cardTitle}>{t("health.log_measurements")}</Text>
      {selectedMeasurementFields.length === 0 ? (
        <Text style={shared.cardSubtitle}>{t("health.activate_measurements_first")}</Text>
      ) : (
        selectedMeasurementFields.map((field) => (
          <View key={field} style={styles.measureRow}>
            <Text style={styles.measureLabel}>{optionLabel("measurements", field)}</Text>
            <TextInput
              style={styles.measureInput}
              value={measurementValues[field] ?? ""}
              onChangeText={(value) => onChangeMeasurementValue(field, value)}
              keyboardType="decimal-pad"
              placeholder="--"
            />
          </View>
        ))
      )}

      <TextInput
        style={[shared.input, styles.topInput]}
        value={measurementNote}
        onChangeText={onChangeMeasurementNote}
        placeholder={t("common.notes")}
      />

      <TouchableOpacity style={shared.primaryBtn} onPress={onSave}>
        <Text style={shared.primaryBtnText}>{t("common.save")}</Text>
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  measureRow: {
    marginTop: 8,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  measureLabel: {
    width: 100,
    color: "#2d483d",
    fontWeight: "600",
    fontSize: 13,
  },
  measureInput: {
    flex: 1,
    borderWidth: 1,
    borderColor: "#d2ddd7",
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    backgroundColor: "#fbfdfb",
  },
  topInput: {
    marginTop: 10,
  },
});
