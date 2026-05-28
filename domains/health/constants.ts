export const DEFAULT_MEDICATIONS = [
  'mounjaro',
  'ozempic',
  'wegovy',
  'zepbound',
  'semaglutide',
  'tirzepatide',
  'none',
] as const;

export const DEFAULT_SIDE_EFFECTS = [
  'nausea',
  'fatigue',
  'headache',
  'constipation',
  'diarrhea',
  'bloating',
  'none',
] as const;

export const DEFAULT_MEASUREMENT_FIELDS = [
  'body_fat',
  'waist',
  'hips',
  'chest',
  'arms',
  'thighs',
  'calves',
  'neck',
] as const;

export const INJECTION_SITES = ['stomach', 'arm', 'thigh', 'other'] as const;
