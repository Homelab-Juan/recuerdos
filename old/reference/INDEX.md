# Reference index

Stable implementation knowledge. Load a file **only when the current work
touches that area** — these are not part of any default startup path.

| File | Read when |
| --- | --- |
| [`sync-pitfalls.md`](sync-pitfalls.md) | **Always before editing sync code**: hook migration patterns, pull upsert, Drizzle/Convex schema gaps, push field stripping, migrations, common errors, strategy validation |
| [`ui-patterns.md`](ui-patterns.md) | Building or changing shared UI: DataCard, typography, layout, section headers, list rendering, grid, empty states, credit details, SwipeableTabs auto-refresh, Local-First Reactivity |
| [`local-data-hooks.md`](local-data-hooks.md) | Writing or changing repository-backed hooks: `useStaleWhileRevalidate` semantics and usage rules |

Historical reference material (migration specs, audit investigations,
watermark design/status) lives in [`../history/INDEX.md`](../history/INDEX.md).
Normative rules and conventions live in [`../architecture/INDEX.md`](../architecture/INDEX.md).
