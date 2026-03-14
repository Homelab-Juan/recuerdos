import { healthSharedStyles as shared } from '@/features/health/styles/health.styles';
import { t } from '@/src/i18n';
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

type InjectionDayEditorProps = {
  visible: boolean;
  cycleDay: number;
  sideEffects: readonly string[];
  initialEffects: SideEffectEntry[];
  initialNotes: string;
  initialDayKey: string;
  hasExistingEntry: boolean;
  onClose: () => void;
  onSave: (payload: { dayKey: string; sideEffects: SideEffectEntry[]; notes?: string }) => void;
  onDelete: () => void;
  optionLabel: (domain: "effects", value: string) => string;
};

export function InjectionDayEditor({
  visible,
  cycleDay,
  sideEffects,
  initialEffects,
  initialNotes,
  initialDayKey,
  hasExistingEntry,
  onClose,
  onSave,
  onDelete,
  optionLabel,
}: InjectionDayEditorProps) {
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const modalHorizontalPadding = 28;
  const modalVerticalPadding = 28;
  const sheetWidth = Math.min(560, Math.max(280, windowWidth - modalHorizontalPadding * 2));
  const sheetMaxHeight = Math.max(320, windowHeight - modalVerticalPadding * 2);
  const keyboardShift = useSharedValue(0);
  const keyboardWrapAnimatedStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: keyboardShift.value }],
  }));

  const [dayKey, setDayKey] = React.useState(initialDayKey);
  const [showDatePicker, setShowDatePicker] = React.useState(false);
  const [selectedEffects, setSelectedEffects] = React.useState<string[]>([]);
  const [notes, setNotes] = React.useState("");
  const [severityMap, setSeverityMap] = React.useState<Record<string, string>>({});

  React.useEffect(() => {
    if (!visible) {
      setShowDatePicker(false);
      return;
    }

    const nextSelected = initialEffects.map((item) => item.effect);
    const nextSeverity: Record<string, string> = {};
    for (const item of initialEffects) {
      if (typeof item.severity === "number") {
        nextSeverity[item.effect] = String(item.severity);
      }
    }

    setSelectedEffects(nextSelected);
    setSeverityMap(nextSeverity);
    setNotes(initialNotes);
    setDayKey(initialDayKey);
  }, [visible, initialEffects, initialNotes, initialDayKey]);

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

  const toggleEffect = (effect: string) => {
    setSelectedEffects((prev) =>
      prev.includes(effect) ? prev.filter((item) => item !== effect) : [...prev, effect],
    );
  };

  const handleSave = () => {
    const payload = selectedEffects.map((effect) => {
      const raw = severityMap[effect] ?? "";
      const value = Number.parseInt(raw, 10);
      if (Number.isNaN(value)) return { effect };
      return { effect, severity: value };
    });

    onSave({
      dayKey,
      sideEffects: payload,
      ...(notes.trim() ? { notes: notes.trim() } : {}),
    });
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <TouchableOpacity style={styles.backdrop} activeOpacity={1} onPress={onClose}>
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
            <Text style={shared.cardTitle}>{t("health.day_editor_title").replace("{day}", `D${cycleDay}`)}</Text>

            {hasExistingEntry ? (
              <>
                <Text style={shared.label}>{t("health.history_date_label")}</Text>
                <TouchableOpacity
                  style={[shared.input, styles.dateBtn]}
                  onPress={() => setShowDatePicker((v) => !v)}
                  activeOpacity={0.75}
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
                      accentColor="#2d9e6b"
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

            <View style={styles.chipWrap}>
              {sideEffects.map((effect) => {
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

            <Text style={shared.label}>{t("common.optional_note")}</Text>
            <TextInput
              style={shared.input}
              value={notes}
              onChangeText={setNotes}
              placeholder={t("common.optional_note")}
            />

            <TouchableOpacity style={[shared.primaryBtn, styles.saveBtn]} onPress={handleSave}>
              <Text style={shared.primaryBtnText}>{t("common.save")}</Text>
            </TouchableOpacity>

            {hasExistingEntry ? (
              <TouchableOpacity style={styles.deleteBtn} onPress={onDelete}>
                <Text style={styles.deleteText}>{t("common.delete")}</Text>
              </TouchableOpacity>
            ) : null}
            </ScrollView>
          </TouchableOpacity>
        </Animated.View>
      </TouchableOpacity>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(26, 34, 30, 0.36)",
    justifyContent: "center",
    alignItems: "center",
    paddingHorizontal: 28,
    paddingVertical: 28,
  },
  sheet: {
    maxWidth: 560,
  },
  keyboardWrap: {
    width: "100%",
    alignItems: "center",
  },
  scroll: {
    width: "100%",
    backgroundColor: "#f7f8f7",
    borderRadius: 18,
    borderWidth: 1,
    borderColor: "#d8dfdb",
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
  chipWrap: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    marginTop: 8,
  },
  severityRow: {
    marginTop: 8,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  severityLabel: {
    width: 140,
    color: "#2d453a",
    fontWeight: "600",
    fontSize: 13,
  },
  severityInput: {
    flex: 1,
    borderWidth: 1,
    borderColor: "#d2ddd7",
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    backgroundColor: "#fbfdfb",
    color: "#1f3128",
    fontSize: 14,
  },
  deleteBtn: {
    marginTop: 4,
    backgroundColor: "#f8e6e2",
    borderWidth: 1,
    borderColor: "#d7b6b0",
    borderRadius: 10,
    alignItems: "center",
    paddingVertical: 10,
  },
  deleteText: {
    color: "#8d3f31",
    fontWeight: "700",
    fontSize: 13,
  },
  dateBtn: {
    justifyContent: "center",
  },
  dateValueText: {
    color: "#1f3128",
    fontSize: 15,
  },
  datePlaceholderText: {
    color: "#9aada4",
    fontSize: 15,
  },
  calendarContainer: {
    backgroundColor: "#ffffff",
    borderRadius: 14,
    borderWidth: 1,
    borderColor: "#d8dfdb",
    overflow: "hidden",
    paddingBottom: 8,
    alignItems: "center",
  },
  calendarPicker: {
    width: "100%",
  },
  donePill: {
    alignSelf: "flex-end",
    backgroundColor: "#2d9e6b",
    borderRadius: 20,
    paddingHorizontal: 20,
    paddingVertical: 8,
    marginTop: 4,
    marginRight: 12,
  },
  donePillText: {
    color: "#fff",
    fontWeight: "700",
    fontSize: 14,
  },
});
