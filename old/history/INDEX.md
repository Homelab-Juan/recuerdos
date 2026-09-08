# History index

Completed migrations, audits, and investigations. **Historical documents are
evidence, never instructions for new work.** They are preserved verbatim and
searchable; their status is final.

Search before starting work that resembles anything below:
`grep -ri "<keyword>" docs/history/` — most documents state scope and outcome
in their first section.

## Areas

| Area | What it is | Entrypoint |
| --- | --- | --- |
| [`local-first-migration/`](local-first-migration/) | The full Convex → local-first migration: phase 1–4 task records, completion fixes, the original spec, and sync-watermark design/status | [`local-first-migration/migration/phase4/README.md`](local-first-migration/migration/phase4/README.md) (final checklist) |
| [`local-first-audit/`](local-first-audit/) | Sync-engine audit: 12 findings + investigations, 30 fix logs, plans — all findings closed | [`local-first-audit/STATUS.md`](local-first-audit/STATUS.md) (authoritative status) + [`local-first-audit/README.md`](local-first-audit/README.md) (doc index) |

## Where to look for a question

| Question | Look in |
| --- | --- |
| Why does this sync behavior exist? (watermarks, id mapping, tombstones) | `local-first-migration/sync-watermark-design.md`, `local-first-migration/sync-watermark-status.md`, `local-first-audit/fixes/24-cross-batch-fk-map.md` |
| What did the original migration change / why? | `local-first-migration/bitacora-local-first-spec.md` (original spec), `local-first-migration/migration/phase{1,2,3}/README.md` |
| Which Convex functions were dead and got deleted? | `local-first-audit/findings/12-dead-functions-inventory.md`, `local-first-audit/fixes/21-dead-functions-cleanup.md`, `local-first-audit/fixes/22-needs-decision-cleanup.md` |
| Which UI components were migrated off Convex reads? | `local-first-audit/findings/11-ui-migration-investigation.md`, `local-first-audit/fixes/17…20-*.md` |
| Server derived-data / trigger parity? | `local-first-audit/findings/14-server-derived-data-parity-investigation.md`, `local-first-audit/fixes/28-server-trigger-parity.md` |
| Loan/recurring lifecycle divergence? | `local-first-audit/findings/15-local-lifecycle-divergence-investigation.md`, `local-first-audit/fixes/25…27-*.md` |
| Encryption, pruning, cross-batch FK verification? | `local-first-audit/fixes/29-encryption-pruning-verification.md`, `local-first-audit/fixes/30-shared-snapshot-memoization.md` |
| Soft-delete removal? | `local-first-migration/remove-soft-deletes/` |
| Superseded plans? | `local-first-audit/plans/` (trackerGoals backfill superseded by `fixes/15`) |

## Living docs extracted from this archive

- `local-first-migration/sync-pitfalls.md` → [`../reference/sync-pitfalls.md`](../reference/sync-pitfalls.md)
- `local-first-migration/ui-patterns.md` → [`../reference/ui-patterns.md`](../reference/ui-patterns.md)

Superseded documents inside the archive keep their original text; the
authoritative status of each area is the linked status/README file above.
