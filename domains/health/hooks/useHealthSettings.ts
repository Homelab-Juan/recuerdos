import { useCachedQuery } from '@/shared/hooks/useCachedQuery';
import { useConvexMutation } from '@/lib/convex/mutations';
import { api } from '@/lib/convex/queries';
import { toDayKey } from '@/shared/utils/dateUtils';
import { parseLocalizedDecimal } from '@/shared/utils/numberUtils';
import { useCallback, useEffect, useState } from 'react';

const DEFAULT_MEDICATIONS = [
  'mounjaro',
  'ozempic',
  'wegovy',
  'zepbound',
  'semaglutide',
  'tirzepatide',
  'none',
] as const;

const DEFAULT_MEASUREMENT_FIELDS = [
  'body_fat',
  'waist',
  'hips',
  'chest',
  'arms',
  'thighs',
  'calves',
  'neck',
] as const;

export function useHealthSettings() {
  const todayKey = toDayKey(new Date());
  const setup = useCachedQuery(api["health/dashboard"].getSetupState, {});
  const refData = useCachedQuery(api["health/dashboard"].getReferenceData, {});
  const saveSetupMutation = useConvexMutation(api["health/weight"].saveSetup);

  const [savingSetup, setSavingSetup] = useState(false);

  const [currentWeight, setCurrentWeight] = useState('');
  const [dailyCaloriesGoal, setDailyCaloriesGoal] = useState('');
  const [goalWeight, setGoalWeight] = useState('');
  const [lossRate, setLossRate] = useState('0.5');
  const [medication, setMedication] = useState<string>('none');
  const [measurementFields, setMeasurementFields] = useState<string[]>([]);

  const medications = (refData?.medications ?? DEFAULT_MEDICATIONS) as readonly string[];
  const availableMeasurements = (refData?.measurementFields ?? DEFAULT_MEASUREMENT_FIELDS) as readonly string[];

  useEffect(() => {
    if (!setup) return;
    if (setup.currentWeight !== undefined) setCurrentWeight(String(setup.currentWeight));
    setDailyCaloriesGoal(setup.dailyGoalCalories !== undefined ? String(setup.dailyGoalCalories) : '');
    if (setup.goalWeight !== undefined) setGoalWeight(String(setup.goalWeight));
    if (setup.desiredLossRate !== undefined) setLossRate(String(setup.desiredLossRate));
    setMedication(setup.medication ?? 'none');
    setMeasurementFields(setup.measurementFields ?? []);
  }, [setup]);

  const toggleMeasureField = useCallback((field: string) => {
    setMeasurementFields((prev) =>
      prev.includes(field) ? prev.filter((item) => item !== field) : [...prev, field],
    );
  }, []);

  const handleSaveSetup = useCallback(async () => {
    const cw = parseLocalizedDecimal(currentWeight);
    const gw = parseLocalizedDecimal(goalWeight);
    const rate = parseLocalizedDecimal(lossRate);
    const parsedDailyCaloriesGoal = dailyCaloriesGoal.trim()
      ? Number.parseInt(dailyCaloriesGoal.trim(), 10)
      : null;

    if (Number.isNaN(cw) || Number.isNaN(gw) || Number.isNaN(rate)) return;
    if (
      parsedDailyCaloriesGoal !== null &&
      (Number.isNaN(parsedDailyCaloriesGoal) || parsedDailyCaloriesGoal <= 0)
    ) {
      return;
    }

    setSavingSetup(true);
    try {
      await saveSetupMutation({
        currentWeight: cw,
        goalWeight: gw,
        desiredLossRate: rate,
        dailyGoalCalories: parsedDailyCaloriesGoal,
        medication: medication as 'mounjaro' | 'ozempic' | 'wegovy' | 'zepbound' | 'semaglutide' | 'tirzepatide' | 'none',
        measurementFields,
        dayKey: todayKey,
      });
    } finally {
      setSavingSetup(false);
    }
  }, [saveSetupMutation, currentWeight, goalWeight, lossRate, dailyCaloriesGoal, medication, measurementFields, todayKey]);

  return {
    isLoading: !setup,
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
  };
}
