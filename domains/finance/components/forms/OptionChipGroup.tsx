import { Body, Caption, Chip } from '@/ui/components';
import { useTheme } from '@/ui/theme';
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
};

export function OptionChipGroup({ label, value, options, onChange, emptyLabel, hint }: OptionChipGroupProps) {
  const { colors } = useTheme();

  return (
    <View style={{ gap: 8 }}>
      <Caption color="subtext" style={{ letterSpacing: 1 }}>
        {label}
      </Caption>
      {options.length > 0 ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {options.map((option) => (
            <Chip key={option.value} selected={value === option.value} onPress={() => onChange(option.value)}>
              <Body style={{ color: colors.text, fontWeight: '600' }}>{option.label}</Body>
            </Chip>
          ))}
        </View>
      ) : emptyLabel ? (
        <Caption color="subtext">{emptyLabel}</Caption>
      ) : null}
      {hint ? <Caption color="subtext">{hint}</Caption> : null}
    </View>
  );
}
