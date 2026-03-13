import { useMutation, useQuery } from "convex/react";
import React, { useMemo, useState } from "react";
import {
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { api } from "../convex/_generated/api";
import { t } from "../src/i18n";
import {
  HealthDashboardSection,
  HealthEffectsActionCard,
  HealthInjectionActionCard,
  HealthMeasurementsActionCard,
  HealthQuickActionsCard,
  HealthSetupCard,
  HealthWeightActionCard,
} from "./components/health";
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
        <HealthSetupCard
          currentWeight={currentWeight}
          onChangeCurrentWeight={setCurrentWeight}
          goalWeight={goalWeight}
          onChangeGoalWeight={setGoalWeight}
          medication={medication}
          onSelectMedication={setMedication}
          medications={medications}
          measurementFields={measurementFields}
          onToggleMeasurementField={toggleMeasureField}
          availableMeasurements={availableMeasurements}
          lossRate={lossRate}
          onChangeLossRate={setLossRate}
          savingSetup={savingSetup}
          onSave={() => void handleSaveSetup()}
          optionLabel={optionLabel}
        />
      ) : null}

      {!showSetup && dashboard ? (
        <HealthDashboardSection
          dashboard={dashboard}
          onPressEditSetup={() => setEditingSetup(true)}
          optionLabel={(domain, value) => optionLabel(domain, value)}
          localizeEntryLabel={localizeEntryLabel}
        />
      ) : null}

      {!showSetup ? (
        <>
          <HealthQuickActionsCard onSelectAction={setActiveAction} />

          {activeAction === "weight" ? (
            <HealthWeightActionCard
              weightInput={weightInput}
              onChangeWeightInput={setWeightInput}
              weightNote={weightNote}
              onChangeWeightNote={setWeightNote}
              onSave={() => void handleLogWeight()}
            />
          ) : null}

          {activeAction === "injection" ? (
            <HealthInjectionActionCard
              medications={medications}
              sideEffects={sideEffects}
              injMedication={injMedication}
              onSelectMedication={setInjMedication}
              injDose={injDose}
              onChangeDose={setInjDose}
              injSite={injSite}
              onSelectSite={setInjSite}
              injEffects={injEffects}
              onToggleEffect={(effect) => toggleSelection(effect, setInjEffects)}
              injNotes={injNotes}
              onChangeNotes={setInjNotes}
              onSave={() => void handleLogInjection()}
              optionLabel={(domain, value) => optionLabel(domain, value)}
            />
          ) : null}

          {activeAction === "effects" ? (
            <HealthEffectsActionCard
              sideEffects={sideEffects}
              effectSelection={effectSelection}
              onToggleEffect={(effect) => toggleSelection(effect, setEffectSelection)}
              effectNotes={effectNotes}
              onChangeEffectNotes={setEffectNotes}
              onSave={() => void handleLogEffects()}
              optionLabel={(domain, value) => optionLabel(domain, value)}
            />
          ) : null}

          {activeAction === "measurements" ? (
            <HealthMeasurementsActionCard
              selectedMeasurementFields={selectedMeasurementFields}
              measurementValues={measurementValues}
              onChangeMeasurementValue={(field, value) =>
                setMeasurementValues((prev) => ({ ...prev, [field]: value }))
              }
              measurementNote={measurementNote}
              onChangeMeasurementNote={setMeasurementNote}
              onSave={() => void handleLogMeasurements()}
              optionLabel={(domain, value) => optionLabel(domain, value)}
            />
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
});
