// ── Presupuesto tab content ────────────────────────────────────────────────
//
// The "Presupuesto" subtab of PresupuestoScreen. Lists the user's
// budgets (own + shared via the budget-root share cascade — see
// PR 3). Each row exposes:
//   - Set as active (the radio on the right)
//   - Rename (pencil icon → BudgetSettingsModal)
//   - Share (ShareEntitySheet, entityType="budget")
//   - Archive (trash icon → archiveBudget)
//
// A "Crear presupuesto" button at the bottom opens the
// CreateBudgetModal.
//
// The "Mi presupuesto" default is shown as the default name in
// the CreateBudgetModal prefill, localized at the call site.

import { Body, Button, Micro } from '@/ui/components';
import { DataCard } from '@/ui/components/DataCard';
import { Sheet } from '@/ui/components/sheets/Sheet';
import { useTheme } from '@/ui/theme';
import { Circle, CircleCheck, Edit2, Plus, Share2, Trash2 } from 'lucide-react-native';
import { useCallback, useState } from 'react';
import { Alert, Pressable, StyleSheet, TextInput, View } from 'react-native';

import { type Id, api } from '@/lib/convex/queries';
import { t, getLocale } from '@/i18n';
import {
  useActiveBudgetRow,
  useArchiveBudget,
  useBudgets,
  useCreateBudget,
  useSetActiveBudget,
  useUpdateBudget,
  type BudgetRow,
} from '../../hooks';
import { useViewer } from '@/hooks/useViewer';
import { ShareEntitySheet } from '../forms/ShareEntitySheet';

const DEFAULT_BUDGET_NAME_ES = 'Mi presupuesto';
const DEFAULT_BUDGET_NAME_EN = 'My budget';

function defaultBudgetName(): string {
  return getLocale().startsWith('es') ? DEFAULT_BUDGET_NAME_ES : DEFAULT_BUDGET_NAME_EN;
}

function CreateBudgetModal({
  visible,
  onClose,
}: {
  visible: boolean;
  onClose: () => void;
}) {
  const { colors } = useTheme();
  const { createBudget } = useCreateBudget();
  const { setActiveBudget } = useSetActiveBudget();
  const [name, setName] = useState(defaultBudgetName());
  const [busy, setBusy] = useState(false);

  const handleCreate = useCallback(async () => {
    if (busy) return;
    setBusy(true);
    try {
      const id = await createBudget({ name: name.trim() || defaultBudgetName() });
      await setActiveBudget({ budgetId: id });
      onClose();
    } catch (e) {
      Alert.alert(t('common.error'), String(e));
    } finally {
      setBusy(false);
    }
  }, [name, createBudget, setActiveBudget, onClose, busy]);

  return (
    <Sheet visible={visible} onClose={onClose} title={t('finance.budget_create')} mode="edit">
      <View style={styles.modalBody}>
        <Body color="subtext" style={styles.modalHint}>
          {t('finance.budget_create_hint')}
        </Body>
        <TextInput
          value={name}
          onChangeText={setName}
          placeholder={t('finance.budget_create_placeholder')}
          placeholderTextColor={colors.subtext}
          style={[
            styles.input,
            { borderColor: colors.border, color: colors.text, backgroundColor: colors.card },
          ]}
          autoFocus
        />
        <View style={styles.modalActions}>
          <Button
            variant="secondary"
            label={t('common.cancel')}
            onPress={onClose}
            disabled={busy}
            fullWidth={false}
          />
          <Button
            variant="primary"
            label={t('common.create')}
            onPress={handleCreate}
            disabled={busy || name.trim().length === 0}
            fullWidth={false}
          />
        </View>
      </View>
    </Sheet>
  );
}

