-- +goose NO TRANSACTION
-- +goose Up
-- M11 finance credit accounts & monthly statements. Two additive
-- changes, preserving every pre-M11 account/transaction verbatim:
--   * finance_accounts gains the `credit` type plus credit
--     configuration columns (limit, linked payment account, closing
--     day, payment delay, auto-settle). SQLite cannot alter the
--     type CHECK in place, so the table is rebuilt exactly as in
--     migration 00004 (foreign_keys OFF + legacy_alter_table ON in
--     one manual transaction; other tables reference accounts by
--     the textual (household_id, id) name, so they re-resolve to
--     the rebuilt table). The linked account is a self-referential
--     composite FK written against the textual `finance_accounts`
--     name for the same reason; pre-M11 rows carry all-NULL credit
--     columns, which MATCH SIMPLE exempts from the FK.
--   * finance_credit_statements + finance_credit_statement_items
--     persist one statement per billing cycle with explicit,
--     snapshot transaction membership (unique per transaction and
--     per account+cycle) so a closed statement's total never moves
--     when a member transaction is later edited or voided.

PRAGMA foreign_keys=OFF;
PRAGMA legacy_alter_table=ON;
BEGIN;

CREATE TABLE finance_accounts_new (
    id                    TEXT PRIMARY KEY,
    household_id          TEXT NOT NULL REFERENCES households (id),
    name                  TEXT NOT NULL,
    type                  TEXT NOT NULL CHECK (type IN ('checking', 'savings', 'cash', 'credit')),
    currency_code         TEXT NOT NULL CHECK (currency_code = 'EUR'),
    visibility            TEXT NOT NULL CHECK (visibility IN ('shared', 'private')),
    owner_user_id         TEXT,
    opening_balance_minor INTEGER NOT NULL DEFAULT 0,
    credit_limit_minor    INTEGER CHECK (credit_limit_minor IS NULL OR credit_limit_minor > 0),
    payment_account_id    TEXT,
    closing_day           INTEGER CHECK (closing_day IS NULL OR (closing_day BETWEEN 1 AND 31)),
    payment_delay_days    INTEGER CHECK (payment_delay_days IS NULL OR (payment_delay_days BETWEEN 0 AND 60)),
    auto_settle           INTEGER NOT NULL DEFAULT 0 CHECK (auto_settle IN (0, 1)),
    archived_at           TEXT,
    created_by            TEXT NOT NULL REFERENCES users (id),
    updated_by            TEXT NOT NULL REFERENCES users (id),
    created_at            TEXT NOT NULL,
    updated_at            TEXT NOT NULL,
    revision              INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
    CHECK ((visibility = 'shared' AND owner_user_id IS NULL)
        OR (visibility = 'private' AND owner_user_id IS NOT NULL)),
    CHECK ((type <> 'credit'
            AND credit_limit_minor IS NULL AND payment_account_id IS NULL
            AND closing_day IS NULL AND payment_delay_days IS NULL)
        OR (type = 'credit'
            AND credit_limit_minor IS NOT NULL AND payment_account_id IS NOT NULL
            AND closing_day IS NOT NULL AND payment_delay_days IS NOT NULL)),
    CHECK (type <> 'credit' OR payment_account_id <> id),
    UNIQUE (household_id, id),
    FOREIGN KEY (owner_user_id, household_id) REFERENCES household_memberships (user_id, household_id),
    FOREIGN KEY (household_id, payment_account_id) REFERENCES finance_accounts (household_id, id)
);
INSERT INTO finance_accounts_new (id, household_id, name, type, currency_code, visibility, owner_user_id, opening_balance_minor, archived_at, created_by, updated_by, created_at, updated_at, revision)
    SELECT id, household_id, name, type, currency_code, visibility, owner_user_id, opening_balance_minor, archived_at, created_by, updated_by, created_at, updated_at, revision FROM finance_accounts;
DROP TABLE finance_accounts;
ALTER TABLE finance_accounts_new RENAME TO finance_accounts;
CREATE INDEX idx_fin_accounts_scope ON finance_accounts (household_id, visibility, owner_user_id);

