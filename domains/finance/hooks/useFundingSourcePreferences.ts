import { useCallback, useEffect, useState } from 'react';
import { getItem, setItem } from '@/lib/kvStore';
import { useCurrentUserId } from '@/lib/auth';
import { userPreferencesRepository } from '@/lib/repositories';
import {
  DEFAULT_FUNDING_CATEGORY_ORDER,
  type FundingCategory,
  type FundingSourcePreferences,
} from '../utils/monthlyPlanning';

const LOCAL_KEY = 'finance.funding.source.preferences.v1';
const DB_PREFERENCE_KEY = 'fundingSourcePreferences:v1';

const DEFAULT_PREFERENCES: FundingSourcePreferences = {
  categoryOrder: [...DEFAULT_FUNDING_CATEGORY_ORDER],
  accountOrder: {},
  disabledAccountIds: [],
};

export function useFundingSourcePreferences() {
  const userId = useCurrentUserId();
  const [preferences, setPreferencesState] = useState<FundingSourcePreferences>(() => {
    const saved = getItem<FundingSourcePreferences>(LOCAL_KEY);
    if (saved && Array.isArray(saved.categoryOrder)) {
      return {
        categoryOrder: saved.categoryOrder,
        accountOrder: saved.accountOrder ?? {},
        disabledAccountIds: saved.disabledAccountIds ?? [],
      };
    }
    return DEFAULT_PREFERENCES;
  });

  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    userPreferencesRepository.get(DB_PREFERENCE_KEY, userId).then((saved) => {
      if (cancelled || !saved) return;
      try {
        const parsed = JSON.parse(saved) as FundingSourcePreferences;
        if (parsed && Array.isArray(parsed.categoryOrder)) {
          setPreferencesState({
            categoryOrder: parsed.categoryOrder,
            accountOrder: parsed.accountOrder ?? {},
            disabledAccountIds: parsed.disabledAccountIds ?? [],
          });
        }
      } catch {
        // keep fallback
      }
    });
    return () => {
      cancelled = true;
    };
  }, [userId]);

  const save = useCallback(
    (next: FundingSourcePreferences) => {
      setPreferencesState(next);
      setItem(LOCAL_KEY, next);
      if (userId) {
        void userPreferencesRepository.set(DB_PREFERENCE_KEY, JSON.stringify(next), userId);
      }
    },
    [userId],
  );

  const reorderCategories = useCallback(
    (newOrder: FundingCategory[]) => {
      save({
        ...preferences,
        categoryOrder: newOrder,
      });
    },
    [preferences, save],
  );

  const reorderAccounts = useCallback(
    (category: FundingCategory, accountIds: string[]) => {
      save({
        ...preferences,
        accountOrder: {
          ...preferences.accountOrder,
          [category]: accountIds,
        },
      });
    },
    [preferences, save],
  );

  const toggleAccountDisabled = useCallback(
    (accountId: string) => {
      const isCurrentlyDisabled = preferences.disabledAccountIds.includes(accountId);
      const nextDisabled = isCurrentlyDisabled
        ? preferences.disabledAccountIds.filter((id) => id !== accountId)
        : [...preferences.disabledAccountIds, accountId];
      save({
        ...preferences,
        disabledAccountIds: nextDisabled,
      });
    },
    [preferences, save],
  );

  const resetToDefaults = useCallback(() => {
    save(DEFAULT_PREFERENCES);
  }, [save]);

  return {
    preferences,
    reorderCategories,
    reorderAccounts,
    toggleAccountDisabled,
    resetToDefaults,
  };
}
