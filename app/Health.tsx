import { useMutation, useQuery } from "convex/react";
import React, { useMemo, useState } from "react";
import {
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { api } from "../convex/_generated/api";
import { t } from "../src/i18n";
import { useKeyboardAction } from "./components/KeyboardToolbar";
import { toDayKey } from "./utils/dateUtils";

type QuickAction = "weight" | "injection" | "effects" | "measurements" | null;

const DEFAULT_MEDICATIONS = [
  "mounjaro",
  "ozempic",
  "wegovy",
  "zepbound",
  "semaglutide",
  "tirzepatide",
  "none",
] as const;

const DEFAULT_SIDE_EFFECTS = [
  "nausea",
  "fatigue",
  "headache",
  "constipation",
  "diarrhea",
  "bloating",
  "none",
] as const;

const DEFAULT_MEASUREMENT_FIELDS = [
  "body_fat",
  "waist",
  "hips",
  "chest",
  "arms",
  "thighs",
  "calves",
  "neck",
] as const;

function optionLabel(domain: "medication" | "effects" | "measurements" | "injection_sites", value: string): string {
  return t(`${domain}.${value}`);
}

function localizeEntryLabel(label: string): string {
  const map: Record<string, string> = {
    "Weight logged": "dashboard.entry_weight_logged",
    "Injection logged": "dashboard.entry_injection_logged",
    "Side effects": "dashboard.entry_side_effects",
    "Measurements logged": "dashboard.entry_measurements_logged",
    "Entry logged": "dashboard.entry_logged",
  };
  const key = map[label];
  return key ? t(key) : label;
}

function WeightTrendChart({
  points,
  goalWeight,
}: {
  points: { dayKey: string; weight: number }[];
  goalWeight?: number;
}) {
  if (points.length === 0) {
    return (
      <View style={styles.emptyChart}>
        <Text style={styles.emptyChartText}>{t("health.no_weight_data")}</Text>
      </View>
    );
  }

  const min = Math.min(...points.map((p) => p.weight), goalWeight ?? Number.POSITIVE_INFINITY);
  const max = Math.max(...points.map((p) => p.weight), goalWeight ?? Number.NEGATIVE_INFINITY);
  const range = Math.max(0.001, max - min);
  const visible = points.slice(-14);

  return (
    <View style={styles.chartWrap}>
      <View style={styles.chartBars}>
        {visible.map((point) => {
          const ratio = (point.weight - min) / range;
          const height = 30 + ratio * 80;
          return (
            <View key={point.dayKey} style={styles.barSlot}>
              <View style={[styles.bar, { height }]} />
            </View>
          );
        })}
      </View>
      <View style={styles.chartLegend}>
        <Text style={styles.chartLegendText}>{t("health.min")}: {min.toFixed(1)}{t("common.unit_kg")}</Text>
        <Text style={styles.chartLegendText}>{t("health.max")}: {max.toFixed(1)}{t("common.unit_kg")}</Text>
        {goalWeight !== undefined ? (
          <Text style={styles.chartLegendText}>{t("health.goal_short")}: {goalWeight.toFixed(1)}{t("common.unit_kg")}</Text>
        ) : null}
      </View>
    </View>
  );
}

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
      style={[styles.chip, selected && styles.chipSelected]}
      onPress={onPress}
      activeOpacity={0.8}
    >
      <Text style={[styles.chipText, selected && styles.chipTextSelected]}>{label}</Text>
    </TouchableOpacity>
  );
}

