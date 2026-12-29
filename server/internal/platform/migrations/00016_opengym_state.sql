-- +goose Up

-- ADR 0026 D2: the openGym state document, verbatim, per principal. The
-- Go engine owns it — one store, one auth — and the pod is a mirror
-- target (the S2–S3 bridge) until S3 deletes it. `doc` is the document
-- JSON as stored: per-key bytes preserved, the server's bookkeeping
-- (_rev/_wid/_wids/_ts) inside it like everywhere else. `rev` and `wids`
-- are denormalised columns so a conditional write and the write-id cap
-- never parse the document; they are kept in step with it on every
-- accepted write. One row per principal (ADR 0025 D4: profiles map 1:1
-- to the Recuerdos principal); the key is the owner scope.

CREATE TABLE opengym_state (
    household_id  TEXT NOT NULL,
    owner_user_id TEXT NOT NULL,
    doc           TEXT NOT NULL,
    rev           INTEGER NOT NULL DEFAULT 0 CHECK (rev >= 0),
    wids          TEXT NOT NULL DEFAULT '[]',
    updated_at    TEXT NOT NULL,
    PRIMARY KEY (household_id, owner_user_id),
    FOREIGN KEY (owner_user_id, household_id) REFERENCES household_memberships (user_id, household_id)
);

-- +goose Down
DROP TABLE IF EXISTS opengym_state;
