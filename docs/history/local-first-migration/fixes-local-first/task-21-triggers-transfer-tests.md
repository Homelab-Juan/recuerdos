# Task 21 — Add unit tests for `triggers.ts` transfer logic

**Spec section:** Local-First Architecture Spec §5  
**Files modified:** `lib/repositories/finance/triggers.test.ts`  
**Files created:** none  
**Done when:** Transfer logic is covered by unit tests.

## Problem

The transfer balance bug (Task 02) was only caught by audit, not by tests. We need tests to prevent regression.

## Invariants

- Tests run in the existing vitest setup.
- Tests do not require a running Convex backend.

## Steps

### Step 1 — Set up test file

Create `lib/repositories/finance/triggers.test.ts`.

### Step 2 — Use in-memory SQLite

Import the Drizzle driver and create a fresh database for each test:

```ts
import { getDb } from '@/lib/db/driver'
```

Or mock the Drizzle DB if easier.

### Step 3 — Write tests

Cover:

1. Insert transfer debits source and credits destination.
2. Update transfer amount updates both accounts.
3. Update from expense to transfer creates destination credit.
4. Delete transfer reverses both accounts.
5. Insert income/expense updates single account.

### Step 4 — Run tests

```bash
npm run test -- --run lib/repositories/finance/triggers.test.ts
```

## Acceptance criteria

1. Tests pass.
2. `npx tsc --noEmit` passes.
3. Coverage includes source and destination accounts for transfers.

## Notes for agent

- If setting up SQLite in tests is complex, consider extracting pure functions (e.g., `computeBalanceDelta`) and testing those first.
