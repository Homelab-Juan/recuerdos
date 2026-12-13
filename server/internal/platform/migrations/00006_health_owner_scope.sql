-- +goose Up
-- M10.8 Health owner scope (OFFLINE_AND_SYNC §13): one stable, opaque,
-- server-generated identifier per (household_id, owner_user_id), minted
-- randomly on the first successful pairing exchange and reused across
-- credential rotation and re-pairing. It binds native outbox entries to
-- the owner they were captured for. It is NOT a credential, grants no
-- authorization, is never returned by status/read APIs, and is never
-- written to audit records. Not derived from user/household IDs, email,
-- names, or any profile data.

CREATE TABLE health_owner_scopes (
    household_id  TEXT NOT NULL,
    owner_user_id TEXT NOT NULL,
    owner_scope   TEXT NOT NULL UNIQUE CHECK (length (owner_scope) > 0),
    created_at    TEXT NOT NULL,
    PRIMARY KEY (household_id, owner_user_id),
    FOREIGN KEY (owner_user_id, household_id)
        REFERENCES household_memberships (user_id, household_id)
);

-- +goose Down
DROP TABLE health_owner_scopes;
