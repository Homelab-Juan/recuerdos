import { t } from '@/i18n';
import { Caption, Chip } from '@/shared/ui/components';
import { useTheme } from '@/shared/ui/theme';
import { View } from 'react-native';

import { useFinanceScope } from '../../hooks';

type ScopeValue = 'personal' | 'group';

type FinanceScopeFieldProps = {
  scope: ScopeValue;
  groupId: string | undefined;
  onScopeChange: (scope: ScopeValue) => void;
  onGroupIdChange: (groupId: string | undefined) => void;
};

export function FinanceScopeField({ scope, groupId, onScopeChange, onGroupIdChange }: FinanceScopeFieldProps) {
  const { colors } = useTheme();
  const { groups, hasGroups } = useFinanceScope();

  return (
    <View style={{ gap: 8 }}>
      <Caption color="subtext" style={{ letterSpacing: 1 }}>
        {t('finance.scope_label')}
      </Caption>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        <Chip selected={scope === 'personal'} onPress={() => onScopeChange('personal')}>
          <Caption style={{ color: colors.text, fontWeight: '600' }}>{t('finance.scope_personal')}</Caption>
        </Chip>
        <Chip selected={scope === 'group'} onPress={() => onScopeChange('group')}>
          <Caption style={{ color: colors.text, fontWeight: '600' }}>{t('finance.scope_group')}</Caption>
        </Chip>
      </View>

      {scope === 'group' ? (
        hasGroups ? (
          <View style={{ gap: 8 }}>
            <Caption color="subtext">{t('finance.group_selector')}</Caption>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {groups.map((group) => (
                <Chip key={group.id} selected={groupId === group.id} onPress={() => onGroupIdChange(group.id)}>
                  <Caption style={{ color: colors.text, fontWeight: '600' }}>{group.name}</Caption>
                </Chip>
              ))}
            </View>
          </View>
        ) : (
          <Caption color="subtext">{t('finance.no_groups_available')}</Caption>
        )
      ) : null}
    </View>
  );
}
