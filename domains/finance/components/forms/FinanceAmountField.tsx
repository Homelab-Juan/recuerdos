import { Body } from '@/ui/components';
import { useTheme } from '@/ui/theme';
import { TextInput, View } from 'react-native';
import { devFinanceLog } from '../../devLog';

type FinanceAmountFieldProps = {
  value: string;
  onChangeText: (value: string) => void;
  placeholder?: string;
};

export function FinanceAmountField({ value, onChangeText, placeholder = '0,00' }: FinanceAmountFieldProps) {
  const { colors } = useTheme();

  devFinanceLog('FinanceAmountField_render', { value, valueType: typeof value, valueLength: value?.length, placeholder });

  const handleChangeText = (text: string) => {
    devFinanceLog('FinanceAmountField_changeText', { from: value, to: text });
    onChangeText(text);
  };

  return (
    <View style={styles.row}>
      <Body color="subtext" style={[styles.currencySymbol, { color: colors.subtext }]}>€</Body>
      <TextInput
        value={value}
        onChangeText={handleChangeText}
        placeholder={placeholder}
        placeholderTextColor={colors.subtext}
        keyboardType="numeric"
        inputMode="decimal"
        style={[styles.input, { color: colors.text }]}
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
    minHeight: 56,
    borderWidth: 0,
    borderRadius: 0,
    backgroundColor: 'transparent',
    fontSize: 48,
    fontWeight: '700' as const,
    letterSpacing: -1,
    textAlign: 'center' as const,
    paddingHorizontal: 0,
    paddingVertical: 8,
  },
};