# 09 — UI Wiring: The Canonical Pipeline

> Subtask: wire the v3 canonical pipeline into the existing finance transaction
> editor. **v3 changes from v2:** no `needsReview` (decision #3 — the modal IS
> the review step); uses the **neutral** `ReceiptExtraction` (subtask 03) +
> **deterministic resolver** (subtask 07) instead of the model emitting ids;
> **routes to Settings** on `ModelUnavailableError` instead of auto-downloading;
> shows the model's suggested store/category names when no match is found.
>
> **v3.1:** the pipeline gains a first-class **image preprocessing** step
> (subtask 11). The captured image goes through `ReceiptImageProcessor`
> (`expo-image-manipulator`) — EXIF correction, resize to ~1600 px, JPEG
> 80–85% — **before** the driver sees it. The processed image is the same one
> persisted as `receiptPath` (no separate original kept in MVP). Open questions
> B (`expo-file-system`) and C (compression) are now both **RESOLVED**.

## The canonical pipeline (the flow this subtask implements)

```
Image (camera / photo library)
   → ReceiptCaptureButton  (hidden on web)
   → ReceiptImageProcessor.prepare(imageUri)           (subtask 11 — NEW v3.1)
       → EXIF orientation corrected
       → resized to ~1600 px on the longest side
       → compressed to JPEG ~80–85% quality
       → written to disk → stable file:/// URI (the processed image)
   → useReceiptExtraction.run(processedImageUri)
       → getLocalModelDriver()                       (subtask 06)
       → driver.extractStructured({ imageUri }, ReceiptExtraction, { signal })
           → throws ModelUnavailableError? → route to Settings (subtask 08)
       → neutral ReceiptExtraction validated by Zod   (subtask 03)
   → resolveReceiptExtraction(extraction, stores, parentCategories)   (subtask 07)
       → { store: { storeId?, suggestedStoreName? }, category: { categoryId?, suggestedCategoryName? } }
   → populate the Add Transaction modal form:
       - name ← extraction.merchantName
       - amountText ← String(extraction.amount)
       - dayKey ← extraction.date
       - transactionTime ← extraction.time
       - kind ← extraction.transactionType ?? 'expense'
       - storeId ← resolution.store.storeId   (may be null)
       - categoryId ← resolution.category.categoryId   (may be null)
       - receiptPath ← processedImageUri   (the PREPROCESSED image, not the original)
       - show suggested names when storeId/categoryId are null
   → USER reviews/edits the populated form  (this IS the review step — no needsReview)
   → user taps Save
   → useTransactionForm.onSubmit()
       → transactionRepository.create({...})          (EXISTING path — do not bypass)
       → SQLite → triggers → sync → Convex
```

> **v3.1 key change:** the `imageUri` passed to `driver.extractStructured` and
> stored as `receiptPath` is the **preprocessed** image, not the original.
> `ReceiptImageProcessor.prepare()` (subtask 11) is the single function that
> transforms + persists; the AI pipeline never touches `expo-image-manipulator`
> directly. The original captured image is not kept in the MVP.

## Files to create / modify

