## Goal

Extract the repeated `categoryMap`, `accountMap`, `storeMap` `useMemo` blocks from `useFinanceScreenData.ts` into a shared `useLookupMaps` hook. There are 9 identical `useMemo` blocks across 3 functions in that file.

## Context

`useFinanceScreenData.ts` exports 4 data hooks. Three of them (`useFinanceOverviewData`, `useFinanceTransactionsData`, `usePaginatedTransactionsData`) each contain the exact same pattern of building Map<string, string> lookups for categories, accounts, and stores. That's 9 `useMemo` blocks total — lines 32-54, 113-135, 236-282. Each block is:

```ts
const categoryMap = useMemo(() => {
  const map = new Map<string, string>();
  for (const item of items ?? []) {
    map.set(item.id, item.name);
  }
  return map;
}, [items]);
```

The only variation is:
- Category key accessor: `category.categoryId` in `useFinanceOverviewData`, `category.id` in the other two
- Account key: `String(account.id)` everywhere
- Store key: `store.id` everywhere

## Invariants

- All three consuming functions must continue to return the exact same `Map<string, string>` instances (same keys, same values)
- No type changes to the returned maps
- No changes to any export from `useFinanceScreenData.ts`
- The new hook must not introduce any runtime overhead (same useMemo behavior)

## Steps

### Step 1: Create `domains/finance/hooks/useLookupMaps.ts`

Write:

```ts
import { useMemo } from 'react'

type NamedItem = { id: string; name: string }

function buildLookupMap(items: NamedItem[] | undefined | null): Map<string, string> {
  const map = new Map<string, string>()
  for (const item of items ?? []) {
    map.set(item.id, item.name)
  }
  return map
}

export function useLookupMaps(
  categories: NamedItem[] | undefined | null,
  accounts: NamedItem[] | undefined | null,
  stores: NamedItem[] | undefined | null,
): {
  categoryMap: Map<string, string>
  accountMap: Map<string, string>
  storeMap: Map<string, string>
} {
  const categoryMap = useMemo(() => buildLookupMap(categories), [categories])
  const accountMap = useMemo(() => buildLookupMap(accounts), [accounts])
  const storeMap = useMemo(() => buildLookupMap(stores), [stores])

  return { categoryMap, accountMap, storeMap }
}
```

### Step 2: Modify `useFinanceScreenData.ts`

**Add import** after the existing imports (after line 20):

```ts
import { useLookupMaps } from './useLookupMaps'
```

#### Replace `useFinanceOverviewData` (lines 32-54)

Replace:

```ts
  const categoryMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const category of dashboard?.summary?.categories ?? []) {
      map.set(category.categoryId, category.name);
    }
    return map;
  }, [dashboard?.summary?.categories]);

  const accountMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const account of accounts ?? []) {
      map.set(String(account.id), account.name);
    }
    return map;
  }, [accounts]);

  const storeMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const store of stores) {
      map.set(store.id, store.name);
    }
    return map;
  }, [stores]);
```

With:

```ts
  const overviewCategories = useMemo(
    () => (dashboard?.summary?.categories ?? []).map((c) => ({ id: c.categoryId, name: c.name })),
    [dashboard?.summary?.categories],
  );

  const { categoryMap, accountMap, storeMap } = useLookupMaps(
    overviewCategories,
    accounts,
    stores,
  );
```

#### Replace `useFinanceTransactionsData` (lines 113-135)

Replace:

```ts
  const categoryMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const category of categories ?? []) {
      map.set(category.id, category.name);
    }
    return map;
  }, [categories]);

  const accountMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const account of accounts ?? []) {
      map.set(String(account.id), account.name);
    }
    return map;
  }, [accounts]);

  const storeMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const store of stores) {
      map.set(store.id, store.name);
    }
    return map;
  }, [stores]);
```

With:

