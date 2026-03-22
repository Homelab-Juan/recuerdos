import { healthSharedStyles as shared } from '@/features/health/styles/health.styles';
import { t } from '@/src/i18n';
import { PopupOverlay } from '@/ui/components/PopupOverlay';
import { V } from '@/ui/theme/victorianTokens';
import { dayKeyToDate, formatDisplayDate, toDayKey } from '@/utils/dateUtils';
import DateTimePicker from "@react-native-community/datetimepicker";
import React from "react";
import {
    Keyboard,
    Modal,
    Platform,
    ScrollView,
    StyleSheet,
    Text,
    TextInput,
    TouchableOpacity,
    useWindowDimensions,
    View,
} from "react-native";
import Animated, {
    Easing,
    useAnimatedStyle,
    useSharedValue,
    withTiming,
} from "react-native-reanimated";

type SideEffectEntry = {
  effect: string;
  severity?: number;
};

type HealthMeasurementType = "blood_pressure" | "glucose";

type EntryEditMode =
  | "weight"
  | "steps"
  | "measurements"
  | "side_effects"
  | "injection"
  | "health_measurement"
  | "date_only";

function parseLocalizedDecimal(value: string): number {
  return Number.parseFloat(value.trim().replace(/,/g, "."));
}

function formatDisplayTime(timestamp: number): string {
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleTimeString(undefined, {
    hour: "2-digit",
    minute: "2-digit",
  });
}

function mergeDatePart(timestamp: number, nextDate: Date): number {
  const current = new Date(timestamp);
  const merged = new Date(nextDate);
  merged.setHours(
    current.getHours(),
    current.getMinutes(),
    current.getSeconds(),
    current.getMilliseconds(),
  );
  return merged.getTime();
}

function mergeTimePart(timestamp: number, nextTime: Date): number {
  const merged = new Date(timestamp);
  merged.setHours(nextTime.getHours(), nextTime.getMinutes(), 0, 0);
  return merged.getTime();
}

function getHealthMeasurementConfig(type: HealthMeasurementType) {
  if (type === "blood_pressure") {
    return {
      unitLabel: "common.unit_mmhg",
      fields: [
        { key: "systolic", label: "health.blood_pressure_systolic", placeholder: "120" },
        { key: "diastolic", label: "health.blood_pressure_diastolic", placeholder: "80" },
      ],
    } as const;
  }

  return {
    unitLabel: "common.unit_mgdl",
    fields: [{ key: "glucose", label: "health.blood_glucose_value", placeholder: "95" }],
  } as const;
}

type EntryEditModalProps = {
  visible: boolean;
  mode: EntryEditMode;
  title: string;
  onClose: () => void;
  dateFieldMode?: "editable" | "locked" | "hidden";
  lockedDateValue?: string;
  onSaveWeight?: (payload: { dayKey: string; weight: number; note?: string }) => void;
  initialWeight?: string;
  onSaveSteps?: (payload: { dayKey: string; steps: number; note?: string }) => void;
  initialSteps?: string;
  onSaveHealthMeasurement?: (payload: {
    type: HealthMeasurementType;
    occurredAt: number;
    values: Record<string, number>;
    note?: string;
  }) => void;
  healthMeasurementType?: HealthMeasurementType;
  initialHealthMeasurementValues?: Record<string, string>;
  initialOccurredAt?: number;
  onSaveMeasurements?: (payload: { dayKey: string; values: Record<string, number>; note?: string }) => void;
  initialMeasurementValues?: Record<string, string>;
  measurementFields?: string[];
  onSaveInjection?: (payload: {
    dayKey: string;
    medication: string;
    doseMg: number;
    site: string;
    sideEffects?: SideEffectEntry[];
    notes?: string;
  }) => void;
  initialMedication?: string;
  initialDoseMg?: string;
  initialInjectionSite?: string;
  availableMedications?: readonly string[];
  availableInjectionSites?: readonly string[];
  showMedicationField?: boolean;
  showInjectionSideEffects?: boolean;
  showNoteField?: boolean;
  onSaveSideEffects?: (payload: { dayKey: string; sideEffects: SideEffectEntry[]; notes?: string }) => void;
  onSaveDateOnly?: (payload: { dayKey: string }) => void;
  initialSideEffects?: SideEffectEntry[];
  availableSideEffects?: readonly string[];
  optionLabel: (
    domain: "medication" | "effects" | "measurements" | "injection_sites",
    value: string,
  ) => string;
  initialNote?: string;
  initialDayKey?: string;
};

