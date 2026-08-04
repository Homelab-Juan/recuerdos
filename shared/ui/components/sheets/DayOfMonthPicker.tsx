import { ChevronDown } from 'lucide-react-native';
import React, { useState } from 'react';
import { Pressable, View } from 'react-native';

import { Body } from '@/shared/ui/components/Typography';
import { useTheme } from '@/shared/ui/theme';

import { Sheet } from './Sheet';

type DayOfMonthPickerProps = {
  value: number;
  onChange: (value: number) => void;
  title: string;
  lastDayLabel: string;
  placeholder: string;
  cancelLabel: string;
  disabled?: boolean;
};

export function DayOfMonthPicker({
  value,
  onChange,
  title,
  lastDayLabel,
  placeholder,
  cancelLabel,
  disabled = false,
}: DayOfMonthPickerProps) {
  const { colors, tokens } = useTheme();
  const [open, setOpen] = useState(false);
  const selectedLabel = value === 0 ? lastDayLabel : value > 0 ? String(value) : placeholder;

  const select = (day: number) => {
    onChange(day);
    setOpen(false);
  };

  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={title}
        disabled={disabled}
        onPress={() => setOpen(true)}
        style={{
          minHeight: 48,
          borderWidth: 1,
          borderColor: open ? colors.primary : colors.border,
          borderRadius: tokens.radius.md,
          backgroundColor: colors.card,
          paddingHorizontal: 14,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          opacity: disabled ? 0.55 : 1,
        }}
      >
        <Body>{selectedLabel}</Body>
        <ChevronDown size={18} color={colors.subtext} />
      </Pressable>

      <Sheet
        visible={open}
        onClose={() => setOpen(false)}
        mode="edit"
        title={title}
        footerActions={{ cancel: { onPress: () => setOpen(false), label: cancelLabel } }}
      >
        <Pressable
          accessibilityRole="button"
          onPress={() => select(0)}
          style={{
            minHeight: 48,
            borderRadius: tokens.radius.md,
            borderWidth: 1,
            borderColor: value === 0 ? colors.primary : colors.border,
            backgroundColor: value === 0 ? colors.primarySoft : colors.card,
            alignItems: 'center',
            justifyContent: 'center',
            marginBottom: 12,
          }}
        >
          <Body style={{ fontWeight: '700' }}>{lastDayLabel}</Body>
        </Pressable>

        <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -4 }}>
          {Array.from({ length: 31 }, (_, index) => index + 1).map((day) => {
            const selected = value === day;
            return (
              <View key={day} style={{ width: '14.2857%', aspectRatio: 1, padding: 4 }}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={String(day)}
                  onPress={() => select(day)}
                  style={{
                    flex: 1,
                    alignItems: 'center',
                    justifyContent: 'center',
                    borderRadius: tokens.radius.md,
                    backgroundColor: selected ? colors.primary : colors.card,
                    borderWidth: 1,
                    borderColor: selected ? colors.primary : colors.border,
                  }}
                >
                  <Body style={{ color: selected ? colors.onPrimary : colors.text, fontWeight: selected ? '700' : '500' }}>
                    {day}
                  </Body>
                </Pressable>
              </View>
            );
          })}
        </View>
      </Sheet>
    </>
  );
}
