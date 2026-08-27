import { describe, expect, it } from 'vitest';

import {
  isFinancePersistentTabPath,
  isFinanceSecondaryPath,
} from './tabRoutes';

describe('finance persistent tab route mapping', () => {
  it.each([
    '/finance',
    '/finance/budget',
    '/finance/wealth',
    '/finance/recurrentes',
    '/finance/configuration',
    '/finance/',
  ])('recognizes %s as a persistent tab', (pathname) => {
    expect(isFinancePersistentTabPath(pathname)).toBe(true);
  });

  it.each(['/finance/categories', '/finance/stores', '/finance/accounts', '/finance/loans/loan-1'])(
    'keeps %s on the secondary Slot route',
    (pathname) => {
      expect(isFinanceSecondaryPath(pathname)).toBe(true);
      expect(isFinancePersistentTabPath(pathname)).toBe(false);
    },
  );
});
