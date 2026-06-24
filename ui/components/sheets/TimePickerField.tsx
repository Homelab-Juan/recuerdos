import { Caption } from '@/ui/components/Typography';
import { t } from '@/i18n';
import { useTheme } from '@/ui/theme';
import DateTimePicker from '@react-native-community/datetimepicker';
import { Clock } from 'lucide-react-native';
import React from 'react';
import { Platform, Pressable, View } from 'react-native';

import { FieldLabel } from './FieldLabel';
import { SHEET_FIELD_GAP } from './tokens';

type TimePickerFieldProps = {
  /**
   * Optional label rendered above the input. Omit when the field is
   * already wrapped in a SheetSection that supplies the label.
   */
  label?: string;
  value: string | undefined | null;
  onChange: (hhmm: string) => void;
  disabled?: boolean;
  placeholder?: string;
};

function getCurrentHHMM(): Date {
  const now = new Date();
  now.setSeconds(0, 0);
  return now;
}

function hhmmToDate(hhmm: string | undefined | null): Date {
  if (!hhmm) return getCurrentHHMM();
  const parts = hhmm.split(':');
  const h = Number(parts[0]) || 0;
  const m = Number(parts[1]) || 0;
  const d = new Date();
  d.setHours(h, m, 0, 0);
  return d;
}

function dateToHHMM(date: Date): string {
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

export function TimePickerField({
  label,
  value,
  onChange,
  disabled,
  placeholder,
}: TimePickerFieldProps) {
  const { colors, tokens, themeName } = useTheme();
  const isModern = themeName === 'modern';
  const [open, setOpen] = React.useState(false);

  const handleChange = (event: unknown, selected?: Date) => {
    if (Platform.OS !== 'ios') setOpen(false);
    if (selected && (event as { type?: string } | null)?.type !== 'dismissed') {
      onChange(dateToHHMM(selected));
    }
  };

  const displayText = value || (placeholder ?? t('finance.transaction_time_placeholder'));

  return (
    <View style={{ gap: SHEET_FIELD_GAP }}>
      {label ? <FieldLabel>{label}</FieldLabel> : null}
      <Pressable
        onPress={() => !disabled && setOpen((v) => !v)}
        disabled={disabled}
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          borderWidth: isModern ? 1 : 1.5,
          borderColor: colors.border,
          borderRadius: tokens.radius.md,
          backgroundColor: colors.card,
          paddingHorizontal: 12,
          paddingVertical: 11,
          minHeight: 44,
          opacity: disabled ? 0.6 : 1,
        }}
        accessibilityRole="button"
      >
        <Caption
          numberOfLines={1}
          style={{
            flex: 1,
            color: value ? colors.text : colors.subtext,
            fontWeight: value ? '600' : '500',
          }}
        >
          {displayText}
        </Caption>
        <Clock size={18} color={colors.subtext} />
      </Pressable>
      {open ? (
        <View
          style={{
            borderRadius: tokens.radius.md,
            borderWidth: 1.5,
            borderColor: colors.border,
            backgroundColor: colors.card,
            overflow: 'hidden',
            paddingBottom: 8,
            alignItems: 'center',
          }}
        >
          <DateTimePicker
            value={hhmmToDate(value)}
            mode="time"
            display={Platform.OS === 'ios' ? 'spinner' : 'default'}
            is24Hour
            themeVariant="light"
            accentColor={colors.primary}
            style={{ width: '100%' }}
            onChange={handleChange}
          />
          {Platform.OS === 'ios' ? (
            <Pressable
              onPress={() => setOpen(false)}
              style={{
                alignSelf: 'flex-end',
                borderWidth: 1.5,
                borderColor: colors.border,
                backgroundColor: colors.background,
                borderRadius: 999,
                paddingHorizontal: 20,
                paddingVertical: 8,
                marginTop: 4,
                marginRight: 12,
              }}
            >
              <Caption style={{ color: colors.text, fontWeight: '700' }}>
                {t('keyboard.done')}
              </Caption>
            </Pressable>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}