export default function Health() {
  const todayKey = toDayKey(new Date());
  const setup = useQuery(api.health.getSetupState, {});
  const dashboard = useQuery(
    api.health.getDashboard,
    setup?.isConfigured ? { dayKey: todayKey, historyDays: 30 } : "skip",
  );
  const refData = useQuery(api.health.getReferenceData, {});

  const saveSetup = useMutation(api.health.saveSetup);
  const logWeight = useMutation(api.health.logWeight);
  const logInjection = useMutation(api.health.logInjection);
  const logSideEffects = useMutation(api.health.logSideEffects);
  const logMeasurements = useMutation(api.health.logMeasurements);

  const [editingSetup, setEditingSetup] = useState(false);
  const [savingSetup, setSavingSetup] = useState(false);
  const [activeAction, setActiveAction] = useState<QuickAction>(null);

  const [currentWeight, setCurrentWeight] = useState("");
  const [goalWeight, setGoalWeight] = useState("");
  const [lossRate, setLossRate] = useState("0.5");
  const [medication, setMedication] = useState<string>("none");
  const [measurementFields, setMeasurementFields] = useState<string[]>([]);

  const [weightInput, setWeightInput] = useState("");
  const [weightNote, setWeightNote] = useState("");

  const [injMedication, setInjMedication] = useState<string>("mounjaro");
  const [injDose, setInjDose] = useState("5");
  const [injSite, setInjSite] = useState("stomach");
  const [injEffects, setInjEffects] = useState<string[]>([]);
  const [injNotes, setInjNotes] = useState("");

  const [effectSelection, setEffectSelection] = useState<string[]>([]);
  const [effectNotes, setEffectNotes] = useState("");

  const [measurementValues, setMeasurementValues] = useState<Record<string, string>>({});
  const [measurementNote, setMeasurementNote] = useState("");

  const medications = (refData?.medications ?? DEFAULT_MEDICATIONS) as readonly string[];
  const sideEffects = (refData?.sideEffects ?? DEFAULT_SIDE_EFFECTS) as readonly string[];
  const availableMeasurements = (refData?.measurementFields ?? DEFAULT_MEASUREMENT_FIELDS) as readonly string[];

  const selectedMeasurementFields = useMemo(() => {
    if (setup?.measurementFields && setup.measurementFields.length > 0) {
      return setup.measurementFields;
    }
    return measurementFields;
  }, [setup?.measurementFields, measurementFields]);

  React.useEffect(() => {
    if (!setup) return;
    if (setup.currentWeight !== undefined) setCurrentWeight(String(setup.currentWeight));
    if (setup.goalWeight !== undefined) setGoalWeight(String(setup.goalWeight));
    if (setup.desiredLossRate !== undefined) setLossRate(String(setup.desiredLossRate));
    setMedication(setup.medication ?? "none");
    setInjMedication(setup.medication ?? "mounjaro");
    setMeasurementFields(setup.measurementFields ?? []);
  }, [setup]);

  React.useEffect(() => {
    if (!setup) return;
    if ((!setup.isConfigured || editingSetup) && activeAction !== null) {
      setActiveAction(null);
    }
  }, [setup, editingSetup, activeAction]);

  useKeyboardAction(t("common.save"), () => {
    if (activeAction === "weight") {
      void handleLogWeight();
      return;
    }
    if (activeAction === "injection") {
      void handleLogInjection();
      return;
    }
    if (activeAction === "effects") {
      void handleLogEffects();
      return;
    }
    if (activeAction === "measurements") {
      void handleLogMeasurements();
      return;
    }
  });

  const toggleMeasureField = (field: string) => {
    setMeasurementFields((prev) =>
      prev.includes(field) ? prev.filter((item) => item !== field) : [...prev, field],
    );
  };

  const toggleSelection = (
    value: string,
    setter: React.Dispatch<React.SetStateAction<string[]>>,
  ) => {
    setter((prev) =>
      prev.includes(value) ? prev.filter((item) => item !== value) : [...prev, value],
    );
  };

  const handleSaveSetup = async () => {
    const cw = parseFloat(currentWeight);
    const gw = parseFloat(goalWeight);
    const rate = parseFloat(lossRate);

    if (Number.isNaN(cw) || Number.isNaN(gw) || Number.isNaN(rate)) return;

    setSavingSetup(true);
    try {
      await saveSetup({
        currentWeight: cw,
        goalWeight: gw,
        desiredLossRate: rate,
        medication: medication as
          | "mounjaro"
          | "ozempic"
          | "wegovy"
          | "zepbound"
          | "semaglutide"
          | "tirzepatide"
          | "none",
        measurementFields,
        dayKey: todayKey,
      });
      setEditingSetup(false);
    } finally {
      setSavingSetup(false);
    }
  };

  const handleLogWeight = async () => {
    const weight = parseFloat(weightInput);
    if (Number.isNaN(weight)) return;
    await logWeight({
      dayKey: todayKey,
      weight,
      ...(weightNote.trim() ? { note: weightNote.trim() } : {}),
    });
    setWeightInput("");
    setWeightNote("");
    setActiveAction(null);
  };

  const handleLogInjection = async () => {
    const doseMg = parseFloat(injDose);
    if (Number.isNaN(doseMg)) return;

    await logInjection({
      dayKey: todayKey,
      medication: injMedication as
        | "mounjaro"
        | "ozempic"
        | "wegovy"
        | "zepbound"
        | "semaglutide"
        | "tirzepatide"
        | "none",
      doseMg,
      site: injSite,
      sideEffects: injEffects,
      ...(injNotes.trim() ? { notes: injNotes.trim() } : {}),
    });

    setInjDose("5");
    setInjSite("stomach");
    setInjEffects([]);
    setInjNotes("");
    setActiveAction(null);
  };

  const handleLogEffects = async () => {
    if (effectSelection.length === 0 && !effectNotes.trim()) return;
    await logSideEffects({
      dayKey: todayKey,
      sideEffects: effectSelection,
      ...(effectNotes.trim() ? { notes: effectNotes.trim() } : {}),
    });
    setEffectSelection([]);
    setEffectNotes("");
    setActiveAction(null);
  };

  const handleLogMeasurements = async () => {
    const payload: Record<string, number> = {};
    for (const [key, raw] of Object.entries(measurementValues)) {
      const parsed = parseFloat(raw);
      if (!Number.isNaN(parsed)) payload[key] = parsed;
    }
    if (Object.keys(payload).length === 0) return;

    await logMeasurements({
      dayKey: todayKey,
      data: payload,
      ...(measurementNote.trim() ? { note: measurementNote.trim() } : {}),
    });
    setMeasurementValues({});
    setMeasurementNote("");
    setActiveAction(null);
  };

  if (!setup) {
    return (
      <View style={styles.centerWrap}>
        <Text style={styles.loadingText}>{t("health.loading")}</Text>
      </View>
    );
  }

  const showSetup = !setup.isConfigured || editingSetup;

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <Text style={styles.pageTitle}>{t("health.title")}</Text>

      {showSetup ? (
        <View style={styles.card}>
          <Text style={styles.cardTitle}>{t("health.setup_title")}</Text>
          <Text style={styles.cardSubtitle}>{t("health.setup_subtitle")}</Text>

          <Text style={styles.label}>{t("health.current_weight")} ({t("common.unit_kg")})</Text>
          <TextInput
            style={styles.input}
            value={currentWeight}
            onChangeText={setCurrentWeight}
            keyboardType="decimal-pad"
            placeholder="88"
          />

          <Text style={styles.label}>{t("health.goal_weight")} ({t("common.unit_kg")})</Text>
          <TextInput
            style={styles.input}
            value={goalWeight}
            onChangeText={setGoalWeight}
            keyboardType="decimal-pad"
            placeholder="50"
          />

          <Text style={styles.label}>{t("health.medication")}</Text>
          <View style={styles.chipRow}>
            {medications.map((item) => (
              <Chip
                key={item}
                label={optionLabel("medication", item)}
                selected={medication === item}
                onPress={() => setMedication(item)}
              />
            ))}
          </View>

          <Text style={styles.label}>{t("health.track_measurements")}</Text>
          <View style={styles.chipRow}>
            {availableMeasurements.map((field) => (
              <Chip
                key={field}
                label={optionLabel("measurements", field)}
                selected={measurementFields.includes(field)}
                onPress={() => toggleMeasureField(field)}
              />
            ))}
          </View>

          <Text style={styles.label}>{t("health.weekly_target")} ({t("common.unit_kg")}/{t("common.week")})</Text>
          <TextInput
            style={styles.input}
            value={lossRate}
            onChangeText={setLossRate}
            keyboardType="decimal-pad"
            placeholder="0.5"
          />

          <TouchableOpacity
            style={[styles.primaryBtn, savingSetup && styles.primaryBtnDisabled]}
            onPress={() => void handleSaveSetup()}
            disabled={savingSetup}
          >
            <Text style={styles.primaryBtnText}>{savingSetup ? `${t("common.save")}...` : t("common.save")}</Text>
          </TouchableOpacity>
        </View>
      ) : null}

      {!showSetup && dashboard ? (
        <>
          <View style={styles.heroCard}>
            <View>
              <Text style={styles.heroDay}>{t("common.day_today")}</Text>
              <Text style={styles.heroMetric}>{t("health.weight_value")}: {dashboard.currentWeight?.toFixed(1) ?? t("common.value_not_available")}{t("common.unit_kg")}</Text>
              <Text style={styles.heroMetric}>{t("health.goal_value")}: {dashboard.goalWeight?.toFixed(1) ?? t("common.value_not_available")}{t("common.unit_kg")}</Text>
              <Text style={styles.heroSub}>
                {t("health.next_injection")}: {dashboard.nextInjectionInDays ?? t("common.value_not_available")} {t("health.days")}
              </Text>
              <Text style={styles.heroSub}>{t("health.medication")}: {optionLabel("medication", dashboard.medication)}</Text>
            </View>
            <TouchableOpacity style={styles.ghostBtn} onPress={() => setEditingSetup(true)}>
              <Text style={styles.ghostBtnText}>{t("health.edit_setup")}</Text>
            </TouchableOpacity>
          </View>

          <View style={styles.card}>
            <Text style={styles.cardTitle}>{t("health.progress_title")}</Text>
            <Text style={styles.statText}>
              {t("health.difference_from_goal")}: {dashboard.differenceFromGoal?.toFixed(1) ?? t("common.value_not_available")}{t("common.unit_kg")}
            </Text>
            <Text style={styles.statText}>
              {t("health.progress")}: {dashboard.progressPct !== undefined ? `${dashboard.progressPct.toFixed(1)}%` : t("common.value_not_available")}
            </Text>
            <Text style={styles.statText}>
              {t("health.estimated_goal_date")}: {dashboard.estimatedGoalDayKey ?? t("common.value_not_available")}
            </Text>
          </View>

          <View style={styles.card}>
            <Text style={styles.cardTitle}>{t("health.weight_trend")}</Text>
            <WeightTrendChart
              points={dashboard.weightHistory}
              goalWeight={dashboard.goalWeight}
            />
          </View>

          <View style={styles.card}>
            <Text style={styles.cardTitle}>{t("health.latest_entry")}</Text>
            {dashboard.latestEntries.length === 0 ? (
              <Text style={styles.cardSubtitle}>{t("health.no_entries_today")}</Text>
            ) : (
              dashboard.latestEntries.map((item, idx) => (
                <Text key={`${item.label}-${idx}`} style={styles.listItem}>• {localizeEntryLabel(item.label)}</Text>
              ))
            )}
          </View>

          <View style={styles.card}>
            <Text style={styles.cardTitle}>{t("health.weekly_summary")}</Text>
            <Text style={styles.statText}>{t("health.weight_logs")}: {dashboard.weeklySummary.weightsLogged}</Text>
            <Text style={styles.statText}>{t("health.injections")}: {dashboard.weeklySummary.injectionsLogged}</Text>
            <Text style={styles.statText}>{t("health.side_effects")}: {dashboard.weeklySummary.sideEffectsLogged}</Text>
            <Text style={styles.statText}>{t("health.medication_streak")}: {dashboard.medicationStreakWeeks} {t("health.weeks")}</Text>
          </View>
        </>
      ) : null}

      {!showSetup ? (
        <>
          <View style={styles.card}>
            <Text style={styles.cardTitle}>{t("health.quick_actions")}</Text>
            <View style={styles.quickRow}>
              <TouchableOpacity style={styles.quickBtn} onPress={() => setActiveAction("weight")}>
                <Text style={styles.quickBtnText}>{t("health.log_weight")}</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.quickBtn} onPress={() => setActiveAction("injection")}>
                <Text style={styles.quickBtnText}>{t("health.log_injection")}</Text>
              </TouchableOpacity>
            </View>
            <View style={styles.quickRow}>
              <TouchableOpacity style={styles.quickBtn} onPress={() => setActiveAction("effects")}>
                <Text style={styles.quickBtnText}>{t("health.log_side_effects")}</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.quickBtn} onPress={() => setActiveAction("measurements")}>
                <Text style={styles.quickBtnText}>{t("health.log_measurements")}</Text>
              </TouchableOpacity>
            </View>
          </View>

          {activeAction === "weight" ? (
            <View style={styles.card}>
              <Text style={styles.cardTitle}>{t("health.log_weight")}</Text>
              <TextInput
                style={styles.input}
                value={weightInput}
                onChangeText={setWeightInput}
                keyboardType="decimal-pad"
                placeholder="88"
              />
              <TextInput
                style={styles.input}
                value={weightNote}
                onChangeText={setWeightNote}
                placeholder={t("common.optional_note")}
              />
              <TouchableOpacity style={styles.primaryBtn} onPress={() => void handleLogWeight()}>
                <Text style={styles.primaryBtnText}>{t("common.save")}</Text>
              </TouchableOpacity>
            </View>
          ) : null}

          {activeAction === "injection" ? (
            <View style={styles.card}>
              <Text style={styles.cardTitle}>{t("health.log_injection")}</Text>
              <Text style={styles.label}>{t("health.medication")}</Text>
              <View style={styles.chipRow}>
                {medications.map((item) => (
                  <Chip
                    key={item}
                    label={optionLabel("medication", item)}
                    selected={injMedication === item}
                    onPress={() => setInjMedication(item)}
                  />
                ))}
              </View>

              <Text style={styles.label}>{t("health.dose")} ({t("common.unit_mg")})</Text>
              <TextInput
                style={styles.input}
                value={injDose}
                onChangeText={setInjDose}
                keyboardType="decimal-pad"
              />

              <Text style={styles.label}>{t("health.injection_site")}</Text>
              <View style={styles.chipRow}>
                {["stomach", "arm", "thigh", "other"].map((site) => (
                  <Chip
                    key={site}
                    label={optionLabel("injection_sites", site)}
                    selected={injSite === site}
                    onPress={() => setInjSite(site)}
                  />
                ))}
              </View>

              <Text style={styles.label}>{t("health.side_effects")}</Text>
              <View style={styles.chipRow}>
                {sideEffects.map((effect) => (
                  <Chip
                    key={effect}
                    label={optionLabel("effects", effect)}
                    selected={injEffects.includes(effect)}
                    onPress={() => toggleSelection(effect, setInjEffects)}
                  />
                ))}
              </View>

              <TextInput
                style={styles.input}
                value={injNotes}
                onChangeText={setInjNotes}
                placeholder={t("common.notes")}
              />

              <TouchableOpacity style={styles.primaryBtn} onPress={() => void handleLogInjection()}>
                <Text style={styles.primaryBtnText}>{t("common.save")}</Text>
              </TouchableOpacity>
            </View>
          ) : null}

          {activeAction === "effects" ? (
            <View style={styles.card}>
              <Text style={styles.cardTitle}>{t("health.log_side_effects")}</Text>
              <View style={styles.chipRow}>
                {sideEffects.map((effect) => (
                  <Chip
                    key={effect}
                    label={optionLabel("effects", effect)}
                    selected={effectSelection.includes(effect)}
                    onPress={() => toggleSelection(effect, setEffectSelection)}
                  />
                ))}
              </View>
              <TextInput
                style={styles.input}
                value={effectNotes}
                onChangeText={setEffectNotes}
                placeholder={t("common.notes")}
              />
              <TouchableOpacity style={styles.primaryBtn} onPress={() => void handleLogEffects()}>
                <Text style={styles.primaryBtnText}>{t("common.save")}</Text>
              </TouchableOpacity>
            </View>
          ) : null}

          {activeAction === "measurements" ? (
            <View style={styles.card}>
              <Text style={styles.cardTitle}>{t("health.log_measurements")}</Text>
              {selectedMeasurementFields.length === 0 ? (
                <Text style={styles.cardSubtitle}>{t("health.activate_measurements_first")}</Text>
              ) : (
                selectedMeasurementFields.map((field) => (
                  <View key={field} style={styles.measureRow}>
                    <Text style={styles.measureLabel}>{optionLabel("measurements", field)}</Text>
                    <TextInput
                      style={styles.measureInput}
                      value={measurementValues[field] ?? ""}
                      onChangeText={(value) =>
                        setMeasurementValues((prev) => ({ ...prev, [field]: value }))
                      }
                      keyboardType="decimal-pad"
                      placeholder="--"
                    />
                  </View>
                ))
              )}

              <TextInput
                style={styles.input}
                value={measurementNote}
                onChangeText={setMeasurementNote}
                placeholder={t("common.notes")}
              />

              <TouchableOpacity style={styles.primaryBtn} onPress={() => void handleLogMeasurements()}>
                <Text style={styles.primaryBtnText}>{t("common.save")}</Text>
              </TouchableOpacity>
            </View>
          ) : null}
        </>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#f4f7f5",
  },
  content: {
    padding: 14,
    paddingBottom: 110,
    gap: 12,
  },
  centerWrap: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  loadingText: {
    color: "#3f4f46",
    fontWeight: "600",
  },
  pageTitle: {
    fontSize: 28,
    fontWeight: "800",
    color: "#1f3a2f",
    marginBottom: 4,
  },
  heroCard: {
    backgroundColor: "#154734",
    borderRadius: 16,
    padding: 14,
    flexDirection: "row",
    justifyContent: "space-between",
    gap: 12,
  },
  heroDay: {
    color: "#cdeed9",
    fontSize: 13,
    marginBottom: 6,
  },
  heroMetric: {
    color: "#f3fff8",
    fontSize: 18,
    fontWeight: "700",
  },
  heroSub: {
    color: "#dbf7e7",
    marginTop: 4,
    fontSize: 13,
  },
  card: {
    backgroundColor: "#ffffff",
    borderRadius: 14,
    padding: 12,
    borderWidth: 1,
    borderColor: "#e2e8e4",
  },
  cardTitle: {
    fontSize: 16,
    fontWeight: "700",
    color: "#20352c",
  },
  cardSubtitle: {
    marginTop: 4,
    marginBottom: 10,
    color: "#648171",
    fontSize: 13,
  },
  label: {
    marginTop: 10,
    marginBottom: 4,
    color: "#2d453a",
    fontWeight: "600",
    fontSize: 13,
  },
  input: {
    borderWidth: 1,
    borderColor: "#d2ddd7",
    backgroundColor: "#fbfdfb",
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    color: "#1f3128",
    fontSize: 14,
  },
  primaryBtn: {
    marginTop: 12,
    backgroundColor: "#1f6d4a",
    borderRadius: 10,
    alignItems: "center",
    paddingVertical: 12,
  },
  primaryBtnDisabled: {
    opacity: 0.7,
  },
  primaryBtnText: {
    color: "#fff",
    fontWeight: "700",
    fontSize: 14,
  },
  ghostBtn: {
    alignSelf: "flex-start",
    backgroundColor: "#2c5b47",
    borderRadius: 9,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  ghostBtnText: {
    color: "#d9efe5",
    fontWeight: "600",
  },
  chipRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  chip: {
    borderWidth: 1,
    borderColor: "#c9d7cf",
    backgroundColor: "#f8fbf9",
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  chipSelected: {
    backgroundColor: "#1f6d4a",
    borderColor: "#1f6d4a",
  },
  chipText: {
    color: "#365447",
    fontSize: 12,
    fontWeight: "600",
  },
  chipTextSelected: {
    color: "#ebfff4",
  },
  quickRow: {
    flexDirection: "row",
    gap: 8,
    marginTop: 8,
  },
  quickBtn: {
    flex: 1,
    backgroundColor: "#edf4f0",
    borderRadius: 10,
    alignItems: "center",
    paddingVertical: 10,
  },
  quickBtnText: {
    color: "#274437",
    fontWeight: "700",
    fontSize: 13,
  },
  statText: {
    marginTop: 5,
    color: "#355244",
  },
  listItem: {
    marginTop: 6,
    color: "#304a3f",
  },
  chartWrap: {
    marginTop: 8,
  },
  chartBars: {
    flexDirection: "row",
    alignItems: "flex-end",
    height: 130,
    backgroundColor: "#f3f8f5",
    borderRadius: 12,
    paddingHorizontal: 8,
    paddingBottom: 8,
    gap: 4,
  },
  barSlot: {
    flex: 1,
    justifyContent: "flex-end",
  },
  bar: {
    borderRadius: 8,
    backgroundColor: "#2e8a5d",
    width: "100%",
  },
  chartLegend: {
    marginTop: 8,
    flexDirection: "row",
    justifyContent: "space-between",
    gap: 8,
    flexWrap: "wrap",
  },
  chartLegendText: {
    color: "#4d6a5b",
    fontSize: 12,
  },
  emptyChart: {
    marginTop: 10,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "#d9e5dd",
    padding: 16,
    backgroundColor: "#f7fbf9",
  },
  emptyChartText: {
    color: "#577565",
  },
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
});
