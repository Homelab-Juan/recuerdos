import { useCallback, useState } from 'react';
import { Alert, StyleSheet, Switch, TextInput, View } from 'react-native';
import { t, getLocale } from '@/i18n';
import { Body, Button } from '@/shared/ui/components';
import { Sheet } from '@/shared/ui/components/sheets/Sheet';
import { useTheme } from '@/shared/ui/theme';
import { useCreateBudget, useSetActiveBudget } from '../../hooks';

const DEFAULT_BUDGET_NAME_ES = 'Mi presupuesto';
const DEFAULT_BUDGET_NAME_EN = 'My budget';

function defaultBudgetName(): string {
  return getLocale().startsWith('es') ? DEFAULT_BUDGET_NAME_ES : DEFAULT_BUDGET_NAME_EN;
}

export type CreateBudgetModalProps = {
  visible: boolean;
  onClose: () => void;
};

export function CreateBudgetModal({ visible, onClose }: CreateBudgetModalProps) {
  const { colors } = useTheme();
  const { createBudget } = useCreateBudget();
  const { setActiveBudget } = useSetActiveBudget();
  const [name, setName] = useState(defaultBudgetName());
  const [skipAutoCreate, setSkipAutoCreate] = useState(false);
  const [busy, setBusy] = useState(false);

  const handleCreate = useCallback(async () => {
    if (busy) return;
    setBusy(true);
    try {
      const id = await createBudget({
        name: name.trim() || defaultBudgetName(),
        skipAutoCreate,
      });
      await setActiveBudget({ budgetId: id });
      onClose();
    } catch (e) {
      Alert.alert(t('common.error'), String(e));
    } finally {
      setBusy(false);
    }
  }, [name, createBudget, skipAutoCreate, setActiveBudget, onClose, busy]);

  return (
    <Sheet visible={visible} onClose={onClose} title={t('finance.budget_create')} mode="edit">
      <View style={styles.modalBody}>
        <Body color="subtext" style={styles.modalHint}>
          {t('finance.budget_create_hint')}
        </Body>
        <View style={styles.toggleRow}>
          <Body style={styles.toggleLabel}>
            {t('finance.budget_create_skip_auto')}
          </Body>
          <Switch
            value={skipAutoCreate}
            onValueChange={setSkipAutoCreate}
            trackColor={{ false: colors.border, true: colors.primary }}
            thumbColor={skipAutoCreate ? '#fff' : colors.subtext}
          />
        </View>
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

const styles = StyleSheet.create({
  modalBody: {
    paddingVertical: 12,
    gap: 12,
  },
  modalHint: {
    paddingHorizontal: 4,
  },
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 4,
  },
  toggleLabel: {
    flex: 1,
    marginRight: 12,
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
});
