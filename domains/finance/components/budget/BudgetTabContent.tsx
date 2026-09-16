// ── Presupuesto tab content ────────────────────────────────────────────────
//
// The "Presupuesto" subtab of BudgetScreen. Lists the user's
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
// The create modal starts with an empty name field and a generic hint
// placeholder (finding #25) — no pre-filled default budget name.
//
// Finding #7 (FULL_UI_AUDIT_FINDINGS §4.7): the "no budgets" empty state
// only renders for genuinely new accounts. `useEnsureDefaultBudget`
// auto-creates + activates + syncs a default budget when active
// recurring-derived planning data exists but no Budget row does, so
// accounts with a live implicit plan see it as a budget row (with
// working rename/archive) instead of the empty-state CTA. While the
// check is still settling we render a loading line, never the CTA.

import { Body, Button, IconButton, Micro, TitleM } from '@/shared/ui/components';
import { DataCard } from '@/shared/ui/components/DataCard';
import { Sheet } from '@/shared/ui/components/sheets/Sheet';
import { useTheme } from '@/shared/ui/theme';
import { Circle, CircleCheck, Copy, Edit2, RefreshCw, Share2, Trash2 } from 'lucide-react-native';
import { useCallback, useState } from 'react';
import { Alert, Pressable, StyleSheet, TextInput, View } from 'react-native';

import { t } from '@/i18n';
import { useConfirm } from '@/shared/ui/components/sheets/ConfirmDialogProvider';
import {
  useActiveBudgetRow,
  useArchiveBudget,
  useBudgets,
  useDuplicateBudget,
  useEnsureDefaultBudget,
  useSetActiveBudget,
  useSyncBudgetWithRecurrings,
  useUpdateBudget,
  type BudgetRow,
} from '../../hooks';
import { useViewer } from '@/lib/auth';
import { CreateBudgetModal } from '../create/CreateBudgetModal';
import { ShareEntitySheet } from '../forms/ShareEntitySheet';

function BudgetSettingsModal({
  visible,
  budget,
  onClose,
}: {
  visible: boolean;
  budget: BudgetRow | null;
  onClose: () => void;
}) {
  const { showConfirm } = useConfirm();
  // useTheme remainder: TextInput `placeholderTextColor` and lucide icon
  // `color` props take strings, not vars.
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
    const doArchive = async () => {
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
    };
    showConfirm({
      title: t('finance.budget_archive'),
      message: t('finance.budget_archive_confirm'),
      confirmLabel: t('finance.budget_archive'),
      destructive: true,
      onConfirm: doArchive,
    });
  }, [budget, archiveBudget, onClose, busy, showConfirm]);

  if (!budget) return null;

  return (
    <Sheet visible={visible} onClose={onClose} title={budget.name} mode="edit">
      <View style={styles.modalBody}>
        <TextInput
          value={name}
          onChangeText={setName}
          placeholder={t('finance.budget_create_placeholder')}
          placeholderTextColor={colors.subtext}
          className="border-border bg-card text-text"
          style={styles.input}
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
          className="border-border"
          style={styles.destructiveButton}
        >
          <Trash2 size={16} color={colors.danger} />
          <Body color="danger" style={{ marginLeft: 8 }}>
            {t('finance.budget_archive')}
          </Body>
        </Pressable>
      </View>
    </Sheet>
  );
}

