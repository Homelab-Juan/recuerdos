export type SummaryMetric = {
  label: string;
  value: string;
};

export type ActivityCard = {
  id: 'exercise' | 'health';
  title: string;
  subtitle: string;
  href: '/workouts' | '/health';
  metrics: readonly SummaryMetric[];
};
