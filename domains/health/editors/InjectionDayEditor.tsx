import { KeyboardToolbar } from '@/ui/components/KeyboardToolbar';
import { makeHealthSharedStyles } from '@/domains/health/styles/health.styles';
import { t } from '@/i18n';
import { Button, Chip, SharedEditorModal } from '@/ui/components';
import { useTheme } from '@/ui/theme';
import { dayKeyToDate, formatDisplayDate, toDayKey } from '@/utils/dateUtils';
import DateTimePicker from '@react-native-community/datetimepicker';
import React from 'react';
import { Platform, StyleSheet, Text, TextInput, TouchableOpacity, useWindowDimensions, View } from 'react-native';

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
  optionLabel: (domain: 'effects', value: string) => string;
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
  const { colors } = useTheme();
  const shared = React.useMemo(() => makeHealthSharedStyles(colors), [colors]);

  const horizontalPadding = Math.max(12, Math.min(24, Math.round(windowWidth * 0.05)));
  const verticalPadding = 12;
  const sheetWidth = Math.min(560, Math.max(280, windowWidth - horizontalPadding * 2));
  const maxAvailableHeight = Math.max(240, windowHeight - 20);

  const [dayKey, setDayKey] = React.useState(initialDayKey);
  const [showDatePicker, setShowDatePicker] = React.useState(false);
  const [selectedEffects, setSelectedEffects] = React.useState<string[]>([]);
  const [notes, setNotes] = React.useState('');
  const [severityMap, setSeverityMap] = React.useState<Record<string, string>>({});

  React.useEffect(() => {
    if (!visible) {
      setShowDatePicker(false);
      return;
    }

    const nextSelected = initialEffects.map((item) => item.effect);
    const nextSeverity: Record<string, string> = {};
    for (const item of initialEffects) {
      if (typeof item.severity === 'number') {
        nextSeverity[item.effect] = String(item.severity);
      }
    }

    setSelectedEffects(nextSelected);
    setSeverityMap(nextSeverity);
    setNotes(initialNotes);
    setDayKey(initialDayKey);
  }, [visible, initialEffects, initialNotes, initialDayKey]);

  const fieldContainerStyle = {
    borderWidth: 1.5,
    borderColor: colors.border,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    backgroundColor: colors.background,
    color: colors.text,
    fontSize: 14,
    flexGrow: 1,
    minWidth: 120,
  } as const;

  const toggleEffect = (effect: string) => {
    setSelectedEffects((prev) => (prev.includes(effect) ? prev.filter((item) => item !== effect) : [...prev, effect]));
  };

  const handleSave = () => {
    const payload = selectedEffects.map((effect) => {
      const raw = severityMap[effect] ?? '';
      const value = Number.parseInt(raw, 10);
      return Number.isNaN(value) ? { effect } : { effect, severity: value };
    });

    onSave({
      dayKey,
      sideEffects: payload,
      ...(notes.trim() ? { notes: notes.trim() } : {}),
    });
  };

  return (
    <>
      <SharedEditorModal
        visible={visible}
        title={t('health.day_editor_title').replace('{day}', `D${cycleDay}`)}
        onClose={onClose}
        width={sheetWidth}
        maxHeight={maxAvailableHeight}
        horizontalPadding={horizontalPadding}
        verticalPadding={verticalPadding}
        footer={
          <>
            <Button label={t('common.save')} onPress={handleSave} variant="edit" />
            {hasExistingEntry ? (
              <Button label={t('common.delete')} onPress={onDelete} variant="danger" style={{ marginTop: 8 }} />
            ) : null}
          </>
        }
      >
            {hasExistingEntry ? (
              <>
                <Text style={shared.label}>{t('health.history_date_label')}</Text>
                <TouchableOpacity style={shared.input} onPress={() => setShowDatePicker((v) => !v)} activeOpacity={0.75}>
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

            <View style={styles.chipWrap}>
              {sideEffects.map((effect) => {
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

            <Text style={shared.label}>{t('common.optional_note')}</Text>
            <TextInput style={shared.input} value={notes} onChangeText={setNotes} placeholderTextColor={colors.subtext} placeholder={t('common.optional_note')} />
      </SharedEditorModal>
      {visible ? <KeyboardToolbar /> : null}
    </>
  );
}

const styles = StyleSheet.create({
  chipWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 8,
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
