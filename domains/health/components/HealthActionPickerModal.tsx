import type { HealthQuickAction } from '@/domains/health/types/health.types';
import { t } from '@/i18n';
import { Body, TitleM } from '@/shared/ui/components';
import { useTheme } from '@/shared/ui/theme';
import { Activity, Droplets, HeartPulse, Scale, Stethoscope, Syringe } from 'lucide-react-native';
import React from 'react';
import { Modal, Pressable, View } from 'react-native';

type HealthActionPickerModalProps = {
  visible: boolean;
  onClose: () => void;
  onSelectAction: (action: Exclude<HealthQuickAction, null>) => void;
  showInjectionActions?: boolean;
};

export function HealthActionPickerModal({
  visible,
  onClose,
  onSelectAction,
  showInjectionActions = true,
}: HealthActionPickerModalProps) {
  const { colors } = useTheme();
  const actions: { key: Exclude<HealthQuickAction, null>; label: string; icon: React.ReactNode }[] = [
    { key: 'weight', label: t('health.quick_action_weight'), icon: <Scale size={20} color={colors.subtext} /> },
    { key: 'measurements', label: t('health.quick_action_measurements'), icon: <Activity size={20} color={colors.subtext} /> },
    { key: 'blood_pressure', label: t('health.quick_action_blood_pressure'), icon: <Stethoscope size={20} color={colors.subtext} /> },
    { key: 'glucose', label: t('health.quick_action_blood_glucose'), icon: <Droplets size={20} color={colors.subtext} /> },
  ];

  if (showInjectionActions) {
    actions.splice(2, 0,
      { key: 'injection', label: t('health.quick_action_injection'), icon: <Syringe size={20} color={colors.subtext} /> },
      { key: 'effects', label: t('health.quick_action_side_effects'), icon: <HeartPulse size={20} color={colors.subtext} /> },
    );
  }

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <Pressable
        style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'center', alignItems: 'center' }}
        onPress={onClose}
      >
        <Pressable
          style={{
            backgroundColor: colors.card,
            borderRadius: 20,
            padding: 20,
            paddingTop: 24,
            width: '85%',
            maxWidth: 400,
          }}
          onPress={() => {}}
        >
          <View style={{ gap: 16 }}>
            <TitleM style={{ textAlign: 'center' }}>{t('health.quick_actions')}</TitleM>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
            {actions.map((action) => (
              <Pressable
                key={action.key}
                onPress={() => onSelectAction(action.key)}
                style={({ pressed }) => ({
                  flexBasis: '46%',
                  flexGrow: 1,
                  minWidth: 120,
                  padding: 16,
                  borderRadius: 16,
                  borderWidth: 1.5,
                  borderColor: colors.border,
                  backgroundColor: colors.actionEdit,
                  alignItems: 'center',
                  gap: 8,
                  opacity: pressed ? 0.85 : 1,
                })}
              >
                {action.icon}
                <Body style={{ fontWeight: '600', fontSize: 14, textAlign: 'center' }}>{action.label}</Body>
              </Pressable>
            ))}
          </View>
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
}
