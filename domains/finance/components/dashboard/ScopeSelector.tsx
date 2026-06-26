import { useMemo } from 'react';
import { View } from 'react-native';

import { t } from '@/i18n';
import { Caption, Chip, ThemedCard, TitleM } from '@/shared/ui/components';
import { Stack } from '@/shared/ui/layout';
import { useTheme } from '@/shared/ui/theme';

import { useFinanceScope } from '../../hooks';
import type { FinanceScope } from '../../types/finance.types';

const SCOPES: readonly FinanceScope[] = ['personal', 'group', 'all'];

export function FinanceScopeSelector() {
  const { colors } = useTheme();
  const { scope, groupId, setScope, setGroupId, groups, hasGroups } = useFinanceScope();

  const availableScopes = useMemo(
    () => (hasGroups ? SCOPES : SCOPES.filter((item) => item !== 'group')),
    [hasGroups],
  );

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

        {scope === 'group' && hasGroups ? (
          <Stack space={8}>
            <Caption color="subtext">{t('finance.group_selector')}</Caption>
            <View style={styles.chipRow}>
              {(groups ?? []).map((group) => (
                <Chip
                  key={group.id}
                  selected={groupId === group.id}
                  onPress={() => setGroupId(group.id)}
                >
                  {group.name}
                </Chip>
              ))}
            </View>
          </Stack>
        ) : null}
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
