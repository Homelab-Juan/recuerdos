-- +goose NO TRANSACTION
-- +goose Up
-- M8 finance household referential integrity (ADR 0010 D3).
-- Migration 00003 foreign keys proved only that referenced IDs exist
-- somewhere; this forward-only migration proves household agreement:
--   * composite (household_id, ...) FKs from transactions to accounts,
--     transfers, payees and categories, and from categories to groups;
--   * private account/payee owners must be household members
--     (composite FK to household_memberships; NULL owner on shared
--     rows bypasses the FK under SQLite MATCH SIMPLE);
--   * CHECK: transfer_leg legs carry transfer_id, others do not;
--   * triggers: a private payee may not be referenced by a shared
--     account or by another owner's private account.
-- Tables are rebuilt (SQLite cannot add FKs in place) with
-- foreign_keys OFF and legacy_alter_table ON, inside one manual
-- transaction; all M7 rows are copied verbatim. Parent tables that
-- only gain a (household_id, id) unique key (category groups,
-- transfers) are not rebuilt — a unique index suffices as an FK
-- target. NO TRANSACTION is required because PRAGMA foreign_keys is
-- a no-op inside a transaction.

PRAGMA foreign_keys=OFF;
PRAGMA legacy_alter_table=ON;
BEGIN;

CREATE TABLE finance_categories_new (
    id          TEXT PRIMARY KEY,
    household_id TEXT NOT NULL REFERENCES households (id),
    group_id    TEXT,
    name        TEXT NOT NULL,
    kind        TEXT NOT NULL CHECK (kind IN ('income', 'expense', 'both')),
    sort_order  INTEGER NOT NULL DEFAULT 0,
    archived_at TEXT,
    created_by  TEXT NOT NULL REFERENCES users (id),
    updated_by  TEXT NOT NULL REFERENCES users (id),
    created_at  TEXT NOT NULL,
    updated_at  TEXT NOT NULL,
    revision    INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
    UNIQUE (household_id, id),
    FOREIGN KEY (household_id, group_id) REFERENCES finance_category_groups (household_id, id)
);
INSERT INTO finance_categories_new (id, household_id, group_id, name, kind, sort_order, archived_at, created_by, updated_by, created_at, updated_at, revision)
    SELECT id, household_id, group_id, name, kind, sort_order, archived_at, created_by, updated_by, created_at, updated_at, revision FROM finance_categories;
DROP TABLE finance_categories;
ALTER TABLE finance_categories_new RENAME TO finance_categories;
CREATE INDEX idx_fin_categories_household ON finance_categories (household_id, archived_at);

