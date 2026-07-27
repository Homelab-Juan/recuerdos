# 01 — Overview: Local Model Driver Layer

> Planning document. No application code lives in this file or in this
> directory's other `0N-*.md` files. Each subtask file is scoped so a
> lighter/cheaper coding agent can implement it standalone, without making
> further design decisions of its own.
>
> **Revision history:**
> - **v1 (2026-07-27):** initial 9-doc plan.
> - **v2 (2026-07-27, post-review):** incorporated five review findings; the
>   biggest was that llama.rn vision needs **two GGUF files + two-stage init**
>   (`initLlama()` + `initMultimodal()` with a separate mmproj).
> - **v3 (2026-07-27, architecture reset):** seven new architectural decisions
>   reshape the plan — domain-agnostic LLM output, deterministic store/category
>   resolution, **removal of `needsReview`**, a future-proof multi-model
>   abstraction (`ModelManifest` + `LocalModelDriver`), Settings-driven model
>   management (no auto-download on first use), an explicit canonical pipeline,
>   and no new AI persistence tables for the MVP. See "v3 changelog" below.
>   The two-file vision architecture from v2 **survives** — a manifest simply
>   lists both files (model + mmproj).
> - **v3.1 (2026-07-27):** image preprocessing becomes a **first-class pipeline
>   step** (new subtask 11) via a `ReceiptImageProcessor` abstraction backed by
>   `expo-image-manipulator` (EXIF correction, ~1600px, JPEG 80-85%). The
>   processed image is used for **both** inference and `receiptPath` (no
>   original kept). **Resolves open questions B (`expo-file-system` confirmed)
>   and C (compression library + params settled).** See "v3.1 changelog" below.

This phase introduces an on-device AI inference abstraction in the Recuerdos
app, with one shipped use case: **receipt OCR → structured JSON → deterministic
resolution → populated Add Transaction modal → user review → save**. The
interface also stubs a future local chatbot so the resolver and call sites
never need to change when chat lands.

---

## v3 changelog — what changed and why

v3 makes the MVP smaller and the responsibilities cleaner. The guiding
principle: **vision model = receipt understanding; application = business
rules; resolver = deterministic mapping; UI = final user confirmation.**

| v2 → v3 | What changed | Why |
|---|---|---|
| LLM output | **Domain-agnostic.** The model emits a neutral `ReceiptExtraction` (`merchantName`, `suggestedCategory`, `amount`, `currency`, `date`, `time`, `transactionType`) — **never** `accountId`/`storeId`/`categoryId`/Convex ids. | The model should only *understand* the receipt. Teaching it internal ids couples the prompt to the schema and was the source of v2's open question A (local vs Convex id space). v3 **resolves open question A by design** — the model emits no ids, so the question evaporates. |
| Store/category resolution | **Deterministic, in app code** (new subtask 07). Normalize + fuzzy-match the model's `suggestedCategory`/`merchantName` strings against the user's existing categories/stores (which are already keyed by Convex ids in the form). On no good match, leave the field empty **and preserve the suggested name** for the UI to show. | Removes the unreliable "model picks an id" step. The matcher runs against the same `Id<'finance_categories'>`/`Id<'finance_stores'>` lists the manual picker uses, then hands Convex ids to `transactionRepository.create()` — exactly what the form does today. |
| `needsReview` flag | **Removed entirely.** No new column, no v2 subtask 07, no schema migration. | The Add Transaction modal **is** the human review step. The canonical flow pre-populates the modal; the user edits if needed; they tap Save. A second, persisted review flag is redundant. v2's deterministic sanity checks (amount/date) are also dropped — the existing form already validates amount > 0 and time format, and the user is reviewing anyway. |
| Multi-model | **`ModelManifest` abstraction.** A catalog of manifests (id, name, files, context window, vision flag, version). Adding Gemma / newer Qwen / SmolVLM later is a new manifest entry, not a business-logic change. Ships with one manifest (Qwen3-VL-2B). | Future-proof without building future features now. |
| Model downloads | **Settings-driven, not auto-download-on-first-use.** New subtask 08: a Settings screen lists installed/available models, supports download/delete, shows disk usage + version, and selects a default. The driver throws `ModelUnavailableError` (with a "go to Settings" signal) if the selected model isn't installed. | v2's "download on first extraction" mixed concerns (inference + asset management) and forced a complex in-driver state machine. Decoupling them simplifies the driver and gives the user control over a ~2 GB download. |
| Persistence | **No new AI tables / OCR persistence for the MVP.** `receiptPath` already exists on `finance_transactions` (local URI, plain string) — that's the only persistence touchpoint. | Keep the MVP minimal. The architecture avoids making future persistence hard (e.g. if we later store extraction metadata or support re-analysis), but doesn't build it now. |
| Pipeline | **Explicit canonical pipeline** documented as the flow of record (see below). | Single source of truth for the flow. |

