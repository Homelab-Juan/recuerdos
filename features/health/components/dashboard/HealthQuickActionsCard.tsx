import type { HealthQuickAction } from '@/features/health/types/health.types';
import { t } from '@/src/i18n';
import { QuickActionCard, Section } from '@/ui/components';
import { Grid } from '@/ui/layout';
import { Activity, Footprints, HeartPulse, Scale, Stethoscope, Syringe } from 'lucide-react-native';
import React from 'react';

type HealthQuickActionsCardProps = {
  onSelectAction: (action: Exclude<HealthQuickAction, null>) => void;
  showInjectionActions?: boolean;
};

export function HealthQuickActionsCard({ onSelectAction, showInjectionActions = true }: HealthQuickActionsCardProps) {
  const actions: { key: Exclude<HealthQuickAction, null>; label: string; icon: React.ReactNode }[] = [
    { key: 'weight', label: t('health.log_weight'), icon: <Scale size={18} color={ICON_COLOR} /> },
    { key: 'steps', label: t('health.log_steps'), icon: <Footprints size={18} color={ICON_COLOR} /> },
    { key: 'measurements', label: t('health.log_measurements'), icon: <Activity size={18} color={ICON_COLOR} /> },
    { key: 'blood_pressure', label: t('health.log_blood_pressure'), icon: <Stethoscope size={18} color={ICON_COLOR} /> },
    { key: 'glucose', label: t('health.log_blood_glucose'), icon: <Activity size={18} color={ICON_COLOR} /> },
  ];

  if (showInjectionActions) {
    actions.splice(2, 0,
      { key: 'injection', label: t('health.log_injection'), icon: <Syringe size={18} color={ICON_COLOR} /> },
      { key: 'effects', label: t('health.log_side_effects'), icon: <HeartPulse size={18} color={ICON_COLOR} /> },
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
            onPress={() => onSelectAction(action.key)}
          />
        ))}
      </Grid>
    </Section>
  );
}

const ICON_COLOR = '#64748b';
