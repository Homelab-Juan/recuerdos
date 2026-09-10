import { useWriteCount } from '@/lib/repositories/writeCounter';
import { useCurrentUserId } from '@/lib/auth';
import { trackerRepository, eventRepository } from '@/lib/repositories';
import { toDayKey } from '@/shared/utils/dateUtils';
import { parseLocalizedDecimal } from '@/shared/utils/numberUtils';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { queryRuntime, useQueryRuntime } from '@/lib/queryRuntime';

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

export function getNextMeasurementFields(current: readonly string[], field: string): string[] {
  return current.includes(field)
    ? current.filter((item) => item !== field)
    : [...current, field];
}

function sameStringSet(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((value) => right.includes(value));
}

// (user_id, type) is UNIQUE on health_trackers: a cross-device offline-setup
// race can slip a second same-type tracker in between our snapshot list()
// and create(). A unique violation therefore means "we lost the race" —
// callers re-read the winner instead of failing the save.
export function isUniqueViolation(err: unknown): boolean {
  if (err !== null && typeof err === 'object' && 'code' in err) {
    if ((err as { code?: unknown }).code === 'SQLITE_CONSTRAINT_UNIQUE') return true;
  }
  const msg = err instanceof Error ? err.message : String(err);
  return msg.includes('UNIQUE constraint failed');
}

const DEFAULT_MEDICATION_NAMES = [
  'mounjaro',
  'ozempic',
  'wegovy',
  'zepbound',
  'semaglutide',
  'tirzepatide',
] as const;

type MedicationOption = (typeof DEFAULT_MEDICATIONS)[number];

function coerceMedication(value: string): MedicationOption {
  if ((DEFAULT_MEDICATION_NAMES as readonly string[]).includes(value)) {
    return value as MedicationOption;
  }
  return 'none';
}

interface SetupState {
  isConfigured: boolean;
  currentWeight: number | undefined;
  currentSteps: number | undefined;
  goalForMonth: number | undefined;
  defaultDailyGoalSteps: number | undefined;
  dailyGoalCalories: number | undefined;
  goalWeight: number | undefined;
  desiredLossRate: number;
  medication: MedicationOption;
  measurementFields: string[];
}

