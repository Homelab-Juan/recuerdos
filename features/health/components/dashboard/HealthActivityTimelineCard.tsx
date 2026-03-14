import { healthSharedStyles as shared } from '@/features/health/styles/health.styles';
import { t } from '@/src/i18n';
import React from "react";
import { StyleSheet, Text, View } from "react-native";

type HealthActivityItem = {
  eventId: unknown;
  dayKey: string;
  occurredAt: number;
  trackerType: string;
  entryType: string;
  subType?: string;
  data: Record<string, unknown>;
};

type HealthActivityTimelineCardProps = {
  items: HealthActivityItem[];
  optionLabel: (domain: "medication" | "effects" | "measurements" | "injection_sites", value: string) => string;
};

function formatDateTime(ts: number): string {
  const date = new Date(ts);
  if (Number.isNaN(date.getTime())) return "";
  const datePart = date.toLocaleDateString(undefined, {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
  const timePart = date.toLocaleTimeString(undefined, {
    hour: "2-digit",
    minute: "2-digit",
  });
  return `${datePart} ${timePart}`;
}

function asNumber(value: unknown): number | null {
  return typeof value === "number" && !Number.isNaN(value) ? value : null;
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string");
}

function readHealthMeasurement(item: HealthActivityItem): {
  type: "blood_pressure" | "glucose";
  values: Record<string, number>;
  unit: string;
} | null {
  if (item.entryType !== "health") return null;

  if (item.subType === "measurement") {
    const payload = (item.data.payload ?? {}) as Record<string, unknown>;
    const values = (payload.values ?? {}) as Record<string, unknown>;
    if (payload.type === "blood_pressure") {
      const systolic = asNumber(values.systolic);
      const diastolic = asNumber(values.diastolic);
      if (systolic === null || diastolic === null) return null;
      return {
        type: "blood_pressure",
        values: { systolic, diastolic },
        unit: typeof payload.unit === "string" ? payload.unit : t("common.unit_mmhg"),
      };
    }

    if (payload.type === "glucose") {
      const glucose = asNumber(values.glucose);
      if (glucose === null) return null;
      return {
        type: "glucose",
        values: { glucose },
        unit: typeof payload.unit === "string" ? payload.unit : t("common.unit_mgdl"),
      };
    }
  }

  if (item.subType === "blood_pressure") {
    const payload = (item.data.payload ?? {}) as Record<string, unknown>;
    const systolic = asNumber(payload.systolic);
    const diastolic = asNumber(payload.diastolic);
    if (systolic === null || diastolic === null) return null;
    return {
      type: "blood_pressure",
      values: { systolic, diastolic },
      unit: typeof payload.unit === "string" ? payload.unit : t("common.unit_mmhg"),
    };
  }

  if (item.subType === "blood_glucose") {
    const payload = (item.data.payload ?? {}) as Record<string, unknown>;
    const glucose = asNumber(payload.glucose);
    if (glucose === null) return null;
    return {
      type: "glucose",
      values: { glucose },
      unit: typeof payload.unit === "string" ? payload.unit : t("common.unit_mgdl"),
    };
  }

  return null;
}

function formatSummary(
  item: HealthActivityItem,
  optionLabel: (domain: "medication" | "effects" | "measurements" | "injection_sites", value: string) => string,
): string {
  const data = item.data;
  const healthMeasurement = readHealthMeasurement(item);

  if (item.entryType === "weight") {
    const weight = asNumber(data.weight);
    if (weight === null) return t("health.activity_summary_generic");
    return `${weight.toFixed(1)} ${t("common.unit_kg")}`;
  }

  if (item.entryType === "health" && item.subType === "injection") {
    const payload = (item.data.payload ?? {}) as Record<string, unknown>;
    const medication =
      typeof payload.medication === "string"
        ? optionLabel("medication", payload.medication)
        : t("common.none");
    const doseMg = asNumber(payload.doseMg);
    const site =
      typeof payload.site === "string"
        ? optionLabel("injection_sites", payload.site)
        : null;

    const parts = [
      medication,
      doseMg !== null ? `${doseMg} ${t("common.unit_mg")}` : null,
      site,
    ].filter((part): part is string => Boolean(part));

    return parts.join(" · ");
  }

  if (item.entryType === "health" && item.subType === "injection_day_effects") {
    const payload = (item.data.payload ?? {}) as Record<string, unknown>;
    const sideEffects = Array.isArray(payload.sideEffects)
      ? payload.sideEffects
      : [];
    const effects = sideEffects
      .map((entry) => {
        const itemData = entry as Record<string, unknown>;
        return typeof itemData.effect === "string" ? itemData.effect : null;
      })
      .filter((effect): effect is string => Boolean(effect))
      .filter((effect) => effect !== "none");

    if (effects.length === 0) return t("health.activity_summary_no_effects");
    return effects.map((effect) => optionLabel("effects", effect)).join(", ");
  }

  if (healthMeasurement?.type === "blood_pressure") {
    return `${t("health.measurement_type_blood_pressure")} · ${healthMeasurement.values.systolic}/${healthMeasurement.values.diastolic} ${healthMeasurement.unit}`;
  }

  if (healthMeasurement?.type === "glucose") {
    return `${t("health.measurement_type_glucose")} · ${healthMeasurement.values.glucose} ${healthMeasurement.unit}`;
  }

  if (item.entryType === "injection") {
    const medication = typeof data.medication === "string" ? optionLabel("medication", data.medication) : t("common.none");
    const doseMg = asNumber(data.doseMg);
    const site = typeof data.site === "string" ? optionLabel("injection_sites", data.site) : null;

    const parts = [
      medication,
      doseMg !== null ? `${doseMg} ${t("common.unit_mg")}` : null,
      site,
    ].filter((part): part is string => Boolean(part));

    return parts.join(" · ");
  }

  if (item.entryType === "side_effects") {
    const effects = asStringArray(data.sideEffects).filter((effect) => effect !== "none");
    if (effects.length === 0) return t("health.activity_summary_no_effects");
    return effects.map((effect) => optionLabel("effects", effect)).join(", ");
  }

  if (item.entryType === "measurements") {
    const measurementKeys = Object.keys(data).filter((key) => key !== "entryType" && key !== "note");

    const entries = measurementKeys
      .map((key) => {
        const value = asNumber(data[key]);
        if (value === null) return null;
        return `${optionLabel("measurements", key)}: ${value}`;
      })
      .filter((entry): entry is string => Boolean(entry));

    if (entries.length === 0) return t("health.activity_summary_generic");

    if (entries.length <= 2) return entries.join(" · ");
    return `${entries.slice(0, 2).join(" · ")} +${entries.length - 2}`;
  }

  return t("health.activity_summary_generic");
}

function formatTitle(item: HealthActivityItem): string {
  if (readHealthMeasurement(item)) return t("health.constants_title");
  if (item.entryType === "health" && item.subType === "injection") return t("health.log_injection");
  if (item.entryType === "health" && item.subType === "injection_day_effects") return t("health.log_side_effects");
  if (item.entryType === "weight") return t("health.log_weight");
  if (item.entryType === "injection") return t("health.log_injection");
  if (item.entryType === "side_effects") return t("health.log_side_effects");
  if (item.entryType === "measurements") return t("health.log_measurements");
  return t("health.activity_entry_generic");
}

export function HealthActivityTimelineCard({ items, optionLabel }: HealthActivityTimelineCardProps) {
  return (
    <View style={shared.card}>
      <Text style={shared.cardTitle}>{t("health.activity_title")}</Text>
      {items.length === 0 ? (
        <Text style={shared.cardSubtitle}>{t("health.activity_empty")}</Text>
      ) : (
        items.map((item) => {
          const rootNote = typeof item.data.note === "string" ? item.data.note.trim() : "";
          const rootNotes = typeof item.data.notes === "string" ? item.data.notes.trim() : "";
          const payload = (item.data.payload ?? {}) as Record<string, unknown>;
          const payloadNote = typeof payload.note === "string" ? payload.note.trim() : "";
          const payloadNotes = typeof payload.notes === "string" ? payload.notes.trim() : "";
          const detailNote = payloadNote || payloadNotes || rootNote || rootNotes;

          return (
            <View key={String(item.eventId)} style={styles.itemRow}>
              <View style={styles.rowTop}>
                <Text style={styles.itemTitle}>{formatTitle(item)}</Text>
                <Text style={styles.itemTime}>{formatDateTime(item.occurredAt)}</Text>
              </View>

              <Text style={styles.itemSummary}>{formatSummary(item, optionLabel)}</Text>

              {detailNote ? (
                <Text style={styles.itemNote}>
                  {t("common.notes")}: {detailNote}
                </Text>
              ) : null}
            </View>
          );
        })
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  itemRow: {
    marginTop: 10,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: "#deebe4",
    gap: 4,
  },
  rowTop: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 8,
  },
  itemTitle: {
    flex: 1,
    color: "#1f352d",
    fontWeight: "700",
    fontSize: 14,
  },
  itemTime: {
    color: "#5f786b",
    fontSize: 12,
    fontWeight: "500",
  },
  itemSummary: {
    color: "#2e4b3e",
    fontSize: 13,
    fontWeight: "600",
  },
  itemNote: {
    color: "#517061",
    fontSize: 12,
  },
});
