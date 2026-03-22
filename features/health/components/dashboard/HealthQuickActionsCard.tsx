import type { HealthQuickAction } from '@/features/health/types/health.types';
import { t } from '@/src/i18n';
import { QuickActionCard, Section } from '@/ui/components';
import { Grid } from '@/ui/layout';
import { V } from '@/ui/theme/victorianTokens';
import { Activity, Droplets, HeartPulse, Scale, Stethoscope, Syringe } from 'lucide-react-native';
import React from 'react';

type HealthQuickActionsCardProps = {
  onSelectAction: (action: Exclude<HealthQuickAction, null>) => void;
  showInjectionActions?: boolean;
};

export function HealthQuickActionsCard({ onSelectAction, showInjectionActions = true }: HealthQuickActionsCardProps) {
  const actions: { key: Exclude<HealthQuickAction, null>; label: string; icon: React.ReactNode }[] = [
    { key: 'weight', label: t('health.quick_action_weight'), icon: <Scale size={16} color={ICON_COLOR} /> },
    { key: 'measurements', label: t('health.quick_action_measurements'), icon: <Activity size={16} color={ICON_COLOR} /> },
    { key: 'blood_pressure', label: t('health.quick_action_blood_pressure'), icon: <Stethoscope size={16} color={ICON_COLOR} /> },
    { key: 'glucose', label: t('health.quick_action_blood_glucose'), icon: <Droplets size={16} color={ICON_COLOR} /> },
  ];

  if (showInjectionActions) {
    actions.splice(2, 0,
      { key: 'injection', label: t('health.quick_action_injection'), icon: <Syringe size={16} color={ICON_COLOR} /> },
      { key: 'effects', label: t('health.quick_action_side_effects'), icon: <HeartPulse size={16} color={ICON_COLOR} /> },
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
            cardStyle={{ borderColor: V.goldDark, backgroundColor: V.creamLight }}
            onPress={() => onSelectAction(action.key)}
          />
        ))}
      </Grid>
    </Section>
  );
}

const ICON_COLOR = V.textMuted;
