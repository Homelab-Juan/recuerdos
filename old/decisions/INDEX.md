# Decisions index

Accepted architectural decisions (ADRs). An ADR is normative: new work must
not contradict it without a superseding ADR.

| ADR | Status | Decides |
| --- | --- | --- |
| [`ADR-00-performance-program.md`](ADR-00-performance-program.md) | Accepted | UI/data decoupling: query runtime with keyed snapshots, selective preload, on-demand mounting; one serialized SyncEngine |
| [`ADR-01-offline-first-startup.md`](ADR-01-offline-first-startup.md) | Accepted (implemented in `perf-10`, `d5098eb`) | Local-only first frame; cached identity scope is never authorization |
| [`ADR-02-local-first-instant-navigation.md`](ADR-02-local-first-instant-navigation.md) | Accepted | User-scoped shared snapshot runtime; stale-while-revalidate; bounded data-only warming |
| [`ADR-03-finance-monthly-planning-projection.md`](ADR-03-finance-monthly-planning-projection.md) | Accepted | One pure month-scoped planned-item projection shared by the Dashboard calendar and Budget funding views |
| [`ADR-04-persistent-ai-orchestration.md`](ADR-04-persistent-ai-orchestration.md) | Superseded | Historical record of the retired orchestration layer; no longer governs repository work |
| [`ADR-05-provisioning-reserve-ledger-reconciliation.md`](ADR-05-provisioning-reserve-ledger-reconciliation.md) | Accepted (locked in the Phase C contract 2026-09-02) | Reserve ledger reconciliation is derived from the three existing tables (no new table): drawdowns reduce the plan book only, withdrawals write no reserve rows, caps/pace/per-obligation reservations are pure derived values |

Related: per-task implementation designs in [`../designs/INDEX.md`](../designs/INDEX.md);
historical design context in [`../history/INDEX.md`](../history/INDEX.md)
(e.g. the sync watermark design inside `history/local-first-migration/`).
