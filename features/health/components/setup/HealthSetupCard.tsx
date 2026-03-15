import { t } from '@/src/i18n';
import { Badge, Body, Button, Caption, Card, Input } from '@/ui/components';
import { Stack } from '@/ui/layout';
import { useTheme } from '@/ui/theme';
import React from "react";
import { Pressable, View } from "react-native";

type HealthSetupCardProps = {
  currentWeight: string;
  onChangeCurrentWeight: (value: string) => void;
  goalWeight: string;
  onChangeGoalWeight: (value: string) => void;
  medication: string;
  onSelectMedication: (value: string) => void;
  medications: readonly string[];
  measurementFields: string[];
  onToggleMeasurementField: (field: string) => void;
  availableMeasurements: readonly string[];
  lossRate: string;
  onChangeLossRate: (value: string) => void;
  savingSetup: boolean;
  onSave: () => void;
  canConnectHealth?: boolean;
  connectingHealth?: boolean;
  onConnectHealth?: () => void;
  healthConnectionStatus?: 'unavailable' | 'connected' | 'failed';
  lastHealthSyncAt?: number;
  optionLabel: (domain: "medication" | "measurements", value: string) => string;
};

function SetupChip({
  label,
  selected,
  onPress,
}: {
  label: string;
  selected: boolean;
  onPress: () => void;
}) {
  const { colors, tokens } = useTheme();

  return (
    <Pressable
      style={{
        borderWidth: 1,
        borderColor: selected ? colors.primary : colors.border,
        backgroundColor: selected ? colors.primarySoft : colors.card,
        borderRadius: tokens.radius.xl,
        paddingHorizontal: 12,
        paddingVertical: 8,
      }}
      onPress={onPress}
    >
      <Caption style={{ color: selected ? colors.primary : colors.text, fontWeight: '600' }}>{label}</Caption>
    </Pressable>
  );
}

export function HealthSetupCard({
  currentWeight,
  onChangeCurrentWeight,
  goalWeight,
  onChangeGoalWeight,
  medication,
  onSelectMedication,
  medications,
  measurementFields,
  onToggleMeasurementField,
  availableMeasurements,
  lossRate,
  onChangeLossRate,
  savingSetup,
  onSave,
  canConnectHealth,
  connectingHealth,
  onConnectHealth,
  healthConnectionStatus,
  lastHealthSyncAt,
  optionLabel,
}: HealthSetupCardProps) {
  const { colors } = useTheme();

  const healthStatusText =
    healthConnectionStatus === 'connected'
      ? t('health.health_connected')
      : healthConnectionStatus === 'failed'
        ? t('health.health_connection_failed')
        : healthConnectionStatus === 'unavailable'
          ? t('health.health_unavailable_expo_go')
          : undefined;

  const lastSyncText =
    lastHealthSyncAt === undefined
      ? t('health.health_never_synced')
      : `${t('health.health_last_sync')}: ${new Date(lastHealthSyncAt).toLocaleString()}`;

  return (
    <Card>
      <Stack space={12}>
        <Input
          label={`${t("health.current_weight")} (${t("common.unit_kg")})`}
        value={currentWeight}
        onChangeText={onChangeCurrentWeight}
        keyboardType="decimal-pad"
        placeholder="88"
      />

        <Input
          label={`${t("health.goal_weight")} (${t("common.unit_kg")})`}
        value={goalWeight}
        onChangeText={onChangeGoalWeight}
        keyboardType="decimal-pad"
        placeholder="50"
      />

        <View className="gap-3">
          <Body>{t("health.medication")}</Body>
          <View className="flex-row flex-wrap gap-2">
            {medications.map((item) => (
              <SetupChip
                key={item}
                label={optionLabel("medication", item)}
                selected={medication === item}
                onPress={() => onSelectMedication(item)}
              />
            ))}
          </View>
        </View>

        <View className="gap-3">
          <Body>{t("health.track_measurements")}</Body>
          <View className="flex-row flex-wrap gap-2">
            {availableMeasurements.map((field) => (
              <SetupChip
                key={field}
                label={optionLabel("measurements", field)}
                selected={measurementFields.includes(field)}
                onPress={() => onToggleMeasurementField(field)}
              />
            ))}
          </View>
        </View>

        <Input
          label={`${t("health.weekly_target")} (${t("common.unit_kg")}/${t("common.week")})`}
        value={lossRate}
        onChangeText={onChangeLossRate}
        keyboardType="decimal-pad"
        placeholder="0.5"
      />

        <View className="flex-row items-center justify-between">
          <Badge label={measurementFields.length > 0 ? `${measurementFields.length} ${t('health.track_measurements').toLowerCase()}` : t('common.none')} tone="primary" />
          <Button label={savingSetup ? `${t("common.save")}...` : t("common.save")} onPress={onSave} disabled={savingSetup} fullWidth={false} />
        </View>
        {canConnectHealth && onConnectHealth ? (
          <View className="gap-2">
            <Button
              label={connectingHealth ? t('health.connecting_health') : t('health.connect_health')}
              onPress={onConnectHealth}
              disabled={Boolean(connectingHealth)}
              variant="secondary"
              fullWidth={false}
            />
            {healthStatusText ? <Caption color="subtext">{healthStatusText}</Caption> : null}
            <Caption color="subtext">{lastSyncText}</Caption>
          </View>
        ) : null}
        <Caption color="subtext" style={{ color: colors.subtext }}>
          {t("health.setup_subtitle")}
        </Caption>
      </Stack>
    </Card>
  );
}
