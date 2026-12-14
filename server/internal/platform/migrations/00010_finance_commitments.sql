-- +goose Up
-- M12 financial commitments: recurring payments & installment plans
-- (ADR 0018). Two additive tables preserving every pre-M12 row
-- verbatim:
--   * finance_commitments — the scheduled-obligation definitions
--     (recurring or a finite installment plan). Visibility is
--     server-derived like accounts (shared | private+owner); the
--     default funding account is a self-referential composite FK
--     (household_id, default_payment_account_id). No loan principal
--     is tracked anywhere: only expected/actual cash outflows.
--   * finance_commitment_occurrences — one row per scheduled
--     payment. UNIQUE (household_id, commitment_id, sequence_no)
--     makes generation idempotent across tabs/restarts/reconciles.
--     Nominal date, weekend-policy-adjusted date, optional user
--     date override and the derived effective date are all kept
--     distinct. expected_amount_minor is NULL when the amount is
--     unknown (never treated as zero); an occurrence amount/account
--     override wins over the commitment defaults (snapshotted at
--     generation into expected_amount_minor /
--     default_payment_account_id). linked_transaction_id is the
--     explicit actual-payment reconciliation target; a partial
--     unique index guarantees one occurrence per transaction.
--     Commitments never create finance_transactions rows.

CREATE TABLE finance_commitments (
    id                        TEXT PRIMARY KEY,
    household_id              TEXT NOT NULL,
    kind                      TEXT NOT NULL CHECK (kind IN ('recurring', 'installment')),
    name                      TEXT NOT NULL,
    description               TEXT NOT NULL DEFAULT '',
    category_id               TEXT,
    currency_code             TEXT NOT NULL CHECK (currency_code = 'EUR'),
    visibility                TEXT NOT NULL CHECK (visibility IN ('shared', 'private')),
    owner_user_id             TEXT,
    default_payment_account_id TEXT,
    amount_mode               TEXT NOT NULL CHECK (amount_mode IN ('fixed', 'variable')),
    default_amount_minor      INTEGER CHECK (default_amount_minor IS NULL OR default_amount_minor > 0),
    frequency                 TEXT NOT NULL CHECK (frequency IN ('weekly', 'biweekly', 'monthly', 'bimonthly', 'quarterly', 'semiannual', 'annually')),
    first_due_date            TEXT NOT NULL, -- nominal anchor date YYYY-MM-DD
    end_date                  TEXT,          -- recurring only; last nominal due date (inclusive)
    total_installments        INTEGER CHECK (total_installments IS NULL OR total_installments > 0),
    weekend_policy            TEXT NOT NULL CHECK (weekend_policy IN ('keep', 'next_working_day')),
    status                    TEXT NOT NULL CHECK (status IN ('active', 'inactive', 'completed', 'cancelled')),
    created_by                TEXT NOT NULL REFERENCES users (id),
    updated_by                TEXT NOT NULL REFERENCES users (id),
    created_at                TEXT NOT NULL,
    updated_at                TEXT NOT NULL,
    revision                  INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
    CHECK ((visibility = 'shared' AND owner_user_id IS NULL)
        OR (visibility = 'private' AND owner_user_id IS NOT NULL)),
    CHECK ((kind = 'recurring' AND total_installments IS NULL)
        OR (kind = 'installment' AND total_installments IS NOT NULL AND end_date IS NULL)),
    UNIQUE (household_id, id),
    FOREIGN KEY (owner_user_id, household_id) REFERENCES household_memberships (user_id, household_id),
    FOREIGN KEY (household_id, category_id) REFERENCES finance_categories (household_id, id),
    FOREIGN KEY (household_id, default_payment_account_id) REFERENCES finance_accounts (household_id, id)
);
CREATE INDEX idx_fin_commitments_scope ON finance_commitments (household_id, visibility, owner_user_id);
CREATE INDEX idx_fin_commitments_status ON finance_commitments (household_id, status, kind);

CREATE TABLE finance_commitment_occurrences (
    id                           TEXT PRIMARY KEY,
    household_id                 TEXT NOT NULL,
    commitment_id                TEXT NOT NULL,
    sequence_no                  INTEGER NOT NULL CHECK (sequence_no >= 1),
    nominal_due_date             TEXT NOT NULL, -- calendar date YYYY-MM-DD
    policy_adjusted_date         TEXT NOT NULL, -- after weekend_policy snapshot
    date_override                TEXT,          -- individual user override, wins over policy
    effective_due_date           TEXT NOT NULL, -- COALESCE(date_override, policy_adjusted_date)
    weekend_policy               TEXT NOT NULL CHECK (weekend_policy IN ('keep', 'next_working_day')),
    expected_amount_minor        INTEGER CHECK (expected_amount_minor IS NULL OR expected_amount_minor > 0), -- snapshot at generation; NULL = unknown
    expected_amount_override     INTEGER CHECK (expected_amount_override IS NULL OR expected_amount_override > 0),
    currency_code                TEXT NOT NULL CHECK (currency_code = 'EUR'),
    default_payment_account_id   TEXT, -- snapshot at generation
    payment_account_override_id  TEXT, -- individual override, wins over snapshot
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
CREATE UNIQUE INDEX ux_fin_commit_occ_txn ON finance_commitment_occurrences (linked_transaction_id) WHERE linked_transaction_id IS NOT NULL;
CREATE INDEX idx_fin_commit_occ_due ON finance_commitment_occurrences (household_id, effective_due_date, status);
CREATE INDEX idx_fin_commit_occ_commitment ON finance_commitment_occurrences (household_id, commitment_id, sequence_no);

-- +goose Down
DROP TABLE finance_commitment_occurrences;
DROP TABLE finance_commitments;