export function EntryEditModal({
  visible,
  mode,
  title,
  onClose,
  dateFieldMode = "editable",
  lockedDateValue,
  onSaveWeight,
  initialWeight,
  onSaveSteps,
  initialSteps,
  onSaveHealthMeasurement,
  healthMeasurementType,
  initialHealthMeasurementValues,
  initialOccurredAt,
  onSaveMeasurements,
  initialMeasurementValues,
  measurementFields,
  onSaveInjection,
  initialMedication,
  initialDoseMg,
  initialInjectionSite,
  availableMedications,
  availableInjectionSites,
  showMedicationField = true,
  showInjectionSideEffects = true,
  showNoteField = true,
  onSaveSideEffects,
  onSaveDateOnly,
  initialSideEffects,
  availableSideEffects,
  optionLabel,
  initialNote,
  initialDayKey,
}: EntryEditModalProps) {
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const modalHorizontalPadding = 28;
  const modalVerticalPadding = 28;
  const sheetWidth = Math.min(560, Math.max(280, windowWidth - modalHorizontalPadding * 2));
  const sheetMaxHeight = Math.max(320, windowHeight - modalVerticalPadding * 2);
  const keyboardShift = useSharedValue(0);
  const keyboardWrapAnimatedStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: keyboardShift.value }],
  }));
  const defaultOccurredAt = React.useMemo(() => {
    if (typeof initialOccurredAt === "number" && !Number.isNaN(initialOccurredAt)) {
      return initialOccurredAt;
    }
    if (initialDayKey) {
      return dayKeyToDate(initialDayKey).getTime();
    }
    return Date.now();
  }, [initialDayKey, initialOccurredAt]);
  const usesDateTimeField = mode === "health_measurement";
  const healthMeasurementConfig = React.useMemo(() => {
    return healthMeasurementType ? getHealthMeasurementConfig(healthMeasurementType) : null;
  }, [healthMeasurementType]);

  const [dayKey, setDayKey] = React.useState(initialDayKey ?? "");
  const [showDatePicker, setShowDatePicker] = React.useState(false);
  const [showTimePicker, setShowTimePicker] = React.useState(false);
  const [occurredAtValue, setOccurredAtValue] = React.useState(defaultOccurredAt);
  const [weightValue, setWeightValue] = React.useState(initialWeight ?? "");
  const [stepsValue, setStepsValue] = React.useState(initialSteps ?? "");
  const [note, setNote] = React.useState(initialNote ?? "");
  const [measurementValues, setMeasurementValues] = React.useState<Record<string, string>>(
    initialMeasurementValues ?? {},
  );
  const [healthMeasurementValues, setHealthMeasurementValues] = React.useState<Record<string, string>>(
    initialHealthMeasurementValues ?? {},
  );
  const [medicationValue, setMedicationValue] = React.useState(initialMedication ?? "none");
  const [doseMgValue, setDoseMgValue] = React.useState(initialDoseMg ?? "");
  const [injectionSiteValue, setInjectionSiteValue] = React.useState(initialInjectionSite ?? "stomach");
  const [selectedEffects, setSelectedEffects] = React.useState<string[]>([]);
  const [severityMap, setSeverityMap] = React.useState<Record<string, string>>({});

  React.useEffect(() => {
    if (!visible) {
      setShowDatePicker(false);
      setShowTimePicker(false);
      return;
    }
    if (dateFieldMode === "locked") {
      setDayKey(lockedDateValue ?? initialDayKey ?? "");
    } else {
      setDayKey(initialDayKey ?? "");
    }
    setOccurredAtValue(defaultOccurredAt);
    setWeightValue(initialWeight ?? "");
    setStepsValue(initialSteps ?? "");
    setNote(initialNote ?? "");
    setMeasurementValues(initialMeasurementValues ?? {});
    setHealthMeasurementValues(initialHealthMeasurementValues ?? {});
    setMedicationValue(initialMedication ?? "none");
    setDoseMgValue(initialDoseMg ?? "");
    setInjectionSiteValue(initialInjectionSite ?? "stomach");

    const incomingEffects = initialSideEffects ?? [];
    setSelectedEffects(incomingEffects.map((item) => item.effect));
    const nextSeverityMap: Record<string, string> = {};
    for (const item of incomingEffects) {
      if (typeof item.severity === "number") {
        nextSeverityMap[item.effect] = String(item.severity);
      }
    }
    setSeverityMap(nextSeverityMap);
  }, [
    visible,
    defaultOccurredAt,
    initialWeight,
    initialSteps,
    initialNote,
    initialMeasurementValues,
    initialHealthMeasurementValues,
    initialSideEffects,
    initialDayKey,
    dateFieldMode,
    lockedDateValue,
    initialMedication,
    initialDoseMg,
    initialInjectionSite,
  ]);

  React.useEffect(() => {
    if (!visible) {
      keyboardShift.value = 0;
      return;
    }

    const showEvent = Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow";
    const hideEvent = Platform.OS === "ios" ? "keyboardWillHide" : "keyboardDidHide";

    const showSub = Keyboard.addListener(showEvent, (event) => {
      const height = event.endCoordinates?.height ?? 0;
      const target = -Math.min(190, Math.max(92, height * 0.45));
      keyboardShift.value = withTiming(target, {
        duration: event.duration ?? 170,
        easing: Easing.out(Easing.cubic),
      });
    });

    const hideSub = Keyboard.addListener(hideEvent, (event) => {
      keyboardShift.value = withTiming(0, {
        duration: event.duration ?? 150,
        easing: Easing.out(Easing.cubic),
      });
    });

    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, [keyboardShift, visible]);

  const showDateField = dateFieldMode !== "hidden";
  const dateLocked = dateFieldMode === "locked";

  const toggleEffect = (effect: string) => {
    setSelectedEffects((prev) =>
      prev.includes(effect) ? prev.filter((item) => item !== effect) : [...prev, effect],
    );
  };

  const handleSave = () => {
    if (mode === "date_only" && onSaveDateOnly) {
      if (!dayKey.trim()) return;
      onSaveDateOnly({ dayKey: dayKey.trim() });
      return;
    }

    if (mode === "weight" && onSaveWeight) {
      const parsed = parseLocalizedDecimal(weightValue);
      if (Number.isNaN(parsed)) return;
      onSaveWeight({
        dayKey: dayKey.trim(),
        weight: parsed,
        ...(note.trim() ? { note: note.trim() } : {}),
      });
      return;
    }

    if (mode === "steps" && onSaveSteps) {
      const parsed = Math.round(parseLocalizedDecimal(stepsValue));
      if (Number.isNaN(parsed) || parsed < 0) return;
      onSaveSteps({
        dayKey: dayKey.trim(),
        steps: parsed,
        ...(note.trim() ? { note: note.trim() } : {}),
      });
      return;
    }

    if (mode === "health_measurement" && onSaveHealthMeasurement && healthMeasurementType) {
      const payload: Record<string, number> = {};
      for (const [field, raw] of Object.entries(healthMeasurementValues)) {
        const parsed = parseLocalizedDecimal(raw);
        if (!Number.isNaN(parsed)) payload[field] = parsed;
      }
      if (Object.keys(payload).length === 0) return;

      onSaveHealthMeasurement({
        type: healthMeasurementType,
        occurredAt: occurredAtValue,
        values: payload,
        ...(note.trim() ? { note: note.trim() } : {}),
      });
      return;
    }

    if (mode === "measurements" && onSaveMeasurements) {
      const payload: Record<string, number> = {};
      for (const [field, raw] of Object.entries(measurementValues)) {
        const parsed = parseLocalizedDecimal(raw);
        if (!Number.isNaN(parsed)) payload[field] = parsed;
      }
      if (Object.keys(payload).length === 0) return;
      onSaveMeasurements({
        dayKey: dayKey.trim(),
        values: payload,
        ...(note.trim() ? { note: note.trim() } : {}),
      });
      return;
    }

    if (mode === "injection" && onSaveInjection) {
      const parsedDose = parseLocalizedDecimal(doseMgValue);
      if (Number.isNaN(parsedDose)) return;

      const sideEffectsPayload = showInjectionSideEffects
        ? selectedEffects.map((effect) => {
            const raw = severityMap[effect] ?? "";
            const parsed = Number.parseInt(raw, 10);
            if (Number.isNaN(parsed)) return { effect };
            return { effect, severity: parsed };
          })
        : [];

      onSaveInjection({
        dayKey: dayKey.trim(),
        medication: medicationValue,
        doseMg: parsedDose,
        site: injectionSiteValue,
        sideEffects: sideEffectsPayload,
        ...(showNoteField && note.trim() ? { notes: note.trim() } : {}),
      });
      return;
    }

    if (mode === "side_effects" && onSaveSideEffects) {
      const payload = selectedEffects.map((effect) => {
        const raw = severityMap[effect] ?? "";
        const parsed = Number.parseInt(raw, 10);
        if (Number.isNaN(parsed)) return { effect };
        return { effect, severity: parsed };
      });

      onSaveSideEffects({
        dayKey: dayKey.trim(),
        sideEffects: payload,
        ...(note.trim() ? { notes: note.trim() } : {}),
      });
    }
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <PopupOverlay onClose={onClose} preset="center" horizontalPadding={28} verticalPadding={28}>
        <Animated.View style={[styles.keyboardWrap, keyboardWrapAnimatedStyle]}>
          <TouchableOpacity
            activeOpacity={1}
            style={[styles.sheet, { width: sheetWidth, maxHeight: sheetMaxHeight }]}
          >
            <ScrollView
              style={styles.scroll}
              contentContainerStyle={styles.scrollContent}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
            >
            <Text style={shared.cardTitle}>{title}</Text>

            {usesDateTimeField ? (
              <>
                <Text style={shared.label}>{t("health.history_datetime_label")}</Text>
                <View style={styles.dateTimeRow}>
                  <TouchableOpacity
                    style={[shared.input, styles.dateTimeBtn]}
                    onPress={() => {
                      setShowTimePicker(false);
                      setShowDatePicker((value) => !value);
                    }}
                    activeOpacity={0.75}
                  >
                    <Text style={styles.dateValueText}>{formatDisplayDate(toDayKey(new Date(occurredAtValue)))}</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[shared.input, styles.dateTimeBtn]}
                    onPress={() => {
                      setShowDatePicker(false);
                      setShowTimePicker((value) => !value);
                    }}
                    activeOpacity={0.75}
                  >
                    <Text style={styles.dateValueText}>{formatDisplayTime(occurredAtValue)}</Text>
                  </TouchableOpacity>
                </View>
                {showDatePicker ? (
                  <View style={styles.calendarContainer}>
                    <DateTimePicker
                      value={new Date(occurredAtValue)}
                      mode="date"
                      display={Platform.OS === "ios" ? "inline" : "default"}
                      themeVariant="light"
                      accentColor={V.goldDark}
                      style={styles.calendarPicker}
                      onChange={(event, selected) => {
                        if (Platform.OS !== "ios") setShowDatePicker(false);
                        if (selected && event.type !== "dismissed") {
                          setOccurredAtValue((current) => mergeDatePart(current, selected));
                        }
                      }}
                    />
                    {Platform.OS === "ios" ? (
                      <TouchableOpacity style={styles.donePill} onPress={() => setShowDatePicker(false)}>
                        <Text style={styles.donePillText}>{t("keyboard.done")}</Text>
                      </TouchableOpacity>
                    ) : null}
                  </View>
                ) : null}
                {showTimePicker ? (
                  <View style={styles.calendarContainer}>
                    <DateTimePicker
                      value={new Date(occurredAtValue)}
                      mode="time"
                      display={Platform.OS === "ios" ? "spinner" : "default"}
                      themeVariant="light"
                      accentColor={V.goldDark}
                      style={styles.calendarPicker}
                      onChange={(event, selected) => {
                        if (Platform.OS !== "ios") setShowTimePicker(false);
                        if (selected && event.type !== "dismissed") {
                          setOccurredAtValue((current) => mergeTimePart(current, selected));
                        }
                      }}
                    />
                    {Platform.OS === "ios" ? (
                      <TouchableOpacity style={styles.donePill} onPress={() => setShowTimePicker(false)}>
                        <Text style={styles.donePillText}>{t("keyboard.done")}</Text>
                      </TouchableOpacity>
                    ) : null}
                  </View>
                ) : null}
              </>
            ) : showDateField ? (
              <>
                <Text style={shared.label}>{t("health.history_date_label")}</Text>
                <TouchableOpacity
                  style={[shared.input, styles.dateBtn, dateLocked && styles.lockedInput]}
                  onPress={() => { if (!dateLocked) setShowDatePicker((v) => !v); }}
                  activeOpacity={dateLocked ? 1 : 0.75}
                >
                  <Text style={dayKey ? styles.dateValueText : styles.datePlaceholderText}>
                    {dayKey ? formatDisplayDate(dayKey) : t("health.select_date")}
                  </Text>
                </TouchableOpacity>
                {showDatePicker ? (
                  <View style={styles.calendarContainer}>
                    <DateTimePicker
                      value={dayKey ? dayKeyToDate(dayKey) : new Date()}
                      mode="date"
                      display={Platform.OS === "ios" ? "inline" : "default"}
                      themeVariant="light"
                      accentColor={V.goldDark}
                      style={styles.calendarPicker}
                      onChange={(event, selected) => {
                        if (Platform.OS !== "ios") setShowDatePicker(false);
                        if (selected && event.type !== "dismissed") {
                          setDayKey(toDayKey(selected));
                        }
                      }}
                    />
                    {Platform.OS === "ios" ? (
                      <TouchableOpacity
                        style={styles.donePill}
                        onPress={() => setShowDatePicker(false)}
                      >
                        <Text style={styles.donePillText}>{t("keyboard.done")}</Text>
                      </TouchableOpacity>
                    ) : null}
                  </View>
                ) : null}
              </>
            ) : null}

            {mode === "weight" ? (
              <>
                <Text style={shared.label}>{t("health.current_weight")}</Text>
                <TextInput
                  style={shared.input}
                  keyboardType="decimal-pad"
                  value={weightValue}
                  onChangeText={setWeightValue}
                  placeholder="0"
                />
              </>
            ) : null}

            {mode === "steps" ? (
              <>
                <Text style={shared.label}>{t("health.today_steps")}</Text>
                <TextInput
                  style={shared.input}
                  keyboardType="number-pad"
                  value={stepsValue}
                  onChangeText={setStepsValue}
                  placeholder="0"
                />
              </>
            ) : null}

            {mode === "health_measurement" && healthMeasurementConfig ? (
              <>
                {healthMeasurementConfig.fields.map((field) => (
                  <React.Fragment key={field.key}>
                    <Text style={shared.label}>{t(field.label)}</Text>
                    <TextInput
                      style={shared.input}
                      keyboardType={field.key === "glucose" ? "decimal-pad" : "number-pad"}
                      value={healthMeasurementValues[field.key] ?? ""}
                      onChangeText={(value) =>
                        setHealthMeasurementValues((prev) => ({ ...prev, [field.key]: value }))
                      }
                      placeholder={field.placeholder}
                    />
                  </React.Fragment>
                ))}

                <Text style={styles.inlineUnit}>{t("health.measurement_unit_label")}: {t(healthMeasurementConfig.unitLabel)}</Text>
              </>
            ) : null}

            {mode === "measurements" ? (
              <>
                {(measurementFields ?? []).length === 0 ? (
                  <Text style={shared.cardSubtitle}>{t("health.activate_measurements_first")}</Text>
                ) : (
                  (measurementFields ?? []).map((field) => (
                    <View key={field} style={styles.measureRow}>
                      <Text style={styles.measureLabel}>{optionLabel("measurements", field)}</Text>
                      <TextInput
                        style={styles.measureInput}
                        keyboardType="decimal-pad"
                        value={measurementValues[field] ?? ""}
                        onChangeText={(value) =>
                          setMeasurementValues((prev) => ({ ...prev, [field]: value }))
                        }
                        placeholder="--"
                      />
                    </View>
                  ))
                )}
              </>
            ) : null}

            {mode === "injection" ? (
              <>
                {showMedicationField ? (
                  <>
                    <Text style={shared.label}>{t("health.medication")}</Text>
                    <View style={styles.chipWrap}>
                      {(availableMedications ?? []).map((item) => {
                        const selected = medicationValue === item;
                        return (
                          <TouchableOpacity
                            key={item}
                            style={[shared.chip, selected && shared.chipSelected]}
                            onPress={() => setMedicationValue(item)}
                            activeOpacity={0.8}
                          >
                            <Text style={[shared.chipText, selected && shared.chipTextSelected]}>
                              {optionLabel("medication", item)}
                            </Text>
                          </TouchableOpacity>
                        );
                      })}
                    </View>
                  </>
                ) : null}

                <Text style={shared.label}>{t("health.dose")} ({t("common.unit_mg")})</Text>
                <TextInput
                  style={shared.input}
                  keyboardType="decimal-pad"
                  value={doseMgValue}
                  onChangeText={setDoseMgValue}
                  placeholder="5"
                />

                <Text style={shared.label}>{t("health.injection_site")}</Text>
                <View style={styles.chipWrap}>
                  {(availableInjectionSites ?? []).map((site) => {
                    const selected = injectionSiteValue === site;
                    return (
                      <TouchableOpacity
                        key={site}
                        style={[shared.chip, selected && shared.chipSelected]}
                        onPress={() => setInjectionSiteValue(site)}
                        activeOpacity={0.8}
                      >
                        <Text style={[shared.chipText, selected && shared.chipTextSelected]}>
                          {optionLabel("injection_sites", site)}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>

                {showInjectionSideEffects ? (
                  <>
                    <Text style={shared.label}>{t("health.side_effects")}</Text>
                    <View style={styles.chipWrap}>
                      {(availableSideEffects ?? []).map((effect) => {
                        const selected = selectedEffects.includes(effect);
                        return (
                          <TouchableOpacity
                            key={effect}
                            style={[shared.chip, selected && shared.chipSelected]}
                            onPress={() => toggleEffect(effect)}
                            activeOpacity={0.8}
                          >
                            <Text style={[shared.chipText, selected && shared.chipTextSelected]}>
                              {optionLabel("effects", effect)}
                            </Text>
                          </TouchableOpacity>
                        );
                      })}
                    </View>

                    {selectedEffects.map((effect) => (
                      <View key={`inj-sev-${effect}`} style={styles.severityRow}>
                        <Text style={styles.severityLabel}>{optionLabel("effects", effect)}</Text>
                        <TextInput
                          style={styles.severityInput}
                          value={severityMap[effect] ?? ""}
                          onChangeText={(value) =>
                            setSeverityMap((prev) => ({ ...prev, [effect]: value }))
                          }
                          keyboardType="number-pad"
                          placeholder={t("health.severity_optional")}
                        />
                      </View>
                    ))}
                  </>
                ) : null}
              </>
            ) : null}

            {mode === "side_effects" ? (
              <>
                <View style={styles.chipWrap}>
                  {(availableSideEffects ?? []).map((effect) => {
                    const selected = selectedEffects.includes(effect);
                    return (
                      <TouchableOpacity
                        key={effect}
                        style={[shared.chip, selected && shared.chipSelected]}
                        onPress={() => toggleEffect(effect)}
                        activeOpacity={0.8}
                      >
                        <Text style={[shared.chipText, selected && shared.chipTextSelected]}>
                          {optionLabel("effects", effect)}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>

                {selectedEffects.map((effect) => (
                  <View key={`sev-${effect}`} style={styles.severityRow}>
                    <Text style={styles.severityLabel}>{optionLabel("effects", effect)}</Text>
                    <TextInput
                      style={styles.severityInput}
                      value={severityMap[effect] ?? ""}
                      onChangeText={(value) =>
                        setSeverityMap((prev) => ({ ...prev, [effect]: value }))
                      }
                      keyboardType="number-pad"
                      placeholder={t("health.severity_optional")}
                    />
                  </View>
                ))}
              </>
            ) : null}

            {mode !== "date_only" && showNoteField ? (
              <>
                <Text style={shared.label}>{t("common.optional_note")}</Text>
                <TextInput
                  style={shared.input}
                  value={note}
                  onChangeText={setNote}
                  placeholder={t("common.optional_note")}
                />
              </>
            ) : null}

            <TouchableOpacity style={[shared.primaryBtn, styles.saveBtn]} onPress={handleSave}>
              <Text style={shared.primaryBtnText}>{t("common.save")}</Text>
            </TouchableOpacity>
            </ScrollView>
          </TouchableOpacity>
        </Animated.View>
      </PopupOverlay>
    </Modal>
  );
}

const styles = StyleSheet.create({
  sheet: {
    maxWidth: 560,
  },
  keyboardWrap: {
    width: "100%",
    alignItems: "center",
  },
  scroll: {
    width: "100%",
    backgroundColor: V.creamLight,
    borderRadius: 18,
    borderWidth: 1.5,
    borderColor: V.gold,
  },
  scrollContent: {
    padding: 22,
    paddingBottom: 36,
    gap: 10,
  },
  saveBtn: {
    marginTop: 12,
    marginBottom: 6,
  },
  dateTimeRow: {
    flexDirection: "row",
    gap: 8,
  },
  dateTimeBtn: {
    flex: 1,
    justifyContent: "center",
  },
  measureRow: {
    marginTop: 8,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  measureLabel: {
    width: 110,
    color: V.text,
    fontWeight: "600",
    fontSize: 13,
  },
  measureInput: {
    flex: 1,
    borderWidth: 1.5,
    borderColor: V.gold,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    backgroundColor: V.cream,
  },
  chipWrap: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    marginTop: 4,
  },
  severityRow: {
    marginTop: 8,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  severityLabel: {
    width: 140,
    color: V.text,
    fontWeight: "600",
    fontSize: 13,
  },
  severityInput: {
    flex: 1,
    borderWidth: 1.5,
    borderColor: V.gold,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    backgroundColor: V.cream,
    color: V.text,
    fontSize: 14,
  },
  lockedInput: {
    backgroundColor: V.creamDark,
    color: V.textMuted,
  },
  dateBtn: {
    justifyContent: "center",
  },
  dateValueText: {
    color: V.text,
    fontSize: 15,
  },
  datePlaceholderText: {
    color: V.textMuted,
    fontSize: 15,
  },
  inlineUnit: {
    color: V.textMuted,
    fontSize: 13,
    fontWeight: "600",
  },
  calendarContainer: {
    backgroundColor: V.creamLight,
    borderRadius: 14,
    borderWidth: 1.5,
    borderColor: V.gold,
    overflow: "hidden",
    paddingBottom: 8,
    alignItems: "center",
  },
  calendarPicker: {
    width: "100%",
  },
  donePill: {
    alignSelf: "flex-end",
    backgroundColor: V.cream,
    borderWidth: 1.5,
    borderColor: V.goldDark,
    borderRadius: 20,
    paddingHorizontal: 20,
    paddingVertical: 8,
    marginTop: 4,
    marginRight: 12,
  },
  donePillText: {
    color: V.text,
    fontWeight: "700",
    fontSize: 14,
  },
});
