-- +goose Up
-- Slice-3 demonstrator tables. Disposable PoC records only — NOT the
-- finance schema (that arrives with its own migration series).

CREATE TABLE poc_notes (
    principal   TEXT NOT NULL,
    id          TEXT NOT NULL,
    text        TEXT NOT NULL,
    created_at  TEXT NOT NULL, -- RFC3339 UTC
    PRIMARY KEY (principal, id)
);

CREATE TABLE poc_idempotency (
    principal   TEXT NOT NULL,
    operation   TEXT NOT NULL,
    idem_key    TEXT NOT NULL,
    fingerprint TEXT NOT NULL,
    note_id     TEXT NOT NULL,
    created_at  TEXT NOT NULL, -- RFC3339 UTC
    PRIMARY KEY (principal, operation, idem_key),
    FOREIGN KEY (principal, note_id) REFERENCES poc_notes (principal, id)
);

-- +goose Down
DROP TABLE poc_idempotency;
DROP TABLE poc_notes;
