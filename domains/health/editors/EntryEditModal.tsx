import { KeyboardToolbar } from '@/components/ui/KeyboardToolbar';
import { makeHealthSharedStyles } from '@/domains/health/styles/health.styles';
import { t } from '@/i18n';
import { Button, Chip, IconButton } from '@/ui/components';
import { PopupOverlay } from '@/ui/components/PopupOverlay';
import { useTheme } from '@/ui/theme';
import { dayKeyToDate, formatDisplayDate, toDayKey } from '@/utils/dateUtils';
import { parseLocalizedDecimal } from '@/utils/numberUtils';
import DateTimePicker from '@react-native-community/datetimepicker';
import { X } from 'lucide-react-native';
import React from 'react';
import { Keyboard, Modal, Platform, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, useWindowDimensions, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

type SideEffectEntry = {
  effect: string;
  severity?: number;
};

type HealthMeasurementType = 'blood_pressure' | 'glucose';

type EntryEditMode =
  | 'weight'
  | 'steps'
  | 'measurements'
  | 'side_effects'
  | 'injection'
  | 'health_measurement'
  | 'date_only';

function formatDisplayTime(timestamp: number): string {
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString(undefined, {
    hour: '2-digit',
    minute: '2-digit',
  });
}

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
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const { colors } = useTheme();
  const shared = React.useMemo(() => makeHealthSharedStyles(colors), [colors]);

  const horizontalPadding = Math.max(12, Math.min(24, Math.round(windowWidth * 0.05)));
  const verticalPadding = 12;
  const sheetWidth = Math.min(560, Math.max(280, windowWidth - horizontalPadding * 2));
  const [sheetHeight, setSheetHeight] = React.useState(300);
  const [keyboardHeight, setKeyboardHeight] = React.useState(0);

  const ACCESSORY_BAR_HEIGHT = 48; // Accounts for KeyboardToolbar accessory
  const actualKeyboardHeight = keyboardHeight > 0 ? keyboardHeight + ACCESSORY_BAR_HEIGHT : 0;
  const maxAvailableHeight = Math.max(240, windowHeight - insets.top - insets.bottom - actualKeyboardHeight - 20);

  const keyboardTranslateY = useSharedValue(0);

  React.useEffect(() => {
    const targetTop = insets.top + 10;
    const originalTop = (windowHeight - sheetHeight) / 2;
    const offset = targetTop - originalTop;
    const finalTranslate = keyboardHeight > 0 ? Math.min(0, offset) : 0;
    keyboardTranslateY.value = withTiming(finalTranslate, { duration: 250 });
  }, [keyboardHeight, windowHeight, sheetHeight, insets.top, keyboardTranslateY]);

  const animatedTranslateStyle = useAnimatedStyle(() => {
    return {
      transform: [{ translateY: keyboardTranslateY.value }],
    };
  });

  React.useEffect(() => {
    if (!visible) {
      setKeyboardHeight(0);
      keyboardTranslateY.value = 0;
      return;
    }

    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';

    const showSub = Keyboard.addListener(showEvent, (event) => {
      setKeyboardHeight(event.endCoordinates?.height ?? 0);
    });
    const hideSub = Keyboard.addListener(hideEvent, () => {
      setKeyboardHeight(0);
    });

    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, [visible, keyboardTranslateY]);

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
  const [showDatePicker, setShowDatePicker] = React.useState(false);
  const [showTimePicker, setShowTimePicker] = React.useState(false);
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

  React.useEffect(() => {
    if (!visible) {
      setShowDatePicker(false);
      setShowTimePicker(false);
      return;
    }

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

  const fieldContainerStyle = {
    borderWidth: 1.5,
    borderColor: colors.border,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    backgroundColor: colors.background,
    color: colors.text,
    fontSize: 14,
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
      if (Number.isNaN(parsed)) return;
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

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onClose}
      statusBarTranslucent
      navigationBarTranslucent
    >
      <PopupOverlay onClose={onClose} preset="center" horizontalPadding={horizontalPadding} verticalPadding={verticalPadding}>
        <Animated.View
          onLayout={(event) => {
            const h = Math.ceil(event.nativeEvent.layout.height);
            if (Math.abs(sheetHeight - h) > 3) setSheetHeight(h);
          }}
          style={[{
            width: sheetWidth,
            maxHeight: maxAvailableHeight,
            borderRadius: 18,
            borderWidth: 1.5,
            borderColor: colors.border,
            backgroundColor: colors.card,
            overflow: 'hidden',
          }, animatedTranslateStyle]}
        >
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              borderBottomWidth: 1,
              borderColor: colors.border,
              paddingHorizontal: 14,
              paddingVertical: 10,
            }}
          >
            <Text style={[shared.cardTitle, { marginBottom: 0, flex: 1, paddingRight: 8 }]} numberOfLines={2}>
              {title}
            </Text>
            <IconButton icon={<X size={18} color={colors.subtext} />} tone="neutral" onPress={onClose} />
          </View>

          <ScrollView
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="none"
            bounces={false}
            style={{ flexShrink: 1 }}
            contentContainerStyle={{ padding: 16, paddingBottom: 32, gap: 10 }}
            showsVerticalScrollIndicator={false}
          >
            <View>
            {usesDateTimeField ? (
              <>
                <Text style={shared.label}>{t('health.history_datetime_label')}</Text>
                <View style={styles.dateTimeRow}>
                  <TouchableOpacity
                    style={[shared.input, styles.dateTimeBtn]}
                    onPress={() => {
                      setShowTimePicker(false);
                      setShowDatePicker((value) => !value);
                    }}
                    activeOpacity={0.75}
                  >
                    <Text style={{ color: colors.text, fontSize: 15 }}>{formatDisplayDate(toDayKey(new Date(occurredAtValue)))}</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[shared.input, styles.dateTimeBtn]}
                    onPress={() => {
                      setShowDatePicker(false);
                      setShowTimePicker((value) => !value);
                    }}
                    activeOpacity={0.75}
                  >
                    <Text style={{ color: colors.text, fontSize: 15 }}>{formatDisplayTime(occurredAtValue)}</Text>
                  </TouchableOpacity>
                </View>

                {showDatePicker ? (
                  <View style={[styles.pickerContainer, { borderColor: colors.border, backgroundColor: colors.card }]}>
                    <DateTimePicker
                      value={new Date(occurredAtValue)}
                      mode="date"
                      display={Platform.OS === 'ios' ? 'inline' : 'default'}
                      themeVariant="light"
                      accentColor={colors.primary}
                      style={styles.calendarPicker}
                      onChange={(event, selected) => {
                        if (Platform.OS !== 'ios') setShowDatePicker(false);
                        if (selected && event.type !== 'dismissed') {
                          setOccurredAtValue((current) => mergeDatePart(current, selected));
                        }
                      }}
                    />
                    {Platform.OS === 'ios' ? (
                      <TouchableOpacity
                        style={[styles.donePill, { borderColor: colors.border, backgroundColor: colors.background }]}
                        onPress={() => setShowDatePicker(false)}
                      >
                        <Text style={{ color: colors.text, fontWeight: '700', fontSize: 14 }}>{t('keyboard.done')}</Text>
                      </TouchableOpacity>
                    ) : null}
                  </View>
                ) : null}

                {showTimePicker ? (
                  <View style={[styles.pickerContainer, { borderColor: colors.border, backgroundColor: colors.card }]}>
                    <DateTimePicker
                      value={new Date(occurredAtValue)}
                      mode="time"
                      display={Platform.OS === 'ios' ? 'spinner' : 'default'}
                      themeVariant="light"
                      accentColor={colors.primary}
                      style={styles.calendarPicker}
                      onChange={(event, selected) => {
                        if (Platform.OS !== 'ios') setShowTimePicker(false);
                        if (selected && event.type !== 'dismissed') {
                          setOccurredAtValue((current) => mergeTimePart(current, selected));
                        }
                      }}
                    />
                    {Platform.OS === 'ios' ? (
                      <TouchableOpacity
                        style={[styles.donePill, { borderColor: colors.border, backgroundColor: colors.background }]}
                        onPress={() => setShowTimePicker(false)}
                      >
                        <Text style={{ color: colors.text, fontWeight: '700', fontSize: 14 }}>{t('keyboard.done')}</Text>
                      </TouchableOpacity>
                    ) : null}
                  </View>
                ) : null}
              </>
            ) : showDateField ? (
              <>
                <Text style={shared.label}>{t('health.history_date_label')}</Text>
                <TouchableOpacity
                  style={[shared.input, dateLocked ? { opacity: 0.75 } : undefined]}
                  onPress={() => {
                    if (!dateLocked) setShowDatePicker((v) => !v);
                  }}
                  activeOpacity={dateLocked ? 1 : 0.75}
                >
                  <Text style={{ color: dayKey ? colors.text : colors.subtext, fontSize: 15 }}>
                    {dayKey ? formatDisplayDate(dayKey) : t('health.select_date')}
                  </Text>
                </TouchableOpacity>
                {showDatePicker ? (
                  <View style={[styles.pickerContainer, { borderColor: colors.border, backgroundColor: colors.card }]}>
                    <DateTimePicker
                      value={dayKey ? dayKeyToDate(dayKey) : new Date()}
                      mode="date"
                      display={Platform.OS === 'ios' ? 'inline' : 'default'}
                      themeVariant="light"
                      accentColor={colors.primary}
                      style={styles.calendarPicker}
                      onChange={(event, selected) => {
                        if (Platform.OS !== 'ios') setShowDatePicker(false);
                        if (selected && event.type !== 'dismissed') {
                          setDayKey(toDayKey(selected));
                        }
                      }}
                    />
                    {Platform.OS === 'ios' ? (
                      <TouchableOpacity
                        style={[styles.donePill, { borderColor: colors.border, backgroundColor: colors.background }]}
                        onPress={() => setShowDatePicker(false)}
                      >
                        <Text style={{ color: colors.text, fontWeight: '700', fontSize: 14 }}>{t('keyboard.done')}</Text>
                      </TouchableOpacity>
                    ) : null}
                  </View>
                ) : null}
              </>
            ) : null}

            {mode === 'weight' ? (
              <>
                <Text style={shared.label}>{t('health.current_weight')}</Text>
                <TextInput style={shared.input} keyboardType="decimal-pad" value={weightValue} onChangeText={setWeightValue} placeholderTextColor={colors.subtext} placeholder="0" />
              </>
            ) : null}

            {mode === 'steps' ? (
              <>
                <Text style={shared.label}>{t('health.today_steps')}</Text>
                <TextInput style={shared.input} keyboardType="number-pad" value={stepsValue} onChangeText={setStepsValue} placeholderTextColor={colors.subtext} placeholder="0" />
              </>
            ) : null}

            {mode === 'health_measurement' && healthMeasurementConfig ? (
              <>
                {healthMeasurementConfig.fields.map((field) => (
                  <React.Fragment key={field.key}>
                    <Text style={shared.label}>{t(field.label)}</Text>
                    <TextInput
                      style={shared.input}
                      keyboardType={field.key === 'glucose' ? 'decimal-pad' : 'number-pad'}
                      value={healthMeasurementValues[field.key] ?? ''}
                      onChangeText={(value) => setHealthMeasurementValues((prev) => ({ ...prev, [field.key]: value }))}
                      placeholderTextColor={colors.subtext} placeholder={field.placeholder}
                    />
                  </React.Fragment>
                ))}
                <Text style={{ color: colors.subtext, fontSize: 13, fontWeight: '600' }}>
                  {t('health.measurement_unit_label')}: {t(healthMeasurementConfig.unitLabel)}
                </Text>
              </>
            ) : null}

            {mode === 'measurements' ? (
              <>
                {(measurementFields ?? []).length === 0 ? (
                  <Text style={shared.cardSubtitle}>{t('health.activate_measurements_first')}</Text>
                ) : (
                  (measurementFields ?? []).map((field) => (
                    <View key={field} style={styles.measureRow}>
                      <Text style={[styles.measureLabel, { color: colors.text }]}>{optionLabel('measurements', field)}</Text>
                      <TextInput
                        style={fieldContainerStyle}
                        keyboardType="decimal-pad"
                        value={measurementValues[field] ?? ''}
                        onChangeText={(value) => setMeasurementValues((prev) => ({ ...prev, [field]: value }))}
                        placeholderTextColor={colors.subtext} placeholder="--"
                      />
                    </View>
                  ))
                )}
              </>
            ) : null}

            {mode === 'injection' ? (
              <>
                {showMedicationField ? (
                  <>
                    <Text style={shared.label}>{t('health.medication')}</Text>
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
                ) : null}

                <Text style={shared.label}>{t('health.dose')} ({t('common.unit_mg')})</Text>
                <TextInput style={shared.input} keyboardType="decimal-pad" value={doseMgValue} onChangeText={setDoseMgValue} placeholderTextColor={colors.subtext} placeholder="5" />

                <Text style={shared.label}>{t('health.injection_site')}</Text>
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

                {showInjectionSideEffects ? (
                  <>
                    <Text style={shared.label}>{t('health.side_effects')}</Text>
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
                        <Text style={[styles.severityLabel, { color: colors.text }]}>{optionLabel('effects', effect)}</Text>
                        <TextInput
                          style={fieldContainerStyle}
                          value={severityMap[effect] ?? ''}
                          onChangeText={(value) => setSeverityMap((prev) => ({ ...prev, [effect]: value }))}
                          keyboardType="number-pad"
                          placeholderTextColor={colors.subtext} placeholder={t('health.severity_optional')}
                        />
                      </View>
                    ))}
                  </>
                ) : null}
              </>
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
                    <Text style={[styles.severityLabel, { color: colors.text }]}>{optionLabel('effects', effect)}</Text>
                    <TextInput
                      style={fieldContainerStyle}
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
                <Text style={shared.label}>{t('common.optional_note')}</Text>
                <TextInput style={shared.input} value={note} onChangeText={setNote} placeholderTextColor={colors.subtext} placeholder={t('common.optional_note')} />
              </>
            ) : null}
            </View>
          </ScrollView>

          <View
            style={{
              borderTopWidth: 1,
              borderTopColor: colors.border,
              paddingHorizontal: 16,
              paddingTop: 10,
              paddingBottom: Math.max(10, insets.bottom + 2),
              backgroundColor: colors.card,
            }}
          >
            <Button label={t('common.save')} onPress={handleSave} variant="edit" />
          </View>
        </Animated.View>
      </PopupOverlay>
      <KeyboardToolbar />
    </Modal>
  );
}

const styles = StyleSheet.create({
  dateTimeRow: {
    flexDirection: 'row',
    gap: 8,
  },
  dateTimeBtn: {
    flex: 1,
    justifyContent: 'center',
  },
  measureRow: {
    marginTop: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  measureLabel: {
    width: 110,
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
    alignItems: 'center',
    gap: 8,
  },
  severityLabel: {
    width: 140,
    fontWeight: '600',
    fontSize: 13,
  },
  pickerContainer: {
    borderRadius: 14,
    borderWidth: 1.5,
    overflow: 'hidden',
    paddingBottom: 8,
    alignItems: 'center',
  },
  calendarPicker: {
    width: '100%',
  },
  donePill: {
    alignSelf: 'flex-end',
    borderWidth: 1.5,
    borderRadius: 20,
    paddingHorizontal: 20,
    paddingVertical: 8,
    marginTop: 4,
    marginRight: 12,
  },
});
