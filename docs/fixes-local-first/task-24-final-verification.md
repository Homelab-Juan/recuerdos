# Task 24 — Run full verification suite

**Spec section:** Local-First Architecture Spec §10, §Validation & Gotchas  
**Files modified:** none  
**Files created:** `docs/fixes-local-first/verification-YYYY-MM.md`  
**Done when:** All verification commands pass and a record is created.

## Steps

### Step 1 — Run typecheck

```bash
npx tsc --noEmit
```

### Step 2 — Run lint

```bash
npm run lint
```

### Step 3 — Run domain boundary check

```bash
npm run check-domains
```

### Step 4 — Run tests

```bash
npm run test
```

### Step 5 — Run auth boundary check

```bash
bash scripts/check-auth-boundaries.sh
```

### Step 6 — Record results

Create `docs/fixes-local-first/verification-YYYY-MM.md` with:

- Date
- Commit hash
- Results for each command
- Any remaining known issues

## Acceptance criteria

1. `npx tsc --noEmit` passes.
2. `npm run lint` passes (or only pre-existing warnings remain).
3. `npm run check-domains` passes.
4. Tests pass at baseline (pre-existing flaky failures documented).
5. `bash scripts/check-auth-boundaries.sh` passes.

## Notes for agent

- If any command fails, fix the underlying issue before recording results.
- The verification record should be honest about pre-existing flaky tests.
