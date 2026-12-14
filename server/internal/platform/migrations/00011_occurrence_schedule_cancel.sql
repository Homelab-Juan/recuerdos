-- +goose NO TRANSACTION
-- +goose Up
-- M12 review hardening (ADR 0018): distinguish occurrences cancelled
-- by schedule reconciliation (plan shrunk / end date moved in) from
-- occurrences the owner explicitly cancelled. Schedule-cancelled
-- rows are revived if the schedule later grows back over them;
-- explicit cancellations are permanent history. Additive column,
-- existing rows default to 0 (explicit).

ALTER TABLE finance_commitment_occurrences
    ADD COLUMN schedule_cancelled INTEGER NOT NULL DEFAULT 0 CHECK (schedule_cancelled IN (0, 1));

-- +goose Down
-- SQLite cannot drop the column in older versions portably; the
-- supported path is forward-only. Downgrade rebuilds the table
-- without the flag (commitment data is preserved; revivability of
-- schedule-cancelled rows is lost).
PRAGMA foreign_keys=OFF;
PRAGMA legacy_alter_table=ON;
BEGIN;
CREATE TABLE finance_commitment_occurrences_new (
    id                           TEXT PRIMARY KEY,
    household_id                 TEXT NOT NULL,
    commitment_id                TEXT NOT NULL,
    sequence_no                  INTEGER NOT NULL CHECK (sequence_no >= 1),
    nominal_due_date             TEXT NOT NULL,
    policy_adjusted_date         TEXT NOT NULL,
    date_override                TEXT,
    effective_due_date           TEXT NOT NULL,
    weekend_policy               TEXT NOT NULL CHECK (weekend_policy IN ('keep', 'next_working_day')),
    expected_amount_minor        INTEGER CHECK (expected_amount_minor IS NULL OR expected_amount_minor > 0),
    expected_amount_override     INTEGER CHECK (expected_amount_override IS NULL OR expected_amount_override > 0),
    currency_code                TEXT NOT NULL CHECK (currency_code = 'EUR'),
    default_payment_account_id   TEXT,
    payment_account_override_id  TEXT,
    status                       TEXT NOT NULL CHECK (status IN ('upcoming', 'paid', 'skipped', 'cancelled')),
    linked_transaction_id        TEXT,
    reconciled_at                TEXT,
    created_by                   TEXT NOT NULL REFERENCES users (id),
    updated_by                   TEXT NOT NULL REFERENCES users (id),
    created_at                   TEXT NOT NULL,
    updated_at                   TEXT NOT NULL,
    revision                     INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
    UNIQUE (household_id, commitment_id, sequence_no),
    FOREIGN KEY (household_id, commitment_id) REFERENCES finance_commitments (household_id, id),
    FOREIGN KEY (household_id, default_payment_account_id) REFERENCES finance_accounts (household_id, id),
    FOREIGN KEY (household_id, payment_account_override_id) REFERENCES finance_accounts (household_id, id),
    FOREIGN KEY (household_id, linked_transaction_id) REFERENCES finance_transactions (household_id, id)
);
INSERT INTO finance_commitment_occurrences_new SELECT
    id, household_id, commitment_id, sequence_no,
    nominal_due_date, policy_adjusted_date, date_override, effective_due_date, weekend_policy,
    expected_amount_minor, expected_amount_override, currency_code,
    default_payment_account_id, payment_account_override_id, status, linked_transaction_id,
    reconciled_at, created_by, updated_by, created_at, updated_at, revision
FROM finance_commitment_occurrences;
DROP TABLE finance_commitment_occurrences;
ALTER TABLE finance_commitment_occurrences_new RENAME TO finance_commitment_occurrences;
CREATE UNIQUE INDEX ux_fin_commit_occ_txn ON finance_commitment_occurrences (linked_transaction_id) WHERE linked_transaction_id IS NOT NULL;
CREATE INDEX idx_fin_commit_occ_due ON finance_commitment_occurrences (household_id, effective_due_date, status);
CREATE INDEX idx_fin_commit_occ_commitment ON finance_commitment_occurrences (household_id, commitment_id, sequence_no);
COMMIT;
PRAGMA legacy_alter_table=OFF;
PRAGMA foreign_keys=ON;