export function BudgetTabContent() {
  const { showConfirm } = useConfirm();
  // useTheme remainder: DataCard `style` prop needs a JS color for the active
  // border; lucide icon `color` props take strings, not vars.
  const { colors } = useTheme();
  const viewer = useViewer();
  const { budgets, isLoading } = useBudgets();
  const { active } = useActiveBudgetRow();
  const { ensured } = useEnsureDefaultBudget();
  const { setActiveBudget } = useSetActiveBudget();
  const syncBudget = useSyncBudgetWithRecurrings();
  const [createOpen, setCreateOpen] = useState(false);
  const [editingBudget, setEditingBudget] = useState<BudgetRow | null>(null);
  const [sharingBudget, setSharingBudget] = useState<BudgetRow | null>(null);
  const [busy, setBusy] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const { duplicateBudget } = useDuplicateBudget();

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

  const handleSyncActive = useCallback(async () => {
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
  }, [syncing, syncBudget, active]);

  const handleDuplicate = useCallback(
    async (budget: BudgetRow) => {
      Alert.alert(
        t('finance.budget_duplicate'),
        t('finance.budget_duplicate_confirm'),
        [
          { text: t('common.cancel'), style: 'cancel' },
          {
            text: t('finance.budget_duplicate'),
            style: 'default',
            onPress: async () => {
              if (busy) return;
              setBusy(true);
              try {
                const newId = await duplicateBudget({ budgetId: budget._id });
                await setActiveBudget({ budgetId: newId });
              } catch (e) {
                Alert.alert(t('common.error'), String(e));
              } finally {
                setBusy(false);
              }
            },
          },
        ],
      );
    },
    [busy, duplicateBudget, setActiveBudget],
  );

  const items = budgets ?? [];
  const isEmpty = items.length === 0;
  // Finding #7: never show the "create your first" CTA while the default
  // budget check is still settling or the list is still loading — an
  // account with a live implicit plan must not see it, even transiently.
  const isResolving = isLoading || !ensured;

  return (
    <View style={styles.container}>
      <View style={styles.sectionHeader}>
        <View style={{ flex: 1 }}>
          <TitleM style={{ fontWeight: '700' }}>{t('finance.tab_plantillas')}</TitleM>
        </View>
        <Button
          variant="secondary"
          label={`+ ${t('finance.budget_create')}`}
          onPress={() => setCreateOpen(true)}
          fullWidth={false}
        />
      </View>
      {isResolving ? (
        <View style={styles.emptyState}>
          <Micro color="subtext">{t('common.loading')}</Micro>
        </View>
      ) : isEmpty ? (
        <View style={styles.emptyState}>
          <Micro color="subtext">{t('finance.no_budgets')}</Micro>
        </View>
      ) : (
        <View style={styles.list}>
          {items.map((b) => {
            const isActive = active?._id === b._id;
            const isOwn = String(b.userId) === String(viewer?._id);
            return (
              <DataCard
                key={b._id}
                title={b.name}
                density="compact"
                style={isActive ? { borderColor: colors.primary, borderWidth: 1.5 } : undefined}
                subtitle={
                  isActive
                    ? t('finance.budget_active_badge')
                    : isOwn
                      ? t('finance.budget_owned_by_you')
                      : t('finance.budget_owned_by').replace('{name}', b.sharedFromName ?? b.sharedFrom ?? '')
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
              >
                {/* Horizontal row of actions */}
                <View style={styles.actionsContainer}>
                  <IconButton
                    icon={<Edit2 size={16} />}
                    tone="edit"
                    onPress={() => setEditingBudget(b)}
                    accessibilityLabel={t('finance.budget_rename')}
                    style={styles.actionBtn}
                  />
                  <IconButton
                    icon={<Copy size={16} />}
                    tone="neutral"
                    onPress={() => handleDuplicate(b)}
                    accessibilityLabel={t('finance.budget_duplicate')}
                    style={styles.actionBtn}
                  />
                  {isActive && (
                    <IconButton
                      icon={<RefreshCw size={16} />}
                      tone="primary"
                      onPress={handleSyncActive}
                      accessibilityLabel={t('finance.budget_sync')}
                      style={styles.actionBtn}
                    />
                  )}
                  {isOwn && (
                    <IconButton
                      icon={<Share2 size={16} />}
                      tone="primary"
                      onPress={() => setSharingBudget(b)}
                      accessibilityLabel={t('finance.budget_share')}
                      style={styles.actionBtn}
                    />
                  )}
                  <IconButton
                    icon={<Trash2 size={16} />}
                    tone="danger"
                    onPress={() =>
                      showConfirm({
                        title: t('finance.budget_archive'),
                        message: t('finance.budget_archive_confirm'),
                        confirmLabel: t('finance.budget_archive'),
                        destructive: true,
                        onConfirm: () => setEditingBudget(b),
                      })
                    }
                    accessibilityLabel={t('finance.budget_archive')}
                    style={styles.actionBtn}
                  />
                </View>
              </DataCard>
            );
          })}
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
    gap: 12,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 4,
  },
  list: {
    gap: 10,
  },
  actionsContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 6,
    marginTop: 4,
  },
  actionBtn: {
    width: 32,
    height: 32,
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

