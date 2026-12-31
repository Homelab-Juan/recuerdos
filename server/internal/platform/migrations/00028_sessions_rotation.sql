-- Session token rotation fix: record when the current token was minted,
-- and retain the immediately previous digest for a short grace window so
-- in-flight requests and other tabs holding the old cookie do not receive
-- a spurious 401 at rotation time.

-- +goose Up
ALTER TABLE sessions ADD COLUMN token_rotated_at TEXT;
ALTER TABLE sessions ADD COLUMN previous_token_digest TEXT;
ALTER TABLE sessions ADD COLUMN previous_token_expires_at TEXT;
UPDATE sessions SET token_rotated_at = created_at WHERE token_rotated_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_sessions_previous_token_digest
    ON sessions (previous_token_digest) WHERE previous_token_digest IS NOT NULL;

-- +goose Down
DROP INDEX IF EXISTS idx_sessions_previous_token_digest;
ALTER TABLE sessions DROP COLUMN previous_token_expires_at;
ALTER TABLE sessions DROP COLUMN previous_token_digest;
ALTER TABLE sessions DROP COLUMN token_rotated_at;
