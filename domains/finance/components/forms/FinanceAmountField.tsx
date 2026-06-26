import { Body } from '@/shared/ui/components';
import { useTheme } from '@/shared/ui/theme';
import { TextInput, View } from 'react-native';
import { devFinanceLog } from '../../devLog';

type FinanceAmountFieldProps = {
  value: string;
  onChangeText: (value: string) => void;
  placeholder?: string;
  editable?: boolean;
};

export function FinanceAmountField({ value, onChangeText, placeholder = '0,00', editable = true }: FinanceAmountFieldProps) {
  const { colors } = useTheme();

  devFinanceLog('FinanceAmountField_render', { value, valueType: typeof value, valueLength: value?.length, placeholder, editable });

  const handleChangeText = (text: string) => {
    devFinanceLog('FinanceAmountField_changeText', { from: value, to: text });
    onChangeText(text);
  };

  return (
    <View style={styles.row}>
      <TextInput
        value={value}
        onChangeText={handleChangeText}
        placeholder={placeholder}
        placeholderTextColor={colors.subtext}
        editable={editable}
        keyboardType="numeric"
        inputMode="decimal"
        style={[styles.input, { color: colors.text, opacity: editable ? 1 : 0.6 }]}
      />
      <Body color="subtext" style={[styles.currencySymbol, { color: colors.subtext }]}>€</Body>
    </View>
  );
}

const styles = {
  row: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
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