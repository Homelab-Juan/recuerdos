# finance-sinking-funds-persistence-integrity design pointer

Implementation design is established by the task contract and the reviewed
implementation diff. The persistence boundary remains:

`screen/hooks → finance repository → SQLite`, with Convex limited to sync
transport and cloud replication.

The implementation source of truth is the Ownership list in
`docs/orchestration/plans/finance-sinking-funds-persistence-integrity.md`.
Review evidence is in
`docs/reviews/finance-sinking-funds-persistence-integrity-review-4.md`.
No additional ADR is required for this persistence-integrity slice.
