# Local AI — Progress Tracker

> One file to track what's done, what's in progress, and what's next across
> agent sessions. **Update this file at the end of every session.**

---

## Subtask Status

| # | File | Area | Status | Last session |
|---|---|---|---|---|---|
| 02 | `02-types-interfaces.md` | `lib/ai/types.ts` + barrel | ✅ Done | 2026-07-27 |
| 03 | `03-receipt-extraction-schema.md` | `domains/finance/types/receiptExtraction.ts` | ✅ Done | 2026-07-27 |
| 04 | `04-llama-rn-driver.md` | `LlamaRnDriver` + `catalog.ts` | ✅ Done | 2026-07-27 |
| 05 | `05-native-driver-stubs.md` | Apple + Gemini stubs | ✅ Done | 2026-07-27 |
| 06 | `06-resolver.md` | `lib/ai/resolver.ts` | ✅ Done | 2026-07-27 |
| 07 | `07-deterministic-resolver.md` | `receiptResolver.ts` + tests | ✅ Done | 2026-07-27 |
| 08 | `08-model-management.md` | `registry.ts` + Settings UI | ✅ Done | 2026-07-27 |
| 09 | `09-ui-wiring.md` | `useReceiptExtraction` + `ReceiptCaptureButton` + editor wiring | ✅ Done | 2026-07-27 |
| 10 | `10-i18n.md` | i18n keys (es/en) | ✅ Done | 2026-07-27 |
| 11 | `11-image-preprocessing.md` | `ImageProcessor` + `ExpoImageProcessor` + factory | ✅ Done | 2026-07-27 |
| 12 | `12-gemini-api-driver.md` | `GeminiApiDriver` + cloud manifests + API key store + Settings UI tabs + prompt enrichment | ✅ Done | 2026-07-28 |

### Legend

| Symbol | Meaning |
|--------|---------|
| ⏳ Pending | Not started |
| 🔄 In progress | Being worked on this session |
| ✅ Done | Implemented, committed |
| 🚫 Blocked | Blocked by another subtask (note which) |

---

## Implementation order

Dependency-respecting order from `01-overview.md`:

1. **02** (types) + **03** (receipt schema) + **07** (deterministic resolver) + **11** (image processor) — parallelizable
2. **04** (llama.rn driver) + **05** (stubs)
3. **08** (model management)
4. **06** (resolver)
5. **09** (UI wiring)
6. **10** (i18n)

---

## Session log

| Date | Session | What was done | Commit(s) | Next step |
|---|---|---|---|---|
| 2026-07-27 | 1 | Subtask 02: types & interfaces — `lib/ai/types.ts`, `lib/ai/index.ts`, `zod` dep | `f6aacfe` | Subtask 03 or 04 |
| 2026-07-27 | 2 | Subtask 03: receipt extraction schema — `domains/finance/types/receiptExtraction.ts` + tests + barrel | `0ed3f79` | Subtask 07 or 04 |
| 2026-07-27 | 4 | Subtask 11: image preprocessing — `ImageProcessor` abstraction + `ExpoImageProcessor` driver + factory + barrel + `expo-image-manipulator` dep | `8e71ad9` | Subtask 04 |
| 2026-07-27 | 5 | Subtask 04: `LlamaRnDriver` (manifest-bound, no-download, two-file init) + `catalog.ts` (Qwen3-VL-2B manifest) + `drivers/` barrel + `llama.rn` dep | `a982462` | Subtask 05 |
| 2026-07-27 | 6 | Subtask 05: `AppleFoundationDriver` + `GeminiNanoDriver` stubs (manifest-bound, `isAvailable()=false`) + drivers barrel update | `ab085b4` | Subtask 08 (model management) |
| 2026-07-27 | 7 | Subtask 08: `ModelRegistry` (MMKV-backed) + `expo-file-system` helpers + `ModelManagementSection` (native Settings UI, download/delete/default, progress bar, `useConfirm`-gated delete, cancellable via `AbortController`) + i18n keys | `3f79eca` | Subtask 06 (resolver) |
| 2026-07-27 | 8 | Subtask 06: resolver — `lib/ai/resolver.ts` (`resolveLocalModelDriver` + `getLocalModelDriver`), barrel export | `1fb61e8` | Subtask 09 (UI wiring) |
| 2026-07-27 | 9 | Subtask 09: UI wiring — `useReceiptExtraction` hook, `ReceiptCaptureButton` (camera → preprocess → extract → resolve), `useTransactionForm.receiptPath`, editor modal integration (suggested names, `needs_model` → Settings), i18n keys for receipt UI + AI errors, `expo-image-picker` dep | `bf25158` | Subtask 10 (i18n) |
| 2026-07-27 | 10 | Subtask 10: i18n keys — added `errors.ai_*` (invalid_input, aborted, not_implemented, image_processing), `finance.receipt_*` (capture_camera, capture_library, processing, retry, error_title, manage_models), `settings.ai_models_*` (title, description, download_cancel, delete_confirm, delete_action, set_default, default_badge, disk_usage) + updated `ai_model_downloading` with `{percent}%` interpolation | `3e3e8a6` | All subtasks done — local-ai MVP complete |
| 2026-07-28 | 11 | Subtask 12: `GeminiApiDriver` (cloud, `fetch`-based, hand-written `zodToGeminiSchema`, `parseAndValidate` extracted to shared module) + 3 cloud manifests (`gemma-4-26b-a4b-it`, `gemma-4-31b-it`, `gemini-3.5-flash-lite`) + `apiKeyStore.ts` (`expo-secure-store`) + Settings refactored to SwipeableTabs (General / AI Models) + cloud model cards with API key input + `useReceiptExtraction` enrichment (categories & stores from local DB) + `ApiKeyMissingError` handling + i18n keys | — | — |

