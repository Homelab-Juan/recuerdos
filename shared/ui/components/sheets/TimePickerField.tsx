import { Caption } from '@/shared/ui/components/Typography';
import { t } from '@/i18n';
import { useTheme } from '@/shared/ui/theme';
import { DateTimePicker } from '@expo/ui/community/datetime-picker';
import { Clock } from 'lucide-react-native';
import React from 'react';
import { Keyboard, Modal, Platform, Pressable, View } from 'react-native';

import { FieldLabel } from './FieldLabel';
import { SHEET_FIELD_GAP } from './tokens';

type TimePickerFieldProps = {
  label?: string;
  value: string | undefined | null;
  onChange: (hhmm: string) => void;
  disabled?: boolean;
  placeholder?: string;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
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
  open: controlledOpen,
  onOpenChange,
}: TimePickerFieldProps) {
  const { colors, tokens, themeName } = useTheme();
  // REMAINDER (Task 02): `colors` below is kept only for the icon `color` prop
  // and `DateTimePicker` `accentColor`, which take plain color values and
  // cannot be className.
  const isModern = themeName !== 'cupcake';
  const [internalOpen, setInternalOpen] = React.useState(false);

  const isControlled = controlledOpen !== undefined;
  const open = isControlled ? controlledOpen : internalOpen;

  const setOpen = React.useCallback(
    (next: boolean) => {
      if (!isControlled) setInternalOpen(next);
      onOpenChange?.(next);
    },
    [isControlled, onOpenChange],
  );

  const handleChange = (event: unknown, selected?: Date) => {
    if (Platform.OS !== 'ios') setOpen(false);
    if (selected && (event as { type?: string } | null)?.type !== 'dismissed') {
      onChange(dateToHHMM(selected));
    }
  };

  const handleDone = () => setOpen(false);
  const handleCancel = () => setOpen(false);

  const displayText = value || (placeholder ?? t('common.select_time'));

  return (
    <View style={{ gap: SHEET_FIELD_GAP }}>
      {label ? <FieldLabel>{label}</FieldLabel> : null}
      <Pressable
        onPress={() => { if (!disabled) { Keyboard.dismiss(); setOpen(true); } }}
        disabled={disabled}
        className="border-border bg-input-bg"
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          borderWidth: isModern ? 1 : 1.5,
          borderRadius: tokens.radius.md,
          paddingHorizontal: 12,
          paddingVertical: 11,
          minHeight: 44,
          opacity: disabled ? 0.6 : 1,
        }}
        accessibilityRole="button"
      >
        <Caption
          numberOfLines={1}
          color={value ? 'text' : 'subtext'}
          style={{
            flex: 1,
            fontWeight: value ? '600' : '500',
          }}
        >
          {displayText}
        </Caption>
        <Clock size={18} color={colors.subtext} />
      </Pressable>

      {open ? (
        <Modal transparent animationType="fade" onRequestClose={handleCancel}>
          <Pressable
            className="bg-black/40"
            style={{
              flex: 1,
              justifyContent: 'center',
              alignItems: 'center',
            }}
            onPress={handleCancel}
          >
            <Pressable
              onPress={() => {}}
              className="border-border bg-input-bg"
              style={{
                borderRadius: tokens.radius.md,
                borderWidth: 1.5,
                overflow: 'hidden',
                paddingBottom: 8,
                alignItems: 'center',
                width: '90%',
                maxWidth: 400,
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
              <Pressable
                onPress={handleDone}
                className="border-border bg-background"
                style={{
                  alignSelf: 'flex-end',
                  borderWidth: 1.5,
                  borderRadius: 999,
                  paddingHorizontal: 20,
                  paddingVertical: 8,
                  marginTop: 4,
                  marginRight: 12,
                }}
              >
                <Caption style={{ fontWeight: '700' }}>
                  {t('keyboard.done')}
                </Caption>
              </Pressable>
            </Pressable>
          </Pressable>
        </Modal>
      ) : null}
    </View>
  );
}
