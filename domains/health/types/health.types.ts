export type HealthQuickAction =
  | 'weight'
  | 'steps'
  | 'injection'
  | 'effects'
  | 'measurements'
  | 'blood_pressure'
  | 'glucose'
  | null;

export type HealthHistoryTab =
  | 'weights'
  | 'measurements'
  | 'constants'
  | 'injections';

export type HealthMeasurementType = 'blood_pressure' | 'glucose';