export function useHealthSettings() {
  const userId = useCurrentUserId();
  const todayKey = toDayKey(new Date());
  const writeCount = useWriteCount(['health_trackers', 'health_events']);
  const loadSetup = useCallback(async (): Promise<SetupState> => {
    if (!userId) return { isConfigured: false, currentWeight: undefined, currentSteps: undefined, goalForMonth: undefined, defaultDailyGoalSteps: undefined, dailyGoalCalories: undefined, goalWeight: undefined, desiredLossRate: 0.5, medication: 'none', measurementFields: [] };
    const trackers = await trackerRepository.list(userId, { enabled: true });
    const weightTracker = trackers.find((t) => t.type === 'weight');
    const stepsTracker = trackers.find((t) => t.type === 'steps');
    const caloriesTracker = trackers.find((t) => t.type === 'calories');
    const medicationTracker = trackers.find((t) => t.type === 'medication');
    const measurementTracker = trackers.find((t) => t.type === 'measurement');
    const weightEvents = weightTracker ? await eventRepository.listByTracker(userId, weightTracker.id, { limit: 1 }) : [];
    const weightData = (weightEvents.find((e) => (e.data as any)?.entryType === 'weight')?.data ?? {}) as Record<string, unknown>;
    const weightConfig = (weightTracker?.config ?? {}) as Record<string, unknown>;
    const stepsConfig = (stepsTracker?.config ?? {}) as Record<string, unknown>;
    const caloriesConfig = (caloriesTracker?.config ?? {}) as Record<string, unknown>;
    const medicationConfig = (medicationTracker?.config ?? {}) as Record<string, unknown>;
    const measurementConfig = (measurementTracker?.config ?? {}) as Record<string, unknown>;
    const calories = typeof caloriesConfig.goalDailyCalories === 'number' ? caloriesConfig.goalDailyCalories : caloriesConfig.goalDaily;
    return { isConfigured: Boolean(weightTracker), currentWeight: typeof weightData.weight === 'number' ? weightData.weight : undefined, currentSteps: undefined, goalForMonth: undefined,
      defaultDailyGoalSteps: typeof stepsConfig.defaultDailyGoalSteps === 'number' ? stepsConfig.defaultDailyGoalSteps : undefined,
      dailyGoalCalories: typeof calories === 'number' && calories > 0 ? Math.round(calories) : undefined,
      goalWeight: typeof weightConfig.goalWeight === 'number' ? weightConfig.goalWeight : undefined,
      desiredLossRate: typeof weightConfig.desiredLossRate === 'number' ? weightConfig.desiredLossRate : 0.5,
      medication: coerceMedication(typeof medicationConfig.selectedMedication === 'string' ? medicationConfig.selectedMedication : 'none'),
      measurementFields: Array.isArray(measurementConfig.fields) ? measurementConfig.fields.filter((x): x is string => typeof x === 'string') : [] };
  }, [userId]);
  const runtimeKey = userId
    ? `user:${userId}:health.setup:v1`
    : 'health.setup:anonymous:v1';
  const runtimeOptions = useMemo(() => ({
    userId: userId ?? undefined,
    scopes: ['health_trackers', 'health_events'] as const,
  }), [userId]);
  const snapshot = useQueryRuntime<SetupState>(runtimeKey, loadSetup, runtimeOptions);
  const previousWriteCount = useRef(writeCount);
  useEffect(() => {
    if (previousWriteCount.current !== writeCount) queryRuntime.invalidate({ key: runtimeKey });
    previousWriteCount.current = writeCount;
  }, [runtimeKey, writeCount]);
  const setup = snapshot?.data;
  const isLoading = snapshot === undefined || (setup === undefined && snapshot.isRefreshing);
  const [savingSetup, setSavingSetup] = useState(false);

  const [currentWeight, setCurrentWeight] = useState('');
  const [dailyCaloriesGoal, setDailyCaloriesGoal] = useState('');
  const [goalWeight, setGoalWeight] = useState('');
  const [lossRate, setLossRate] = useState('0.5');
  const [medication, setMedication] = useState<string>('none');
  const [measurementFields, setMeasurementFields] = useState<string[]>([]);

  const medicationRef = useRef(medication);
  const measurementFieldsRef = useRef(measurementFields);
  const pendingMeasurementFieldsRef = useRef<string[] | null>(null);
  const scheduledMeasurementSaveRef = useRef<number | null>(null);

  const handleSetMedication = useCallback((value: string) => {
    medicationRef.current = value;
    setMedication(value);
  }, []);

  const toggleMeasureField = useCallback((field: string) => {
    const next = getNextMeasurementFields(measurementFieldsRef.current, field);
    measurementFieldsRef.current = next;
    pendingMeasurementFieldsRef.current = next;
    setMeasurementFields(next);
  }, []);


  const setupMedication = setup?.medication;
  const medications = useMemo(() => {
    if (setupMedication && setupMedication !== 'none') {
      return [setupMedication, ...DEFAULT_MEDICATION_NAMES.filter((m) => m !== setupMedication), 'none'] as const;
    }
    return DEFAULT_MEDICATIONS;
  }, [setupMedication]);

  const availableMeasurements = DEFAULT_MEASUREMENT_FIELDS as readonly string[];

  useEffect(() => {
    if (!setup) return;
    if (setup.currentWeight !== undefined) setCurrentWeight(String(setup.currentWeight));
    setDailyCaloriesGoal(setup.dailyGoalCalories !== undefined ? String(setup.dailyGoalCalories) : '');
    if (setup.goalWeight !== undefined) setGoalWeight(String(setup.goalWeight));
    if (setup.desiredLossRate !== undefined) setLossRate(String(setup.desiredLossRate));
    const nextMedication = setup.medication ?? 'none';
    const nextMeasurementFields = setup.measurementFields ?? [];
    medicationRef.current = nextMedication;
    setMedication(nextMedication);

    const pendingMeasurementFields = pendingMeasurementFieldsRef.current;
    if (pendingMeasurementFields && !sameStringSet(pendingMeasurementFields, nextMeasurementFields)) {
      // A write-triggered snapshot can briefly contain the previous value.
      // Keep the optimistic chip selection until SQLite reflects the write.
      return;
    }
    pendingMeasurementFieldsRef.current = null;
    measurementFieldsRef.current = nextMeasurementFields;
    setMeasurementFields(nextMeasurementFields);
  }, [setup]);

  const handleSaveSetup = useCallback(async () => {
    if (!userId) return;

    const cw = parseLocalizedDecimal(currentWeight);
    const gw = parseLocalizedDecimal(goalWeight);
    const rate = parseLocalizedDecimal(lossRate);
    const raw = dailyCaloriesGoal.trim();
    const parsedDailyCaloriesGoal = raw
      ? (() => {
          const n = Number.parseInt(raw, 10);
          return Number.isNaN(n) || n <= 0 ? null : n;
        })()
      : null;

    setSavingSetup(true);
    try {
      const now = Date.now();
      const startDayKey = todayKey;

      const allTrackers = await trackerRepository.list(userId);

      const findTracker = (type: import('@/lib/types/health').TrackerType) =>
        allTrackers.find((t) => t.type === type);

      const hasValidWeight = !Number.isNaN(cw);
      let weightTracker: import('@/lib/types/health').HealthTracker | undefined;
      let weightFresh = false;
      if (hasValidWeight) {
        weightTracker = findTracker('weight');
        if (!weightTracker) {
          try {
            const result = await trackerRepository.create({
              userId, type: 'weight', name: 'Weight', enabled: true, sortOrder: 0,
              config: { unit: 'kg' },
            });
            weightTracker = result.data;
            weightFresh = true;
          } catch (err) {
            if (!isUniqueViolation(err)) throw err;
            weightTracker = (await trackerRepository.list(userId, { type: 'weight' }))[0];
            if (!weightTracker) throw err;
          }
        }
        if (!weightFresh) {
          await trackerRepository.update(weightTracker.id, {
            enabled: true,
            config: { ...(weightTracker.config as Record<string, unknown> ?? {}), unit: 'kg' },
          });
        }
      }

      let stepsTracker = findTracker('steps');
      let stepsFresh = false;
      if (!stepsTracker) {
        try {
          stepsTracker = (await trackerRepository.create({
            userId, type: 'steps', name: 'Steps', enabled: true, sortOrder: 1,
            config: { defaultDailyGoalSteps: 10000 },
          })).data;
          stepsFresh = true;
        } catch (err) {
          if (!isUniqueViolation(err)) throw err;
          stepsTracker = (await trackerRepository.list(userId, { type: 'steps' }))[0];
          if (!stepsTracker) throw err;
        }
      }
      if (!stepsFresh) {
        const rawStepsConfig = (stepsTracker.config ?? {}) as Record<string, unknown>;
        const existingDefault = typeof rawStepsConfig.defaultDailyGoalSteps === 'number'
          ? rawStepsConfig.defaultDailyGoalSteps : 10000;
        await trackerRepository.update(stepsTracker.id, {
          enabled: true,
          config: { ...rawStepsConfig, defaultDailyGoalSteps: existingDefault },
        });
      }

      let caloriesTracker = findTracker('calories');
      let caloriesFresh = false;
      if (!caloriesTracker) {
        try {
          caloriesTracker = (await trackerRepository.create({
            userId, type: 'calories', name: 'Calories',
            enabled: parsedDailyCaloriesGoal !== null, sortOrder: 2,
            config: parsedDailyCaloriesGoal !== null
              ? { goalDaily: parsedDailyCaloriesGoal, goalDailyCalories: parsedDailyCaloriesGoal }
              : {},
          })).data;
          caloriesFresh = true;
        } catch (err) {
          if (!isUniqueViolation(err)) throw err;
          caloriesTracker = (await trackerRepository.list(userId, { type: 'calories' }))[0];
          if (!caloriesTracker) throw err;
        }
      }
      if (!caloriesFresh) {
      } else {
        const existingCaloriesConfig = (caloriesTracker.config ?? {}) as Record<string, unknown>;
        const existingDailyGoalCaloriesRaw =
          typeof existingCaloriesConfig.goalDailyCalories === 'number'
            ? existingCaloriesConfig.goalDailyCalories
            : typeof existingCaloriesConfig.goalDaily === 'number'
              ? existingCaloriesConfig.goalDaily : undefined;
        const normalizedDailyGoalCalories =
          parsedDailyCaloriesGoal === null ? undefined
            : parsedDailyCaloriesGoal !== undefined ? Math.round(parsedDailyCaloriesGoal)
            : typeof existingDailyGoalCaloriesRaw === 'number' && existingDailyGoalCaloriesRaw > 0
              ? Math.round(existingDailyGoalCaloriesRaw) : undefined;

        if (normalizedDailyGoalCalories !== undefined) {
          await trackerRepository.update(caloriesTracker.id, {
            enabled: true,
            config: { ...existingCaloriesConfig, goalDaily: normalizedDailyGoalCalories, goalDailyCalories: normalizedDailyGoalCalories },
          });
        } else if (parsedDailyCaloriesGoal === null) {
          const cleaned = { ...existingCaloriesConfig };
          delete cleaned.goalDaily;
          delete cleaned.goalDailyCalories;
          await trackerRepository.update(caloriesTracker.id, { enabled: false, config: cleaned });
        }
      }

      const medicationEnabled = medicationRef.current !== 'none';
      let medicationTracker = findTracker('medication');
      let medicationFresh = false;
      if (!medicationTracker) {
        try {
          medicationTracker = (await trackerRepository.create({
            userId, type: 'medication', name: 'Medication', enabled: medicationEnabled, sortOrder: 3,
            config: { selectedMedication: medicationRef.current, intervalDays: 7 },
          })).data;
          medicationFresh = true;
        } catch (err) {
          if (!isUniqueViolation(err)) throw err;
          medicationTracker = (await trackerRepository.list(userId, { type: 'medication' }))[0];
          if (!medicationTracker) throw err;
        }
      }
      if (!medicationFresh) {
        await trackerRepository.update(medicationTracker.id, {
          enabled: medicationEnabled,
          config: { ...((medicationTracker.config as Record<string, unknown>) ?? {}), selectedMedication: medicationRef.current, intervalDays: 7 },
        });
      }

      const selectedFields = measurementFieldsRef.current.filter((field) =>
        (DEFAULT_MEASUREMENT_FIELDS as readonly string[]).includes(field),
      );
      const measurementEnabled = selectedFields.length > 0;
      let measurementTracker = findTracker('measurement');
      let measurementFresh = false;
      if (!measurementTracker) {
        try {
          measurementTracker = (await trackerRepository.create({
            userId, type: 'measurement', name: 'Measurements', enabled: measurementEnabled, sortOrder: 4,
            config: { fields: selectedFields },
          })).data;
          measurementFresh = true;
        } catch (err) {
          if (!isUniqueViolation(err)) throw err;
          measurementTracker = (await trackerRepository.list(userId, { type: 'measurement' }))[0];
          if (!measurementTracker) throw err;
        }
      }
      if (!measurementFresh) {
        await trackerRepository.update(measurementTracker.id, {
          enabled: measurementEnabled, config: { fields: selectedFields },
        });
      }

      if (weightTracker) {
        const weightEvents = await eventRepository.listByTracker(userId, weightTracker.id, { limit: 1 });
        const latestWeightEvent = weightEvents.find((e) => {
          const data = (e.data ?? {}) as unknown as Record<string, unknown>;
          return data.entryType === 'weight' && typeof data.weight === 'number';
        });
        const lwv = latestWeightEvent
          ? ((latestWeightEvent.data ?? {}) as unknown as Record<string, unknown>).weight as number | undefined
          : undefined;
        const shouldInsertWeight = lwv === undefined || Math.abs(lwv - cw) > 0.0001;

        if (shouldInsertWeight) {
          await eventRepository.create({
            userId,
            trackerId: weightTracker.id,
            trackerType: 'weight',
            occurredAt: now,
            dayKey: startDayKey,
            data: { entryType: 'weight' as const, weight: cw } as import('@/lib/types/health').HealthEventData,
            source: 'setup',
          });
        }

        const weightConfig = {
          ...(weightTracker.config as Record<string, unknown> ?? {}),
          unit: 'kg',
          goalWeight: gw > 0 ? gw : undefined,
          desiredLossRate: rate > 0 ? rate : undefined,
        };
        await trackerRepository.update(weightTracker.id, {
          enabled: true,
          config: weightConfig,
        });
      }
    } finally {
      setSavingSetup(false);
    }
  }, [userId, currentWeight, goalWeight, lossRate, dailyCaloriesGoal, todayKey]);

  const persistMeasurementFields = useCallback(async (fields: readonly string[]) => {
    if (!userId) return;

    const selectedFields = fields.filter((field) =>
      (DEFAULT_MEASUREMENT_FIELDS as readonly string[]).includes(field),
    );
    const measurementTracker = (await trackerRepository.list(userId, { type: 'measurement' }))[0];
    const patch = {
      enabled: selectedFields.length > 0,
      config: { fields: selectedFields },
    };

    if (measurementTracker) {
      await trackerRepository.update(measurementTracker.id, patch);
    } else {
      try {
        await trackerRepository.create({
          userId,
          type: 'measurement',
          name: 'Measurements',
          enabled: patch.enabled,
          sortOrder: 4,
          config: patch.config,
        });
      } catch (err) {
        // Same cross-device setup race as handleSaveSetup: re-read the
        // winner and apply this device's fields on top.
        if (!isUniqueViolation(err)) throw err;
        const winner = (await trackerRepository.list(userId, { type: 'measurement' }))[0];
        if (!winner) throw err;
        await trackerRepository.update(winner.id, patch);
      }
    }
  }, [userId]);

  // Let the optimistic chip render win the current interaction frame before
  // persisting only the measurement tracker. The refs above keep this safe
  // when several fields are toggled before the frame runs.
  const toggleMeasureFieldAndSave = useCallback((field: string) => {
    toggleMeasureField(field);
    if (scheduledMeasurementSaveRef.current !== null) return;
    scheduledMeasurementSaveRef.current = requestAnimationFrame(() => {
      scheduledMeasurementSaveRef.current = null;
      const fields = pendingMeasurementFieldsRef.current ?? measurementFieldsRef.current;
      void persistMeasurementFields(fields);
    });
  }, [persistMeasurementFields, toggleMeasureField]);

  useEffect(() => () => {
    if (scheduledMeasurementSaveRef.current !== null) {
      cancelAnimationFrame(scheduledMeasurementSaveRef.current);
      scheduledMeasurementSaveRef.current = null;
    }
  }, []);

  return {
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
    setMedication: handleSetMedication,
    toggleMeasureField,
    toggleMeasureFieldAndSave,
    handleSaveSetup,
  };
}