```ts
  const { categoryMap, accountMap, storeMap } = useLookupMaps(
    categories,
    accounts,
    stores,
  );
```

#### Replace `usePaginatedTransactionsData` (lines 236-282)

Replace:

```ts
  const categoryMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const category of categories ?? []) {
      map.set(category.id, category.name);
    }
    return map;
  }, [categories]);

  const leafCategories = useMemo(() => (categories ?? []).filter((category) => category.isLeaf), [categories]);

  const parentCategoriesForSelector = useMemo(() => {
    const cats = categories ?? [];
    const parentIds = new Set<string>();
    for (const c of cats) {
      if (c.parentIds) {
        for (const pid of c.parentIds) parentIds.add(pid);
      }
    }
    const parents = cats.filter((c) => parentIds.has(c.id) || !c.parentIds || c.parentIds.length === 0);
    const seen = new Set<string>();
    return parents.filter((p) => {
      if (seen.has(p.id)) return false;
      seen.add(p.id);
      return true;
    });
  }, [categories]);

  const categoryTreeForSelector = useMemo(
    () => flattenCategoryTree(categories ?? []),
    [categories],
  );

  const accountMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const account of accounts ?? []) {
      map.set(String(account.id), account.name);
    }
    return map;
  }, [accounts]);

  const storeMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const store of stores) {
      map.set(store.id, store.name);
    }
    return map;
  }, [stores]);
```

With:

```ts
  const { categoryMap, accountMap, storeMap } = useLookupMaps(
    categories,
    accounts,
    stores,
  );

  const leafCategories = useMemo(() => (categories ?? []).filter((category) => category.isLeaf), [categories]);

  const parentCategoriesForSelector = useMemo(() => {
    const cats = categories ?? [];
    const parentIds = new Set<string>();
    for (const c of cats) {
      if (c.parentIds) {
        for (const pid of c.parentIds) parentIds.add(pid);
      }
    }
    const parents = cats.filter((c) => parentIds.has(c.id) || !c.parentIds || c.parentIds.length === 0);
    const seen = new Set<string>();
    return parents.filter((p) => {
      if (seen.has(p.id)) return false;
      seen.add(p.id);
      return true;
    });
  }, [categories]);

  const categoryTreeForSelector = useMemo(
    () => flattenCategoryTree(categories ?? []),
    [categories],
  );
```

### Step 3: Verify

```bash
npx tsc --noEmit
grep -n 'const categoryMap = useMemo\|const accountMap = useMemo\|const storeMap = useMemo' domains/finance/hooks/useFinanceScreenData.ts
npm run test -- --run
```

## Files to create

- `domains/finance/hooks/useLookupMaps.ts`

## Files to modify

- `domains/finance/hooks/useFinanceScreenData.ts`

## Acceptance criteria

1. `npx tsc --noEmit` passes
2. `grep` shows exactly 0 occurrences of the old pattern in the file
3. `npm run test -- --run` baseline passes
4. The file size decreases by approximately 50 lines (399 → ~350)

## Notes for agent

- `FinanceCategory` type has `id: Id<'finance_categories'>` which is a branded string — the `NamedItem` interface uses `id: string`, which is compatible because branded types extend string
- `accounts` from `useVisibleAccounts()` are `FinanceAccount[]` where `id: Id<'finance_accounts'>` — also compatible with `{ id: string; name: string }`
- `stores` from `useStores()` are `Store[]` where `id: StoreId` (`Brand<string, 'StoreId'>`) — compatible
- The `overviewCategories` mapping is a `useMemo` — this is one additional `useMemo` call per render but replaces 3, so net -2
- Do NOT touch `useFinanceAccountsData` or `useFinancePlanningData` — they do not have the map pattern
- After modifications, verify the file still exports the same 5 functions from the barrel at `domains/finance/hooks/index.ts` (line 29 currently exports `useFinanceAccountsData`, `useFinancePlanningData`, `usePaginatedTransactionsData`)
