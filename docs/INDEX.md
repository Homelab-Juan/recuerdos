# Documentation Index

Use this index to find project documentation. Read only the section relevant to
the work at hand.

## Route by request type

| Request | Read (in order) |
| --- | --- |
| "What should we work on?" / backlog / status | [`CONTROL.md`](CONTROL.md) → [`tasks/INDEX.md`](tasks/INDEX.md) (+ [`tasks/ROADMAP.md`](tasks/ROADMAP.md) for product order) |
| "Continue X" / "what happened with X?" | [`tasks/INDEX.md`](tasks/INDEX.md) (or [`history/INDEX.md`](history/INDEX.md) if X is done) → the task file → only the review/design it links |
| Architecture question / "where does X live?" | [`architecture/INDEX.md`](architecture/INDEX.md) |
| "Why is the architecture like this?" | [`decisions/INDEX.md`](decisions/INDEX.md) → the ADR |
| Detailed implementation request | [`tasks/INDEX.md`](tasks/INDEX.md) → match an existing task (avoid duplicates) → task file → linked design/decision/reference |
| Vague improvement request (e.g. "improve performance") | [`tasks/INDEX.md`](tasks/INDEX.md) + [`projects/INDEX.md`](projects/INDEX.md) → relevant initiative status → create/extend a task |
| Subsystem deep-dive (sync logging, local AI, wealth, performance) | [`projects/INDEX.md`](projects/INDEX.md) → that project's entrypoint |
| "Did we already try this?" / historical evidence | [`history/INDEX.md`](history/INDEX.md) + `git log` |
| Review evidence for a task | [`reviews/INDEX.md`](reviews/INDEX.md) |
| Pitfalls, UI patterns, hook patterns, ops | [`reference/INDEX.md`](reference/INDEX.md) |
| Current open paths / constraints | [`project-status.md`](project-status.md) |
| Commit ledger, deviations, approved backlog | [`refactor-state.md`](refactor-state.md) |
| Current test baseline / validation commands | [`architecture/validation.md`](architecture/validation.md) |
| Task state vocabulary, classification, metadata convention | [`CONTROL.md`](CONTROL.md) |

## Directory map

Root-level entrypoints: `AGENTS.md` (engineering and documentation rules) and
`README.md` (human-facing overview).

| Area | Kind | Entrypoint | Contains |
| --- | --- | --- | --- |
| `CONTROL.md` | active | `CONTROL.md` | request classification, task-state vocabulary, metadata convention (volatile state: see `tasks/INDEX.md`) |
| `project-status.md` | active | this file | concise current architecture map + open paths |
| `refactor-state.md` | historical ledger | this file | commit record, deviations, approved backlog |
| `tasks/` | active contracts | [`tasks/INDEX.md`](tasks/INDEX.md) | one file per task; INDEX is the canonical active-work state; [`tasks/ROADMAP.md`](tasks/ROADMAP.md) is the product backlog + house rules |
| `projects/` | active initiatives | [`projects/INDEX.md`](projects/INDEX.md) | parallel workstreams with own ledgers: `local-ai/`, `wealth/`, `sync-logging/`, `performance/` |
| `architecture/` | normative reference | [`architecture/INDEX.md`](architecture/INDEX.md) | code map, local-first rules, conventions, validation, Convex ops |
| `decisions/` | normative | [`decisions/INDEX.md`](decisions/INDEX.md) | accepted ADRs |
| `designs/` | normative (per task) | [`designs/INDEX.md`](designs/INDEX.md) | implementation designs |
| `reviews/` | evidence | [`reviews/INDEX.md`](reviews/INDEX.md) | one file per review; evidence, never instructions |
| `reference/` | reference | [`reference/INDEX.md`](reference/INDEX.md) | sync pitfalls, UI patterns, hook patterns — load only when the work touches that area |
| `history/` | historical | [`history/INDEX.md`](history/INDEX.md) | completed migrations/audits, preserved verbatim, searchable |
| `github-tracking.md` | ops | this file | GitHub issue mirror rules |

## Documentation Guidelines

- One canonical file per fact; link to it, never copy it.
- Keep one canonical file per fact and link to it rather than duplicating it.
- Record meaningful architectural choices as ADRs in `decisions/` and update its
  index.
- Update task or project notes when the change directly affects them.
- Historical documents are context, not instructions for new work.
