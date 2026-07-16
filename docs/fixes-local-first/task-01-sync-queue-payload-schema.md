# Task 01 — Fix `syncQueue.payload` schema/type mismatch

**Spec section:** Local-First Architecture Spec §6.4, §12  
**Files modified:** `lib/db/schema/sync.ts`, `lib/db/migrations/*`, `lib/db/migrations/index.ts`  
**Files created:** none  
**Done when:** The Drizzle schema accurately reflects that `syncQueue.payload` stores an encrypted string, and `npx tsc --noEmit` still passes.

## Problem

`lib/db/schema/sync.ts` currently declares:

```ts
payload: text("payload", { mode: "json" }),
```

But `lib/sync/queue.ts` stores an **encrypted string** (ciphertext envelope) in this column:

```ts
const storedPayload = await payloadCrypto.encrypt(keyB64, json)
await db.insert(syncQueue).values({ ... payload: storedPayload })
```

This works at runtime because Drizzle's SQLite JSON mode stores strings, but it is a schema lie. It confuses maintainers, breaks future Drizzle introspection, and makes the column type incompatible with the actual data shape.

## Invariants

- No runtime behavior changes: encryption still happens in `enqueueWrite`, decryption still happens in `ConvexSyncProvider.pull`.
- Existing sync_queue rows must remain readable after the migration.
- Forward-only migrations; never destructive.

## Steps

### Step 1 — Change the schema column type

In `lib/db/schema/sync.ts`, change:

```ts
payload: text("payload", { mode: "json" }),
```

to:

```ts
payload: text("payload").notNull(),
```

### Step 2 — Regenerate Drizzle migration

Run:

```bash
npx drizzle-kit generate
```

This produces a new SQL migration file in `lib/db/migrations/`.

### Step 3 — Regenerate `lib/db/migrations/index.ts`

Run the journal-to-index script (from the spec):

```bash
node -e "
  const fs = require('fs'), path = require('path'), d = './lib/db/migrations';
  const j = JSON.parse(fs.readFileSync(path.join(d, 'meta/_journal.json'), 'utf-8'));
  const m = {};
  for (const e of j.entries) m['m'+String(e.idx).padStart(4,'0')] = fs.readFileSync(path.join(d, e.tag+'.sql'), 'utf-8');
  fs.writeFileSync(path.join(d, 'index.ts'),
    'const journal = '+JSON.stringify(j)+';\nconst migrations = '+JSON.stringify(m)+';\nconst migrationConfig = {journal,migrations};\nexport default migrationConfig;\n');
"
```

### Step 4 — Verify type safety

Run:

```bash
npx tsc --noEmit
```

If any code relied on `payload` being parsed as JSON automatically, update it to parse explicitly. `ConvexSyncProvider.pull` already parses/decrypts manually; `SyncEngine.push` reads `row.payload` as a string and casts it.

## Acceptance criteria

1. `lib/db/schema/sync.ts` declares `payload` as `text("payload").notNull()`.
2. A new Drizzle migration exists and is bundled in `lib/db/migrations/index.ts`.
3. `npx tsc --noEmit` passes.
4. `npm run test -- --run` baseline passes (no new failures).

## Notes for agent

- The migration may be a no-op at the SQLite level (text column stays text), but it is required for schema honesty.
- If `drizzle-kit generate` produces a migration that tries to drop and recreate the table, review it manually. SQLite does not support altering column types directly; a safe approach is a no-op migration if the runtime column is already text.
- Do NOT change `enqueueWrite` or `ConvexSyncProvider.pull` logic in this task — only the schema and migration.