function BudgetSettingsModal({
  visible,
  budget,
  onClose,
}: {
  visible: boolean;
  budget: BudgetRow | null;
  onClose: () => void;
}) {
  const { colors } = useTheme();
  const { updateBudget } = useUpdateBudget();
  const { archiveBudget } = useArchiveBudget();
  const [name, setName] = useState(budget?.name ?? '');
  const [busy, setBusy] = useState(false);

  // Reset the name input whenever the modal opens with a
  // different budget.
  const [seenBudgetId, setSeenBudgetId] = useState<string | null>(null);
  if (visible && budget && budget._id !== seenBudgetId) {
    setName(budget.name);
    setSeenBudgetId(budget._id);
  }
  if (!visible && seenBudgetId !== null) {
    setSeenBudgetId(null);
  }

  const handleSave = useCallback(async () => {
    if (busy || !budget) return;
    setBusy(true);
    try {
      await updateBudget({ budgetId: budget._id, name: name.trim() || budget.name });
      onClose();
    } catch (e) {
      Alert.alert(t('common.error'), String(e));
    } finally {
      setBusy(false);
    }
  }, [name, updateBudget, onClose, busy, budget]);

  const handleArchive = useCallback(() => {
    if (!budget) return;
    Alert.alert(
      t('finance.budget_archive'),
      t('finance.budget_archive_confirm'),
      [
        { text: t('common.cancel'), style: 'cancel' },
        {
          text: t('finance.budget_archive'),
          style: 'destructive',
          onPress: async () => {
            if (busy) return;
            setBusy(true);
            try {
              await archiveBudget({ budgetId: budget._id });
              onClose();
            } catch (e) {
              Alert.alert(t('common.error'), String(e));
            } finally {
              setBusy(false);
            }
          },
        },
      ],
    );
  }, [budget, archiveBudget, onClose, busy]);

  if (!budget) return null;

  return (
    <Sheet visible={visible} onClose={onClose} title={budget.name} mode="edit">
      <View style={styles.modalBody}>
        <TextInput
          value={name}
          onChangeText={setName}
          placeholder={t('finance.budget_create_placeholder')}
          placeholderTextColor={colors.subtext}
          style={[
            styles.input,
            { borderColor: colors.border, color: colors.text, backgroundColor: colors.card },
          ]}
          autoFocus
        />
        <View style={styles.modalActions}>
          <Button
            variant="secondary"
            label={t('common.cancel')}
            onPress={onClose}
            disabled={busy}
            fullWidth={false}
          />
          <Button
            variant="primary"
            label={t('common.save')}
            onPress={handleSave}
            disabled={busy || name.trim().length === 0}
            fullWidth={false}
          />
        </View>
        <Pressable
          onPress={handleArchive}
          disabled={busy}
          style={[styles.destructiveButton, { borderColor: colors.border }]}
        >
          <Trash2 size={16} color={colors.danger ?? '#dc2626'} />
          <Body style={{ color: colors.danger ?? '#dc2626', marginLeft: 8 }}>
            {t('finance.budget_archive')}
          </Body>
        </Pressable>
      </View>
    </Sheet>
  );
}

