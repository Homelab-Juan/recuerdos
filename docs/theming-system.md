# Theming System

## Architecture Overview

The app supports multiple visual themes. The current themes are:

| Name | ID | Style |
|---|---|---|
| Cupcake | `cupcake` | Victorian — ornate borders, Georgia serif fonts, gold/cream palette, wallpaper background |
| Serene Pulse | `modern` | Editorial health — single borders, Manrope+Inter fonts, orange/mint palette, clean surfaces |

### File Structure

```
ui/theme/
  themes.ts          # ThemeName type, ThemeColors type, theme definitions, DEFAULT_THEME
  victorianTokens.ts # Raw color/font/depth tokens for the Victorian theme (V, VFont, VDepth)
  modernTokens.ts    # Raw color tokens for the Serene Pulse theme (M)
  tokens.ts          # Shared tokens (spacing, radius, fontSizes, shadows)
  ThemeProvider.tsx   # React context provider — state, persistence, CSS vars
  useTheme.ts        # Hook to consume the theme context
  index.ts           # Barrel exports

ui/components/       # Theme-aware base components (Card, Button, Input, etc.)
ui/victorian/        # Victorian-only components (OrnateCard, OrnateFrame, WallpaperBackground, etc.)
ui/modern/           # Modern-only components (ModernBottomNav)
```

---

## Accessing Theme Values

Every component that renders colors, fonts, or borders must call `useTheme()`:

```tsx
import { useTheme } from '@/ui/theme';

function MyComponent() {
  const { themeName, colors, fonts, tokens } = useTheme();
  const isModern = themeName === 'modern';
  // ...
}
```

### Context Values

| Property | Type | Description |
|---|---|---|
| `themeName` | `'cupcake' \| 'modern'` | Current active theme ID |
| `colors` | `ThemeColors` | All semantic color values for the active theme |
| `fonts` | `{ display, body, label }` | Font family + weight for each text role |
| `tokens` | `AppTokens` | Shared spacing, radius, fontSize, shadow tokens |
| `setTheme(name)` | `(name: ThemeName) => void` | Switch to a specific theme |
| `toggleTheme()` | `() => void` | Cycle through themes |
| `availableThemes` | `ThemeName[]` | All registered theme IDs |
| `useWallpaper` | `boolean` | Whether the Victorian wallpaper background renders |

### ThemeColors Reference

Required on all themes:
- `primary` / `primarySoft` — main brand color and its muted variant
- `accent` / `accentSoft` — secondary emphasis color
- `background` — screen background
- `card` — card/container background
- `border` — default border color
- `navbar` — bottom navigation background
- `text` / `subtext` — primary and secondary text colors
- `success` / `successSoft`, `danger` / `dangerSoft` — feedback colors
- `actionEdit` / `actionDelete` — edit and delete action colors

Optional (set on modern, absent on Victorian):
- `primaryContainer` / `onPrimaryContainer` — filled button backgrounds/text
- `surfaceContainerLowest` through `surfaceContainerHighest` — surface hierarchy
- `surfaceBright` — elevated surface
- `onPrimary` / `onSecondary` / `onSurface` — text-on-surface colors
- `outline` / `outlineVariant` — subtle border colors

When accessing optional colors, always provide a fallback:
```tsx
const borderColor = colors.outlineVariant ?? colors.border;
```

### Fonts Reference

```tsx
const { fonts } = useTheme();

// Display/headlines (Manrope in modern, Georgia in Victorian)
fonts.display.fontFamily  // 'Manrope_700Bold' | 'Georgia'
fonts.display.fontWeight  // '700'

// Body text (Inter in modern, Georgia in Victorian)
fonts.body.fontFamily     // 'Inter_400Regular' | 'Georgia'
fonts.body.fontWeight     // '400'

// Labels/captions (derived from body, with semibold weight)
fonts.label.fontFamily
fonts.label.fontWeight    // '600'
fonts.label.letterSpacing // 0.3
```

---

## CSS Variables

The `ThemeProvider` also exposes CSS variables for use with NativeWind/Tailwind classes:

```
--color-primary, --color-primary-soft, --color-primary-container
--color-background, --color-card, --color-border
--color-text, --color-subtext
--color-success, --color-success-soft, --color-danger, --color-danger-soft
--color-action-edit, --color-action-delete
--color-surface-container-low, --color-surface-container, --color-surface-bright
--color-on-primary, --color-on-primary-container, --color-on-surface
--color-outline, --color-outline-variant
--radius-sm, --radius-md, --radius-lg, --radius-xl
```

---

## Writing Theme-Aware Components

### Rule 1: Never import `victorianTokens` in shared components

Components in `ui/components/` must NEVER import `V`, `VFont`, or `VDepth`. These tokens exist only in:
- `ui/victorian/` — Victorian-specific components
- `ui/theme/themes.ts` — The cupcake theme definition
- Feature screens — **only inside `if (themeName !== 'modern')` guards** (avoid this; prefer using `colors` instead)

### Rule 2: Gate decorative rendering behind `themeName`

If a component has Victorian-specific decorations (triple borders, rosettes, inner border overlays), gate them:

```tsx
const { themeName } = useTheme();
const isModern = themeName === 'modern';

// Victorian: triple border with inner overlays
// Modern: single clean border
return (
  <View style={{ borderWidth: 1, borderColor: colors.border }}>
    {!isModern && (
      <View pointerEvents="none" style={/* Victorian inner border overlay */} />
    )}
    {children}
  </View>
);
```

### Rule 3: Use `colors.*` for all color values

