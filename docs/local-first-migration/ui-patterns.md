# Shared UI Patterns

Always follow these patterns when creating or modifying screens/components.

### Screen Layout

Every scrollable screen uses these props unless there's a specific reason to deviate:

```tsx
<Screen scrollable keyboardAware bottomOffset={79} safeAreaEdges={['left', 'right']}>
```

- `keyboardAware` is always paired with `scrollable`
- `bottomOffset` is always `79` when present
- Only disable Screen's scroll (`scrollable={false}`, `padded={false}`) when using SectionList/FlatList that manages its own scroll (e.g. TransactionsScreen)

### Section Headers

Use a `<Micro>` title + `<Button>` pattern for CRUD list headers:

```tsx
<View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 20, marginBottom: 10 }}>
  <Micro color="subtext" style={{ letterSpacing: 1 }}>TITLE</Micro>
  <Button label={`+ ${t('...')}`} variant="secondary" fullWidth={false} onPress={...} />
</View>
```

### IconButton

Icon buttons for actions (edit, share, delete) inside DataCard. Always use the `actions` prop on DataCard rather than rendering `IconButton` directly — the card handles layout and press states internally:

```tsx
<DataCard
  title={item.name}
  actions={[
    { icon: <Pencil size={16} />, tone: 'edit', onPress: onEdit, accessibilityLabel: t('...') },
    { icon: <Share2 size={16} />, tone: 'neutral', onPress: onShare, accessibilityLabel: t('...') },
  ]}
  actionsDirection="row"
/>
```

Tones: `'edit'` (pencil, edit), `'danger'` (trash, delete), `'neutral'` (info), `'primary'` (share).

- When only one action exists, keep the default `actionsDirection="column"`.
- When two or more actions exist (e.g. edit + share, edit + delete), set `actionsDirection="row"`.
- When the whole card opens edit on tap (`onPress`), still add an explicit edit `IconButton` for discoverability (matching the transaction row pattern).

### List Items with DataCard

For **list-item cards** (transactions, accounts, categories, stores, history, workouts, exercises) always use `density="compact"`. This is the standard — don't default to `'normal'` for list items:

```tsx
<DataCard
  title={item.name}
  density="compact"
  onPress={onEdit}
  accessibilityLabel={item.name}
  actions={[
    { icon: <Share2 size={16} />, tone: 'neutral', onPress: onShare, accessibilityLabel: t('...') },
  ]}
  ...
/>
```

**When to use each DataCard prop:**
- `title` — primary name/label (always required)
- `density="compact"` — all list items. `'normal'` only for standalone detail cards (e.g. LoanDetailScreen)
- `meta` — secondary key-value pairs rendered as a grid (account type, date, etc.)
- `headerValue` — primary value shown top-right next to title (balance, amount). Use over `amount` for value-at-a-glance lists.
- `amount` — "label + value" summary at the bottom of the card. Use for cards where the label context matters.
- `trailing` — custom content in the header area (right side). Used when you need more than bold text (e.g. account name + amount + pending tag in transaction rows).
- `shared={true}` — shows Users icon next to the title. Don't add a separate Share action if the item is shared.
- `actions` — array of `{ icon, tone, onPress, accessibilityLabel }`. Renders as `IconButton` internally. Tones: `'edit'` (pencil), `'danger'` (trash), `'neutral'` (info), `'primary'` (share).
- `children` — additional custom content below the built-in sections (e.g. credit details inside account cards, day-status buttons in injection cycle cards).
- `onPress` — always present when the card is tappable (opens edit modal/navigation).
- `badge` — pills with tone (`'success'`, `'danger'`, `'primary'`, `'neutral'`). Use sparingly (loans, status indicators).
- `progress` — progress bar with optional ratio, colors, and percent label. Use for progress tracking (loans, goals).
- `divider` — separator between top content and bottom content. Use when you have meta + amount/children and need visual separation.
- `hint` — a single line of secondary text at the bottom. Use for extra context (e.g. "Original: 10,000 €").
- `metaColumns={1}` — force single-column meta layout. Use when meta values are long enough that 2 columns would truncate.
- `actionsDirection="row"` — render actions horizontally instead of the default column. Use when there are multiple actions (edit + delete).

### List rendering

- **Simple lists** (accounts, categories, stores): `Array.map()` inside `<Screen scrollable>`. The Screen provides the ScrollView.
- **Grouped/paginated data**: `SectionList` with `scrollable={false}`, `padded={false}` on Screen. The list manages its own scroll.
- **Small nested lists in cards**: `FlatList` with `scrollEnabled={false}`.

### Grid layout for list items

