## Task 01 — Install dependencies

**Spec section:** 10.1, 14
**Files created:** none
**Files modified:** `package.json`
**Done when:** `npx tsc --noEmit` passes, `npm ls expo-sqlite` shows the package
**Depends on:** none

### Prompt

```bash
npm install expo-sqlite drizzle-orm uuid react-native-get-random-values --save
npm install -D drizzle-kit --save
```

Then run `npx tsc --noEmit` and fix any peer-dependency warnings in `package.json` (add missing `overrides` if needed).