Replace all hardcoded color references with theme colors:

| Hardcoded (DON'T) | Theme-aware (DO) |
|---|---|
| `V.gold`, `V.goldDark` | `colors.border` or `colors.primary` |
| `V.cream`, `V.creamLight` | `colors.card` or `colors.background` |
| `V.text`, `V.textMuted` | `colors.text` or `colors.subtext` |
| `'#4CB3A7'`, `'#B9E3DD'` | `colors.accent`, `colors.accentSoft` |

### Rule 4: Use `fonts.*` for all typography

Instead of `VFont.heading` / `VFont.body`, use the context fonts:

```tsx
const { fonts } = useTheme();

// Display text
<Text style={{ fontFamily: fonts.display.fontFamily, fontWeight: fonts.display.fontWeight }} />

// Body text
<Text style={{ fontFamily: fonts.body.fontFamily, fontWeight: fonts.body.fontWeight }} />

// Labels
<Text style={{ fontFamily: fonts.label.fontFamily, fontWeight: fonts.label.fontWeight }} />
```

### Rule 5: Use 1px borders in modern, keep Victorian multi-borders

```tsx
const isModern = themeName === 'modern';

<View style={{
  borderWidth: isModern ? 1 : 2,
  borderColor: colors.border,
}}>
```

---

## Building Screens

### Wrapping content: ThemedFrame and ThemedCard

Use `ThemedFrame` and `ThemedCard` instead of importing from `@/ui/victorian`:

```tsx
import { ThemedCard, ThemedFrame } from '@/ui/components';

// ThemedCard — for cards with padding (replaces OrnateCard)
<ThemedCard>
  <Body>Card content</Body>
</ThemedCard>

// ThemedFrame — for framed sections without inner padding (replaces OrnateFrame)
<ThemedFrame>
  <View>{/* custom layout */}</View>
</ThemedFrame>
```

These automatically render:
- **Victorian**: triple-bordered frame with rosette corner decorations
- **Modern**: single-bordered frame with `colors.primary` border and `colors.card` background

### Bottom navigation

The layout (`app/_layout.tsx`) automatically selects the correct bottom nav:
- Victorian → `OrnateBottomNav` (wainscoting panel with rosettes)
- Modern → `ModernBottomNav` (clean bar with active indicator)

### Wallpaper

When `useWallpaper` is `true` (Victorian), `WallpaperBackground` renders. When `false` (modern), it doesn't.

---

## Adding a New Theme

1. **Create a token file** — `ui/theme/newThemeTokens.ts`:
   ```tsx
   export const N = {
     surface: '#...',
     primary: '#...',
     // ... all semantic tokens
   };
   ```

2. **Add the theme name** to `ThemeName` in `ui/theme/themes.ts`:
   ```tsx
   export type ThemeName = 'cupcake' | 'modern' | 'newTheme';
   ```

3. **Add the theme definition** to the `themes` record:
   ```tsx
   newTheme: {
     name: 'newTheme',
     label: 'New Theme',
     useWallpaper: false,
     palette: [/* 7 swatches */],
     colors: { /* map all required ThemeColors */ },
     fonts: {
       display: { fontFamily: 'FontName_700Bold', fontWeight: '700' },
       body: { fontFamily: 'FontName_400Regular', fontWeight: '400' },
     },
   },
   ```

4. **Add to the sequence** in `ThemeProvider.tsx`:
   ```tsx
   const THEME_SEQUENCE: ThemeName[] = ['cupcake', 'modern', 'newTheme'];
   ```

5. **Add i18n labels** in `src/i18n/en.ts` and `src/i18n/es.ts`:
   ```tsx
   theme_newTheme: "New Theme Name",
   ```

6. **Verify** that no hardcoded Victorian tokens exist in shared components. Run:
   ```bash
   grep -rn "from '@/ui/theme/victorianTokens'" ui/components/
   ```
   This should return zero results.

---

## Adding a New Component

1. Create the component in `ui/components/`
2. Import `useTheme` and destructure what you need:
   ```tsx
   import { useTheme } from '@/ui/theme';
   
   export function MyComponent() {
     const { colors, fonts, tokens, themeName } = useTheme();
     const isModern = themeName === 'modern';
   
     return (
       <View style={{
         backgroundColor: colors.card,
         borderColor: colors.border,
         borderWidth: isModern ? 1 : 2,
         borderRadius: tokens.radius.md,
       }}>
         <Text style={{
           fontFamily: fonts.body.fontFamily,
           color: colors.text,
         }}>
           Hello
         </Text>
       </View>
     );
   }
   ```
3. Gate any Victorian-specific decorations behind `!isModern`
4. Export from `ui/components/index.ts`

---

## Checklist: Is My Component Theme-Aware?

Before committing, verify:

- [ ] No imports from `@/ui/theme/victorianTokens` (unless in `ui/victorian/` or the theme definition)
- [ ] All colors come from `colors.*`, not hardcoded hex or token constants
- [ ] All fonts come from `fonts.*`, not `VFont.*`
- [ ] Border widths are `isModern ? 1 : 2` (or similar conditional)
- [ ] Victorian decorative overlays (inner borders, rosettes) are gated behind `!isModern`
- [ ] Card/Frame wrappers use `ThemedCard`/`ThemedFrame`, not `OrnateCard`/`OrnateFrame`
- [ ] Optional color fields have fallbacks: `colors.outlineVariant ?? colors.border`
- [ ] Tested with both themes — Victorian looks unchanged, modern renders cleanly
