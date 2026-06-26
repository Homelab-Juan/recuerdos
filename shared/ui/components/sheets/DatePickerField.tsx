import { Caption } from '@/shared/ui/components/Typography';
import { t } from '@/i18n';
import { useTheme } from '@/shared/ui/theme';
import { dayKeyToDate, formatDisplayDate, toDayKey } from '@/shared/utils/dateUtils';
import { DateTimePicker } from '@expo/ui/community/datetime-picker';
import { Calendar } from 'lucide-react-native';
import React from 'react';
import { Modal, Platform, Pressable, View } from 'react-native';

import { FieldLabel } from './FieldLabel';
import { SHEET_FIELD_GAP } from './tokens';

type DatePickerFieldProps = {
  label?: string;
  value: string | undefined | null;
  onChange: (dayKey: string) => void;
  disabled?: boolean;
  placeholder?: string;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
};

export function DatePickerField({
  label,
  value,
  onChange,
  disabled,
  placeholder,
  open: controlledOpen,
  onOpenChange,
}: DatePickerFieldProps) {
  const { colors, tokens, themeName } = useTheme();
  const isModern = themeName === 'modern';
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

  const handleChange = (_event: unknown, selected?: Date) => {
    if (Platform.OS !== 'ios') setOpen(false);
    if (selected) {
      onChange(toDayKey(selected));
    }
  };

  const handleDone = () => setOpen(false);
  const handleCancel = () => setOpen(false);

  return (
    <View style={{ gap: SHEET_FIELD_GAP }}>
      {label ? <FieldLabel>{label}</FieldLabel> : null}
      <Pressable
        onPress={() => !disabled && setOpen(true)}
        disabled={disabled}
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          borderWidth: isModern ? 1 : 1.5,
          borderColor: colors.border,
          borderRadius: tokens.radius.md,
          backgroundColor: colors.inputBg,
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
          {value ? formatDisplayDate(value) : (placeholder ?? t('common.select_date'))}
        </Caption>
        <Calendar size={18} color={colors.subtext} />
      </Pressable>

      {open ? (
        <Modal transparent animationType="fade" onRequestClose={handleCancel}>
          <Pressable
            style={{
              flex: 1,
              justifyContent: 'center',
              alignItems: 'center',
              backgroundColor: 'rgba(0,0,0,0.4)',
            }}
            onPress={handleCancel}
          >
            <Pressable
              onPress={() => {}}
              style={{
                borderRadius: tokens.radius.md,
                borderWidth: 1.5,
                borderColor: colors.border,
                backgroundColor: colors.inputBg,
                overflow: 'hidden',
                paddingBottom: 8,
                alignItems: 'center',
                width: '90%',
                maxWidth: 400,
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
              <Pressable
                onPress={handleDone}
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
            </Pressable>
          </Pressable>
        </Modal>
      ) : null}
    </View>
  );
}

export type DatePickerModalProps = {
  value: string | undefined | null;
  onChange: (dayKey: string) => void;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
};

export function DatePickerModal({
  value,
  onChange,
  open: controlledOpen,
  onOpenChange,
}: DatePickerModalProps) {
  const { colors, tokens, themeName } = useTheme();
  const isModern = themeName === 'modern';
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

  const handleChange = (_event: unknown, selected?: Date) => {
    if (Platform.OS !== 'ios') setOpen(false);
    if (selected) {
      onChange(toDayKey(selected));
    }
  };

  const handleDone = () => setOpen(false);
  const handleCancel = () => setOpen(false);

  return (
    <Modal transparent animationType="fade" onRequestClose={handleCancel}>
      <Pressable
        style={{
          flex: 1,
          justifyContent: 'center',
          alignItems: 'center',
          backgroundColor: 'rgba(0,0,0,0.4)',
        }}
        onPress={handleCancel}
      >
        <Pressable
          onPress={() => {}}
          style={{
            borderRadius: tokens.radius.md,
            borderWidth: 1.5,
            borderColor: colors.border,
            backgroundColor: colors.inputBg,
            overflow: 'hidden',
            paddingBottom: 8,
            alignItems: 'center',
            width: '90%',
            maxWidth: 400,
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
          <Pressable
            onPress={handleDone}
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
        </Pressable>
      </Pressable>
    </Modal>
  );
}
