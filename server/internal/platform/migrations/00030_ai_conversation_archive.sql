-- ADR 0032 D1: conversation archive is reversible metadata. archived_at
-- NULL = active; a timestamp = archived (reversible; it never cancels an
-- accepted run, and a new run start is refused until an explicit restore).
-- The list surface defaults to active and filters on the column; deletion
-- semantics are unchanged (deleted_at stays the tombstone).

-- +goose Up
ALTER TABLE ai_conversations ADD COLUMN archived_at TEXT;

-- +goose Down
ALTER TABLE ai_conversations DROP COLUMN archived_at;