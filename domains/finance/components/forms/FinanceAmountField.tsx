import { Body, Input } from '@/ui/components';
import { useTheme } from '@/ui/theme';
import { View } from 'react-native';

type FinanceAmountFieldProps = {
  value: string;
  onChangeText: (value: string) => void;
  placeholder?: string;
};

export function FinanceAmountField({ value, onChangeText, placeholder = '0,00' }: FinanceAmountFieldProps) {
  const { colors } = useTheme();

  return (
    <View style={styles.row}>
      <Body color="subtext" style={[styles.currencySymbol, { color: colors.subtext }]}>€</Body>
      <Input
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        keyboardType="decimal-pad"
        className="flex-1"
        style={styles.input}
      />
    </View>
  );
}

const styles = {
  row: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    marginBottom: 20,
    gap: 4,
  },
  currencySymbol: {
    fontSize: 28,
  },
  input: {
    minHeight: 0,
    borderWidth: 0,
    borderRadius: 0,
    backgroundColor: 'transparent',
    fontSize: 48,
    fontWeight: '700' as const,
    letterSpacing: -1,
    textAlign: 'center' as const,
    paddingHorizontal: 0,
    paddingVertical: 0,
  },
};