### Two things that **survived** from v2

- **The two-file vision architecture** (finding #1): llama.rn vision needs
  `initLlama()` (text model) + `initMultimodal()` (mmproj projector). A
  `ModelManifest` simply lists both files. See subtask 04.
- **Web guard** (finding #3): the scan button is hidden on web; the model
  management UI is also native-only (llama.rn can't load on web).

---

## v3.1 changelog — image preprocessing as a first-class step

| v3 → v3.1 | What changed | Why |
|---|---|---|
| Image preprocessing | **New first-class pipeline step** (subtask 11): a `ReceiptImageProcessor` abstraction (`ImageProcessor` interface + `ExpoImageProcessor` impl) runs **before** any inference — corrects EXIF orientation, resizes to ~1600px longest side, compresses to JPEG ~80-85%. The processed image is used for **both** inference and `receiptPath` (the original is not kept). | De-risks the v2 context-token budget concern (finding #4): a normalized 1600px JPEG leaves room for the prompt + JSON inside 4096 tokens. Also gives a clean abstraction so the impl can be swapped without touching the AI pipeline. |
| Open Q B | **RESOLVED.** `expo-file-system` confirmed as the filesystem dependency (for both model downloads in subtask 08 and the processor's stable-path write in subtask 11). | Unblocks subtasks 04, 08, 09, 11. |
| Open Q C | **RESOLVED.** `expo-image-manipulator` is the compression library; 1600px longest side, JPEG 80-85% (default 82) are the params. | Unblocks subtasks 04, 09, 11. |
| Pipeline | The canonical pipeline gains a preprocessing step at the top (see updated diagram below). | The flow of record now includes normalization explicitly. |
| Architecture invariant | **The AI pipeline never imports `expo-image-manipulator` directly** — it depends on `ImageProcessor`. The impl is swappable via a factory (mirrors the resolver pattern). | Future-proofing: replace the impl without touching the driver, resolver, or UI. |

---

## The canonical processing pipeline (the flow of record)

```
        Image (camera / photo library)
                    │
                    ▼
        ┌────────────────────────────┐
        │ ReceiptImageProcessor      │  lib/ai — subtask 11 (NEW in v3.1)
        │ (expo-image-manipulator)   │  · correct EXIF orientation
        │                            │  · resize to ~1600 px longest side
        │                            │  · compress to JPEG ~80-85%
        │                            │  · write to app-private FS → file:/// URI
        └───────────┬────────────────┘
                    │  processed file:/// URI (used for BOTH inference + receiptPath)
                    ▼
        ┌────────────────────────┐
        │  Vision model          │  lib/ai — LocalModelDriver.extractStructured
        │  (neutral JSON out)    │  validated by ReceiptExtraction (Zod)
        └───────────┬────────────┘
                    │  ReceiptExtraction { merchantName, suggestedCategory,
                    │                   amount, currency, date, time, transactionType }
                    ▼
        ┌────────────────────────┐
        │  Deterministic         │  domains/finance — new subtask 07
        │  resolver              │  normalize + fuzzy match against the user's
        │  (store/category)      │  existing categories & stores (Convex ids)
        └───────────┬────────────┘
                    │  { ...extraction, storeId?, categoryId?,
                    │    suggestedStoreName?, suggestedCategoryName? }
                    ▼
        ┌────────────────────────┐
        │  Populate Add Tx modal │  domains/finance — subtask 09
        │  (user reviews/edits)  │  pre-fills fields; shows suggested names
        │                        │  when no match found; user can pick manually
        └───────────┬────────────┘
                    │  user taps Save
                    ▼
        ┌────────────────────────┐
        │  transactionRepository │  EXISTING write path (do not bypass)
        │  .create(...)          │  → SQLite (Drizzle) → triggers → sync → Convex
        └────────────────────────┘
```

**Hard invariants** baked into every subtask:

- **The vision model never sees application concepts.** No `accountId`,
  `storeId`, `categoryId`, repository, or Convex id is ever put in a prompt or
  returned by the model. Subtasks 03 + 04 enforce this at the schema and
  driver level.
- **The AI layer never writes to SQLite or Convex.** It returns a neutral
  `ReceiptExtraction`. The deterministic resolver (subtask 07) maps it to
  Convex ids. The existing `useTransactionForm.onSubmit()` calls
  `transactionRepository.create()` — the same path manual entry uses. Auth,
  triggers, and sync stay intact.
- **No `needsReview` flag exists anywhere.** The modal is the review step.
- **No new persistence tables in the MVP.** `receiptPath` (already a column,
  plain string) is the only schema touchpoint.

---

## ✅ Blocking questions — status

v3 + v3.1 **resolve all three** open questions from `00-decisions.md`:

| # | Open question | Status |
|---|---|---|
| ~~A~~ | ~~Exact Drizzle transaction field names~~ | **RESOLVED in v3.** The model emits a neutral schema with no ids; the deterministic resolver (subtask 07) matches against the user's existing Convex-id-bearing category/store lists and returns Convex ids — the same id space the form already uses. No id-space question reaches the model. |
| ~~B~~ | ~~`expo-file-system` dependency~~ | **RESOLVED in v3.1.** `expo-file-system` confirmed. Used by subtask 08 (model downloads + `fileExists`) and subtask 11 (processor's stable-path write). |
| ~~C~~ | ~~Image compression convention~~ | **RESOLVED in v3.1.** `expo-image-manipulator` is the library; ~1600px longest side, JPEG 80-85% (default 82) are the params. Encapsulated in the `ReceiptImageProcessor` abstraction (subtask 11) so the AI pipeline never imports the lib directly. |

**No open questions remain.** All subtasks are unblocked. The only non-blocking
TODO is the EU/DMA third-party-framework question for Apple Foundation Models
in subtask 05 (the stub returns `isAvailable() === false` regardless).

---

## Confirmed decisions (restated from `00-decisions.md` + v3 — do not re-litigate)

From `00-decisions.md`:
1. **Package:** `mybigday/llama.rn` (https://github.com/mybigday/llama.rn), direct dependency. No substitutes.
2. **Model:** `Qwen3-VL-2B-Instruct`, from Hugging Face (**not bundled** in the app binary).
3. **Receipt capture:** Both camera and photo library supported.
4. **Receipt storage (this phase):** Local filesystem only. `receiptPath` is a plain `string` (local URI). Cloudflare R2 is out of scope.
5. **Module location:** `lib/ai/`.

From the v3 architecture reset (this doc):
6. **LLM output is domain-agnostic** (neutral `ReceiptExtraction`, no app ids).
7. **Store/category resolution is deterministic** (subtask 07), in app code.
8. **No `needsReview` flag** — the Add Transaction modal is the review step.
9. **Multi-model via `ModelManifest`** — ships with one, extensible without business-logic changes.
10. **Settings-driven model management** (subtask 08) — no auto-download on first use.
11. **No new AI persistence tables for the MVP** — `receiptPath` is the only touchpoint.

From the v3.1 image-preprocessing addition (this doc):
12. **Image preprocessing is a first-class pipeline step** (subtask 11) — `ReceiptImageProcessor` (EXIF/resize/compress) runs before inference; the processed image is used for both inference and `receiptPath`; the original is not kept.
13. **The AI pipeline never imports `expo-image-manipulator` directly** — it depends on the `ImageProcessor` abstraction (impl swappable via factory).

The driver interface supports two capability modes from day one: **structured
extraction** (image/text → typed JSON validated with Zod) and **chat** (message
history → text, streaming or not). Only extraction is implemented now; `chat`
throws `NotImplementedError`.

---

## Non-goals for this phase (explicit)

- **Cloudflare R2 upload + tiered retention** for receipt images. Local filesystem only.
- **Chat UI / RAG / conversational memory.** `chat()` exists on the interface only; throws `NotImplementedError`.
- **Telegram bot integration.** Separate future task.
- **Homelab/desktop queue-and-fallback worker.** Separate future task.
- **Vercel AI SDK, LangChain, or any other multi-provider framework.** Zod is the only new external dependency (validation only).
- **Changes to the sync engine.** This layer produces structured data that flows into the existing `transactionRepository.create()` path.
- **New AI/OCR persistence tables, extraction-metadata storage, or re-analysis support.** The MVP keeps persistence minimal (`receiptPath` only). The architecture avoids making future persistence *hard*, but doesn't build it now.
- **A `needsReview` flag / review queue.** Removed in v3 — the modal is the review step.

---

## Architecture at a glance (v3.1)

```
 ┌──────────────────────────────────────────────────────────────────────┐
 │ Settings (native only) — subtask 08                                   │
 │  ModelRegistry (MMKV) · catalog of ModelManifests · download/delete ·  │
 │  select default · disk usage · version                                │
 └───────────────┬──────────────────────────────────────────────────────┘
                 │ user selects default manifest
                 ▼
 ┌───────────────────────────────┐
 │ FinanceTransactionEditorModal  │  (domains/finance/...)  subtask 09
 │  + useTransactionForm          │
 │  + ReceiptCaptureButton        │  (hidden on web)
 └───────────────┬───────────────┘
                 │ user picks/takes receipt
                 ▼
      ┌─────────────────────────────┐  subtask 11 — NEW (v3.1)
      │ ReceiptImageProcessor       │  EXIF/resize/compress (expo-image-manipulator)
      │  → processed file:/// URI   │  used for BOTH inference + receiptPath
      └──────────────┬──────────────┘
                 ▼
      ┌─────────────────────┐
      │ lib/ai/resolver.ts  │  subtask 06 — resolve(manifest) → driver
      │  getLocalModelDriver│  throws ModelUnavailableError if not installed
      └──────────┬──────────┘
                 ▼
      ┌──────────────────┐  subtask 04 (shipped) — manifest-bound
      │ LlamaRnDriver    │  initLlama() + initMultimodal() (two files)
      │ Qwen3-VL-2B      │  extractStructured({ imageUri }, ReceiptExtraction)
      └────────┬─────────┘
               │ neutral ReceiptExtraction (NO app ids)
               ▼
      ┌─────────────────────┐  subtask 07 — NEW (v3)
      │ Deterministic       │  normalize + fuzzy match → Convex ids
      │ resolver            │  (or null + suggested name preserved)
      └────────┬────────────┘
               │ { storeId?, categoryId?, suggestedStoreName?, suggestedCategoryName? }
               ▼
      ┌────────────────────────────────────────────┐
      │ transactionRepository.create(...)          │  EXISTING write path
      │  → SQLite (Drizzle) → triggers → sync       │  (no needsReview, no new cols)
      └────────────────────────────────────────────┘
```

---

## Subtask index (v3.1 — clean 01–11)

Files are numbered so dependencies run roughly low → high. Old v2 subtasks
07/08/09 are tombstoned (short redirects) since their topics changed or
disappeared; their v3 successors are renumbered. Subtask 11 is new in v3.1.

**All open questions resolved — no subtask is blocked.**

| File | Subtask | Depends on |
|---|---|---|
| `02-types-interfaces.md` | `lib/ai/types.ts` — `ModelManifest`, `ModelFile`, manifest-bound `LocalModelDriver`, `ChatMessage`, `DriverCapabilities`, errors | none |
| `03-receipt-extraction-schema.md` | **Neutral** `ReceiptExtraction` Zod schema (merchantName/suggestedCategory/amount/currency/date/time/transactionType). **No Drizzle mapping table, no app ids.** | 02 |
| `04-llama-rn-driver.md` | `LlamaRnDriver` — **manifest-bound**, no auto-download; keeps two-file `initLlama`+`initMultimodal`; throws `ModelUnavailableError` if not installed; receives **preprocessed** images (subtask 11) | 02, 11 |
| `05-native-driver-stubs.md` | `AppleFoundationDriver` + `GeminiNanoDriver` stubs (manifest-bound constructor, still refuse; Apple EU/DMA = TODO) | 02 |
| `06-resolver.md` | `lib/ai/resolver.ts` — `resolve(manifest)` engine; checks installed; `ModelUnavailableError` carries a route-to-Settings signal | 02, 04, 05, 08 |
| `07-deterministic-resolver.md` | **NEW (v3)** — normalize + fuzzy match store/category → Convex ids; preserve suggested names on no match | none |
| `08-model-management.md` | **NEW (v3)** — `ModelRegistry` (MMKV), manifest catalog, Settings UI (list/download/delete/default/disk-usage/version), download progress; uses `expo-file-system` (Q B resolved) | 02, 04 |
| `09-ui-wiring.md` | Wire the **canonical pipeline** into `FinanceTransactionEditorModal` + `useTransactionForm`; preprocess via subtask 11; use the deterministic resolver; show suggested names; web-hide; route-to-Settings on missing model. **No `needsReview`.** | 02, 03, 04, 06, 07, 08, 11 |
| `10-i18n.md` | `es`/`en` keys for the pipeline + model management + suggestions + image-processing. **Drops v2 `needs_review` keys.** | 09 |
| `11-image-preprocessing.md` | **NEW (v3.1)** — `ImageProcessor` interface + `ExpoImageProcessor` (`expo-image-manipulator`); EXIF/resize/compress; processed URI for both inference + `receiptPath`; impl swappable via factory | none |

### Implementation order that respects dependencies

1. `02` (types: manifest + driver) — no deps.
2. `03` (neutral schema) + `07` (deterministic resolver) + `11` (image processor) — all independent; parallelizable.
3. `04` (llama.rn driver) + `05` (stubs) — need 02 (04 also benefits from 11's preprocessed-image contract but doesn't import it).
4. `08` (model management) — needs 02, 04.
5. `06` (resolver) — needs 02, 04, 05, 08.
6. `09` (UI wiring) — needs 02, 03, 04, 06, 07, 08, 11.
7. `10` (i18n) — needs 09 for the final key list.

---

## Cross-cutting conventions to follow (apply to every subtask)

- **File & identifier naming:** English. User-facing copy may be Spanish and lives in `i18n/`.
- **Theming:** any new UI uses `useTheme()`; no hardcoded colors/fonts.
- **i18n:** every new user-facing string gets a key in **both** `i18n/es.ts` (source of truth) and `i18n/en.ts`.
- **Error codes:** backend throws `new ConvexError({ code })`. Frontend displays `resolveErrorMessage(e)`, never `e.message`. New `ai_*` codes live in the `errors.*` namespace (subtask 10).
- **Domain isolation:** `lib/ai/` is infrastructure — may be imported by `domains/finance/` but must **not** import back into any `domains/*` internal. The neutral `ReceiptExtraction` schema lives in the finance domain (subtask 03); `lib/ai/` only defines the generic `extractStructured<T>` signature and the `ModelManifest`/`LocalModelDriver` types.
- **Persistence minimalism (v3):** do not add AI/OCR tables, extraction-metadata columns, or re-analysis storage. `receiptPath` (existing, plain string) is the only touchpoint.
- **Validation after Convex changes:** v3 makes **no Convex changes** (no `needsReview` column), so `npx convex codegen` is not required by this plan. If a subtask nonetheless touches `convex/`, run it.