export function PresupuestoTabContent() {
  const { colors } = useTheme();
  const viewer = useViewer();
  const { budgets } = useBudgets();
  const { active } = useActiveBudgetRow();
  const { setActiveBudget } = useSetActiveBudget();
  const [createOpen, setCreateOpen] = useState(false);
  const [editingBudget, setEditingBudget] = useState<BudgetRow | null>(null);
  const [sharingBudget, setSharingBudget] = useState<BudgetRow | null>(null);
  const [busy, setBusy] = useState(false);

  const handleSetActive = useCallback(
    async (budget: BudgetRow) => {
      if (busy) return;
      setBusy(true);
      try {
        await setActiveBudget({ budgetId: budget._id });
      } catch (e) {
        Alert.alert(t('common.error'), String(e));
      } finally {
        setBusy(false);
      }
    },
    [busy, setActiveBudget],
  );

  const items = budgets ?? [];
  const isEmpty = items.length === 0;

  return (
    <View style={styles.container}>
      <Body color="subtext" style={styles.headerHint}>
        {active
          ? t('finance.presupuesto_active_summary').replace('{name}', active.name)
          : t('finance.no_active_budget')}
      </Body>

      {isEmpty ? (
        <View style={styles.emptyState}>
          <Micro color="subtext">{t('finance.no_budgets')}</Micro>
          <Button
            variant="primary"
            label={t('finance.budget_create')}
            onPress={() => setCreateOpen(true)}
            fullWidth={false}
          />
        </View>
      ) : (
        <View style={styles.list}>
          {items.map((b) => {
            const isActive = active?._id === b._id;
            const isOwn = b.userId === viewer?._id;
            return (
              <DataCard
                key={b._id}
                title={b.name}
                subtitle={
                  isActive
                    ? t('finance.budget_active_badge')
                    : isOwn
                      ? t('finance.budget_owned_by_you')
                      : t('finance.budget_owned_by').replace('{name}', b.sharedFrom ?? '')
                }
                trailing={
                  <Pressable
                    onPress={() => handleSetActive(b)}
                    disabled={busy || isActive}
                    hitSlop={8}
                    accessibilityRole="button"
                    accessibilityLabel={t('finance.budget_set_active')}
                    accessibilityState={{ selected: isActive }}
                  >
                    {isActive ? (
                      <CircleCheck size={24} color={colors.primary} />
                    ) : (
                      <Circle size={24} color={colors.subtext} />
                    )}
                  </Pressable>
                }
                actions={[
                  ...(isOwn
                    ? [
                        {
                          icon: <Edit2 size={16} />,
                          onPress: () => setEditingBudget(b),
                          accessibilityLabel: t('finance.budget_rename'),
                        },
                        {
                          icon: <Share2 size={16} />,
                          onPress: () => setSharingBudget(b),
                          accessibilityLabel: t('finance.budget_share'),
                        },
                      ]
                    : []),
                  ...(isOwn
                    ? [
                        {
                          icon: <Trash2 size={16} />,
                          tone: 'danger' as const,
                          onPress: () => {
                            Alert.alert(
                              t('finance.budget_archive'),
                              t('finance.budget_archive_confirm'),
                              [
                                { text: t('common.cancel'), style: 'cancel' },
                                {
                                  text: t('finance.budget_archive'),
                                  style: 'destructive',
                                  onPress: () => {
                                    setEditingBudget(b);
                                  },
                                },
                              ],
                            );
                          },
                          accessibilityLabel: t('finance.budget_archive'),
                        },
                      ]
                    : []),
                ]}
              />
            );
          })}
          <Button
            variant="primary"
            label={t('finance.budget_create')}
            onPress={() => setCreateOpen(true)}
            fullWidth={false}
          />
        </View>
      )}

      <CreateBudgetModal
        visible={createOpen}
        onClose={() => setCreateOpen(false)}
      />
      <BudgetSettingsModal
        visible={editingBudget !== null}
        budget={editingBudget}
        onClose={() => setEditingBudget(null)}
      />
      <ShareEntitySheet
        visible={sharingBudget !== null}
        onClose={() => setSharingBudget(null)}
        entity={sharingBudget ? { id: sharingBudget._id, name: sharingBudget.name } : null}
        entityType="budget"
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    paddingHorizontal: 4,
    gap: 12,
  },
  headerHint: {
    paddingHorizontal: 8,
  },
  list: {
    gap: 10,
  },
  emptyState: {
    paddingVertical: 24,
    gap: 12,
    alignItems: 'center',
  },
  modalBody: {
    paddingVertical: 12,
    gap: 12,
  },
  modalHint: {
    paddingHorizontal: 4,
  },
  input: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
  },
  modalActions: {
    flexDirection: 'row',
    gap: 8,
    justifyContent: 'flex-end',
  },
  destructiveButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 10,
    borderWidth: 1,
    borderRadius: 8,
    marginTop: 8,
  },
});