| Path | Action |
|---|---|
| `domains/finance/hooks/useReceiptExtraction.ts` | **CREATE.** Orchestration hook: capture → resolve driver → extract → return `{ extraction, receiptPath }` (or error). **No DB writes, no resolution** (resolution is the caller's job via subtask 07). |
| `domains/finance/hooks/index.ts` | **MODIFY.** Re-export `useReceiptExtraction`. |
| `domains/finance/components/transactions/ReceiptCaptureButton.tsx` | **CREATE.** Camera + photo-library picker + extraction state UI. **Hidden on web.** On `ModelUnavailableError(routeToSettings)`, shows a "Manage models" action. |
| `domains/finance/components/transactions/FinanceTransactionEditorModal.tsx` | **MODIFY.** Mount `ReceiptCaptureButton`; on extraction, run the deterministic resolver, populate the form, show suggested names. |
| `domains/finance/hooks/useTransactionForm.ts` | **MODIFY (small).** Add a `receiptPath` field to form state + setter; pass it through `onSubmit()` to `transactionRepository.create()`. **No `needsReview` field** (v3 removed it). |

> **No `needsReview` anywhere.** No `setNeedsReview`, no flag in form state, no
> column write. The modal is the review step.

## Dependencies

- **`02-types-interfaces.md`** — `LocalModelDriver`, error classes, `ModelUnavailableError`.
- **`03-receipt-extraction-schema.md`** — neutral `ReceiptExtraction`.
- **`04-llama-rn-driver.md`** — the shipped driver (via the resolver).
- **`06-resolver.md`** — `getLocalModelDriver()`.
- **`07-deterministic-resolver.md`** — `resolveReceiptExtraction` + the `StoreCandidate`/`CategoryCandidate` types.
- **`08-model-management.md`** — the Settings route target for `ModelUnavailableError`.
- **`11-image-preprocessing.md`** — `ReceiptImageProcessor` (the `prepare()` function the capture button calls before extraction).

## ✅ Resolved: open questions B, C — v3.1

Both blocking questions are now **RESOLVED**:

- **B (`expo-file-system`)** — confirmed as the filesystem library. `ReceiptImageProcessor` (subtask 11) uses it to write the preprocessed image to disk, and `ModelRegistry` (subtask 08) uses it for model-file downloads.
- **C (compression)** — `expo-image-manipulator` is the MVP implementation (behind an `ImageProcessor` interface, so the AI pipeline never imports it directly). Target: ~1600 px on the longest side, JPEG 80–85% quality, EXIF orientation corrected.

The subtask is now **fully implementable** — no stubs, no pending markers. The
`ReceiptCaptureButton` calls `ReceiptImageProcessor.prepare(imageUri)` before
`useReceiptExtraction.run(processedUri)`.

## `useReceiptExtraction.ts`

```ts
import { useCallback, useRef, useState } from 'react';
import { getLocalModelDriver } from '@/lib/ai';
import {
  ExtractionAbortedError,
  ExtractionSchemaError,
  LocalModelError,
  ModelUnavailableError,
} from '@/lib/ai/types';
import { ReceiptExtraction } from '../types/receiptExtraction';
import { resolveErrorMessage } from '@/shared/utils/resolveErrorMessage';
import { t } from '@/i18n';

export type ReceiptExtractionState =
  | { kind: 'idle' }
  | { kind: 'capturing' }
  | { kind: 'extracting' }
  | { kind: 'done'; extraction: ReceiptExtraction; receiptPath: string }
  | { kind: 'needs_model'; manifestId: string }   // ModelUnavailableError(routeToSettings)
  | { kind: 'error'; message: string };

export interface UseReceiptExtractionReturn {
  state: ReceiptExtractionState;
  cancel: () => void;
  /** Run extraction from a captured image URI (caller saves the image first). */
  run: (imageUri: string) => Promise<void>;
  reset: () => void;
}

export function useReceiptExtraction(): UseReceiptExtractionReturn {
  const [state, setState] = useState<ReceiptExtractionState>({ kind: 'idle' });
  const abortRef = useRef<AbortController | null>(null);

  const cancel = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    setState({ kind: 'idle' });
  }, []);

  const reset = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    setState({ kind: 'idle' });
  }, []);

  const run = useCallback(async (imageUri: string) => {
    const ac = new AbortController();
    abortRef.current = ac;
    setState({ kind: 'extracting' });

    try {
      const driver = await getLocalModelDriver();
      // ⚠️ PENDING (open Q C): pre-extraction image compression. Pass raw for now.
      const extraction = await driver.extractStructured(
        { imageUri },
        ReceiptExtraction,
        { signal: ac.signal },
      );
      if (ac.signal.aborted) return;
      setState({ kind: 'done', extraction, receiptPath: imageUri });
    } catch (e) {
      if (ac.signal.aborted) return;
      if (e instanceof ExtractionAbortedError) { setState({ kind: 'idle' }); return; }
      // v3: ModelUnavailableError with routeToSettings → distinct UI state.
      if (e instanceof ModelUnavailableError && e.routeToSettings) {
        setState({ kind: 'needs_model', manifestId: e.manifestId });
        return;
      }
      const message =
        e instanceof ModelUnavailableError ? t('errors.ai_model_unavailable')
        : e instanceof ExtractionSchemaError ? t('errors.ai_schema_validation')
        : e instanceof LocalModelError
          ? (t(`errors.${e.code}`) !== `errors.${e.code}` ? t(`errors.${e.code}`) : t('errors.generic'))
          : resolveErrorMessage(e);
      setState({ kind: 'error', message });
    } finally {
      abortRef.current = null;
    }
  }, []);

  return { state, cancel, run, reset };
}
```

> Note what's **gone** from v2: the `downloading` state and the
> `setDownloadProgressListener` wiring. Downloads are Settings' job now
> (subtask 08). The extraction hook only does capture → extract → done/error.
> The `needs_model` state is new — it's the route-to-Settings signal.

## `ReceiptCaptureButton.tsx`

```tsx
import React from 'react';
import { Platform, Pressable } from 'react-native';
import { Camera } from 'lucide-react-native';
import { useRouter } from 'expo-router';
import { useTheme } from '@/shared/ui/theme';
import { Body, Button } from '@/shared/ui/components';
import { t } from '@/i18n';
import { useReceiptExtraction } from '../../hooks/useReceiptExtraction';
import type { ReceiptExtraction } from '../../types/receiptExtraction';
import { resolveReceiptExtraction } from '../../utils/receiptResolver';
import type { StoreCandidate, CategoryCandidate } from '../../utils/receiptResolver';
import { ReceiptImageProcessor } from '@/lib/ai';

// expo-image-picker for capture; ReceiptImageProcessor (subtask 11) for
// preprocessing (EXIF/resize/compress + write-to-disk). expo-file-system is
// confirmed (open Q B resolved). expo-image-manipulator is confirmed (open Q C
// resolved) but the AI pipeline imports it ONLY through ReceiptImageProcessor.
// import * as ImagePicker from 'expo-image-picker';

interface Props {
  /** The user's stores + categories, for deterministic resolution. Same lists
   *  the form's pickers use (Convex ids). */
  stores: StoreCandidate[];
  categories: CategoryCandidate[];
  /** Called with the neutral extraction + the resolution + receiptPath. */
  onResolved: (result: {
    extraction: ReceiptExtraction;
    receiptPath: string;
    resolution: ReturnType<typeof resolveReceiptExtraction>;
  }) => void;
}

export function ReceiptCaptureButton({ stores, categories, onResolved }: Props) {
  const { colors } = useTheme();
  const router = useRouter();
  const { state, run, cancel, reset } = useReceiptExtraction();

  // v2 finding #3: hide on web — llama.rn can't load there.
  if (Platform.OS === 'web') return null;

  // On done: run the deterministic resolver, then hand the result to the editor.
  React.useEffect(() => {
    if (state.kind === 'done') {
      const resolution = resolveReceiptExtraction(state.extraction, stores, categories);
      onResolved({ extraction: state.extraction, receiptPath: state.receiptPath, resolution });
      reset();
    }
  }, [state, stores, categories, onResolved, reset]);

  const handlePress = React.useCallback(async () => {
    // 1. Pick image (camera or library).
    // const result = await ImagePicker.launchCameraAsync({ mediaTypes: ... });
    // if (result.canceled) return;
    // const pickedUri = result.assets[0].uri;
    // 2. Preprocess: EXIF correction → resize ~1600px → JPEG 80-85% → write to disk.
    //    ReceiptImageProcessor (subtask 11) does all of this; returns a stable
    //    file:/// URI. This replaces v2/v3's saveReceiptImage helper. The
    //    processed image is what the driver sees AND what becomes receiptPath.
    // const processedUri = await ReceiptImageProcessor.prepare(pickedUri);
    // 3. Run extraction on the PROCESSED image.
    // await run(processedUri);
  }, [run]);

  // Render per state.kind:
  //  - idle: camera icon button, label t('finance.receipt_scan')
  //  - capturing/extracting: spinner + t('finance.receipt_extracting') + cancel button
  //  - needs_model: t('finance.receipt_model_missing') + "Manage models" button →
  //        router.push('/settings/user') (or the settings route that hosts ModelManagementSection)
  //  - error: red banner with state.message + retry
  return (
    <Pressable onPress={handlePress} /* ... */>
      {/* ... */}
    </Pressable>
  );
}
```

> The `needs_model` state renders a "Manage models" button that routes to the
> Settings screen hosting `ModelManagementSection` (subtask 08). This replaces
> v2's in-flow download progress — the user goes to Settings, downloads, comes
> back, and re-scans. Confirm the exact settings route path with the existing
> `app/settings/user.tsx` route.

## `FinanceTransactionEditorModal.tsx` modifications

1. **Import** `ReceiptCaptureButton` + the resolver types.
2. **Mount** `ReceiptCaptureButton` in the modal body (only for new expense/income transactions — `!form.editingId` and `kind` is `expense` or `income`). Pass `form.stores` and `form.parentCategories` as the candidate lists.
3. **Handle** `onResolved`: populate the form via the existing `form.set*` setters, and surface suggested names when the resolver returned `null`.

```tsx
const handleResolved = React.useCallback(
  ({ extraction, receiptPath, resolution }) => {
    // Neutral extraction → form fields (no ids from the model).
    if (extraction.merchantName) form.setName(extraction.merchantName);
    form.setAmountText(String(extraction.amount));
    if (extraction.date) form.setDayKey(extraction.date);
    if (extraction.time) form.setTransactionTime(extraction.time);
    if (extraction.transactionType) form.setKind(extraction.transactionType);
    form.setReceiptPath(receiptPath);

    // Deterministic resolution → Convex ids (or null + suggested name).
    if (resolution.store.storeId) {
      form.setStoreId(resolution.store.storeId);
    } else if (resolution.store.suggestedStoreName) {
      // No match — preserve the suggestion. Show it as a hint near the store
      // picker so the user can pick an existing store or create one from the
      // suggestion. (Don't auto-create.)
      setStoreSuggestion(resolution.store.suggestedStoreName);
    }
    if (resolution.category.categoryId) {
      form.setCategoryId(resolution.category.categoryId);
    } else if (resolution.category.suggestedCategoryName) {
      setCategorySuggestion(resolution.category.suggestedCategoryName);
    }
  },
  [form],
);
```

> `setStoreSuggestion` / `setCategorySuggestion` are local `useState` strings
> the modal renders as small hint text under the respective picker fields
> (e.g. *"Sugerencia del recibo: {name}"*). When the user picks or creates a
> store/category, clear the suggestion. If the resolver matched, no suggestion
> is shown — the picker just reflects the matched id. Use i18n keys from
> subtask 10 (`finance.receipt_store_suggestion`, `finance.receipt_category_suggestion`).

4. **No `needsReview`** — there is no flag to set, no badge to render, no
   `FinanceTransactionRow` change for a review badge. The form is populated;
   the user reviews and saves. (v2's `FinanceTransactionRow` "needs review"
   badge modification is **deleted** — don't make it.)

## `useTransactionForm.ts` modifications (small)

Add **only** `receiptPath` to the form state + setter + return type + `onSubmit`
passthrough. **No `needsReview`.**

### Form state

```ts
type TransactionFormState = {
  // ... existing fields ...
  transactionTime: string;
  receiptPath: string;   // ← NEW (v3). local file:/// URI; '' = none.
  // NO needsReview field.
};
```

Initial state: `receiptPath: ''`. `resetForm()` / `setEditingTransaction()`
handle it like the other fields (`resetForm`: `receiptPath: ''`;
`setEditingTransaction`: read `tx.tx.receiptPath ?? ''`).

### Setter

```ts
const setReceiptPath = useCallback((value: string) => {
  setFormState((prev) => ({ ...prev, receiptPath: value }));
}, []);
```

Add to `UseTransactionFormReturn` + the returned object.

### `onSubmit()` create branch

```ts
const createResult = await transactionRepository.create({
  // ... existing args ...
  transactionTime: trimmedTime || undefined,
  dayKey: formState.dayKey,
  occurredAt: Date.now(),
  ...(formState.receiptPath ? { receiptPath: formState.receiptPath } : {}),
  // NO needsReview.
} as any);
```

> `receiptPath` is an **existing** column (no schema change needed — v3 adds no
  columns). The existing `Transaction` type already has `receiptPath?`. The
  `as any` cast matches the existing pattern in `onSubmit()`.

### `resetForm` / `setEditingTransaction` / success resets

All the existing `setFormState((prev: any) => ({ ...prev, ... }))` calls must
include `receiptPath: ''` alongside the existing field resets. **No
`needsReview: false`** anywhere.

## Acceptance criteria

- [ ] `useReceiptExtraction.ts` has the state machine (idle/capturing/extracting/done/needs_model/error) — **no `downloading` state** (downloads moved to Settings).
- [ ] `ReceiptCaptureButton.tsx` returns `null` on `Platform.OS === 'web'` (after all hook calls — rules-of-hooks).
- [ ] On `ModelUnavailableError(routeToSettings)`, the button shows a "Manage models" action that routes to the Settings screen (subtask 08), NOT an in-flow download.
- [ ] `FinanceTransactionEditorModal.tsx` mounts the button (new expense/income only), runs the deterministic resolver on extraction, and populates the form.
- [ ] **Suggested names are shown** when the resolver returns `null` for store/category — the user picks or creates; nothing is auto-created.
- [ ] `useTransactionForm.ts` adds **only `receiptPath`** — no `needsReview` field, no `setNeedsReview`, no badge.
- [ ] The repository call goes through the **existing** `create()` — no direct SQLite/Convex writes from the AI/resolver layer.
- [ ] `AbortSignal` cancellation works (cancel during extraction → idle).
- [ ] Errors surface via `resolveErrorMessage` / `t('errors.ai_*')` — never raw `e.message`.
- [ ] **No `needsReview` anywhere in the codebase from this subtask** — no column, no form field, no row badge. (v2's row-badge modification is explicitly NOT made.)
- [ ] `npx tsc --noEmit` passes; `npm run lint` passes (domain-boundary: `useReceiptExtraction` imports `@/lib/ai` — allowed).

## Notes for the implementing agent

- **The single biggest v3 simplification:** no `needsReview`. Don't add it "just in case." The modal is the review step. If you find yourself wanting a flag, stop — the user is looking at the populated form before tapping Save.
- **The deterministic resolver (subtask 07) is called in the editor, not in the hook.** The hook returns the neutral extraction; the editor resolves it against `form.stores`/`form.parentCategories`. This keeps the hook reusable and puts the "which lists to match against" decision at the UI layer where those lists already live.
- **Don't auto-create stores/categories on no match.** The existing `handleAddNewStore` / `handleAddNewCategory` inline-creation flows in the editor are the user's path for that. The suggested-name hint just tells them what the model read.
- The `needs_model` → Settings route: confirm the route with `app/settings/user.tsx`. If the `ModelManagementSection` is mounted on a different route, point the button there.
- **Image preprocessing is mandatory before extraction** (v3.1). Call `ReceiptImageProcessor.prepare(originalUri)` in `ReceiptCaptureButton.handlePress` and pass the returned processed URI to `useReceiptExtraction.run()`. The processed URI is also what becomes `receiptPath` in the form — do **not** keep the original captured image in the MVP.
- `expo-image-picker` is the capture lib (camera + photo library). It is not yet a dependency — add it in this subtask.
- `ReceiptImageProcessor` (subtask 11) handles EXIF/resize/compress AND the write-to-disk. `ReceiptCaptureButton` does not call `expo-file-system` or `expo-image-manipulator` directly — only through `ReceiptImageProcessor`. This is the architecture boundary from decision #5 (v3.1): the AI pipeline depends only on the abstraction.
- For `transactionType` → `kind`: `'expense'` maps to form `kind: 'expense'`, `'income'` → `kind: 'income'`. Both are already supported by the form's `ChipGroup`.
