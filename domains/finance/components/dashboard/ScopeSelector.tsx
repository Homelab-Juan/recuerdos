import { View } from 'react-native';

import { t } from '@/i18n';
import { Chip, ThemedCard, TitleM } from '@/shared/ui/components';
import { Stack } from '@/shared/ui/layout';
import { useTheme } from '@/shared/ui/theme';

import { useFinanceScope } from '../../hooks';
import type { FinanceScope } from '../../types/finance.types';

const SCOPES: readonly FinanceScope[] = ['personal', 'all'];

export function FinanceScopeSelector() {
  const { colors } = useTheme();
  const { scope, setScope } = useFinanceScope();

  const availableScopes = SCOPES;

  return (
    <ThemedCard style={[styles.card, { borderColor: colors.border }]}>
      <Stack space={12}>
        <TitleM>{t('finance.scope_title')}</TitleM>
        <View style={styles.chipRow}>
          {availableScopes.map((item) => (
            <Chip
              key={item}
              selected={scope === item}
              onPress={() => setScope(item)}
            >
              {t(`finance.scope_${item}`)}
            </Chip>
          ))}
        </View>
      </Stack>
    </ThemedCard>
  );
}

export const ScopeSelector = FinanceScopeSelector;

const styles = {
  card: {
    borderWidth: 1,
  },
  chipRow: {
    flexDirection: 'row' as const,
    flexWrap: 'wrap' as const,
    gap: 8,
  },
};
