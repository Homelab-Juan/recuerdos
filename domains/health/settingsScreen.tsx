import { useHealthSettings } from '@/domains/health/hooks/useHealthSettings';
import { useKeyboardAction } from '@/components/ui/KeyboardToolbar';
import { t } from '@/i18n';
import { Body, ScreenHeader } from '@/ui/components';
import { Screen, Stack } from '@/ui/layout';
import { HealthSetupCard } from './components/setup/HealthSetupCard';
import { View } from 'react-native';

function optionLabel(domain: 'medication' | 'measurements', value: string): string {
  return t(`${domain}.${value}`);
}

export function HealthSettingsScreen() {
  const {
    isLoading,
    medications,
    availableMeasurements,
    savingSetup,
    currentWeight,
    dailyCaloriesGoal,
    goalWeight,
    lossRate,
    medication,
    measurementFields,
    setCurrentWeight,
    setDailyCaloriesGoal,
    setGoalWeight,
    setLossRate,
    setMedication,
    toggleMeasureField,
    handleSaveSetup,
  } = useHealthSettings();

  useKeyboardAction(t('keyboard.done'), () => {});

  if (isLoading) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: 'transparent' }}>
        <Body>{t('health.loading')}</Body>
      </View>
    );
  }

  return (
    <Screen scrollable keyboardAware bottomOffset={79} safeAreaEdges={['left', 'right']} padded={false} contentClassName="px-4 pt-4 pb-7">
      <Stack space={16}>
        <ScreenHeader title={t('health.settings')} variant="title" />
        <HealthSetupCard
          currentWeight={currentWeight}
          onChangeCurrentWeight={setCurrentWeight}
          dailyCaloriesGoal={dailyCaloriesGoal}
          onChangeDailyCaloriesGoal={setDailyCaloriesGoal}
          goalWeight={goalWeight}
          onChangeGoalWeight={setGoalWeight}
          medication={medication}
          onSelectMedication={setMedication}
          medications={medications}
          measurementFields={measurementFields}
          onToggleMeasurementField={toggleMeasureField}
          availableMeasurements={availableMeasurements}
          lossRate={lossRate}
          onChangeLossRate={setLossRate}
          savingSetup={savingSetup}
          onSave={() => void handleSaveSetup()}
          optionLabel={optionLabel}
        />
      </Stack>
    </Screen>
  );
}
