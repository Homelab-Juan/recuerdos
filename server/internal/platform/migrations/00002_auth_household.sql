-- +goose Up
-- M6 authentication and household foundation (ADR 0006, AUTHENTICATION_AND_SESSIONS).
-- All timestamps are RFC3339 UTC text. Secrets are never stored raw:
-- passwords as Argon2id PHC strings, session/CSRF/invite/recovery tokens
-- as SHA-256 hex digests only.

CREATE TABLE users (
    id              TEXT PRIMARY KEY,
    login_name      TEXT NOT NULL UNIQUE, -- normalized (trimmed, lower-cased)
    password_hash   TEXT NOT NULL,        -- Argon2id PHC string incl. params+salt
    password_algo   TEXT NOT NULL DEFAULT 'argon2id',
    state           TEXT NOT NULL DEFAULT 'active' CHECK (state IN ('active', 'disabled')),
    created_at      TEXT NOT NULL,
    updated_at      TEXT NOT NULL
);

CREATE TABLE households (
    id         TEXT PRIMARY KEY,
    name       TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE household_memberships (
    id           TEXT PRIMARY KEY,
    user_id      TEXT NOT NULL REFERENCES users (id),
    household_id TEXT NOT NULL REFERENCES households (id),
    role         TEXT NOT NULL CHECK (role IN ('owner', 'member')),
    state        TEXT NOT NULL DEFAULT 'active' CHECK (state IN ('active', 'revoked')),
    created_at   TEXT NOT NULL,
    updated_at   TEXT NOT NULL,
    revoked_at   TEXT,
    UNIQUE (user_id, household_id)
);
CREATE INDEX idx_memberships_household ON household_memberships (household_id, state);

CREATE TABLE sessions (
    id                  TEXT PRIMARY KEY,
    token_digest        TEXT NOT NULL UNIQUE, -- SHA-256 hex of the raw cookie token
    csrf_digest         TEXT NOT NULL,        -- SHA-256 hex of the raw CSRF token
    user_id             TEXT NOT NULL REFERENCES users (id),
    membership_id       TEXT REFERENCES household_memberships (id),
    household_id        TEXT REFERENCES households (id),
    created_at          TEXT NOT NULL,
    last_seen_at        TEXT NOT NULL,
    idle_expires_at     TEXT NOT NULL,
    absolute_expires_at TEXT NOT NULL,
    revoked_at          TEXT,
    revoke_reason       TEXT,
    user_agent          TEXT,
    ip_address          TEXT
);
CREATE INDEX idx_sessions_user ON sessions (user_id);
CREATE INDEX idx_sessions_household_user ON sessions (household_id, user_id);

CREATE TABLE invitations (
    id                  TEXT PRIMARY KEY,
    household_id        TEXT NOT NULL REFERENCES households (id),
    created_by          TEXT NOT NULL REFERENCES users (id),
    token_digest        TEXT NOT NULL UNIQUE,
    state               TEXT NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'redeemed', 'revoked')),
    created_at          TEXT NOT NULL,
    expires_at          TEXT NOT NULL,
    redeemed_at         TEXT,
    redeemed_by_user_id TEXT REFERENCES users (id),
    revoked_at          TEXT
);
CREATE INDEX idx_invitations_household ON invitations (household_id, state);

CREATE TABLE password_recovery_tokens (
    id           TEXT PRIMARY KEY,
    user_id      TEXT NOT NULL REFERENCES users (id),
    household_id TEXT NOT NULL REFERENCES households (id),
    created_by   TEXT NOT NULL REFERENCES users (id),
    token_digest TEXT NOT NULL UNIQUE,
    created_at   TEXT NOT NULL,
    expires_at   TEXT NOT NULL,
    redeemed_at  TEXT,
    revoked_at   TEXT
);
CREATE INDEX idx_recovery_user ON password_recovery_tokens (user_id);

CREATE TABLE audit_events (
    id              TEXT PRIMARY KEY,
    event_type      TEXT NOT NULL,
    actor_user_id   TEXT REFERENCES users (id),
    subject_user_id TEXT REFERENCES users (id),
    household_id    TEXT REFERENCES households (id),
    membership_id   TEXT,
    session_id      TEXT,
    ip_address      TEXT,
    details         TEXT NOT NULL DEFAULT '{}', -- JSON, non-sensitive only (no secrets)
    created_at      TEXT NOT NULL
);
CREATE INDEX idx_audit_created ON audit_events (created_at);
CREATE INDEX idx_audit_actor ON audit_events (actor_user_id);

-- +goose Down
DROP TABLE audit_events;
DROP TABLE password_recovery_tokens;
DROP TABLE invitations;
DROP TABLE sessions;
DROP TABLE household_memberships;
DROP TABLE households;
DROP TABLE users;
