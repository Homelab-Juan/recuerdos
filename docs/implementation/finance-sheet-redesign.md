# Plan: Finance & cross-domain sheet/modal redesign

> Approved plan, integrated with all corrections. Implementation will start in a fresh session.
> Last updated: 2026-06-20.

---

## 0. Context & scope

The finance domain has 12+ ad hoc modals that share no common component, causing repeated layout bugs. Other domains (health, routines, workouts) have smaller but structurally similar popups that would benefit from the same template. We are going to:

1. Build a **domain-agnostic `Sheet` template** under `ui/components/sheets/` (per AGENTS.md's `domains/*` isolation rule).
2. **Migrate all finance modals** onto it, with `FinanceTransactionEditorModal` as the proof-of-concept and the new `FiltersSheet` built from scratch against the mockup.
3. **Migrate the other domains' popups** onto the same template.
4. **File a separate ticket** (not this PR) for the `parentIds[] → parentId` schema migration, with a complete call-site list and a behavior-change callout.

---

## 1. Audit of finance modals

| # | File | Current structure | Layout bugs |
|---|---|---|---|
| 1 | `domains/finance/components/transactions/FinanceTransactionEditorModal.tsx:42` | Centered `SharedEditorModal`, raw `View style={styles.section}` blocks. `OptionChipGroup` for kind/account/category/store/to-account. Raw `TouchableOpacity + DateTimePicker`. Inline destructive `Button variant="danger"` at the bottom of the scroll body. | (a) Long category names expand `Chip` with no `maxWidth` — chip consumes the whole row, breaking the wrap. (b) Delete button inline → easy mis-tap. (c) Footer buttons have no `numberOfLines={1}`; "Guardar"/"Cancelar" wrap at large text scaling. (d) Five `OptionChipGroup`s stack with no section spacing consistency. |
| 2 | `domains/finance/components/forms/AccountFormModal.tsx:19` | Same shell, `OptionChipGroup` for type, hand-rolled credit-card fields, custom date/number inputs. Inline delete. | (a) Credit-card "last day" `Chip` re-implemented inline. (b) Delete inline. (c) When `type === 'credit'` shows 7 fields, footer can be pushed off-screen on small phones. |
| 3 | `domains/finance/components/forms/CategoryFormModal.tsx:77` | `SharedEditorModal`, hand-rolled color picker, **self-rolled chip row (lines 178–204)** instead of `OptionChipGroup`. Subcategory list with `ThemedCard`. | (a) Self-rolled chip row has the same wrap bug. (b) Color picker is its own grid primitive. (c) Delete inline. (d) `paddingVertical: 0, textAlignVertical: 'center'` set on the description input inconsistently. |
| 4 | `domains/finance/components/forms/StoreFormModal.tsx:13` | Tiny modal, single `<Input>` + inline delete. | (a) Delete inline. (b) No section header on the name field. |
| 5 | `domains/finance/components/forms/RecurringFormModal.tsx:54` | Largest form. Uses `OptionChipGroup` for kind/frequency/day-of-week/month-of-year/account/category/store. Hand-rolled "last day" `Chip`. Inline delete. | (a) Most diverse field mix → biggest beneficiary. (b) "Last day" is a mini primitive. (c) Inline delete. |
| 6 | `domains/finance/components/forms/LoanFormModal.tsx:85` | Similar to Recurring, with its own start-date `Pressable + DateTimePicker`. Has hard-coded fix at line 143: `name === 'credito' ? 'Crédito' : name` — this is the data-papering flagged. | (a) Manual date input duplicates `FinanceDatePicker`. (b) Inline delete built from raw `Pressable` (lines 450–470). (c) Long account names cause chip to break. (d) Inline delete mis-tap risk. |
| 7 | `domains/finance/components/forms/BudgetRuleFormModal.tsx:38` | Centered modal, `OptionChipGroup` for category/kind/frequency, `<Input>` for amount. Archive button in footer. | (a) Footer mixes three buttons (archive + cancel + save) with no max-width. (b) In edit mode, category is shown as plain text (line 139) — not a real picker. |
| 8 | `domains/finance/components/create/GoalFormModal.tsx:23` | Centered modal, four `<Input>` + one `OptionChipGroup`. | (a) Footer buttons no `numberOfLines={1}`. (b) No delete. |
| 9 | `domains/finance/components/create/PillarPickerModal.tsx:26` | 2x2 grid of emoji cards. | Looks OK; not in redesign scope. |
| 10 | `domains/finance/components/create/RuleTypePickerModal.tsx:15` | Two cards. | Looks OK; not in redesign scope. |
| 11 | `domains/finance/components/presupuesto/BudgetDetailModal.tsx:46` | **Hand-rolls its own scrim + sheet** (does not use `SharedEditorModal`). Different visual language. | (a) Inconsistent. (b) Won't pick up base changes. (c) Footer can wrap. |
| 12 | `domains/finance/components/transactions/CategoryTransactionsModal.tsx:27` | `SharedEditorModal` with a list of rows. | (a) Nested `ScrollView` inside the modal's `ScrollView` → double-scroll + keyboard issue. |
| 13 | `domains/finance/components/forms/ShareAccountModal.tsx:134` / `ShareCategoryModal.tsx:134` | Two modals that are 95% identical except for entity and hook. | (a) Candidate for parameterization. (b) No clear hierarchy between the two sections. |
| 14 | (implicit) `MovimientosScreen.tsx:99` filter row | Inline `FilterChip` row, truncated "Transf." label, no filter sheet at all. The mockup defines a new filter sheet. | (a) No badge with active-filter count. (b) No filters for account/category/store/daterange/amount. |

### Cross-domain audit (non-finance popups)

| Domain | File | Type | Verdict |
|---|---|---|---|
| Health | `domains/health/editors/EntryEditModal.tsx:118` | `SharedEditorModal`, 713 lines, 5 modes | Migrate to `Sheet` |
| Health | `domains/health/editors/InjectionDayEditor.tsx:30` | `SharedEditorModal` | Migrate to `Sheet` |
| Health | `domains/health/components/modals/WorkoutDetailModal.tsx:52` | `SharedEditorModal`, view+edit mixed | Migrate to `Sheet mode='detail'` with edit toggle |
| Health | `domains/health/dashboardScreen.tsx:126` | bare `Modal` | Migrate to `Sheet mode='single'` |
| Health | `domains/health/components/setup/HealthSetupCard.tsx:29` | Not a modal (`Card`) | Out of scope |
| Routines | `domains/routines/components/CreateRoutineModal.tsx:13` | bare `Modal` | Migrate to `Sheet mode='single'` |
| Routines | `domains/routines/components/EditExerciseModal.tsx:16` | bare `Modal` | Migrate to `Sheet mode='edit'` |
| Workouts | `domains/workouts/components/DayPlannerModal.tsx:12` | hand-rolled `Modal + PopupOverlay` (bottom-sheet) | Migrate to `Sheet sheetPosition='bottom' mode='list'` |
| Social / Settings / Activity / Home | — | No modals | Nothing to do |

---

## 2. Shared component plan (lives at `ui/components/sheets/`)

### `Sheet` — base wrapper

`ui/components/sheets/Sheet.tsx` wraps `SharedEditorModal` and adds:

```ts
type SheetProps = {
  visible: boolean;
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: React.ReactNode;
  // mode picks the default footer
  mode: 'edit' | 'filter' | 'detail' | 'list' | 'single';
  // position picks the overlay preset
  sheetPosition?: 'center' | 'bottom'; // default 'center'
  // For filter / single modes: a primary full-width CTA.
  primaryAction?: { label: string; onPress: () => void; disabled?: boolean; loading?: boolean };
  // For edit mode.
  footerActions?: {
    cancel?: { label?: string; onPress: () => void };
    confirm?: { label: string; onPress: () => void; disabled?: boolean; loading?: boolean; variant?: 'primary' | 'standard' };
    destructive?: { label: string; onPress: () => void; disabled?: boolean; loading?: boolean };
  };
  // For detail / list modes.
  detailActions?: Array<{ label: string; onPress: () => void; variant?: 'primary' | 'secondary' }>;
  headerRight?: React.ReactNode;
  bodyPadding?: number;
  scrollable?: boolean;          // default true; false = inner scroll surface is the caller's
  maxBodyHeight?: number;        // when scrollable=false
};
```

Internal responsibilities:
- Hides the `useWindowDimensions` boilerplate duplicated in 14+ files.
- Header: `numberOfLines={1}` on title, no `maxFontSizeMultiplier` cap, subtitle is the second line of context.
- Footer bar: each button wrapper has `flex: 1, minWidth: 140`; each `<Button>` label has `numberOfLines={1}`. If the modal is narrow, buttons stack vertically rather than truncating.
- Routes to `SharedEditorModal` for center position, or to a new bottom-sheet variant for `sheetPosition: 'bottom'`.

### `SheetSection` — labelled vertical group

`ui/components/sheets/SheetSection.tsx`. Renders a `<Micro color="subtext">` label (uppercase, letter-spaced) and a `gap: 8` content slot. Replaces 7 ad hoc `Body + letterSpacing` declarations.

```ts
type SheetSectionProps = {
  label?: string;            // e.g. t('finance.kind')
  hint?: string;
  children: React.ReactNode;
};
```

### `ChipGroup` — replaces `OptionChipGroup`

`ui/components/sheets/ChipGroup.tsx`. New generic version; old `OptionChipGroup` is re-exported for back-compat during migration, then deleted in Step 7.

```ts
type ChipOption<T> = { value: T; label: string; leadingDotColor?: string };

type ChipGroupProps<T> = {
  label?: string;            // optional; if absent, render just the chips
  options: ChipOption<T>[];
  // single-select
  value?: T;
  onChange?: (value: T) => void;
  // multi-select (different name to avoid overload confusion)
  multiValue?: T[];
  onMultiChange?: (values: T[]) => void;
  size?: 'sm' | 'md';        // sm=32px (current), md=44px
  selectedTint?: string;
  selectedBorderColor?: string;
  maxWidth?: number;         // per-chip cap, default 240
  numberOfLines?: number;    // per-chip label, default 1
  emptyLabel?: string;
};
```

Key behavior changes that fix the wrap bug:
- Each `Chip` gets `maxWidth: maxWidth ?? 240` and the inner label gets `numberOfLines={1}`. A 240px+ label **truncates with ellipsis** instead of expanding the chip and breaking the row.
- Wraps in `flexDirection: 'row', flexWrap: 'wrap', rowGap: 8, columnGap: 8`.

**Usage rule (per Q4/Q8 clarification):**
- `ChipGroup` is rendered as a **standalone, always-visible row** (not hidden behind a tap). Use it when the option set is **fixed and ≤5 items** (kind, frequency, account-type, day-of-week, month-of-year, etc.). The mockup's "TIPO" row is `ChipGroup` single-select — 4 chips, inline, no dropdown.
- `ChipGroup` multi-select uses the same standalone-row pattern when the option set is small but a user may pick more than one (e.g. side-effects in `EntryEditModal`).

### `PickerField` — single-select dropdown

`ui/components/sheets/PickerField.tsx`. Renders a single closed row that **expands on tap** to show a search input + scrollable list. Used only when the option set is **variable-length or >5 items** (account, category, store).

```ts
type PickerFieldProps<T> = {
  label: string;
  value?: T;
  onChange: (value: T | undefined) => void;
  options: ChipOption<T>[];
  placeholder?: string;       // e.g. "Todas las categorías"
  searchable?: boolean;       // default true (caller decides)
  maxListHeight?: number;     // default 240
  emptyLabel?: string;
  // multi-select variant (used by FiltersSheet)
  multiValue?: T[];
  onMultiChange?: (values: T[]) => void;
  includeDescendantIds?: (selectedIds: T[]) => T[]; // used by FiltersSheet
};
```

The expanded list uses the same `ListItem`/`DataCard` row primitive the workouts `DayPlannerModal` will adopt. **It does not internally use `ChipGroup`** — fields that need a dropdown are, by definition, those that warrant the extra tap.

### `SheetFooterActions`

`ui/components/sheets/SheetFooterActions.tsx`. Standardizes all the variants:

```ts
type SheetFooterActionsProps =
  | { layout: 'edit'; cancel: { onPress: () => void; label?: string };
      save: { onPress: () => void; label: string; disabled?: boolean; loading?: boolean };
      destructive?: { onPress: () => void; label: string; disabled?: boolean; loading?: boolean } }
  | { layout: 'filter'; primary: { label: string; onPress: () => void; disabled?: boolean; loading?: boolean };
      secondary?: { label: string; onPress: () => void } }
  | { layout: 'detail'; actions: Array<{ label: string; onPress: () => void; variant?: 'primary' | 'secondary' }> }
  | { layout: 'single'; action: { label: string; onPress: () => void; variant?: 'primary' | 'secondary' } };
```

Footer pattern: `flexDirection: 'row', gap: 10`; each button in `<View style={{ flex: 1, minWidth: 140 }}>`; label has `numberOfLines={1}`. Matches the mockup's "Ver 14 resultados" full-width primary footer.

### Other primitives

- `FieldLabel` — `<Micro color="subtext">` wrapper, used by `SheetSection`.
- `FieldRow` — `flexDirection: 'row', flexWrap: 'wrap', gap: 10, rowGap: 10`; each child `minWidth: 200, flex: 1`. Two fields stack horizontally at 1× scale and vertically at large text scale (no `maxFontSizeMultiplier` cap). Per Q5.
- `DatePickerField` — replaces the three ad hoc `Pressable + DateTimePicker` blocks (FinanceTransactionEditorModal.tsx:160, LoanFormModal.tsx:233, EntryEditModal.tsx:369–488, InjectionDayEditor.tsx:131). Owns its own show/hide state and the `dayKey` ↔ `Date` conversion.
- `DestructiveConfirmButton` — wraps the "Eliminar" pattern (red, icon, Alert.alert confirmation, loading state) so it's not re-coded in 5 places.
- `FilterActiveBadge` — used in the new filter trigger button on `MovimientosScreen` ("X filtros activos").
- `ColorPickerField` — the new home of the color picker grid in `CategoryFormModal.tsx:31–75`.

### Visual language tokens

`ui/components/sheets/tokens.ts`:
- `SHEET_HEADER_HEIGHT = 56`
- `SHEET_FOOTER_HEIGHT = 64`
- `SHEET_BODY_GAP = 16`
- `SHEET_SECTION_GAP = 14`
- `SHEET_FIELD_GAP = 8`
- `SHEET_CHIP_ROW_GAP = 8`
- `SHEET_PICKER_LIST_MAX_HEIGHT = 240`
- `SHEET_TITLE_FONT_SIZE = 22` (down from 28; no `maxFontSizeMultiplier` cap)
- `SHEET_LABEL_LETTER_SPACING = 1`

---

## 3. Migration plan

### Step 0 — Foundations

Add `ui/components/sheets/` with the new primitives. Add a `Sheet`-compatible `numberOfLines` + footer props to `SharedEditorModal`. Add a `sheetPosition: 'bottom'` variant for the bottom-sheet use case. Keep `OptionChipGroup` exported but mark `@deprecated`. **No file deletes.**

### Step 1 — `FiltersSheet` proof of concept (new, not a migration)

New file: `domains/finance/components/transactions/FiltersSheet.tsx`. Section headers (TIPO, CATEGORÍA, CUENTA, TIENDA, RANGO DE FECHAS, IMPORTE). "Tipo" → `ChipGroup` single-select (4 chips, always visible). "Categoría" → `PickerField` with multi-select inside the dropdown list (OR semantics, **with descendants included** via the same BFS as `CategoryTransactionsModal.tsx:138–154`). "Cuenta" → `PickerField` single-select. "Tienda" → text input (search). Date range → two `DatePickerField`s in a `FieldRow`. Importe → two `<Input>`s in a `FieldRow`. Footer: "Limpiar todo" + "Ver N resultados".

Wired from a new trigger button in `MovimientosScreen.tsx:103` *next to* the existing kind chip row, with `FilterActiveBadge` showing the active-filter count. **UI only — query wiring is a follow-up PR.**

### Step 2 — `FinanceTransactionEditorModal` (the proof-of-concept migration of an existing modal)

Replace the raw `View style={styles.section}` blocks with `SheetSection`, each `OptionChipGroup` with `ChipGroup`, the inline `TouchableOpacity` date picker with `DatePickerField`, the inline `Button variant="danger"` with a `DestructiveConfirmButton` in the footer (`layout: 'triple-cancel-save-delete'`). Update `useTransactionForm` to expose a `categoryIds: Id[]` array for future multi-select (the editor still uses single-select, but the type unblocks the filter sheet's multi-select).

Same file, same exported name → callers in `MovimientosScreen.tsx`, `CategoryTransactionsModal.tsx`, and the create-fab continue to work unchanged.

### Step 3 — Other finance forms

`AccountFormModal`, `StoreFormModal`, `LoanFormModal`, `RecurringFormModal`, `BudgetRuleFormModal`, `GoalFormModal`. Each one swaps its `SharedEditorModal + ad hoc section + ad hoc footer` for `Sheet + SheetSection + PickerField/ChipGroup + SheetFooterActions`. Remove the inline `'credito' → 'Crédito'` normalization from `LoanFormModal.tsx:143`; the `useAccountForm`/`useLoanForm` hooks will instead expose a `displayName` field that downstream UI uses. A `TODO(data-model)` comment is added in those hooks. Loan's `startDate` uses `DatePickerField`. Recurring's "last day" `Chip` becomes a `PickerField` option or a small `LastDayToggle` primitive.

### Step 4 — `CategoryFormModal` (Option 2: single-select, defer schema change)

Replace the self-rolled chip row (CategoryFormModal.tsx:178–204) with **`ChipGroup` in single-select mode**, bound to `value={form.parentIds[0]}` and `onChange={(id) => form.setParentIds(id ? [id] : [])}`. The array is always length 0 or 1 in practice, even though the underlying type stays `Id<'finance_categories'>[]` until the schema migration lands. **The single-select chip group is always visible (no dropdown, no extra tap)** — same pattern as "Tipo" in the mockup.

Add a `// TODO(data-model): migrate parentIds: Id[] → parentId?: Id<"finance_categories">. See follow-up ticket.` comment at `useCategoryForm.ts:9`.

**Conceptual separation in code comments:** the parent-picker here is single-select (one parent per category). The category multi-select in `FiltersSheet` (Step 1) is different — it's "filter by any of these categories." The two must not be merged in future refactors. Add a comment in `FiltersSheet.tsx` and `CategoryFormModal.tsx` calling out the distinction.

### Step 5 — `ShareAccountModal` + `ShareCategoryModal`

These two modals are 95% identical. Extract a single `ShareEntitySheet` parameterized by `useShareAccountModal` / `useShareCategoryModal` (hooks return the same shape; thin wrapper). Use `SheetSection` for the two visible sections and `Sheet` with `mode: 'edit'`.

### Step 6 — `BudgetDetailModal` + `CategoryTransactionsModal`

`BudgetDetailModal` adopts `Sheet`'s `mode: 'detail'` and the center-fade animation (Q6: match siblings, drop the hand-rolled scrim). For `CategoryTransactionsModal`: switch to `scrollable: false` + inner `FlatList` as the only scroll surface (Q7).

### Step 7 — Deprecation + cleanup

Delete `OptionChipGroup` and the `@deprecated` re-export. Remove `domains/finance/components/forms/OptionChipGroup.tsx`. Verify no callers.

### Step 8 — Health migrations

- `EntryEditModal` (713 lines, 5 modes): keep in one file but replace ad hoc `TouchableOpacity + DateTimePicker` with `DatePickerField`, hand-rolled chip rows with `ChipGroup` (single- or multi-select as appropriate), ad hoc labels with `SheetSection`, ad hoc footer with `SheetFooterActions`. Add a `DestructiveConfirmButton` path for delete. The polymorphic `mode` prop stays — the body is a switch over mode.
- `InjectionDayEditor`: same treatment, `triple-cancel-save-delete` footer with confirmation.
- `WorkoutDetailModal`: refactor into `mode: 'detail'` (default view) and `mode: 'edit'` (in-place edit toggle). Body swaps between read-only and form.
- `dashboardScreen.tsx:126` "no active cycle" `Modal`: replace with `Sheet mode: 'single'`.

### Step 9 — Routines + Workouts migrations

- `CreateRoutineModal`: `Sheet mode: 'single'`.
- `EditExerciseModal`: `Sheet mode: 'edit'`. Footer is hoisted out of `ExerciseForm` so it lives in the `Sheet` footer slot.
- `DayPlannerModal`: `Sheet sheetPosition: 'bottom', mode: 'list'`. The list of routines reuses the new `ListItem`/`DataCard` row primitive instead of hand-rolled `Pressable`s. The header tablet/desktop split is preserved via a `headerRight` prop.

### Step 10 — Deprecation of `ui/components/Modal.tsx` and `SharedEditorModal` for new code

Both stay in the codebase for backward compatibility but stop being used from new code. Mark with `@deprecated`. All call sites in `health/`, `routines/`, `workouts/` are already migrated in Steps 8 and 9.

---

## 4. Open questions (resolved)

1. **Q1 — Multi-select category semantics.** **OR (any selected), with descendants included.** BFS via the same logic as `CategoryTransactionsModal.tsx:138–154`.
2. **Q2 — FiltersSheet query wiring.** **UI only now, query wiring in a follow-up PR.** The sheet has an `onApply(filters)` callback stub; the current inline filter row stays functional in parallel.
3. **Q3 — Data-layer name normalization ("A", "Inv", "Credito").** **Separate ticket, don't touch `convex/`.** The `LoanFormModal.tsx:143` fix is removed; the hooks expose a `displayName` field with a `TODO(data-model)` comment.
4. **Q4 — Chip rows vs dropdown.** `ChipGroup` = standalone visible row, fixed ≤5 options, never hidden behind a tap. `PickerField` = closed row that expands on tap, variable-length or >5 options. The mockup's "TIPO" row is `ChipGroup` single-select. `PickerField` does NOT internally use `ChipGroup`.
5. **Q5 — Font scaling.** **No `maxFontSizeMultiplier` cap. Stack to columns at large sizes.** `FieldRow` uses `flexWrap: 'wrap'` with `minWidth: 200` per child so adjacent fields stack vertically when text scaling grows. Footer buttons use `flex: 1, minWidth: 140` and stack vertically on narrow modals. Title uses `numberOfLines={1}` with ellipsis at large sizes; subtitle is the second line of context.
6. **Q6 — `BudgetDetailModal` animation.** **Match siblings' center-fade animation.** Hand-rolled scrim is removed.
7. **Q7 — `CategoryTransactionsModal` scroll strategy.** **`scrollable: false` + inner `FlatList` as the only scroll surface.** This eliminates the double-scroll bug.
8. **Q8 — Filter trigger placement.** **New "Filtros" button alongside the existing top kind chip row.** The kind chips stay (per Q4, ≤5 fixed options). The Filtros button opens the new `FiltersSheet` covering category, account, store, date range, and amount range.
9. **Q9 — Where does the cross-domain base live?** **`ui/components/sheets/`.** Per AGENTS.md's `domains/*` isolation rule. Only finance-specific sheets (`FiltersSheet`, `FinanceTransactionEditorModal`) stay in `domains/finance/components/`.

---

## 5. Follow-up ticket: `parentIds[] → parentId` migration

> **Separate ticket to be filed by the user, not implemented in this PR.** Content below is the complete ticket body, ready to paste.

### Title
`[convex] Migrate finance_categories.parentIds[] → parentId? (schema + behavior change)`

### Problem
The business rule is **"a category has exactly ONE parent."** The current data model uses an array `parentIds: Id<'finance_categories'>[]` (likely written for flexibility that was never actually used). The UI today shows a single-select parent picker, but it writes a length-1 array to the model. The array type is incidental, not an intentional multi-parent design. The goal of this ticket is to align the data model with the business rule and the UI.

### Scope
Schema migration from `parentIds?: v.array(v.id('finance_categories'))` to `parentId?: v.id('finance_categories')` on the `finance_categories` table, plus all dependent code paths.

### Behavior change — not a trivial rename
A read of the current `convex/finance/categories.ts:60–83` (`wouldCreateCycle`) shows the array is iterated, but most consumers (e.g. `convex/finance/presupuestoEngine.ts:288–292` and `461–465`) already collapse the array via `parentIds[0]` and silently skip the category if there's no `[0]`. The `convex/finance/dashboard.ts:243` and `convex/finance/visibility.ts:355` code paths iterate the array defensively (e.g. `for (const parentId of category.parentIds ?? [])`), but a careful read shows that **no logic actively branches on a category having more than one parent in a way that would break** — every `for` loop is a `for...of` that would become a single-id read, every `parentIds?.includes(x)` becomes `parentId === x`, and every `parentIds.length === 0` becomes `parentId === undefined`.

The one place to be careful: `convex/finance/categories.ts:232` calls `wouldCreateCycle(ctx, category._id, args.parentIds)` and the cycle-check function iterates the new parents queue. If two parents are ever present, the cycle check would visit both branches. After the migration, it only visits one. **No semantic change in practice** (since the array has been length ≤ 1 in production), but the helper's signature must be updated to `Id<'finance_categories'> | undefined`.

Net effect: the migration is **mostly a rename, with one signature change to `wouldCreateCycle`**, but it should NOT be treated as a trivial mechanical refactor — the data-layer type changes and the migration script must convert any existing `parentIds: [a, b]` (length > 1, theoretical) to a deterministic pick (e.g. `parentIds[0]`) or reject the row.

### Call sites to update (full list from the audit)

**Schema:**
- `convex/schema.ts` — `finance_categories` table validator, `parentIds: v.optional(v.array(v.id('finance_categories')))` → `parentId: v.optional(v.id('finance_categories'))`. Also `convex/finance/validators.ts` if a category validator exists there.

**Convex backend:**
- `convex/finance/categories.ts:19,60,76,77,88,163,175,176,188,206,219,220,221,224,228,232,236,242,268,298,299,310,315` — every `parentIds` read/write, the `wouldCreateCycle` signature, the `updateCategory` and `createCategory` mutations.
- `convex/finance/visibility.ts:167,344,347,355,366,367,371,383,390,393` — read-only paths, defensive iteration.
- `convex/finance/sharedVisibility.ts:118,125,291,298` — `listCategoriesByParentId` filters change from `parentIds?.includes(parentId)` to `parentId === parentId`.
- `convex/finance/shareTraversal.ts:39,178` — `listCategoriesByParentId` filter.
- `convex/finance/transactionHelpers.ts:404` — `isLeafCategory` helper.
- `convex/finance/dashboard.ts:41,48,52,63,64,68,80,87,90,93,243,247,250` — read paths, defensive iteration.
- `convex/finance/presupuestoEngine.ts:282,288,291,292,307,320,362,365,455,461,462,463,477,486,489,507,510` — already collapses to `[0]` in two places; clean those up.
- `convex/finance/migrateToGoals.ts:179` — seed path.
- `convex/finance/migrations.ts:12–14` — there's already a `parentId` field being **stripped** in a migration ("Strip deprecated parentId field" at line 12). This is the trace of a previous `parentId` → `parentIds[]` migration. **Read this file first when planning the reverse migration** — it has the historical pattern.

**Frontend (less critical but should be in scope for type consistency):**
- `domains/finance/hooks/useCategoryForm.ts:9,17,18,35,44,61,63,87,96,128,129` — the `parentIds` state and setter. Remove the `TODO(data-model)` comment that this PR will add.
- `domains/finance/components/forms/CategoryFormModal.tsx:9,93,94,121,123,125,127,128,150,151,168,182,185,198` — the `form.parentIds[0]` and `form.setParentIds(id ? [id] : [])` shim that this PR will add.
- `domains/finance/components/transactions/CategoryTransactionsModal.tsx:138–154` — descendant BFS that walks `parentIds` array. Update to walk a single `parentId`.

### Migration strategy
Use Convex's `migrations` pattern (see `convex/finance/migrations.ts` for the existing helper). The migration must:

1. **Read every `finance_categories` row.**
2. **For rows where `parentIds` is undefined or empty:** set `parentId` to `undefined`, no change.
3. **For rows where `parentIds` has length 1:** set `parentId` to `parentIds[0]`.
4. **For rows where `parentIds` has length > 1 (theoretical — not expected in production):** pick `parentIds[0]` as the canonical parent, log a warning, and queue a follow-up review. **This is the only behavior-impacting case.**
5. **For rows where `parentId` is already set (from the old, pre-array schema):** honor it. The existing `migrations.ts:12–14` already strips this, so this case is already cleaned.
6. **Widen-migrate-narrow** per the Convex skill: deploy the read-side change (accept both `parentIds` and `parentId`) first, then the write-side, then drop `parentIds` in a follow-up migration.

### Acceptance criteria
- `finance_categories.parentIds` field no longer exists; replaced by `parentId`.
- All call sites listed above compile and pass typecheck.
- `useCategoryForm.ts` exposes `parentId: Id | undefined` and `setParentId: (id) => void` (no array).
- `CategoryFormModal.tsx` no longer has the `parentIds[0]` shim; it binds `ChipGroup` directly to `parentId`.
- A pre-migration audit script confirms zero `finance_categories` rows have `parentIds.length > 1` in production. (If any exist, resolve manually before the migration runs.)
- Tests: `convex-test` covers the migration with a fixture row of length 2 and asserts the warning is logged + the row becomes a single-parent row.

### Out of scope
- Any UI changes (the parent picker is already visually single-select via this PR's `ChipGroup` migration; the data-model shim is in `useCategoryForm`).
- Any change to the cycle-check semantics (already correct for single-parent).
- Any change to the `presupuestoEngine`'s `parentIds[0]` collapse (no behavior change).

### Estimate
Medium. ~1 day for the migration script + ~1 day for the call-site updates + ~0.5 day for testing. Should not be merged in the same window as this UI PR — let the UI PR land first so the front-end shim is in place, then the data-layer change can target the shim's TODO comment directly.

---

## 6. Execution order summary

1. Step 0: foundations under `ui/components/sheets/`.
2. Step 1: `FiltersSheet` (new, UI only).
3. Step 2: `FinanceTransactionEditorModal` migration.
4. Step 3: other finance forms.
5. Step 4: `CategoryFormModal` (Option 2 single-select, TODO comment).
6. Step 5: `ShareEntitySheet` extraction.
7. Step 6: `BudgetDetailModal` + `CategoryTransactionsModal`.
8. Step 7: delete `OptionChipGroup`.
9. Step 8: health migrations.
10. Step 9: routines + workouts migrations.
11. Step 10: deprecate `Modal` / `SharedEditorModal` for new code.
12. File the ticket from §5 (separate, user-side).

---

## 7. Status

- **All 9 prior questions resolved** (Q1–Q9).
- **Both Plan v3 corrections integrated** (parent-picker single-select; Q4/Q8 wording).
- **Data-model finding (parentIds array) raised, Option 2 selected, ticket drafted in §5.**
- **Plan is approved.**
- **Implementation deferred to a fresh session** — this document is the source of truth for the next session to pick up from Step 0.