CREATE TABLE finance_accounts_new (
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
INSERT INTO finance_accounts_new (id, household_id, name, type, currency_code, visibility, owner_user_id, opening_balance_minor, archived_at, created_by, updated_by, created_at, updated_at, revision)
    SELECT id, household_id, name, type, currency_code, visibility, owner_user_id, opening_balance_minor, archived_at, created_by, updated_by, created_at, updated_at, revision FROM finance_accounts;
DROP TABLE finance_accounts;
ALTER TABLE finance_accounts_new RENAME TO finance_accounts;
CREATE INDEX idx_fin_accounts_scope ON finance_accounts (household_id, visibility, owner_user_id);

CREATE TABLE finance_payees_new (
    id            TEXT PRIMARY KEY,
    household_id  TEXT NOT NULL REFERENCES households (id),
    name          TEXT NOT NULL,
    scope         TEXT NOT NULL CHECK (scope IN ('shared', 'private')),
    owner_user_id TEXT,
    archived_at   TEXT,
    created_by    TEXT NOT NULL REFERENCES users (id),
    updated_by    TEXT NOT NULL REFERENCES users (id),
    created_at    TEXT NOT NULL,
    updated_at    TEXT NOT NULL,
    revision      INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
    CHECK ((scope = 'shared' AND owner_user_id IS NULL)
        OR (scope = 'private' AND owner_user_id IS NOT NULL)),
    UNIQUE (household_id, id),
    FOREIGN KEY (owner_user_id, household_id) REFERENCES household_memberships (user_id, household_id)
);
INSERT INTO finance_payees_new (id, household_id, name, scope, owner_user_id, archived_at, created_by, updated_by, created_at, updated_at, revision)
    SELECT id, household_id, name, scope, owner_user_id, archived_at, created_by, updated_by, created_at, updated_at, revision FROM finance_payees;
DROP TABLE finance_payees;
ALTER TABLE finance_payees_new RENAME TO finance_payees;
CREATE INDEX idx_fin_payees_scope ON finance_payees (household_id, scope, owner_user_id);

CREATE TABLE finance_transactions_new (
    id               TEXT PRIMARY KEY,
    household_id     TEXT NOT NULL,
    account_id       TEXT NOT NULL,
    transfer_id      TEXT,
    type             TEXT NOT NULL CHECK (type IN ('income', 'expense', 'transfer_leg', 'opening', 'adjustment')),
    amount_minor     INTEGER NOT NULL CHECK (amount_minor <> 0),
    currency_code    TEXT NOT NULL CHECK (currency_code = 'EUR'),
    transaction_date TEXT NOT NULL,
    description      TEXT NOT NULL DEFAULT '',
    payee_id         TEXT,
    category_id      TEXT,
    created_by       TEXT NOT NULL REFERENCES users (id),
    updated_by       TEXT NOT NULL REFERENCES users (id),
    created_at       TEXT NOT NULL,
    updated_at       TEXT NOT NULL,
    revision         INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
    voided_at        TEXT,
    voided_by        TEXT REFERENCES users (id),
    UNIQUE (household_id, id),
    CHECK ((type = 'transfer_leg' AND transfer_id IS NOT NULL)
        OR (type <> 'transfer_leg' AND transfer_id IS NULL)),
    FOREIGN KEY (household_id, account_id) REFERENCES finance_accounts (household_id, id),
    FOREIGN KEY (household_id, transfer_id) REFERENCES finance_transfers (household_id, id),
    FOREIGN KEY (household_id, payee_id) REFERENCES finance_payees (household_id, id),
    FOREIGN KEY (household_id, category_id) REFERENCES finance_categories (household_id, id)
);
INSERT INTO finance_transactions_new (id, household_id, account_id, transfer_id, type, amount_minor, currency_code, transaction_date, description, payee_id, category_id, created_by, updated_by, created_at, updated_at, revision, voided_at, voided_by)
    SELECT id, household_id, account_id, transfer_id, type, amount_minor, currency_code, transaction_date, description, payee_id, category_id, created_by, updated_by, created_at, updated_at, revision, voided_at, voided_by FROM finance_transactions;
DROP TABLE finance_transactions;
ALTER TABLE finance_transactions_new RENAME TO finance_transactions;
CREATE INDEX idx_fin_txn_account_date ON finance_transactions (household_id, account_id, transaction_date DESC, created_at DESC);
CREATE INDEX idx_fin_txn_category ON finance_transactions (household_id, category_id, transaction_date);
CREATE INDEX idx_fin_txn_transfer ON finance_transactions (transfer_id);

CREATE UNIQUE INDEX ux_fin_groups_household_id ON finance_category_groups (household_id, id);
CREATE UNIQUE INDEX ux_fin_transfers_household_id ON finance_transfers (household_id, id);

-- +goose StatementBegin
CREATE TRIGGER trg_fin_txn_payee_scope_insert
BEFORE INSERT ON finance_transactions
WHEN NEW.payee_id IS NOT NULL
BEGIN
    SELECT RAISE(ABORT, 'private payee cannot be used on this account')
    WHERE EXISTS (
        SELECT 1 FROM finance_payees p
        JOIN finance_accounts a ON a.id = NEW.account_id
        WHERE p.id = NEW.payee_id AND p.scope = 'private'
          AND (a.visibility = 'shared' OR p.owner_user_id IS NOT a.owner_user_id));
END;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE TRIGGER trg_fin_txn_payee_scope_update
BEFORE UPDATE OF payee_id, account_id ON finance_transactions
WHEN NEW.payee_id IS NOT NULL
BEGIN
    SELECT RAISE(ABORT, 'private payee cannot be used on this account')
    WHERE EXISTS (
        SELECT 1 FROM finance_payees p
        JOIN finance_accounts a ON a.id = NEW.account_id
        WHERE p.id = NEW.payee_id AND p.scope = 'private'
          AND (a.visibility = 'shared' OR p.owner_user_id IS NOT a.owner_user_id));
END;
-- +goose StatementEnd

COMMIT;
PRAGMA legacy_alter_table=OFF;
PRAGMA foreign_keys=ON;

-- +goose Down
-- Rebuild back to the migration-00003 single-column FK schema.
PRAGMA foreign_keys=OFF;
PRAGMA legacy_alter_table=ON;
BEGIN;

DROP TRIGGER IF EXISTS trg_fin_txn_payee_scope_insert;
DROP TRIGGER IF EXISTS trg_fin_txn_payee_scope_update;

CREATE TABLE finance_transactions_old (
    id               TEXT PRIMARY KEY,
    household_id     TEXT NOT NULL REFERENCES households (id),
    account_id       TEXT NOT NULL REFERENCES finance_accounts (id),
    transfer_id      TEXT REFERENCES finance_transfers (id),
    type             TEXT NOT NULL CHECK (type IN ('income', 'expense', 'transfer_leg', 'opening', 'adjustment')),
    amount_minor     INTEGER NOT NULL CHECK (amount_minor <> 0),
    currency_code    TEXT NOT NULL CHECK (currency_code = 'EUR'),
    transaction_date TEXT NOT NULL,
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
INSERT INTO finance_transactions_old (id, household_id, account_id, transfer_id, type, amount_minor, currency_code, transaction_date, description, payee_id, category_id, created_by, updated_by, created_at, updated_at, revision, voided_at, voided_by)
    SELECT id, household_id, account_id, transfer_id, type, amount_minor, currency_code, transaction_date, description, payee_id, category_id, created_by, updated_by, created_at, updated_at, revision, voided_at, voided_by FROM finance_transactions;
DROP TABLE finance_transactions;
ALTER TABLE finance_transactions_old RENAME TO finance_transactions;
CREATE INDEX idx_fin_txn_account_date ON finance_transactions (household_id, account_id, transaction_date DESC, created_at DESC);
CREATE INDEX idx_fin_txn_category ON finance_transactions (household_id, category_id, transaction_date);
CREATE INDEX idx_fin_txn_transfer ON finance_transactions (transfer_id);

CREATE TABLE finance_payees_old (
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
INSERT INTO finance_payees_old (id, household_id, name, scope, owner_user_id, archived_at, created_by, updated_by, created_at, updated_at, revision)
    SELECT id, household_id, name, scope, owner_user_id, archived_at, created_by, updated_by, created_at, updated_at, revision FROM finance_payees;
DROP TABLE finance_payees;
ALTER TABLE finance_payees_old RENAME TO finance_payees;
CREATE INDEX idx_fin_payees_scope ON finance_payees (household_id, scope, owner_user_id);

CREATE TABLE finance_accounts_old (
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
INSERT INTO finance_accounts_old (id, household_id, name, type, currency_code, visibility, owner_user_id, opening_balance_minor, archived_at, created_by, updated_by, created_at, updated_at, revision)
    SELECT id, household_id, name, type, currency_code, visibility, owner_user_id, opening_balance_minor, archived_at, created_by, updated_by, created_at, updated_at, revision FROM finance_accounts;
DROP TABLE finance_accounts;
ALTER TABLE finance_accounts_old RENAME TO finance_accounts;
CREATE INDEX idx_fin_accounts_scope ON finance_accounts (household_id, visibility, owner_user_id);

CREATE TABLE finance_categories_old (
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
INSERT INTO finance_categories_old (id, household_id, group_id, name, kind, sort_order, archived_at, created_by, updated_by, created_at, updated_at, revision)
    SELECT id, household_id, group_id, name, kind, sort_order, archived_at, created_by, updated_by, created_at, updated_at, revision FROM finance_categories;
DROP TABLE finance_categories;
ALTER TABLE finance_categories_old RENAME TO finance_categories;
CREATE INDEX idx_fin_categories_household ON finance_categories (household_id, archived_at);

DROP INDEX IF EXISTS ux_fin_groups_household_id;
DROP INDEX IF EXISTS ux_fin_transfers_household_id;

COMMIT;
PRAGMA legacy_alter_table=OFF;
PRAGMA foreign_keys=ON;
