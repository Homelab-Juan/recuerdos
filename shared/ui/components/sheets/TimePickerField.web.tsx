import { Caption } from '@/shared/ui/components/Typography';
import { t } from '@/i18n';
import { useTheme } from '@/shared/ui/theme';
import { Clock } from 'lucide-react-native';
import React, { useRef } from 'react';
import { Pressable, View } from 'react-native';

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

export function TimePickerField({
  label,
  value,
  onChange,
  disabled,
  placeholder,
}: TimePickerFieldProps) {
  const { colors, tokens, themeName } = useTheme();
  // REMAINDER (Task 02): `colors` below is kept only for the icon `color` prop,
  // which takes a plain color value and cannot be className.
  const isModern = themeName !== 'cupcake';
  const inputRef = useRef<HTMLInputElement>(null);

  const handleWebChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value;
    if (raw) {
      onChange(raw);
    }
  };

  const handlePress = () => {
    if (!disabled) {
      inputRef.current?.showPicker();
    }
  };

  const displayText = value || (placeholder ?? t('common.select_time'));

  return (
    <View style={{ gap: SHEET_FIELD_GAP }}>
      {label ? <FieldLabel>{label}</FieldLabel> : null}
      <View style={{ position: 'relative' }}>
        <Pressable
          onPress={handlePress}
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
        <input
          ref={inputRef}
          type="time"
          value={value || ''}
          onChange={handleWebChange}
          disabled={disabled}
          style={{
            position: 'absolute',
            inset: 0,
            opacity: 0,
            pointerEvents: 'none',
          }}
        />
      </View>
    </View>
  );
}
