import { describe, expect, it } from 'vitest';
import { resolveRouteTitleKey } from './routeTitles';

describe('resolveRouteTitleKey', () => {
  it('maps top-level routes', () => {
    expect(resolveRouteTitleKey('/')).toBe('tabs.nav_home');
    expect(resolveRouteTitleKey('/workouts')).toBe('tabs.workouts');
    expect(resolveRouteTitleKey('/workouts/timeseries')).toBe('workouts.timeseries_title');
    expect(resolveRouteTitleKey('/workouts/plan-vs-actual')).toBe('workouts.plan_vs_actual_title');
    expect(resolveRouteTitleKey('/health/trends')).toBe('health.trends_title');
    expect(resolveRouteTitleKey('/health/goal-history')).toBe('health.goal_history_title');
    expect(resolveRouteTitleKey('/health')).toBe('tabs.health');
    expect(resolveRouteTitleKey('/hogar')).toBe('hogar.title');
    expect(resolveRouteTitleKey('/social')).toBe('social.title');
    expect(resolveRouteTitleKey('/settings/user')).toBe('settings.user_title');
  });

  it('maps auth routes', () => {
    expect(resolveRouteTitleKey('/auth/signin')).toBe('auth.sign_in_title');
    expect(resolveRouteTitleKey('/auth/signout')).toBe('auth.sign_out');
  });

  it('maps finance routes with the longest matching prefix', () => {
    expect(resolveRouteTitleKey('/finance')).toBe('finance.title');
    expect(resolveRouteTitleKey('/finance/accounts')).toBe('finance.accounts');
    expect(resolveRouteTitleKey('/finance/categories')).toBe('finance.categories');
    expect(resolveRouteTitleKey('/finance/stores')).toBe('finance.stores');
    expect(resolveRouteTitleKey('/finance/recurrentes')).toBe('finance.recurring_title');
    expect(resolveRouteTitleKey('/finance/budget')).toBe('finance.budget_title');
    expect(resolveRouteTitleKey('/finance/wealth')).toBe('wealth.title');
    expect(resolveRouteTitleKey('/finance/configuration')).toBe('configuration.title');
    expect(resolveRouteTitleKey('/finance/summary')).toBe('finance.monthly_summary_title');
    expect(resolveRouteTitleKey('/finance/spending-by-hour-store')).toBe('finance.spending_by_hour_store_title');
  });

  it('maps dynamic finance loan detail routes to the parent prefix', () => {
    expect(resolveRouteTitleKey('/finance/loans/abc123')).toBe('finance.loan_singular');
  });

  it('falls back to the app name for unknown routes', () => {
    expect(resolveRouteTitleKey('/unknown')).toBe('app.name');
    expect(resolveRouteTitleKey('/oauth/callback')).toBe('app.name');
  });

  it('does not treat a path segment prefix as a match', () => {
    expect(resolveRouteTitleKey('/finances')).toBe('app.name');
    expect(resolveRouteTitleKey('/healthcare')).toBe('app.name');
  });
});
