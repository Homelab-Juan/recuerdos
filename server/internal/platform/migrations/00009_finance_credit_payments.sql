-- +goose Up
-- M11 review hardening (ADR 0017): statement payments become an
-- explicit relation so a statement can be paid by a settlement
-- transfer plus linked manual payments (exact or partial), and so
-- reconciliation can refuse to pay on top of unlinked money already
-- sent to the card. auto_settle is captured per statement at
-- generation (backfilled from the account's current configuration).

CREATE TABLE finance_credit_statement_payments (
    household_id TEXT NOT NULL,
    statement_id TEXT NOT NULL,
    transfer_id  TEXT NOT NULL,
    amount_minor INTEGER NOT NULL CHECK (amount_minor > 0), -- snapshot magnitude
    created_at   TEXT NOT NULL,
    PRIMARY KEY (statement_id, transfer_id),
    UNIQUE (household_id, transfer_id),
    FOREIGN KEY (household_id, statement_id) REFERENCES finance_credit_statements (household_id, id),
    FOREIGN KEY (household_id, transfer_id) REFERENCES finance_transfers (household_id, id)
);
CREATE INDEX idx_fin_credit_payments_statement ON finance_credit_statement_payments (household_id, statement_id);

INSERT INTO finance_credit_statement_payments (household_id, statement_id, transfer_id, amount_minor, created_at)
    SELECT household_id, id, settlement_transfer_id, amount_due_minor, COALESCE(settled_at, updated_at)
    FROM finance_credit_statements
    WHERE settlement_transfer_id IS NOT NULL AND amount_due_minor > 0;

ALTER TABLE finance_credit_statements ADD COLUMN auto_settle INTEGER NOT NULL DEFAULT 1 CHECK (auto_settle IN (0, 1));
UPDATE finance_credit_statements SET auto_settle = COALESCE(
    (SELECT a.auto_settle FROM finance_accounts a
      WHERE a.household_id = finance_credit_statements.household_id
        AND a.id = finance_credit_statements.credit_account_id), auto_settle);

-- +goose Down
DROP TABLE finance_credit_statement_payments;
-- auto_settle column intentionally left in place on downgrade
-- (additive with a constant default; harmless to older binaries).