- **Categories, Stores**: `flexDirection: 'row', flexWrap: 'wrap'` (wrapping row, ~half-width cards)
- **Accounts**: `flexDirection: 'column'` (full-width cards — account cards have too much info for half-width)
- Both use `paddingHorizontal: 12, gap: 8`

### Empty states

Wrap `EmptyState` in a View with padding for CRUD lists:

```tsx
{items.length === 0 && (
  <View style={{ paddingHorizontal: 16, paddingVertical: 8 }}>
    <EmptyState title={t('...')} actionLabel={t('...')} onAction={...} />
  </View>
)}
```

The component already has its own inner padding (`px-5 py-6`), so the wrapper provides breathing room within the list area.

### Typography hierarchy

| Component | Size | Use for |
|-----------|------|---------|
| `TitleM` | 20px | Card titles, section titles |
| `Body` | 16px | Primary content, form labels, card values |
| `Caption` | 13px | Secondary info, metadata labels, timestamps |
| `Micro` | 11px | Section header labels (uppercase), tertiary info |

### Credit account details pattern

When showing inline account details for credit accounts, use `Caption` for labels and `Body`/`Caption` for values. Color-code: limit=subtext, spent=danger, available=success.

```tsx
<View style={{ gap: 2 }}>
  <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
    <Caption color="subtext">{label}</Caption>
    <Caption style={{ fontWeight: '600' }}>{value}</Caption>
  </View>
</View>
```

### SwipeableTabs auto-refresh

`SwipeableTabs` keeps all tab screens mounted once shown. **Any hook reading from local SQLite will show stale data when switching tabs** — React effects don't re-run on tab switch.

Fix: call `useSwipeableTab()` from `@/shared/ui/components` and add `refreshKey` to your `useEffect` dependency array:

```tsx
import { useSwipeableTab } from '@/shared/ui/components';

export function useMyData() {
  const userId = useCurrentUserId();
  const { refreshKey } = useSwipeableTab();

  useEffect(() => {
    // fetch from local SQLite ...
  }, [userId, refreshKey]);
}
```

`refreshKey` increments every time the active tab changes. The effect re-runs, re-reading fresh data from SQLite.

**When to use:** Any hook inside a `SwipeableTabs.Screen` that reads from local repositories (`trackerRepository`, `routineRepository`, `workoutRepository`, etc.).

**When NOT to use:** Hooks that read from Convex (`useCachedQuery`, `useQuery`) — they reactively update on their own.

### Local-First Reactivity (mandatory)

The app uses local SQLite as its data source, read via `useEffect` + `useState` in domain hooks. After a repository write, **React has no inherent trigger to re-run the read effect** — the UI stays stale until the component remounts.

**The mechanism:** `lib/repositories/writeCounter.ts` implements a global write counter with `useSyncExternalStore` for pub/sub React reactivity. Every `enqueueWrite()` call in `lib/sync/queue.ts` bumps this counter. All domain hooks subscribe to it.

**Two ways to get `writeCount`:**

| Method | Import from | Use case |
|--------|-------------|----------|
| `useSwipeableTab()` | `@/shared/ui/components` | **Preferred** — returns both `refreshKey` (tab switch) and `writeCount` (data write) in one call |
| `useWriteCount()` | `@/lib/repositories/writeCounter` | Standalone hooks not inside a `SwipeableTab` |

**Rule: every hook that reads from a local repository must add `writeCount` to its `useEffect` dependency array.**

```tsx
// CORRECT — reactive to both writes AND tab switches
import { useSwipeableTab } from '@/shared/ui/components';

export function useMyData() {
  const userId = useCurrentUserId();
  const { refreshKey, writeCount } = useSwipeableTab();

  useEffect(() => {
    // fetch from local SQLite using repository
    eventRepository.listByTracker(userId, trackerId).then(setEvents);
  }, [userId, refreshKey, writeCount]);
}

// CORRECT — standalone hook (not in a tab)
import { useWriteCount } from '@/lib/repositories/writeCounter';

export function useStandaloneData() {
  const userId = useCurrentUserId();
  const writeCount = useWriteCount();

  useEffect(() => {
    // fetch data ...
  }, [userId, writeCount]);
}
```

**When writing a new hook:**
1. Does it read data from a local repository (anything in `lib/repositories/`)?
   - Yes → add `writeCount` to the effect deps
   - No (reads from Convex via `useCachedQuery`) → skip, Convex is reactive
2. Is the hook inside a `SwipeableTab.Screen`?
   - Yes → use `useSwipeableTab()` (gets both `refreshKey` + `writeCount`)
   - No → use `useWriteCount()` directly

**Important:** Always place `writeCount` as the **last** dependency in the array so it's visually obvious and easy to audit.

```tsx
// DEPENDENCY ORDER (convention):
[userId, dayKey, visible, ...otherSemanticDeps, writeCount]
```
