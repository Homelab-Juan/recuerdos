import type { HealthQuickAction } from '@/domains/health/types/health.types';
import { t } from '@/i18n';
import { useWideLayout } from '@/shared/hooks';
import { Body } from '@/shared/ui/components';
import { Sheet } from '@/shared/ui/components/sheets/Sheet';
import { useTheme } from '@/shared/ui/theme';
import { Activity, Droplets, HeartPulse, Scale, Stethoscope, Syringe } from 'lucide-react-native';
import React from 'react';
import { Pressable, View } from 'react-native';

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
  // useTheme remainder: lucide icon `color` props take a plain color string, not a className.
  const { colors } = useTheme();
  // §7.10: 480px card on desktop; near-full-screen on narrow viewports.
  const wide = useWideLayout();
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
    <Sheet
      visible={visible}
      title={t('health.quick_actions')}
      onClose={onClose}
      mode="list"
      width={wide ? 480 : undefined}
    >
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
        {actions.map((action) => (
          <Pressable
            key={action.key}
            onPress={() => onSelectAction(action.key)}
            className="border-border bg-action-edit"
            style={({ pressed }) => ({
              flexBasis: '46%',
              flexGrow: 1,
              minWidth: 120,
              padding: 16,
              borderRadius: 16,
              borderWidth: 1.5,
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
    </Sheet>
  );
}