---

## Decisions captured (from `00-decisions.md` + `01-overview.md`)

| # | Decision | Source |
|---|---|---|
| 1 | Package: `mybigday/llama.rn` (direct dep) | `00-decisions.md` |
| 2 | Model: Qwen3-VL-2B-Instruct (downloaded from HF, not bundled) | `00-decisions.md` |
| 3 | Receipt capture: camera + photo library | `00-decisions.md` |
| 4 | Receipt storage: local filesystem only this phase; `receiptPath` is plain `string` | `00-decisions.md` |
| 5 | Module location: `lib/ai/` (not `lib/localModel/`) | `00-decisions.md` |
| 6 | LLM output is domain-agnostic (neutral `ReceiptExtraction`, no app ids) | `01-overview.md` v3 |
| 7 | Store/category resolution: deterministic fuzzy-matching in app code | `01-overview.md` v3 |
| 8 | No `needsReview` flag — modal is the review step | `01-overview.md` v3 |
| 9 | Multi-model via `ModelManifest` | `01-overview.md` v3 |
| 10 | Settings-driven model management (no auto-download) | `01-overview.md` v3 |
| 11 | No new AI persistence tables for MVP | `01-overview.md` v3 |
| 12 | Image preprocessing is first-class pipeline step (subtask 11) | `01-overview.md` v3.1 |
| 13 | AI pipeline never imports `expo-image-manipulator` directly | `01-overview.md` v3.1 |
| 14 | Filesystem: `expo-file-system` confirmed | `01-overview.md` v3.1 |
| 15 | Compression: ~1600px longest side, JPEG 80-85% (default 82), `expo-image-manipulator` | `01-overview.md` v3.1 |
| 16 | Processed image used for BOTH inference and `receiptPath`; original not kept | `01-overview.md` v3.1 |
| 17 | Cloud models use `GeminiApiDriver` — plain `fetch`, no Gemini SDK | `12-gemini-api-driver.md` |
| 18 | API key stored in `expo-secure-store` (not MMKV) | `12-gemini-api-driver.md` |
| 19 | BYOK (bring your own key) — users provide their own Gemini API key | `12-gemini-api-driver.md` |
| 20 | No `zod-to-json-schema` dep — hand-written `zodToGeminiSchema` walker | `12-gemini-api-driver.md` |
| 21 | `parseAndValidate` extracted to shared `lib/ai/parseAndValidate.ts` | `12-gemini-api-driver.md` |
| 22 | Prompt enrichment (categories + stores) lives in the hook layer, not driver | `12-gemini-api-driver.md` |
| 23 | Settings UI uses SwipeableTabs (General / AI Models) | `12-gemini-api-driver.md` |

---

## Tombstone files (do NOT implement)

| File | Why dead |
|---|---|
| `07-needs-review-schema-change.md` | v3 removed `needsReview` flag entirely |
| `08-ui-wiring.md` | Content moved to `09-ui-wiring.md` |
| `09-i18n.md` | Content moved to `10-i18n.md` |

---

## Verification checklist (run after every session)

- [ ] `npx convex codegen` (if any `convex/` file touched)
- [ ] `npx tsc --noEmit`
- [ ] `npm run test`
- [ ] `npm run lint`

---

## Git checkpoint

| Branch | Last commit on branch | Last local-ai commit |
|---|---|---|---|
| `master` | (not yet committed) | `3e3e8a6` |
