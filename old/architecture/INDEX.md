# Architecture reference

Normative reference for how the codebase is organized and how to change it
safely. Load **only** the file that answers the current question.

| File | Read when |
| --- | --- |
| [`top-level-map.md`](top-level-map.md) | You don't know where a feature/route/domain lives; resolving a vague request to files |
| [`local-first.md`](local-first.md) | Touching data access, sync, SQLite, or Convex backend; "how does X persist/sync?" |
| [`conventions.md`](conventions.md) | Writing new components/hooks/routes; domain boundaries; i18n/theming/error rules |
| [`validation.md`](validation.md) | Before calling work done; running tests; understanding the failing-test baseline |
| [`convex-ops.md`](convex-ops.md) | Using `npx convex run/deploy/dev`; debugging sync in the dev DB; building/deploying web |

Related normative material:
- Decisions and their rationale: [`../decisions/INDEX.md`](../decisions/INDEX.md)
- Sync pitfalls (always read before sync code): [`../reference/sync-pitfalls.md`](../reference/sync-pitfalls.md)
- Current open paths: [`../project-status.md`](../project-status.md)
- Historical migration context: [`../history/INDEX.md`](../history/INDEX.md)
