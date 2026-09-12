# Task 02b — Fix the missing Tailwind `@theme` CSS-var bridge

Status: **landed on `ui-unification/task-02b-css-theme-bridge`** (2026-09-12), child of
task **02**. This is the CSS-side half of task 02 that was scoped but missed.

## The gap

Task 02 did two separate things:

1. **JS-side bridge** — `ThemeProvider.tsx:85-128` injects every `ThemeColors` token as a
   NativeWind CSS var (`--color-card`, `--color-primary`, …) on the provider `<View>`. This
   landed on `master` (`15be64a7`, "harden ThemeProvider CSS-var bridge").
2. **CSS-side bridge** — `global.css` must declare those same names in a Tailwind v4
   `@theme inline` block so Tailwind emits a utility for each (`--color-card` →
   `.bg-card { background-color: var(--color-card) }`). **This was never added.**

Consequence: any `className` that referenced a bridged token (`bg-card`, `text-text`,
`border-border`, …) produced **no CSS rule at all**. On web the element fell back to its
initial value (transparent background, black border), even though `--color-card` was
correctly present on the provider element. The bug was **web-only** — on native, NativeWind
resolves the var at runtime from the injected style, so migration work looked fine under
`tsc`/`lint`/native and slipped past those gates. It silently affected every already-migrated
surface: the task-02 shared kit (on its branch) and the task-03b finance migration (merged to
`master` at `a679abe6`).

## The proof (DayCard, modern `/workouts`)

`DayCard` was migrated to `className` (`bg-card` unselected / `bg-action-edit` selected) by
task 04 and is where this was found. Measured on web before → after:

| | pre-fix (no `@theme`) | master inline-style values | post-fix |
| --- | --- | --- | --- |
| `.bg-card` rule | absent | n/a | `.bg-card { background-color: var(--color-card) }` |
| unselected card background | `rgba(0,0,0,0)` (transparent) | `#F5F4F1` | `rgb(245,244,241)` = `#F5F4F1` |
| selected card background | `rgba(0,0,0,0)` | `rgb(255,209,164)` = `#FFD1A4` | `rgb(255,209,164)` |

So the migrated `className` path rendered **transparent** where pristine `master` (still
`useTheme()` on the same screens) rendered the correct token — the bridge, not the migration,
was the defect.

## The fix

Append the `@theme inline` block to `global.css`, mirroring the full var set
`ThemeProvider.tsx:88-125` injects. `inline` is required because the values are themselves
`var()` references resolved at runtime by the provider:

```css
@theme inline {
  --color-primary: var(--color-primary);
  /* … every --color-* var ThemeProvider injects … */
  --color-outline-variant: var(--color-outline-variant);
}
```

Only `global.css` changed. No component, no `ThemeProvider`, no tokens.

## Verification (executed)

- **Finance (task 03b, `master`):**
  - `/finance`, modern: before `.bg-card` rule absent, `bg-card` element `rgba(0,0,0,0)`,
    provider `--color-card: #F5F4F1`. After: rule emitted, element `rgb(245,244,241)`
    (`#F5F4F1` card), `bg-primary` `rgb(122,88,52)` (`#7A5834`), `border-border`
    `rgb(143,183,178)` (`#8FB7B2`).
  - `/finance/budget`, cupcake: after `bg-card` `rgb(245,242,235)` (`#F5F2EB`), `bg-primary`
    `rgb(113,102,86)` (`#716656`), `border-border` `rgb(200,188,168)` (`#C8BCA8`).
  - `useTheme()` is gone from these components, so these are genuine className-path renders.
- **Axe, all 7 guarded routes, both themes:** zero violations on 6 routes each theme.
  `/finance/budget` retains the **pre-existing** "Ahorros" `color-contrast` (cupcake 4 nodes,
  modern 1 node) filed as task 13 — identical before/after this fix, not a regression.
- **Unaffected routes:** `/health` and `/` (both still `useTheme()`-rendered, task 05 not
  started) contain **zero** bridged `className` hooks on the rendered DOM in both themes, so
  the additive CSS has nothing to apply to; axe stays clean in both themes.
- **Gates:** `tsc --noEmit` 0 errors; `npm run lint` 0 errors (2 pre-existing
  `import/no-duplicates` warnings in `app/_layout.tsx`); `npm test` 16 failed / 1802 passed
  matching `critical-bugfixes-status.md` exactly (no new failures).

## Note on the shared kit (task 02 branch)

The task-02 **shared-kit migration commit is not on `master`** — it lives only on the
unmerged `ui-unification/task-02-usetheme-to-classname-shared` branch (`063d43fa`). `master`
carries only the task-02 JS-var commit (`15be64a7`). Therefore there is no shared-kit
`className` surface on `master` to observe at runtime yet; the bridge is proven on the same
mechanism via finance (03b). When the shared-kit branch merges, its classes resolve through
this bridge unchanged. The bridge is additive, so this does not block it.

## Done means

Tailwind emits a rule for every bridged color utility, resolving to the correct per-theme
token on web, with a green gate and no new axe violations — so task 04 can rebase onto
`master` and its `className` fitness render is real on both themes.
