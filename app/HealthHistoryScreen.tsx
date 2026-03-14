import { useMutation, useQuery } from "convex/react";
import React from "react";
import { Alert, ScrollView, StyleSheet, Text, View } from "react-native";
import { api } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { t } from "../src/i18n";
import {
    EntryEditModal,
    HealthHistoryTabs,
    HistoryList,
    InjectionCycleCard,
    InjectionDayEditor,
} from "./components/health";
import { healthSharedStyles as shared } from "./components/health/common/styles";
import { toDayKey } from "./utils/dateUtils";

type HistoryTab =
  | "weights"
  | "measurements"
  | "constants"
  | "injections";

const DEFAULT_SIDE_EFFECTS = [
  "nausea",
  "fatigue",
  "headache",
  "constipation",
  "diarrhea",
  "bloating",
  "none",
] as const;

const DEFAULT_MEDICATIONS = [
  "mounjaro",
  "ozempic",
  "wegovy",
  "zepbound",
  "semaglutide",
  "tirzepatide",
  "none",
] as const;

const INJECTION_SITES = ["stomach", "arm", "thigh", "other"] as const;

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

function formatDate(dayKey: string): string {
  const d = new Date(`${dayKey}T12:00:00`);
  if (Number.isNaN(d.getTime())) return dayKey;
  return d.toLocaleDateString(undefined, {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

function formatDateTime(timestamp: number): string {
  const value = new Date(timestamp);
  if (Number.isNaN(value.getTime())) return "";
  return value.toLocaleString(undefined, {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function healthMeasurementTypeLabel(type: "blood_pressure" | "glucose"): string {
  return type === "blood_pressure"
    ? t("health.measurement_type_blood_pressure")
    : t("health.measurement_type_glucose");
}

function formatHealthMeasurementValue(entry: {
  type: "blood_pressure" | "glucose";
  values: Record<string, number | undefined>;
  unit: string;
}): string {
  if (entry.type === "blood_pressure") {
    const systolic = entry.values.systolic;
    const diastolic = entry.values.diastolic;
    return `${systolic ?? "--"}/${diastolic ?? "--"} ${entry.unit}`;
  }

  return `${entry.values.glucose ?? "--"} ${entry.unit}`;
}

export default function HealthHistoryScreen() {
  const todayKey = toDayKey(new Date());
  const setup = useQuery(api.health.getSetupState, {});
  const refData = useQuery(api.health.getReferenceData, {});

  const weightHistory = useQuery(
    api.health.listWeightHistory,
    setup?.isConfigured ? { limit: 140 } : "skip",
  );
  const measurementHistory = useQuery(
    api.health.listMeasurementHistory,
    setup?.isConfigured ? { limit: 140 } : "skip",
  );
  const healthMeasurementHistory = useQuery(
    api.health.listHealthMeasurements,
    setup?.isConfigured ? { limit: 140 } : "skip",
  );
  const injectionCycles = useQuery(
    api.health.listInjectionCycles,
    setup?.isConfigured ? { dayKey: todayKey, limit: 24 } : "skip",
  );

  const [activeTab, setActiveTab] = React.useState<HistoryTab>("weights");

  const [editingWeight, setEditingWeight] = React.useState<null | {
    id: Id<"trackerEvents">;
    dayKey: string;
    weight: string;
    note: string;
  }>(null);

  const [editingMeasurements, setEditingMeasurements] = React.useState<null | {
    id: Id<"trackerEvents">;
    dayKey: string;
    values: Record<string, string>;
    note: string;
    fields: string[];
  }>(null);

  const [editingHealthMeasurement, setEditingHealthMeasurement] = React.useState<null | {
    id: Id<"trackerEvents">;
    type: "blood_pressure" | "glucose";
    occurredAt: number;
    values: Record<string, string>;
    note: string;
  }>(null);

  const [editingInjection, setEditingInjection] = React.useState<null | {
    id: Id<"trackerEvents">;
    dayKey: string;
    medication: string;
    doseMg: string;
    site: string;
  }>(null);

  const [editingCycle, setEditingCycle] = React.useState<{
    injectionEventId: Id<"trackerEvents">;
    cycleDay: number;
  } | null>(null);

  const selectedCycle = useQuery(
    api.health.getInjectionCycle,
    editingCycle ? { injectionEventId: editingCycle.injectionEventId } : "skip",
  );

  const updateWeightEntry = useMutation(api.health.updateWeightEntry);
  const updateMeasurementEntry = useMutation(api.health.updateMeasurementEntry);
  const updateHealthMeasurement = useMutation(api.health.updateHealthMeasurement);
  const updateInjectionEntry = useMutation(api.health.updateInjectionEntry);
  const updateSideEffectsEntry = useMutation(api.health.updateSideEffectsEntry);
  const updateEntryDayKey = useMutation(api.health.updateEntryDayKey);
  const deleteHistoryEntry = useMutation(api.health.deleteHistoryEntry);
  const deleteHealthMeasurement = useMutation(api.health.deleteHealthMeasurement);
  const logInjectionDayEffects = useMutation(api.health.logInjectionDayEffects);
  const deleteInjectionDayEffects = useMutation(api.health.deleteInjectionDayEffects);
  const migrateLegacySideEffects = useMutation(api.health.migrateLegacySideEffectsToCycleChildren);
  const migrateLegacyHealthMeasurements = useMutation(api.health.migrateLegacyHealthMeasurements);
  const hasRunCleanupRef = React.useRef(false);
  const hasRunMeasurementMigrationRef = React.useRef(false);

  const sideEffectOptions = (refData?.sideEffects ?? DEFAULT_SIDE_EFFECTS) as readonly string[];
  const medicationOptions = (refData?.medications ?? DEFAULT_MEDICATIONS) as readonly string[];
  const measurementOptions = (refData?.measurementFields ?? DEFAULT_MEASUREMENT_FIELDS) as readonly string[];

  const tabLabels = {
    weights: t("health.history_tab_weights"),
    measurements: t("health.history_tab_measurements"),
    constants: t("health.history_tab_constants"),
    injections: t("health.history_tab_injections"),
  } as const;

  React.useEffect(() => {
    if (!setup?.isConfigured || hasRunCleanupRef.current) return;
    hasRunCleanupRef.current = true;
    void migrateLegacySideEffects({ limit: 600 });
  }, [migrateLegacySideEffects, setup?.isConfigured]);

  React.useEffect(() => {
    if (!setup?.isConfigured || hasRunMeasurementMigrationRef.current) return;
    hasRunMeasurementMigrationRef.current = true;
    void migrateLegacyHealthMeasurements({ limit: 600 });
  }, [migrateLegacyHealthMeasurements, setup?.isConfigured]);

  const selectedCycleDay = React.useMemo(() => {
    if (!editingCycle || !selectedCycle) return null;
    return selectedCycle.days.find((day) => day.cycleDay === editingCycle.cycleDay) ?? null;
  }, [editingCycle, selectedCycle]);

  const onConfirmDelete = React.useCallback((onConfirm: () => void) => {
    Alert.alert(
      t("health.history_delete_title"),
      t("health.history_delete_confirm"),
      [
        { text: t("common.cancel"), style: "cancel" },
        {
          text: t("common.delete"),
          style: "destructive",
          onPress: onConfirm,
        },
      ],
    );
  }, []);

  const openWeightEditor = (id: string) => {
    const item = (weightHistory ?? []).find((entry) => String(entry.eventId) === id);
    if (!item) return;
    setEditingWeight({
      id: item.eventId,
      dayKey: item.dayKey,
      weight: String(item.weight),
      note: item.note ?? "",
    });
  };

  const openMeasurementsEditor = (id: string) => {
    const item = (measurementHistory ?? []).find((entry) => String(entry.eventId) === id);
    if (!item) return;

    const values = Object.fromEntries(
      Object.entries(item.values).map(([key, value]) => [key, String(value)]),
    );
    const fields = Array.from(
      new Set([...(setup?.measurementFields ?? []), ...Object.keys(item.values)]),
    );

    setEditingMeasurements({
      id: item.eventId,
      dayKey: item.dayKey,
      values,
      note: item.note ?? "",
      fields,
    });
  };

  const openHealthMeasurementEditor = (id: string) => {
    const item = (healthMeasurementHistory ?? []).find((entry) => String(entry.eventId) === id);
    if (!item) return;
    const values = Object.fromEntries(
      Object.entries(item.values).map(([key, value]) => [key, String(value ?? "")]),
    );
    setEditingHealthMeasurement({
      id: item.eventId,
      type: item.type,
      occurredAt: item.occurredAt,
      values,
      note: item.note ?? "",
    });
  };

  if (!setup) {
    return (
      <View style={styles.centerWrap}>
        <Text style={styles.loadingText}>{t("health.loading")}</Text>
      </View>
    );
  }

  if (!setup.isConfigured) {
    return (
      <View style={styles.centerWrap}>
        <Text style={styles.loadingText}>{t("health.history_requires_setup")}</Text>
      </View>
    );
  }

  const weightRows = (weightHistory ?? []).map((entry) => ({
    id: String(entry.eventId),
    title: formatDate(entry.dayKey),
    subtitle: entry.note,
    valueText: `${entry.weight} ${t("common.unit_kg")}`,
  }));

  const measurementRows = (measurementHistory ?? []).map((entry) => {
    const valueText = Object.entries(entry.values)
      .map(([field, value]) => `${optionLabel("measurements", field)}: ${value}`)
      .join(" · ");

    return {
      id: String(entry.eventId),
      title: formatDate(entry.dayKey),
      subtitle: entry.note,
      valueText,
    };
  });

  const healthMeasurementRows = (healthMeasurementHistory ?? []).map((entry) => ({
    id: String(entry.eventId),
    title: healthMeasurementTypeLabel(entry.type),
    subtitle: [formatDateTime(entry.occurredAt), entry.note].filter(Boolean).join(" · "),
    valueText: formatHealthMeasurementValue(entry),
  }));

  const renderTabContent = () => {
    if (activeTab === "weights") {
      return (
        <HistoryList
          items={weightRows}
          emptyText={t("health.history_empty_weights")}
          onPressItem={openWeightEditor}
          onPressEdit={openWeightEditor}
          onPressDelete={(id) =>
            onConfirmDelete(() => {
              const item = (weightHistory ?? []).find((entry) => String(entry.eventId) === id);
              if (!item) return;
              void deleteHistoryEntry({ eventId: item.eventId });
            })
          }
          editLabel={t("common.edit")}
          deleteLabel={t("common.delete")}
        />
      );
    }

    if (activeTab === "measurements") {
      return (
        <HistoryList
          items={measurementRows}
          emptyText={t("health.history_empty_measurements")}
          onPressItem={openMeasurementsEditor}
          onPressEdit={openMeasurementsEditor}
          onPressDelete={(id) =>
            onConfirmDelete(() => {
              const item = (measurementHistory ?? []).find((entry) => String(entry.eventId) === id);
              if (!item) return;
              void deleteHistoryEntry({ eventId: item.eventId });
            })
          }
          editLabel={t("common.edit")}
          deleteLabel={t("common.delete")}
        />
      );
    }

    if (activeTab === "constants") {
      return (
        <HistoryList
          items={healthMeasurementRows}
          emptyText={t("health.history_empty_constants")}
          onPressItem={openHealthMeasurementEditor}
          onPressEdit={openHealthMeasurementEditor}
          onPressDelete={(id) =>
            onConfirmDelete(() => {
              const item = (healthMeasurementHistory ?? []).find((entry) => String(entry.eventId) === id);
              if (!item) return;
              void deleteHealthMeasurement({ eventId: item.eventId });
            })
          }
          editLabel={t("common.edit")}
          deleteLabel={t("common.delete")}
        />
      );
    }

    return (
      <View style={styles.cycleList}>
        {(injectionCycles ?? []).length === 0 ? (
          <Text style={styles.emptyText}>{t("health.history_empty_injections")}</Text>
        ) : (
          (injectionCycles ?? []).map((cycle) => (
            <InjectionCycleCard
              key={String(cycle.injection._id)}
              cycle={{
                ...cycle,
                injection: {
                  ...cycle.injection,
                  _id: String(cycle.injection._id),
                },
              }}
              optionLabel={optionLabel}
              onPressDay={(injectionEventId, cycleDay) =>
                setEditingCycle({
                  injectionEventId: injectionEventId as Id<"trackerEvents">,
                  cycleDay,
                })
              }
              onPressDeleteCycle={(injectionEventId) =>
                onConfirmDelete(() => {
                  void deleteHistoryEntry({
                    eventId: injectionEventId as Id<"trackerEvents">,
                  });
                })
              }
              onPressEditCycle={(injectionEventId) => {
                const selected = (injectionCycles ?? []).find(
                  (item) => String(item.injection._id) === injectionEventId,
                );
                if (!selected) return;
                setEditingInjection({
                  id: selected.injection._id,
                  dayKey: selected.injection.dayKey,
                  medication: selected.injection.medication,
                  doseMg: String(selected.injection.doseMg),
                  site: selected.injection.site,
                });
              }}
            />
          ))
        )}
      </View>
    );
  };

  return (
    <>
      <ScrollView style={styles.container} contentContainerStyle={styles.content}>
        <View style={shared.card}>
          <Text style={shared.cardTitle}>{t("health.history_title")}</Text>
          <Text style={shared.cardSubtitle}>{t("health.history_subtitle")}</Text>
          <HealthHistoryTabs
            activeTab={activeTab}
            onSelectTab={setActiveTab}
            labels={tabLabels}
          />
          <View style={styles.bodyWrap}>{renderTabContent()}</View>
        </View>
      </ScrollView>

      <EntryEditModal
        visible={editingWeight !== null}
        mode="weight"
        title={t("health.history_edit_weight")}
        initialDayKey={editingWeight?.dayKey}
        initialWeight={editingWeight?.weight}
        initialNote={editingWeight?.note}
        onClose={() => setEditingWeight(null)}
        optionLabel={(domain, value) => optionLabel(domain, value)}
        onSaveWeight={(payload) => {
          if (!editingWeight) return;
          void (async () => {
            if (payload.dayKey !== editingWeight.dayKey) {
              await updateEntryDayKey({
                eventId: editingWeight.id,
                dayKey: payload.dayKey,
              });
            }
            await updateWeightEntry({
              eventId: editingWeight.id,
              weight: payload.weight,
              ...(payload.note ? { note: payload.note } : {}),
            });
          })();
          setEditingWeight(null);
        }}
      />

      <EntryEditModal
        visible={editingMeasurements !== null}
        mode="measurements"
        title={t("health.history_edit_measurements")}
        initialDayKey={editingMeasurements?.dayKey}
        initialMeasurementValues={editingMeasurements?.values}
        measurementFields={editingMeasurements?.fields ?? [...measurementOptions]}
        initialNote={editingMeasurements?.note}
        onClose={() => setEditingMeasurements(null)}
        optionLabel={(domain, value) => optionLabel(domain, value)}
        onSaveMeasurements={(payload) => {
          if (!editingMeasurements) return;
          void (async () => {
            if (payload.dayKey !== editingMeasurements.dayKey) {
              await updateEntryDayKey({
                eventId: editingMeasurements.id,
                dayKey: payload.dayKey,
              });
            }
            await updateMeasurementEntry({
              eventId: editingMeasurements.id,
              data: payload.values,
              ...(payload.note ? { note: payload.note } : {}),
            });
          })();
          setEditingMeasurements(null);
        }}
      />

      <EntryEditModal
        visible={editingHealthMeasurement !== null}
        mode="health_measurement"
        title={t("health.history_edit_constant")}
        healthMeasurementType={editingHealthMeasurement?.type}
        initialOccurredAt={editingHealthMeasurement?.occurredAt}
        initialHealthMeasurementValues={editingHealthMeasurement?.values}
        initialNote={editingHealthMeasurement?.note}
        onClose={() => setEditingHealthMeasurement(null)}
        optionLabel={(domain, value) => optionLabel(domain, value)}
        onSaveHealthMeasurement={(payload) => {
          if (!editingHealthMeasurement) return;
          void updateHealthMeasurement({
            eventId: editingHealthMeasurement.id,
            type: payload.type,
            occurredAt: payload.occurredAt,
            values: payload.values,
            ...(payload.note ? { note: payload.note } : {}),
          });
          setEditingHealthMeasurement(null);
        }}
      />

      <EntryEditModal
        visible={editingInjection !== null}
        mode="injection"
        title={t("health.history_edit_injection")}
        initialDayKey={editingInjection?.dayKey}
        initialMedication={editingInjection?.medication}
        initialDoseMg={editingInjection?.doseMg}
        initialInjectionSite={editingInjection?.site}
        availableMedications={medicationOptions}
        availableInjectionSites={[...INJECTION_SITES]}
        showMedicationField={false}
        showInjectionSideEffects={false}
        showNoteField={false}
        onClose={() => setEditingInjection(null)}
        optionLabel={(domain, value) => optionLabel(domain, value)}
        onSaveInjection={(payload) => {
          if (!editingInjection) return;
          void (async () => {
            if (payload.dayKey !== editingInjection.dayKey) {
              await updateEntryDayKey({
                eventId: editingInjection.id,
                dayKey: payload.dayKey,
              });
            }

            await updateInjectionEntry({
              eventId: editingInjection.id,
              medication: payload.medication as
                | "mounjaro"
                | "ozempic"
                | "wegovy"
                | "zepbound"
                | "semaglutide"
                | "tirzepatide"
                | "none",
              doseMg: payload.doseMg,
              site: payload.site,
            });
          })();
          setEditingInjection(null);
        }}
      />

      <InjectionDayEditor
        visible={editingCycle !== null}
        cycleDay={editingCycle?.cycleDay ?? 1}
        sideEffects={sideEffectOptions}
        initialDayKey={selectedCycleDay?.dayKey ?? ""}
        initialEffects={selectedCycleDay?.effects ?? []}
        initialNotes={selectedCycleDay?.notes ?? ""}
        hasExistingEntry={Boolean(selectedCycleDay?.eventId)}
        onClose={() => setEditingCycle(null)}
        onSave={(payload) => {
          if (!editingCycle || !selectedCycleDay) return;

          const existingEventId = selectedCycleDay.eventId;

          if (existingEventId) {
            void (async () => {
              if (payload.dayKey !== selectedCycleDay.dayKey) {
                await updateEntryDayKey({
                  eventId: existingEventId,
                  dayKey: payload.dayKey,
                });
              }
              await updateSideEffectsEntry({
                eventId: existingEventId,
                sideEffects: payload.sideEffects,
                ...(payload.notes ? { notes: payload.notes } : {}),
              });
            })();
          } else {
            void logInjectionDayEffects({
              injectionEventId: editingCycle.injectionEventId,
              dayKey: selectedCycleDay.dayKey,
              cycleDay: editingCycle.cycleDay,
              sideEffects: payload.sideEffects,
              ...(payload.notes ? { notes: payload.notes } : {}),
            });
          }
          setEditingCycle(null);
        }}
        onDelete={() => {
          if (!editingCycle) return;
          onConfirmDelete(() => {
            void deleteInjectionDayEffects({
              injectionEventId: editingCycle.injectionEventId,
              cycleDay: editingCycle.cycleDay,
            });
            setEditingCycle(null);
          });
        }}
        optionLabel={(domain, value) => optionLabel(domain, value)}
      />
    </>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#eef1ef",
  },
  content: {
    paddingHorizontal: 14,
    paddingTop: 10,
    paddingBottom: 120,
    gap: 12,
  },
  bodyWrap: {
    marginTop: 12,
  },
  cycleList: {
    gap: 10,
  },
  emptyText: {
    color: "#527166",
    fontWeight: "600",
    paddingVertical: 16,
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
});
