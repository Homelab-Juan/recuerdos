# Task 30 — Setup status: `useFinanceSetupStatus`

## Hook

- `useFinanceSetupStatus` (`domains/finance/hooks/useFinanceSetupStatus.ts`
  — 17 lines)

## Current Convex dependency

- `api["finance/accounts"].listAccounts({ scope: 'all' })`

## Drizzle tables available

- `finance_accounts` — exists

## Plan

1. **Extend `accountRepository.ts`** (already exists) — verify it has
   a `list(userId)` method. If yes, no repo changes needed.

2. **Rewrite `useFinanceSetupStatus`** — replace `useCachedQuery` with:
   ```ts
   const [accounts, setAccounts] = useState<Account[]>([]);
   useEffect(() => {
     accountRepository.list(userId).then(setAccounts);
   }, [userId]);
   ```
   Return same shape: `{ hasAccounts: accounts.length > 0, accountCount, accounts }`.

## Complexity

Trivial. Smallest task in this block.

## Dependencies

- None
