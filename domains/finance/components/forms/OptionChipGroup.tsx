import { Body, Chip } from '@/ui/components';
import { useTheme } from '@/ui/theme';
import { ChevronDown } from 'lucide-react-native';
import { View } from 'react-native';

type OptionChip = {
  value: string;
  label: string;
  description?: string;
};

type OptionChipGroupProps = {
  label: string;
  value: string | undefined;
  options: OptionChip[];
  onChange: (value: string) => void;
  emptyLabel?: string;
  hint?: string;
  showChevron?: boolean;
  selectedTint?: string;
  selectedBorderColor?: string;
  chipMinHeight?: number;
  chipPaddingHorizontal?: number;
  chipPaddingVertical?: number;
};

export function OptionChipGroup({
  label,
  value,
  options,
  onChange,
  emptyLabel,
  hint,
  showChevron,
  selectedTint,
  selectedBorderColor,
  chipMinHeight,
  chipPaddingHorizontal,
  chipPaddingVertical,
}: OptionChipGroupProps) {
  const { colors } = useTheme();

  return (
    <View style={{ gap: 4 }}>
      <Body color="subtext" style={{ letterSpacing: 1, fontWeight: '700', fontSize: 13 }}>
        {label}
      </Body>
      {options.length > 0 ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
          {options.map((option) => (
            <Chip
              key={option.value}
              selected={value === option.value}
              selectedBackgroundColor={selectedTint}
              style={{
                minHeight: chipMinHeight,
                paddingHorizontal: chipPaddingHorizontal,
                paddingVertical: chipPaddingVertical,
                borderColor: value === option.value
                  ? (selectedBorderColor ?? selectedTint ?? colors.primary)
                  : colors.border,
              }}
              onPress={() => onChange(option.value)}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                <Body style={{ color: colors.text, fontWeight: value === option.value ? '700' : '500' }}>{option.label}</Body>
                {showChevron && <ChevronDown size={12} color={colors.text} />}
              </View>
            </Chip>
          ))}
        </View>
      ) : emptyLabel ? (
        <Body color="subtext">{emptyLabel}</Body>
      ) : null}
      {hint ? <Body color="subtext">{hint}</Body> : null}
    </View>
  );
}
