import { t } from '@/i18n';
import { Chip } from '@/shared/ui/components';
import { useResponsiveLayout, useWideLayout } from '@/shared/hooks';
import { useTheme } from '@/shared/ui/theme';
import { dayKeyToDate, toDayKey } from '@/shared/utils/dateUtils';
import { parseLocalizedDecimal } from '@/shared/utils/numberUtils';
import { DatePickerField } from '@/shared/ui/components/sheets/DatePickerField';
import { TimePickerField } from '@/shared/ui/components/sheets/TimePickerField';
import { FormSection } from '@/shared/ui/components/sheets/FormSection';
import { SHEET_FIELD_GAP } from '@/shared/ui/components/sheets/tokens';
import React from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import { Sheet } from '@/shared/ui/components/sheets/Sheet';

type SideEffectEntry = {
  effect: string;
  severity?: number;
};

// Colors ride the task-02 var bridge via className; border width stays inline
// (numeric geometry, same convention as CreateBudgetModal).
const inputClassName = 'rounded-[10px] border-border bg-card px-3 py-2.5 text-sm text-text';
const inputStyle = { borderWidth: 1.5 } as const;

type HealthMeasurementType = 'blood_pressure' | 'glucose';

type EntryEditMode =
  | 'weight'
  | 'steps'
  | 'measurements'
  | 'side_effects'
  | 'injection'
  | 'health_measurement'
  | 'date_only';

function mergeDatePart(timestamp: number, nextDate: Date): number {
  const current = new Date(timestamp);
  const merged = new Date(nextDate);
  merged.setHours(current.getHours(), current.getMinutes(), current.getSeconds(), current.getMilliseconds());
  return merged.getTime();
}

function mergeTimePart(timestamp: number, nextTime: Date): number {
  const merged = new Date(timestamp);
  merged.setHours(nextTime.getHours(), nextTime.getMinutes(), 0, 0);
  return merged.getTime();
}

// FA2 (proposal §7.10): the measurements form groups its fields into
// body fields (body fat & co.) and circumferences. Circumference is a
// stable anatomical property of a field name; anything else (e.g.
// body_fat) lands in the body group.
const CIRCUMFERENCE_MEASUREMENT_FIELDS = new Set([
  'waist',
  'hips',
  'chest',
  'arms',
  'thighs',
  'calves',
  'neck',
]);

type MeasurementGroup = { id: string; label: string; fields: string[] };

function groupMeasurementFields(fields: string[]): MeasurementGroup[] {
  const body = fields.filter((field) => !CIRCUMFERENCE_MEASUREMENT_FIELDS.has(field));
  const circumferences = fields.filter((field) => CIRCUMFERENCE_MEASUREMENT_FIELDS.has(field));
  const groups: MeasurementGroup[] = [];
  if (body.length > 0) groups.push({ id: 'body', label: t('health.measurements_section_body'), fields: body });
  if (circumferences.length > 0) {
    groups.push({ id: 'circumferences', label: t('health.measurements_section_circumferences'), fields: circumferences });
  }
  return groups;
}

function getHealthMeasurementConfig(type: HealthMeasurementType) {
  if (type === 'blood_pressure') {
    return {
      unitLabel: 'common.unit_mmhg',
      fields: [
        { key: 'systolic', label: 'health.blood_pressure_systolic', placeholder: '120' },
        { key: 'diastolic', label: 'health.blood_pressure_diastolic', placeholder: '80' },
      ],
    } as const;
  }

  return {
    unitLabel: 'common.unit_mgdl',
    fields: [{ key: 'glucose', label: 'health.blood_glucose_value', placeholder: '95' }],
  } as const;
}

