import { Caption } from '@/ui/components/Typography';
import { t } from '@/i18n';
import { useTheme } from '@/ui/theme';
import { dayKeyToDate, formatDisplayDate, toDayKey } from '@/utils/dateUtils';
import DateTimePicker from '@react-native-community/datetimepicker';
import { Calendar } from 'lucide-react-native';
import React from 'react';
import { Platform, Pressable, View } from 'react-native';

import { FieldLabel } from './FieldLabel';
import { SHEET_FIELD_GAP } from './tokens';

type DatePickerFieldProps = {
  /**
   * Optional label rendered above the input. Omit when the field is
   * already wrapped in a SheetSection that supplies the label.
   */
  label?: string;
  value: string | undefined | null;
  onChange: (dayKey: string) => void;
  disabled?: boolean;
  placeholder?: string;
};

export function DatePickerField({
  label,
  value,
  onChange,
  disabled,
  placeholder,
}: DatePickerFieldProps) {
  const { colors, tokens, themeName } = useTheme();
  const isModern = themeName === 'modern';
  const [open, setOpen] = React.useState(false);

  const handleChange = (event: unknown, selected?: Date) => {
    if (Platform.OS !== 'ios') setOpen(false);
    if (selected && (event as { type?: string } | null)?.type !== 'dismissed') {
      onChange(toDayKey(selected));
    }
  };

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
          {value ? formatDisplayDate(value) : (placeholder ?? t('health.select_date'))}
        </Caption>
        <Calendar size={18} color={colors.subtext} />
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
            value={value ? dayKeyToDate(value) : new Date()}
            mode="date"
            display={Platform.OS === 'ios' ? 'inline' : 'default'}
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
