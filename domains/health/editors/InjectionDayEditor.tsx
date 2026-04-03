import { KeyboardToolbar } from '@/components/ui/KeyboardToolbar';
import { makeHealthSharedStyles } from '@/domains/health/styles/health.styles';
import { t } from '@/i18n';
import { Button, Chip, IconButton } from '@/ui/components';
import { PopupOverlay } from '@/ui/components/PopupOverlay';
import { useTheme } from '@/ui/theme';
import { dayKeyToDate, formatDisplayDate, toDayKey } from '@/utils/dateUtils';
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
              {t('health.day_editor_title').replace('{day}', `D${cycleDay}`)}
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
            {hasExistingEntry ? (
              <Button label={t('common.delete')} onPress={onDelete} variant="danger" style={{ marginTop: 8 }} />
            ) : null}
          </View>
        </Animated.View>
      </PopupOverlay>
      <KeyboardToolbar />
    </Modal>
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