type EntryEditModalProps = {
  visible: boolean;
  mode: EntryEditMode;
  title: string;
  onClose: () => void;
  dateFieldMode?: 'editable' | 'locked' | 'hidden';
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
    domain: 'medication' | 'effects' | 'measurements' | 'injection_sites',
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
  dateFieldMode = 'editable',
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
  // useTheme remainder: TextInput `placeholderTextColor` takes a plain color
  // string, not a className.
  const { colors } = useTheme();
  // §7.10: the health entry forms render a 480px card on desktop; narrow
  // viewports keep the near-full-screen sheet. The 2-column injection
  // layout only applies on desktop (large-font mode stays single column).
  const wide = useWideLayout();
  const { singleColumn } = useResponsiveLayout();
  const desktopForm = wide && !singleColumn;

  const defaultOccurredAt = React.useMemo(() => {
    if (typeof initialOccurredAt === 'number' && !Number.isNaN(initialOccurredAt)) {
      return initialOccurredAt;
    }
    if (initialDayKey) {
      return dayKeyToDate(initialDayKey).getTime();
    }
    return Date.now();
  }, [initialDayKey, initialOccurredAt]);

  const usesDateTimeField = mode === 'health_measurement';
  const healthMeasurementConfig = React.useMemo(() => {
    return healthMeasurementType ? getHealthMeasurementConfig(healthMeasurementType) : null;
  }, [healthMeasurementType]);

  const [dayKey, setDayKey] = React.useState(initialDayKey ?? '');
  const [occurredAtValue, setOccurredAtValue] = React.useState(defaultOccurredAt);
  const [weightValue, setWeightValue] = React.useState(initialWeight ?? '');
  const [stepsValue, setStepsValue] = React.useState(initialSteps ?? '');
  const [note, setNote] = React.useState(initialNote ?? '');
  const [measurementValues, setMeasurementValues] = React.useState<Record<string, string>>(initialMeasurementValues ?? {});
  const [healthMeasurementValues, setHealthMeasurementValues] = React.useState<Record<string, string>>(initialHealthMeasurementValues ?? {});
  const [medicationValue, setMedicationValue] = React.useState(initialMedication ?? 'none');
  const [doseMgValue, setDoseMgValue] = React.useState(initialDoseMg ?? '');
  const [injectionSiteValue, setInjectionSiteValue] = React.useState(initialInjectionSite ?? 'stomach');
  const [selectedEffects, setSelectedEffects] = React.useState<string[]>([]);
  const [severityMap, setSeverityMap] = React.useState<Record<string, string>>({});

  // FA2: on narrow viewports the first measurement group starts open and the
  // rest collapsed; desktop / large-font mode show every group (FormSection
  // ignores `open` there).
  const measurementGroups = React.useMemo(
    () => groupMeasurementFields(measurementFields ?? []),
    [measurementFields],
  );
  const [measurementOpenSections, setMeasurementOpenSections] = React.useState<Record<string, boolean>>({});
  React.useEffect(() => {
    if (!visible || mode !== 'measurements') return;
    setMeasurementOpenSections(
      Object.fromEntries(measurementGroups.map((group, index) => [group.id, index === 0])),
    );
  }, [visible, mode, measurementGroups]);
  const toggleMeasurementSection = React.useCallback(
    (id: string) => setMeasurementOpenSections((sections) => ({ ...sections, [id]: !sections[id] })),
    [],
  );

  React.useEffect(() => {
    if (!visible) return;

    setDayKey(dateFieldMode === 'locked' ? (lockedDateValue ?? initialDayKey ?? '') : (initialDayKey ?? ''));
    setOccurredAtValue(defaultOccurredAt);
    setWeightValue(initialWeight ?? '');
    setStepsValue(initialSteps ?? '');
    setNote(initialNote ?? '');
    setMeasurementValues(initialMeasurementValues ?? {});
    setHealthMeasurementValues(initialHealthMeasurementValues ?? {});
    setMedicationValue(initialMedication ?? 'none');
    setDoseMgValue(initialDoseMg ?? '');
    setInjectionSiteValue(initialInjectionSite ?? 'stomach');

    const incomingEffects = initialSideEffects ?? [];
    setSelectedEffects(incomingEffects.map((item) => item.effect));

    const nextSeverity: Record<string, string> = {};
    for (const item of incomingEffects) {
      if (typeof item.severity === 'number') {
        nextSeverity[item.effect] = String(item.severity);
      }
    }
    setSeverityMap(nextSeverity);
  }, [
    visible,
    dateFieldMode,
    lockedDateValue,
    initialDayKey,
    defaultOccurredAt,
    initialWeight,
    initialSteps,
    initialNote,
    initialMeasurementValues,
    initialHealthMeasurementValues,
    initialMedication,
    initialDoseMg,
    initialInjectionSite,
    initialSideEffects,
  ]);

  const showDateField = dateFieldMode !== 'hidden';
  const dateLocked = dateFieldMode === 'locked';

  const fieldContainerClass = 'border-border bg-background text-text';
  const fieldContainerStyle = {
    borderWidth: 1.5,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    fontSize: 14,
    flexGrow: 1,
    minWidth: 120,
  } as const;

  const toggleEffect = (effect: string) => {
    setSelectedEffects((prev) => (prev.includes(effect) ? prev.filter((item) => item !== effect) : [...prev, effect]));
  };

  const handleSave = () => {
    if (mode === 'date_only' && onSaveDateOnly) {
      if (!dayKey.trim()) return;
      onSaveDateOnly({ dayKey: dayKey.trim() });
      return;
    }

    if (mode === 'weight' && onSaveWeight) {
      const parsed = parseLocalizedDecimal(weightValue);
      if (Number.isNaN(parsed) || parsed <= 0) return;
      onSaveWeight({
        dayKey: dayKey.trim(),
        weight: parsed,
        ...(note.trim() ? { note: note.trim() } : {}),
      });
      return;
    }

    if (mode === 'steps' && onSaveSteps) {
      const parsed = Math.round(parseLocalizedDecimal(stepsValue));
      if (Number.isNaN(parsed) || parsed < 0) return;
      onSaveSteps({
        dayKey: dayKey.trim(),
        steps: parsed,
        ...(note.trim() ? { note: note.trim() } : {}),
      });
      return;
    }

    if (mode === 'health_measurement' && onSaveHealthMeasurement && healthMeasurementType) {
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

    if (mode === 'measurements' && onSaveMeasurements) {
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

    if (mode === 'injection' && onSaveInjection) {
      const parsedDose = parseLocalizedDecimal(doseMgValue);
      if (Number.isNaN(parsedDose)) return;

      const sideEffectsPayload = showInjectionSideEffects
        ? selectedEffects.map((effect) => {
            const raw = severityMap[effect] ?? '';
            const parsed = Number.parseInt(raw, 10);
            return Number.isNaN(parsed) ? { effect } : { effect, severity: parsed };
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

    if (mode === 'side_effects' && onSaveSideEffects) {
      const payload = selectedEffects.map((effect) => {
        const raw = severityMap[effect] ?? '';
        const parsed = Number.parseInt(raw, 10);
        return Number.isNaN(parsed) ? { effect } : { effect, severity: parsed };
      });

      onSaveSideEffects({
        dayKey: dayKey.trim(),
        sideEffects: payload,
        ...(note.trim() ? { notes: note.trim() } : {}),
      });
    }
  };

  const renderMeasurementRow = (field: string) => (
    <View key={field} style={styles.measureRow}>
      <Text className="text-text" style={styles.measureLabel}>{optionLabel('measurements', field)}</Text>
      <TextInput
        className={fieldContainerClass} style={fieldContainerStyle}
        keyboardType="decimal-pad"
        value={measurementValues[field] ?? ''}
        onChangeText={(value) => setMeasurementValues((prev) => ({ ...prev, [field]: value }))}
        placeholderTextColor={colors.subtext} placeholder="--"
      />
    </View>
  );

  // §7.10: the injection form splits into two columns on desktop
  // (medication + dose | site chips); the side-effects block stays full
  // width under both columns.
  const medicationBlock = showMedicationField ? (
    <>
      <Text className="text-[13px] font-semibold text-text">{t('health.medication')}</Text>
      <View style={styles.chipWrap}>
        {(availableMedications ?? []).map((item) => {
          const selected = medicationValue === item;
          return (
            <Chip key={item} selected={selected} onPress={() => setMedicationValue(item)}>
              {optionLabel('medication', item)}
            </Chip>
          );
        })}
      </View>
    </>
  ) : null;

  const doseBlock = (
    <>
      <Text className="text-[13px] font-semibold text-text">{t('health.dose')} ({t('common.unit_mg')})</Text>
      <TextInput className={inputClassName} style={inputStyle} keyboardType="decimal-pad" value={doseMgValue} onChangeText={setDoseMgValue} placeholderTextColor={colors.subtext} placeholder="5" />
    </>
  );

  const siteBlock = (
    <>
      <Text className="text-[13px] font-semibold text-text">{t('health.injection_site')}</Text>
      <View style={styles.chipWrap}>
        {(availableInjectionSites ?? []).map((site) => {
          const selected = injectionSiteValue === site;
          return (
            <Chip key={site} selected={selected} onPress={() => setInjectionSiteValue(site)}>
              {optionLabel('injection_sites', site)}
            </Chip>
          );
        })}
      </View>
    </>
  );

  const injectionSideEffectsBlock = showInjectionSideEffects ? (
    <>
      <Text className="text-[13px] font-semibold text-text">{t('health.side_effects')}</Text>
      <View style={styles.chipWrap}>
        {(availableSideEffects ?? []).map((effect) => {
          const selected = selectedEffects.includes(effect);
          return (
            <Chip key={effect} selected={selected} onPress={() => toggleEffect(effect)}>
              {optionLabel('effects', effect)}
            </Chip>
          );
        })}
      </View>

      {selectedEffects.map((effect) => (
        <View key={`inj-sev-${effect}`} style={styles.severityRow}>
          <Text className="text-text" style={styles.severityLabel}>{optionLabel('effects', effect)}</Text>
          <TextInput
            className={fieldContainerClass} style={fieldContainerStyle}
            value={severityMap[effect] ?? ''}
            onChangeText={(value) => setSeverityMap((prev) => ({ ...prev, [effect]: value }))}
            keyboardType="number-pad"
            placeholderTextColor={colors.subtext} placeholder={t('health.severity_optional')}
          />
        </View>
      ))}
    </>
  ) : null;

  // Finding #26: Guardar stays disabled until the required field(s)
  // hold a real value — an empty weight field (or all-empty
  // measurements) must not be submittable.
  const canSave = React.useMemo(() => {
    if (mode === 'weight') {
      const parsed = parseLocalizedDecimal(weightValue);
      return dayKey.trim().length > 0 && Number.isFinite(parsed) && parsed > 0;
    }
    if (mode === 'steps') {
      const parsed = Math.round(parseLocalizedDecimal(stepsValue));
      return dayKey.trim().length > 0 && Number.isFinite(parsed) && parsed > 0;
    }
    if (mode === 'measurements') {
      if (dayKey.trim().length === 0) return false;
      return Object.values(measurementValues).some((raw) =>
        Number.isFinite(parseLocalizedDecimal(raw ?? '')),
      );
    }
    if (mode === 'health_measurement') {
      return Object.values(healthMeasurementValues).some((raw) =>
        Number.isFinite(parseLocalizedDecimal(raw ?? '')),
      );
    }
    if (mode === 'injection') {
      const parsedDose = parseLocalizedDecimal(doseMgValue);
      return dayKey.trim().length > 0 && Number.isFinite(parsedDose) && parsedDose > 0;
    }
    if (mode === 'date_only') {
      return dayKey.trim().length > 0;
    }
    return true;
  }, [
    mode,
    dayKey,
    weightValue,
    stepsValue,
    measurementValues,
    healthMeasurementValues,
    doseMgValue,
  ]);

  return (
    <>
      <Sheet
        visible={visible}
        onClose={onClose}
        mode="single"
        title={title}
        width={wide ? 480 : undefined}
        footerActions={{
          action: {
            label: t('common.save'),
            onPress: handleSave,
            variant: 'primary',
            disabled: !canSave,
          },
        }}
      >
            {usesDateTimeField ? (
              <>
                <Text className="mt-2.5 mb-1 text-[13px] font-semibold text-text">{t('health.history_datetime_label')}</Text>
                <View style={styles.dateTimeRow}>
                  <DatePickerField
                    value={toDayKey(new Date(occurredAtValue))}
                    onChange={(dayKey) => {
                      setOccurredAtValue((current) => mergeDatePart(current, dayKeyToDate(dayKey)));
                    }}
                  />
                  <TimePickerField
                    value={`${String(new Date(occurredAtValue).getHours()).padStart(2, '0')}:${String(new Date(occurredAtValue).getMinutes()).padStart(2, '0')}`}
                    onChange={(hhmm) => {
                      const [h, m] = hhmm.split(':').map(Number);
                      const timeDate = new Date();
                      timeDate.setHours(h, m, 0, 0);
                      setOccurredAtValue((current) => mergeTimePart(current, timeDate));
                    }}
                  />
                </View>
              </>
            ) : showDateField ? (
              <DatePickerField
                label={t('health.history_date_label')}
                value={dayKey}
                onChange={setDayKey}
                disabled={dateLocked}
              />
            ) : null}

            {mode === 'weight' ? (
              <>
                <Text className="mt-2.5 mb-1 text-[13px] font-semibold text-text">{t('health.current_weight')}</Text>
                <TextInput className={inputClassName} style={inputStyle} keyboardType="decimal-pad" value={weightValue} onChangeText={setWeightValue} placeholderTextColor={colors.subtext} placeholder="0" />
              </>
            ) : null}

            {mode === 'steps' ? (
              <>
                <Text className="mt-2.5 mb-1 text-[13px] font-semibold text-text">{t('health.today_steps')}</Text>
                <TextInput className={inputClassName} style={inputStyle} keyboardType="number-pad" value={stepsValue} onChangeText={setStepsValue} placeholderTextColor={colors.subtext} placeholder="0" />
              </>
            ) : null}

            {mode === 'health_measurement' && healthMeasurementConfig ? (
              <>
                {healthMeasurementConfig.fields.map((field) => (
                  <React.Fragment key={field.key}>
                    <Text className="mt-2.5 mb-1 text-[13px] font-semibold text-text">{t(field.label)}</Text>
                    <TextInput
                      className={inputClassName} style={inputStyle}
                      keyboardType={field.key === 'glucose' ? 'decimal-pad' : 'number-pad'}
                      value={healthMeasurementValues[field.key] ?? ''}
                      onChangeText={(value) => setHealthMeasurementValues((prev) => ({ ...prev, [field.key]: value }))}
                      placeholderTextColor={colors.subtext} placeholder={field.placeholder}
                    />
                  </React.Fragment>
                ))}
                <Text className="text-subtext" style={{ fontSize: 13, fontWeight: '600' }}>
                  {t('health.measurement_unit_label')}: {t(healthMeasurementConfig.unitLabel)}
                </Text>
              </>
            ) : null}

            {mode === 'measurements' ? (
              (measurementFields ?? []).length === 0 ? (
                <Text className="mt-1 mb-2.5 text-sm text-subtext">{t('health.activate_measurements_first')}</Text>
              ) : measurementGroups.length > 1 ? (
                <View style={{ gap: SHEET_FIELD_GAP * 2 }}>
                  {measurementGroups.map((group) => (
                    <FormSection
                      key={group.id}
                      id={group.id}
                      label={group.label}
                      open={measurementOpenSections[group.id] ?? false}
                      onToggle={toggleMeasurementSection}
                    >
                      {group.fields.map((field) => renderMeasurementRow(field))}
                    </FormSection>
                  ))}
                </View>
              ) : (
                (measurementFields ?? []).map((field) => renderMeasurementRow(field))
              )
            ) : null}

            {mode === 'injection' ? (
              desktopForm ? (
                <View style={{ gap: 10 }}>
                  <View className="flex-row gap-6">
                    <View style={{ flex: 1, gap: 10 }}>{medicationBlock}{doseBlock}</View>
                    <View style={{ flex: 1, gap: 10 }}>{siteBlock}</View>
                  </View>
                  {injectionSideEffectsBlock}
                </View>
              ) : (
                <View style={{ gap: 10 }}>{medicationBlock}{doseBlock}{siteBlock}{injectionSideEffectsBlock}</View>
              )
            ) : null}

            {mode === 'side_effects' ? (
              <>
                <View style={styles.chipWrap}>
                  {(availableSideEffects ?? []).map((effect) => {
                    const selected = selectedEffects.includes(effect);
                    return (
                      <Chip key={effect} selected={selected} onPress={() => toggleEffect(effect)}>
                        {optionLabel('effects', effect)}
                      </Chip>
                    );
                  })}
                </View>

                {selectedEffects.map((effect) => (
                  <View key={`sev-${effect}`} style={styles.severityRow}>
                    <Text className="text-text" style={styles.severityLabel}>{optionLabel('effects', effect)}</Text>
                    <TextInput
                      className={fieldContainerClass} style={fieldContainerStyle}
                      value={severityMap[effect] ?? ''}
                      onChangeText={(value) => setSeverityMap((prev) => ({ ...prev, [effect]: value }))}
                      keyboardType="number-pad"
                      placeholderTextColor={colors.subtext} placeholder={t('health.severity_optional')}
                    />
                  </View>
                ))}
              </>
            ) : null}

            {mode !== 'date_only' && showNoteField ? (
              <>
                <Text className="mt-2.5 mb-1 text-[13px] font-semibold text-text">{t('common.optional_note')}</Text>
                <TextInput className={inputClassName} style={inputStyle} value={note} onChangeText={setNote} placeholderTextColor={colors.subtext} placeholder={t('common.optional_note')} />
              </>
            ) : null}
      </Sheet>
    </>
  );
}

const styles = StyleSheet.create({
  dateTimeRow: {
    flexDirection: 'row',
    gap: 8,
    flex: 1,
  },
  measureRow: {
    marginTop: 8,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    rowGap: 8,
    columnGap: 10,
  },
  measureLabel: {
    minWidth: 110,
    flex: 1,
    fontWeight: '600',
    fontSize: 13,
  },
  chipWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 4,
  },
  severityRow: {
    marginTop: 8,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    rowGap: 8,
    columnGap: 8,
  },
  severityLabel: {
    minWidth: 140,
    flex: 1,
    fontWeight: '600',
    fontSize: 13,
  },
});
