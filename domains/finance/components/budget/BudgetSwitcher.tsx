import { useCallback, useState } from 'react';
import { Alert, Pressable, StyleSheet, View } from 'react-native';
import { ChevronDown, RefreshCw } from 'lucide-react-native';
import { t } from '@/i18n';
import { Body, Button, Micro } from '@/shared/ui/components';
import { useTheme } from '@/shared/ui/theme';
import { shadowWithColor } from '@/shared/ui/theme/shadow';
import {
  useActiveBudgetRow,
  useBudgets,
  useSetActiveBudget,
  useSyncBudgetWithRecurrings,
} from '../../hooks';
import { CreateBudgetModal } from '../create/CreateBudgetModal';

export function BudgetSwitcher({ compact }: { compact?: boolean }) {
  // useTheme remainder: lucide icon `color` props take strings, not vars;
  // the active picker highlight is a translucent primary blend (no bridge var).
  const { colors } = useTheme();
  const { budgets } = useBudgets();
  const { active } = useActiveBudgetRow();
  const { setActiveBudget } = useSetActiveBudget();
  const syncBudget = useSyncBudgetWithRecurrings();
  const [showCreate, setShowCreate] = useState(false);
  const [showPicker, setShowPicker] = useState(false);
  const [busy, setBusy] = useState(false);
  const [syncing, setSyncing] = useState(false);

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

  const handleSync = useCallback(async () => {
    if (syncing || !active) return;
    setSyncing(true);
    try {
      await syncBudget({ budgetId: active._id });
      Alert.alert(t('finance.budget_sync_title'), t('finance.budget_sync_success'));
    } catch (e) {
      Alert.alert(t('common.error'), String(e));
    } finally {
      setSyncing(false);
    }
  }, [syncing, syncBudget, active, t]);

  const items = budgets ?? [];

  return (
    <View style={compact ? undefined : styles.container}>
      {compact ? (
        <Pressable
          onPress={handleSync}
          disabled={syncing || !active}
          className="border-border bg-card"
          style={[styles.syncButton, { opacity: syncing || !active ? 0.5 : 1 }]}
          accessibilityRole="button"
          accessibilityLabel={t('finance.budget_sync')}
        >
          <RefreshCw size={16} color={colors.subtext} />
        </Pressable>
      ) : (
        <>
          <Pressable
            onPress={() => setShowPicker((p) => !p)}
            accessibilityRole="button"
            className="border-border bg-card"
            style={styles.switcher}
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
          <Pressable
            onPress={handleSync}
            disabled={syncing || !active}
            className="border-border bg-card"
            style={[styles.syncButton, { opacity: syncing || !active ? 0.5 : 1 }]}
            accessibilityRole="button"
            accessibilityLabel={t('finance.budget_sync')}
          >
            <RefreshCw size={16} color={colors.subtext} />
          </Pressable>
          {showPicker ? (
            <View
              className="border-border bg-card"
              style={[styles.pickerDropdown, shadowWithColor(PICKER_DROPDOWN_SHADOW, colors.shadow)]}
            >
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
                      accessibilityRole="button"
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
        </>
      )}
    </View>
  );
}

// Geometry lives here; the theme's shadow colour is applied at the call site,
// because the web style collapses to a single `boxShadow` string that cannot
// take a partial colour override.
const PICKER_DROPDOWN_SHADOW = { offsetY: 4, radius: 8, elevation: 8, opacity: 0.15 } as const;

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
  syncButton: {
    width: 36,
    height: 36,
    borderRadius: 8,
    borderWidth: 1,
    justifyContent: 'center',
    alignItems: 'center',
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
