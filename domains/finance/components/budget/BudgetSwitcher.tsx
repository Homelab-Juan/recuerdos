import { useCallback, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { ChevronDown } from 'lucide-react-native';
import { t } from '@/i18n';
import { Body, Button, Micro } from '@/shared/ui/components';
import { useTheme } from '@/shared/ui/theme';
import {
  useActiveBudgetRow,
  useBudgets,
  useSetActiveBudget,
} from '../../hooks';
import { CreateBudgetModal } from '../create/CreateBudgetModal';

export function BudgetSwitcher() {
  const { colors } = useTheme();
  const { budgets } = useBudgets();
  const { active } = useActiveBudgetRow();
  const { setActiveBudget } = useSetActiveBudget();
  const [showCreate, setShowCreate] = useState(false);
  const [showPicker, setShowPicker] = useState(false);
  const [busy, setBusy] = useState(false);

  const handleSelect = useCallback(
    async (budgetId: string) => {
      if (busy) return;
      setBusy(true);
      try {
        await setActiveBudget({ budgetId: budgetId as any });
        setShowPicker(false);
      } catch {
      } finally {
        setBusy(false);
      }
    },
    [busy, setActiveBudget],
  );

  const items = budgets ?? [];

  return (
    <View style={styles.container}>
      <Pressable
        onPress={() => setShowPicker((p) => !p)}
        style={[styles.switcher, { borderColor: colors.border, backgroundColor: colors.card }]}
      >
        <Body numberOfLines={1} style={styles.switcherLabel}>
          {active ? active.name : t('finance.no_active_budget')}
        </Body>
        <ChevronDown size={16} color={colors.subtext} />
      </Pressable>
      <Button
        variant="secondary"
        label={`+ ${t('finance.budget_create')}`}
        fullWidth={false}
        onPress={() => setShowCreate(true)}
      />
      {showPicker ? (
        <View style={[styles.pickerDropdown, { borderColor: colors.border, backgroundColor: colors.card }]}>
          {items.length === 0 ? (
            <View style={styles.emptyItem}>
              <Micro color="subtext">{t('finance.no_budgets')}</Micro>
            </View>
          ) : (
            items.map((b) => {
              const isActive = active?._id === b._id;
              return (
                <Pressable
                  key={b._id}
                  onPress={() => handleSelect(b._id)}
                  style={[styles.pickerItem, isActive && { backgroundColor: colors.primary + '18' }]}
                >
                  <Body
                    numberOfLines={1}
                    style={[styles.pickerItemLabel, isActive && { fontWeight: '700' }]}
                  >
                    {b.name}
                  </Body>
                  {isActive ? (
                    <Micro color="primary" style={styles.activeBadge}>
                      {t('finance.budget_active_badge')}
                    </Micro>
                  ) : null}
                </Pressable>
              );
            })
          )}
        </View>
      ) : null}
      <CreateBudgetModal visible={showCreate} onClose={() => setShowCreate(false)} />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    position: 'relative',
    zIndex: 100,
    flexDirection: 'row',
    gap: 8,
    alignItems: 'center',
  },
  switcher: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 8,
    borderWidth: 1,
    gap: 8,
  },
  switcherLabel: {
    flex: 1,
  },
  pickerDropdown: {
    position: 'absolute',
    top: '100%',
    left: 0,
    right: 0,
    marginTop: 4,
    borderRadius: 8,
    borderWidth: 1,
    zIndex: 200,
    elevation: 8,
    shadowColor: '#000',
    shadowOpacity: 0.15,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 4 },
  },
  pickerItem: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 10,
    paddingHorizontal: 12,
  },
  pickerItemLabel: {
    flex: 1,
  },
  activeBadge: {
    marginLeft: 8,
  },
  emptyItem: {
    paddingVertical: 16,
    alignItems: 'center',
  },
});
