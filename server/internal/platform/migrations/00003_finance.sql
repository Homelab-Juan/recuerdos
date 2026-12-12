-- +goose Up
-- M7 finance core (ADR 0009, DOMAIN_MODEL §4). Amounts are integer minor
-- units (amount_minor) + ISO currency_code; EUR is the only supported
-- currency in v1. Visibility is derived server-side from finance_accounts
-- (shared | private+owner); transactions inherit their account's
-- visibility. The transfer association (finance_transactions.transfer_id)
-- is internal-only for single-leg viewers (SECURITY_AND_PRIVACY §4).
-- All timestamps are RFC3339 UTC text; transaction_date is YYYY-MM-DD.

ALTER TABLE households ADD COLUMN timezone TEXT NOT NULL DEFAULT 'UTC';

CREATE TABLE finance_category_groups (
    id          TEXT PRIMARY KEY,
    household_id TEXT NOT NULL REFERENCES households (id),
    name        TEXT NOT NULL,
    sort_order  INTEGER NOT NULL DEFAULT 0,
    archived_at TEXT,
    created_by  TEXT NOT NULL REFERENCES users (id),
    updated_by  TEXT NOT NULL REFERENCES users (id),
    created_at  TEXT NOT NULL,
    updated_at  TEXT NOT NULL,
    revision    INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1)
);
CREATE INDEX idx_fin_groups_household ON finance_category_groups (household_id, archived_at);

CREATE TABLE finance_accounts (
    id                    TEXT PRIMARY KEY,
    household_id          TEXT NOT NULL REFERENCES households (id),
    name                  TEXT NOT NULL,
    type                  TEXT NOT NULL CHECK (type IN ('checking', 'savings', 'cash')),
    currency_code         TEXT NOT NULL CHECK (currency_code = 'EUR'),
    visibility            TEXT NOT NULL CHECK (visibility IN ('shared', 'private')),
    owner_user_id         TEXT REFERENCES users (id),
    opening_balance_minor INTEGER NOT NULL DEFAULT 0,
    archived_at           TEXT,
    created_by            TEXT NOT NULL REFERENCES users (id),
    updated_by            TEXT NOT NULL REFERENCES users (id),
    created_at            TEXT NOT NULL,
    updated_at            TEXT NOT NULL,
    revision              INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
    CHECK ((visibility = 'shared' AND owner_user_id IS NULL)
        OR (visibility = 'private' AND owner_user_id IS NOT NULL))
);
CREATE INDEX idx_fin_accounts_scope ON finance_accounts (household_id, visibility, owner_user_id);

CREATE TABLE finance_categories (
    id          TEXT PRIMARY KEY,
    household_id TEXT NOT NULL REFERENCES households (id),
    group_id    TEXT REFERENCES finance_category_groups (id),
    name        TEXT NOT NULL,
    kind        TEXT NOT NULL CHECK (kind IN ('income', 'expense', 'both')),
    sort_order  INTEGER NOT NULL DEFAULT 0,
    archived_at TEXT,
    created_by  TEXT NOT NULL REFERENCES users (id),
    updated_by  TEXT NOT NULL REFERENCES users (id),
    created_at  TEXT NOT NULL,
    updated_at  TEXT NOT NULL,
    revision    INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1)
);
CREATE INDEX idx_fin_categories_household ON finance_categories (household_id, archived_at);

CREATE TABLE finance_payees (
    id            TEXT PRIMARY KEY,
    household_id  TEXT NOT NULL REFERENCES households (id),
    name          TEXT NOT NULL,
    scope         TEXT NOT NULL CHECK (scope IN ('shared', 'private')),
    owner_user_id TEXT REFERENCES users (id),
    archived_at   TEXT,
    created_by    TEXT NOT NULL REFERENCES users (id),
    updated_by    TEXT NOT NULL REFERENCES users (id),
    created_at    TEXT NOT NULL,
    updated_at    TEXT NOT NULL,
    revision      INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
    CHECK ((scope = 'shared' AND owner_user_id IS NULL)
        OR (scope = 'private' AND owner_user_id IS NOT NULL))
);
CREATE INDEX idx_fin_payees_scope ON finance_payees (household_id, scope, owner_user_id);

CREATE TABLE finance_transfers (
    id           TEXT PRIMARY KEY,
    household_id TEXT NOT NULL REFERENCES households (id),
    created_by   TEXT NOT NULL REFERENCES users (id),
    created_at   TEXT NOT NULL,
    updated_at   TEXT NOT NULL,
    voided_at    TEXT
);

CREATE TABLE finance_transactions (
    id               TEXT PRIMARY KEY,
    household_id     TEXT NOT NULL REFERENCES households (id),
    account_id       TEXT NOT NULL REFERENCES finance_accounts (id),
    transfer_id      TEXT REFERENCES finance_transfers (id),
    type             TEXT NOT NULL CHECK (type IN ('income', 'expense', 'transfer_leg', 'opening', 'adjustment')),
    amount_minor     INTEGER NOT NULL CHECK (amount_minor <> 0),
    currency_code    TEXT NOT NULL CHECK (currency_code = 'EUR'),
    transaction_date TEXT NOT NULL, -- YYYY-MM-DD, no timezone conversion
    description      TEXT NOT NULL DEFAULT '',
    payee_id         TEXT REFERENCES finance_payees (id),
    category_id      TEXT REFERENCES finance_categories (id),
    created_by       TEXT NOT NULL REFERENCES users (id),
    updated_by       TEXT NOT NULL REFERENCES users (id),
    created_at       TEXT NOT NULL,
    updated_at       TEXT NOT NULL,
    revision         INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
    voided_at        TEXT,
    voided_by        TEXT REFERENCES users (id)
);
CREATE INDEX idx_fin_txn_account_date ON finance_transactions (household_id, account_id, transaction_date DESC, created_at DESC);
CREATE INDEX idx_fin_txn_category ON finance_transactions (household_id, category_id, transaction_date);
CREATE INDEX idx_fin_txn_transfer ON finance_transactions (transfer_id);

CREATE TABLE finance_idempotency (
    principal_user_id TEXT NOT NULL REFERENCES users (id),
    operation         TEXT NOT NULL,
    idem_key          TEXT NOT NULL,
    fingerprint       TEXT NOT NULL,
    result_id         TEXT NOT NULL,
    created_at        TEXT NOT NULL,
    PRIMARY KEY (principal_user_id, operation, idem_key)
);

-- +goose Down
DROP TABLE finance_idempotency;
DROP TABLE finance_transactions;
DROP TABLE finance_transfers;
DROP TABLE finance_payees;
DROP TABLE finance_categories;
DROP TABLE finance_accounts;
DROP TABLE finance_category_groups;
-- households.timezone is intentionally left in place on downgrade
-- (additive column with a constant default; harmless to older binaries).