CREATE TABLE finance_credit_statements (
    id                        TEXT PRIMARY KEY,
    household_id              TEXT NOT NULL,
    credit_account_id         TEXT NOT NULL,
    period_key                TEXT NOT NULL, -- nominal close date, YYYY-MM-DD
    nominal_close_date        TEXT NOT NULL,
    effective_close_date      TEXT NOT NULL, -- after next-Monday weekend adjustment
    scheduled_payment_date    TEXT NOT NULL, -- effective close + delay calendar days
    payment_account_id        TEXT NOT NULL, -- captured at generation; later config changes do not rewrite it
    opening_balance_minor     INTEGER NOT NULL DEFAULT 0, -- signed ledger balance carried into the cycle
    charges_minor             INTEGER NOT NULL DEFAULT 0 CHECK (charges_minor >= 0),
    credits_minor             INTEGER NOT NULL DEFAULT 0 CHECK (credits_minor >= 0),
    amount_due_minor          INTEGER NOT NULL DEFAULT 0 CHECK (amount_due_minor >= 0),
    status                    TEXT NOT NULL CHECK (status IN ('awaiting_payment', 'paid', 'attention')),
    settlement_transfer_id    TEXT,
    settled_at                TEXT,
    cutoff_transaction_id     TEXT,
    created_by                TEXT NOT NULL REFERENCES users (id),
    updated_by                TEXT NOT NULL REFERENCES users (id),
    created_at                TEXT NOT NULL,
    updated_at                TEXT NOT NULL,
    revision                  INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
    UNIQUE (household_id, id),
    UNIQUE (household_id, credit_account_id, period_key),
    UNIQUE (household_id, credit_account_id, effective_close_date),
    FOREIGN KEY (household_id, credit_account_id) REFERENCES finance_accounts (household_id, id),
    FOREIGN KEY (household_id, payment_account_id) REFERENCES finance_accounts (household_id, id),
    FOREIGN KEY (household_id, settlement_transfer_id) REFERENCES finance_transfers (household_id, id)
);
CREATE INDEX idx_fin_credit_stmt_account ON finance_credit_statements (household_id, credit_account_id, effective_close_date);
-- One settlement transfer per statement, enforced even if a caller
-- path ever tried to link the same transfer twice.
CREATE UNIQUE INDEX ux_fin_credit_stmt_settlement ON finance_credit_statements (settlement_transfer_id) WHERE settlement_transfer_id IS NOT NULL;

CREATE TABLE finance_credit_statement_items (
    household_id     TEXT NOT NULL,
    statement_id     TEXT NOT NULL,
    transaction_id   TEXT NOT NULL,
    amount_minor     INTEGER NOT NULL, -- snapshot at assignment; later edits never rewrite it
    transaction_date TEXT NOT NULL,    -- snapshot YYYY-MM-DD
    txn_created_at   TEXT NOT NULL,    -- snapshot created_at, for deterministic ordering
    description      TEXT NOT NULL DEFAULT '', -- snapshot
    PRIMARY KEY (statement_id, transaction_id),
    UNIQUE (household_id, transaction_id),
    FOREIGN KEY (household_id, statement_id) REFERENCES finance_credit_statements (household_id, id),
    FOREIGN KEY (household_id, transaction_id) REFERENCES finance_transactions (household_id, id)
);
CREATE INDEX idx_fin_credit_items_statement ON finance_credit_statement_items (household_id, statement_id, transaction_date, txn_created_at, transaction_id);

COMMIT;
PRAGMA legacy_alter_table=OFF;
PRAGMA foreign_keys=ON;

-- +goose Down
-- Drops the credit schema and rebuilds finance_accounts to the
-- migration-00004 shape. Credit accounts cannot exist in the old
-- shape, so they are excluded on downgrade (downgrading past M11
-- with credit data present is a deliberate, documented loss; the
-- supported path is forward-only).
PRAGMA foreign_keys=OFF;
PRAGMA legacy_alter_table=ON;
BEGIN;

DROP TABLE finance_credit_statement_items;
DROP TABLE finance_credit_statements;

CREATE TABLE finance_accounts_old (
    id                    TEXT PRIMARY KEY,
    household_id          TEXT NOT NULL REFERENCES households (id),
    name                  TEXT NOT NULL,
    type                  TEXT NOT NULL CHECK (type IN ('checking', 'savings', 'cash')),
    currency_code         TEXT NOT NULL CHECK (currency_code = 'EUR'),
    visibility            TEXT NOT NULL CHECK (visibility IN ('shared', 'private')),
    owner_user_id         TEXT,
    opening_balance_minor INTEGER NOT NULL DEFAULT 0,
    archived_at           TEXT,
    created_by            TEXT NOT NULL REFERENCES users (id),
    updated_by            TEXT NOT NULL REFERENCES users (id),
    created_at            TEXT NOT NULL,
    updated_at            TEXT NOT NULL,
    revision              INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
    CHECK ((visibility = 'shared' AND owner_user_id IS NULL)
        OR (visibility = 'private' AND owner_user_id IS NOT NULL)),
    UNIQUE (household_id, id),
    FOREIGN KEY (owner_user_id, household_id) REFERENCES household_memberships (user_id, household_id)
);
INSERT INTO finance_accounts_old (id, household_id, name, type, currency_code, visibility, owner_user_id, opening_balance_minor, archived_at, created_by, updated_by, created_at, updated_at, revision)
    SELECT id, household_id, name, type, currency_code, visibility, owner_user_id, opening_balance_minor, archived_at, created_by, updated_by, created_at, updated_at, revision FROM finance_accounts WHERE type <> 'credit';
DROP TABLE finance_accounts;
ALTER TABLE finance_accounts_old RENAME TO finance_accounts;
CREATE INDEX idx_fin_accounts_scope ON finance_accounts (household_id, visibility, owner_user_id);

COMMIT;
PRAGMA legacy_alter_table=OFF;
PRAGMA foreign_keys=ON;
