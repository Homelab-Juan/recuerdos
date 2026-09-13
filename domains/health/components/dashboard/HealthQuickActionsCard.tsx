import type { HealthQuickAction } from '@/domains/health/types/health.types';
import { t } from '@/i18n';
import { QuickActionCard, Section } from '@/shared/ui/components';
import { Grid } from '@/shared/ui/layout';
import { useTheme } from '@/shared/ui/theme';
import { Activity, Droplets, HeartPulse, Scale, Stethoscope, Syringe } from 'lucide-react-native';
import React from 'react';

type HealthQuickActionsCardProps = {
  onSelectAction: (action: Exclude<HealthQuickAction, null>) => void;
  showInjectionActions?: boolean;
};

export function HealthQuickActionsCard({ onSelectAction, showInjectionActions = true }: HealthQuickActionsCardProps) {
  // useTheme remainder: lucide icon `color` and QuickActionCard `cardStyle`
  // (a JS style prop on the shared primitive) take plain color values.
  const { colors } = useTheme();
  const actions: { key: Exclude<HealthQuickAction, null>; label: string; icon: React.ReactNode }[] = [
    { key: 'weight', label: t('health.quick_action_weight'), icon: <Scale size={16} color={colors.subtext} /> },
    { key: 'measurements', label: t('health.quick_action_measurements'), icon: <Activity size={16} color={colors.subtext} /> },
    { key: 'blood_pressure', label: t('health.quick_action_blood_pressure'), icon: <Stethoscope size={16} color={colors.subtext} /> },
    { key: 'glucose', label: t('health.quick_action_blood_glucose'), icon: <Droplets size={16} color={colors.subtext} /> },
  ];

  if (showInjectionActions) {
    actions.splice(2, 0,
      { key: 'injection', label: t('health.quick_action_injection'), icon: <Syringe size={16} color={colors.subtext} /> },
      { key: 'effects', label: t('health.quick_action_side_effects'), icon: <HeartPulse size={16} color={colors.subtext} /> },
    );
  }

  return (
    <Section title={t('health.quick_actions')}>
      <Grid>
        {actions.map((action) => (
          <QuickActionCard
            key={action.key}
            icon={action.icon}
            label={action.label}
            cardStyle={{ borderColor: colors.border, backgroundColor: colors.actionEdit }}
            onPress={() => onSelectAction(action.key)}
          />
        ))}
      </Grid>
    </Section>
  );
}

 
