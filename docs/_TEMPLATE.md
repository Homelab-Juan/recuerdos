---
domain: <domain-name>                # e.g. finance, health, fitness, hogar, sync, social
status: draft                        # draft | reviewed | stale
last_reviewed: <YYYY-MM-DD>
owner: juan
related: []                          # relative paths to other related domain docs, e.g. [./sync.md]
---

# <Domain name>

## 1. What it does (3-5 line summary)

Functional description in plain language, no implementation jargon. What problem it solves for the user.

## 2. Module map

List of key files/folders for this domain with one line on what each does. Don't paste the full repo tree, only what matters to understand this domain.

| Path | Responsibility |
|---|---|
| `app/finance/...` | ... |

## 3. Data flow

```mermaid
flowchart LR
    A[Data origin] --> B[Local layer SQLite/Drizzle]
    B --> C[SyncProvider]
    C --> D[Convex]
```

Explain the diagram: what writes first, what triggers sync, what happens on conflict.

## 4. Dependencies

- **Depends on:** other domains/modules this one needs to function (link with `[text](./other.md)`)
- **Depended on by:** which other domains use things from this one
- **External dependencies:** relevant third-party libraries/services (don't list the whole `package.json`, only what's structurally important)

## 5. Actual state

- **Done and stable:** ...
- **Half-done / known tech debt:** ...
- **Ghost code (exists but unused, or unclear if used):** ...

## 6. Open questions / things that don't add up

Anything the auditing agent couldn't explain with confidence, or detected as inconsistent between what the code does and what other docs/task-files claim it should do. This is the most valuable section of the doc — don't skip it for looking "incomplete".
