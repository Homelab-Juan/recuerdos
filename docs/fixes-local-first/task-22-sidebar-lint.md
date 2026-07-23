# Task 22 — Fix pre-existing lint errors in `components/ui/Sidebar.tsx`

**Spec section:** Project conventions  
**Files modified:** `components/ui/Sidebar.tsx`  
**Files created:** none  
**Done when:** `npm run lint` passes with no errors in `Sidebar.tsx`.

## Problem

`npm run lint` reports 11 `react-hooks/refs` errors in `components/ui/Sidebar.tsx`:

- Accessing `refs.current` during render.
- Including refs in `useEffect` dependency arrays.

## Invariants

- Sidebar behavior must remain unchanged.
- Refs are only accessed in event handlers or effects, not during render.

## Steps

### Step 1 — Read the file

Open `components/ui/Sidebar.tsx` and identify the problematic refs.

### Step 2 — Refactor ref usage

Common fixes:

- Move `ref.current` reads out of render and into `useEffect` or event handlers.
- Remove refs from `useEffect` dependency arrays if they are stable.
- Use state instead of refs for values that affect render.

### Step 3 — Run lint

```bash
npm run lint
```

## Acceptance criteria

1. `npm run lint` reports no errors in `components/ui/Sidebar.tsx`.
2. Sidebar still opens/closes and animates correctly.
3. `npx tsc --noEmit` passes.

## Notes for agent

- This is a pre-existing issue unrelated to local-first, but it blocks a clean lint pass.
- If the fix is large, consider splitting into a separate PR.
