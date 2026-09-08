---
status: draft
last_reviewed: <YYYY-MM-DD>
---

# Recuerdos — Real architecture (living map)

This document is the entry point. It doesn't duplicate each domain's content, it just links to it and gives the bird's-eye view.

## Documented domains

- [Finance](./finance.md)
- [Fitness](./fitness.md)
- [Health](./health.md)
- [Hogar](./hogar.md)
- [Social](./social.md)
- [Sync / local-first](./sync.md)

## Cross-cutting layers

```mermaid
flowchart TB
    UI[React Native / Expo UI] --> Local[SQLite + Drizzle - source of truth]
    Local --> Sync[SyncProvider - watermark-based]
    Sync --> Convex[Convex - transport]
    Convex --> Social[Social / shared features]
```

## Known tech debt index

Short list, linking to the "Actual state" section of the relevant domain doc where it's detailed. Fill this in as domains get completed, not all at once.

## How this stays alive

- Every time a domain is touched in a big task, its doc gets updated as part of "Definition of Done".
- A stale `last_reviewed` (>1-2 months) is a signal that doc might be `stale`, not that it's wrong — check before trusting it blindly.
