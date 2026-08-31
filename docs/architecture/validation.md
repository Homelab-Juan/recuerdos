# Validation & testing

Run after any change (and before considering work done):

```bash
npx convex codegen       # ALWAYS after any convex/ file change
npx tsc --noEmit         # typecheck (authoritative)
npm run test             # vitest (see flaky note below)
npm run lint             # expo lint + domain-boundary check
npm run check-domains    # boundary check only
npm run check-sync       # sync strategy _creationTime validation
npx convex run migrations:runBackfillUpdatedAtAll  # after adding updatedAt to tables with existing data
```

- **After every Convex change:** run `npx convex codegen` to regenerate
  `convex/_generated/`. Skipping this causes stale `api.*` types and broken
  TypeScript. `npx convex dev` deploys the code automatically, but codegen
  for the frontend types must be run manually.
- **Test baseline:** ~1165 tests pass (a few pre-existing failures in
  `finance.dashboardQueries`, `finance.loans`, `LoanDetailScreen`, and
  `financeUnifiedBudget` are unrelated to most work). A rotating convex
  failure (typically a scheduling race in `finance.cycleClose`) is flaky —
  re-run once to confirm it returns to baseline. A *new, stable* failure
  is a real regression. Known pre-existing failures are recorded in
  [`../refactor-state.md`](../refactor-state.md).
- **Renaming a route file changes its URL** (typed routes, `app.json`
  `typedRoutes: true`). Update every `router.push`/`href`, regenerate types with
  `npx expo export --platform web` (or start the dev server), and fix structure
  tests that assert `app/...` paths. `.expo/` is gitignored.
- **Renaming/adding a convex function file** changes its `api.<dir>.<file>` path
  → run `npx convex codegen` to regenerate `convex/_generated`.
- Convex error assertions in tests check the serialized payload
  (`{"code":"..."}`), so assert on the **code**, not message text.

## Testing

This app uses **vitest** with `edge-runtime` environment. Tests live in
`convex/tests/` (integration), co-located with source files (unit), or
in `domains/*/` (frontend contract tests).

### Test scripts

```bash
npm run test              # run all tests once
npm run test -- --run <path>  # single file (e.g. convex/tests/crossOwnership.test.ts)
npx vitest                # watch mode
```

### Convex integration tests (`convex/tests/`)

Uses **`convex-test`** to create an in-memory Convex sandbox. Canonical pattern:

```ts
/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import { api } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import schema from "../schema";

const modules = import.meta.glob(["../**/*.ts", "!../**/*.test.ts", "!../tests/**/*.ts"]);

describe("feature", () => {
  it("does what it should", async () => {
    const t = convexTest({ schema, modules });

    const userId = await t.run(async (ctx) => ctx.db.insert("users", {}));
    const result = await t
      .withIdentity({ subject: userId })
      .query(api.users.viewer, {});

    expect(result).toMatchObject({ _id: userId });
  });
});
```

Key helpers:
- `t.run(fn)` — raw DB access for seeding
- `t.withIdentity({ subject: userId })` — sets the caller identity
- `.query(api.<dir>.<file>.<fn>, args)` / `.mutation(...)`
- ConvexError assertions check the **code** string: `expect(e.data).toMatchObject({ code: "not_found" })`

### Frontend / domain tests (`domains/*/`)

Two patterns:

1. **Source-contract tests** (dominant) — read the source file with `fs` and assert
   structure with string/regex matchers. No rendering, no Convex sandbox.
2. **Pure unit tests** — import a utility function and test it directly. No mocking
   of Convex needed.
3. **Hook tests** — use `vi.mock()` to mock Convex dependencies, then `await import()`
   the module.

No component-rendering tests (`@testing-library/react-native`) exist in this codebase.

### Test file naming & location

- Convex integration: `convex/tests/<domain>.<feature>.test.ts`
- Convex unit: `convex/<domain>/<file>.test.ts` (co-located)
- Domain/frontend: `domains/<feature>/<path>/<file>.test.ts` (co-located)
- Shared/lib: `shared/<path>/<file>.test.ts` or `lib/<path>/<file>.test.ts`
- Test helpers: named descriptively (`testBudgetHelpers.ts`, `testHelpers.ts`)

### Fixture patterns

- **Inline `setup()` function** per test file — most common, self-contained.
- **Shared helper module** (`convex/tests/testBudgetHelpers.ts`) for reused seed code.
- **`createTestContext()`** — returns `{ t, userA, userB, ... }` for multi-user tests.
- **In-memory graph factories** — pure functions creating mock data structures for
  contract/share-traversal tests (no Convex sandbox needed).
