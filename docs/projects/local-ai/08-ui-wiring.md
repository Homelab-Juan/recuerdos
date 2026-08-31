# 08 — (SUPERSEDED in v3) UI Wiring

> **⚠️ This subtask number was reassigned in v3 (2026-07-27). The UI-wiring
> content moved to `09-ui-wiring.md`. This file is kept as a tombstone so the
> old number doesn't break links; do not implement from here.**
>
> **Why the renumber:** v3 introduced two NEW subtasks — the deterministic
> store/category resolver (`07-deterministic-resolver.md`) and model management
> (`08-model-management.md`). The old v2 UI-wiring subtask (which carried
> `needsReview` wiring + the v2 model-download-on-first-use flow) was rewritten
> for the v3 canonical pipeline and renumbered to 09.
>
> **What changed in the rewrite (v2 → v3):**
> - Removed `needsReview` (v3 decision #3 — the modal is the review step).
> - Uses the **neutral** `ReceiptExtraction` (subtask 03) + the **deterministic
>   resolver** (subtask 07) instead of the model emitting ids.
> - **Routes to Settings** on `ModelUnavailableError` instead of auto-downloading
>   (v3 decision #5 — downloads moved to subtask 08).
> - Shows the model's suggested store/category names when the resolver finds no
>   match.
>
> **Where to look instead:** [`09-ui-wiring.md`](./09-ui-wiring.md) for the
> current UI-wiring subtask. [`01-overview.md`](./01-overview.md) for the full
> v3 subtask index + canonical pipeline.
>
> This file intentionally retains no implementation content.
