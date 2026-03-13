import React from "react";
import { StyleSheet, Text, TextInput, TouchableOpacity, View } from "react-native";
import { t } from "../../../src/i18n";
import { healthSharedStyles as shared } from "./styles";

type HealthWeightActionCardProps = {
  weightInput: string;
  onChangeWeightInput: (value: string) => void;
  weightNote: string;
  onChangeWeightNote: (value: string) => void;
  onSave: () => void;
};

export function HealthWeightActionCard({
  weightInput,
  onChangeWeightInput,
  weightNote,
  onChangeWeightNote,
  onSave,
}: HealthWeightActionCardProps) {
  return (
    <View style={shared.card}>
      <Text style={shared.cardTitle}>{t("health.log_weight")}</Text>
      <TextInput
        style={[shared.input, styles.topInput]}
        value={weightInput}
        onChangeText={onChangeWeightInput}
        keyboardType="decimal-pad"
        placeholder="88"
      />
      <TextInput
        style={[shared.input, styles.topInput]}
        value={weightNote}
        onChangeText={onChangeWeightNote}
        placeholder={t("common.optional_note")}
      />
      <TouchableOpacity style={shared.primaryBtn} onPress={onSave}>
        <Text style={shared.primaryBtnText}>{t("common.save")}</Text>
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  topInput: {
    marginTop: 10,
  },
});
