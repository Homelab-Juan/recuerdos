import { useMemo } from 'react';
import { View } from 'react-native';
import { t } from '@/i18n';
import { Button, Caption, ThemedCard, TitleM } from '@/ui/components';
import { Stack } from '@/ui/layout';
import { useFinanceScope } from '../hooks';
import type { FinanceScope } from '../types/finance.types';

const SCOPES: readonly FinanceScope[] = ['personal', 'group', 'all'];

export function ScopeSelector() {
  const { scope, groupId, setScope, setGroupId, groups, hasGroups } = useFinanceScope();
  
  const availableScopes = useMemo(
    () => (hasGroups ? SCOPES : SCOPES.filter((item) => item !== 'group')),
    [hasGroups],
  );

  return (
    <ThemedCard>
      <Stack space={12}>
        <TitleM>{t('finance.scope_title')}</TitleM>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {availableScopes.map((item) => (
            <Button
              key={item}
              label={t(`finance.scope_${item}`)}
              variant={scope === item ? 'primary' : 'secondary'}
              fullWidth={false}
              onPress={() => setScope(item)}
            />
          ))}
        </View>

        {scope === 'group' && hasGroups ? (
          <>
            <Caption color="subtext">{t('finance.group_selector')}</Caption>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {(groups ?? []).map((group) => (
                <Button
                  key={group.id}
                  label={group.name}
                  variant={groupId === group.id ? 'primary' : 'secondary'}
                  fullWidth={false}
                  onPress={() => setGroupId(group.id)}
                />
              ))}
            </View>
          </>
        ) : null}
      </Stack>
    </ThemedCard>
  );
}
