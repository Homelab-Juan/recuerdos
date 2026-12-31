-- Opt-in encrypted Speediance credential custody (ADR 0030): the owner
-- explicitly asks Recuerdos to remember this connection's credentials so an
-- expired session token can be refreshed automatically. The ciphertext lives
-- outside SQLite under DATA_DIR/secrets.
-- +goose Up
ALTER TABLE training_connections ADD COLUMN remember_credentials INTEGER NOT NULL DEFAULT 0 CHECK (remember_credentials IN (0, 1));

-- +goose Down
ALTER TABLE training_connections DROP COLUMN remember_credentials;
