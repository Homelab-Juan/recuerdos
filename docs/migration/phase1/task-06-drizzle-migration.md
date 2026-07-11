## Task 06 — Setup Drizzle Kit + generate initial migration

**Spec section:** 10.3
**Files created:** `drizzle.config.ts`, `lib/db/migrations/`
**Files modified:** `tsconfig.json` (may need path alias for `drizzle.config.ts`)
**Done when:** `npx drizzle-kit generate` creates migration SQL files in `lib/db/migrations/`. Running `npx expo export --platform web` doesn't break.
**Depends on:** Task 04

### Prompt

Create `drizzle.config.ts` at the project root:

```typescript
import { defineConfig } from 'drizzle-kit'

export default defineConfig({
  schema: './lib/db/schema/index.ts',
  out: './lib/db/migrations',
  dialect: 'sqlite',
})
```

Then run:

```bash
npx drizzle-kit generate
```

This creates migration files in `lib/db/migrations/`. Verify the SQL looks correct for the finance tables. The migration should create tables with all the columns defined in Task 04.

Add `.drizzle/` and `lib/db/migrations/` to `.gitignore` if not already there.
