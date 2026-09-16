import { describe, expect, it } from 'vitest';

import {
  createFinanceRouteHistory,
  currentFinanceRoute,
  isFinancePersistentTabPath,
  isFinanceSecondaryPath,
  navigateFinanceRoute,
  resolveFinancePersistentTab,
  traverseFinanceHistory,
} from './tabRoutes';

describe('finance persistent tab route mapping', () => {
  it.each([
    '/finance',
    '/finance/budget',
    '/finance/wealth',
    '/finance/recurrentes',
    '/finance/',
  ])('recognizes %s as a persistent tab', (pathname) => {
    expect(isFinancePersistentTabPath(pathname)).toBe(true);
  });

  it.each(['/finance/categories', '/finance/stores', '/finance/accounts', '/finance/configuration', '/finance/loans/loan-1'])(
    'keeps %s on the secondary Slot route',
    (pathname) => {
      expect(isFinanceSecondaryPath(pathname)).toBe(true);
      expect(isFinancePersistentTabPath(pathname)).toBe(false);
    },
  );

  it('resolves every persistent URL and normalizes trailing slashes', () => {
    expect(
      ['/finance', '/finance/budget', '/finance/wealth', '/finance/recurrentes']
        .map((path) => resolveFinancePersistentTab(`${path}/`)),
    ).toEqual(['/finance', '/finance/budget', '/finance/wealth', '/finance/recurrentes']);
    expect(resolveFinancePersistentTab('/finance/categories')).toBeNull();
    // Retired alias (finding #6): redirects via Slot, not a persistent tab.
    expect(resolveFinancePersistentTab('/finance/configuration')).toBeNull();
  });

  it('models URL history, including back/forward and duplicate navigation', () => {
    let history = createFinanceRouteHistory('/finance');
    history = navigateFinanceRoute(history, '/finance/budget');
    history = navigateFinanceRoute(history, '/finance/wealth');
    expect(history).toEqual({ entries: ['/finance', '/finance/budget', '/finance/wealth'], index: 2 });
    expect(navigateFinanceRoute(history, '/finance/wealth')).toBe(history);
    history = traverseFinanceHistory(history, 'back');
    expect(currentFinanceRoute(history)).toBe('/finance/budget');
    history = traverseFinanceHistory(history, 'forward');
    expect(currentFinanceRoute(history)).toBe('/finance/wealth');
  });

  it('truncates forward URL history after navigating from a back position', () => {
    let history = createFinanceRouteHistory();
    history = navigateFinanceRoute(history, '/finance/budget');
    history = navigateFinanceRoute(history, '/finance/wealth');
    history = traverseFinanceHistory(history, 'back');
    history = navigateFinanceRoute(history, '/finance/recurrentes');
    expect(history.entries).toEqual(['/finance', '/finance/budget', '/finance/recurrentes']);
    expect(traverseFinanceHistory(history, 'back').index).toBe(1);
  });

  it('keeps secondary URLs in browser history while leaving tab resolution to null', () => {
    let history = createFinanceRouteHistory();
    history = navigateFinanceRoute(history, '/finance/accounts/');
    expect(currentFinanceRoute(history)).toBe('/finance/accounts');
    expect(resolveFinancePersistentTab(currentFinanceRoute(history))).toBeNull();
    expect(isFinanceSecondaryPath(currentFinanceRoute(history))).toBe(true);
  });
});
