-- Training domain: owner-private Speediance account connections, provider-neutral
-- workout history, covered windows, versioned raw payload archive, plans,
-- annotations and structured user preferences (ADR 0012).

-- +goose Up

CREATE TABLE IF NOT EXISTS training_connections (
    id TEXT PRIMARY KEY,
    household_id TEXT NOT NULL,
    owner_user_id TEXT NOT NULL,
    region TEXT NOT NULL CHECK (region IN ('Global', 'EU')),
    device_type INTEGER NOT NULL DEFAULT 1 CHECK (device_type > 0),
    external_user_id TEXT NOT NULL,
    state TEXT NOT NULL CHECK (state IN ('active', 'disconnected')),
    sync_state TEXT NOT NULL CHECK (sync_state IN ('idle', 'running', 'auth_expired', 'failed')),
    sync_lease_until TEXT,
    last_sync_at TEXT,
    last_attempt_at TEXT,
    last_error_class TEXT,
    last_fetched INTEGER NOT NULL DEFAULT 0,
    last_imported INTEGER NOT NULL DEFAULT 0,
    last_updated INTEGER NOT NULL DEFAULT 0,
    last_failed INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE (id, household_id, owner_user_id),
    FOREIGN KEY (owner_user_id, household_id) REFERENCES household_memberships (user_id, household_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_training_conn_active_owner
    ON training_connections (household_id, owner_user_id) WHERE state = 'active';
CREATE UNIQUE INDEX IF NOT EXISTS idx_training_conn_active_external
    ON training_connections (external_user_id) WHERE state = 'active';

-- +goose StatementBegin
CREATE TRIGGER IF NOT EXISTS training_membership_revoked
AFTER UPDATE OF state ON household_memberships
WHEN NEW.state != 'active'
BEGIN
    UPDATE training_connections
       SET state='disconnected', sync_state='idle', sync_lease_until=NULL,
           last_error_class='revoked', updated_at=NEW.updated_at
     WHERE household_id=NEW.household_id AND owner_user_id=NEW.user_id AND state='active';
END;

CREATE TRIGGER IF NOT EXISTS training_user_disabled
AFTER UPDATE OF state ON users
WHEN NEW.state != 'active'
BEGIN
    UPDATE training_connections
       SET state='disconnected', sync_state='idle', sync_lease_until=NULL,
           last_error_class='revoked', updated_at=NEW.updated_at
     WHERE owner_user_id=NEW.id AND state='active';
END;
-- +goose StatementEnd

CREATE TABLE IF NOT EXISTS training_covered_windows (
    connection_id TEXT NOT NULL REFERENCES training_connections (id) ON DELETE CASCADE,
    start_date TEXT NOT NULL,
    end_date TEXT NOT NULL,
    created_at TEXT NOT NULL,
    PRIMARY KEY (connection_id, start_date, end_date)
);

CREATE TABLE IF NOT EXISTS training_sessions (
    id TEXT PRIMARY KEY,
    household_id TEXT NOT NULL,
    owner_user_id TEXT NOT NULL,
    connection_id TEXT NOT NULL,
    source_account_id TEXT NOT NULL,
    origin_system TEXT NOT NULL DEFAULT 'speediance',
    acquired_via TEXT NOT NULL DEFAULT 'speediance_cli',
    contract_version TEXT NOT NULL,
    external_id TEXT NOT NULL,
    source_ref TEXT NOT NULL,
    session_type INTEGER NOT NULL DEFAULT 0,
    kind TEXT NOT NULL DEFAULT '',
    title TEXT NOT NULL DEFAULT '',
    start_ts INTEGER NOT NULL DEFAULT 0,
    end_ts INTEGER NOT NULL DEFAULT 0,
    duration_secs INTEGER NOT NULL DEFAULT 0,
    calories INTEGER NOT NULL DEFAULT 0,
    volume TEXT NOT NULL DEFAULT '0.0',
    workout_type TEXT NOT NULL DEFAULT '',
    local_date TEXT,
    raw_list_hash TEXT NOT NULL,
    raw_detail_hash TEXT,
    detail_disposition TEXT NOT NULL CHECK (detail_disposition IN ('pending', 'stored', 'unreadable', 'failed')),
    first_seen_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE (household_id, owner_user_id, connection_id, external_id),
    UNIQUE (id, household_id, owner_user_id),
    FOREIGN KEY (connection_id, household_id, owner_user_id)
        REFERENCES training_connections (id, household_id, owner_user_id)
);
CREATE INDEX IF NOT EXISTS idx_training_sessions_owner_date
    ON training_sessions (household_id, owner_user_id, local_date);

CREATE TABLE IF NOT EXISTS training_exercises (
    id TEXT PRIMARY KEY,
    household_id TEXT NOT NULL,
    owner_user_id TEXT NOT NULL,
    session_id TEXT NOT NULL,
    position INTEGER NOT NULL,
    external_group_id TEXT NOT NULL DEFAULT '',
    name TEXT NOT NULL DEFAULT '',
    muscle TEXT NOT NULL DEFAULT '',
    provider_fields TEXT NOT NULL DEFAULT '{}',
    UNIQUE (id, household_id, owner_user_id),
    FOREIGN KEY (session_id, household_id, owner_user_id)
        REFERENCES training_sessions (id, household_id, owner_user_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_training_exercises_session
    ON training_exercises (session_id, position);

CREATE TABLE IF NOT EXISTS training_sets (
    id TEXT PRIMARY KEY,
    household_id TEXT NOT NULL,
    owner_user_id TEXT NOT NULL,
    session_id TEXT NOT NULL,
    exercise_id TEXT NOT NULL,
    position INTEGER NOT NULL,
    target_reps INTEGER,
    reps INTEGER,
    weight REAL,
    weight_reported TEXT,
    weight_unit TEXT,
    seconds INTEGER,
    completion_method INTEGER,
    rest_secs INTEGER,
    provider_fields TEXT NOT NULL DEFAULT '{}',
    raw_payload TEXT NOT NULL,
    FOREIGN KEY (session_id, household_id, owner_user_id)
        REFERENCES training_sessions (id, household_id, owner_user_id) ON DELETE CASCADE,
    FOREIGN KEY (exercise_id, household_id, owner_user_id)
        REFERENCES training_exercises (id, household_id, owner_user_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_training_sets_exercise
    ON training_sets (exercise_id, position);

CREATE TABLE IF NOT EXISTS training_raw_payloads (
    id TEXT PRIMARY KEY,
    household_id TEXT NOT NULL,
    owner_user_id TEXT NOT NULL,
    session_id TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('list', 'detail')),
    schema_version INTEGER NOT NULL DEFAULT 1,
    sha256 TEXT NOT NULL,
    payload TEXT NOT NULL,
    created_at TEXT NOT NULL,
    UNIQUE (session_id, kind),
    FOREIGN KEY (session_id, household_id, owner_user_id)
        REFERENCES training_sessions (id, household_id, owner_user_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS training_plans (
    id TEXT PRIMARY KEY,
    household_id TEXT NOT NULL,
    owner_user_id TEXT NOT NULL,
    connection_id TEXT,
    name TEXT NOT NULL,
    plan_json TEXT NOT NULL,
    source TEXT NOT NULL DEFAULT 'user' CHECK (source IN ('user','ai')),
    revision INTEGER NOT NULL DEFAULT 1,
    published_revision INTEGER,
    published_template_code TEXT,
    published_at TEXT,
    deleted_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE (id, household_id, owner_user_id),
    FOREIGN KEY (owner_user_id, household_id) REFERENCES household_memberships (user_id, household_id),
    FOREIGN KEY (connection_id, household_id, owner_user_id)
        REFERENCES training_connections (id, household_id, owner_user_id)
);
CREATE INDEX IF NOT EXISTS idx_training_plans_owner
    ON training_plans (household_id, owner_user_id, updated_at) WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS training_plan_versions (
    id TEXT PRIMARY KEY,
    household_id TEXT NOT NULL,
    owner_user_id TEXT NOT NULL,
    plan_id TEXT NOT NULL,
    revision INTEGER NOT NULL,
    name TEXT NOT NULL,
    plan_json TEXT NOT NULL,
    source TEXT NOT NULL CHECK (source IN ('user','ai')),
    created_by TEXT NOT NULL,
    created_at TEXT NOT NULL,
    UNIQUE (plan_id, revision),
    FOREIGN KEY (plan_id, household_id, owner_user_id)
        REFERENCES training_plans (id, household_id, owner_user_id) ON DELETE CASCADE,
    FOREIGN KEY (created_by, household_id)
        REFERENCES household_memberships (user_id, household_id)
);

CREATE TABLE IF NOT EXISTS training_publish_attempts (
    id TEXT PRIMARY KEY,
    household_id TEXT NOT NULL,
    owner_user_id TEXT NOT NULL,
    plan_id TEXT NOT NULL,
    revision INTEGER NOT NULL,
    request_hash TEXT NOT NULL,
    state TEXT NOT NULL CHECK (state IN ('publishing','published','failed','unknown')),
    template_code TEXT,
    scheduled_date TEXT,
    error_class TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE (plan_id, revision),
    FOREIGN KEY (plan_id, household_id, owner_user_id)
        REFERENCES training_plans (id, household_id, owner_user_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS training_preferences (
    id TEXT PRIMARY KEY,
    household_id TEXT NOT NULL,
    owner_user_id TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('avoid_exercise', 'equipment', 'note')),
    subject TEXT NOT NULL,
    value TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    UNIQUE (household_id, owner_user_id, kind, subject),
    FOREIGN KEY (owner_user_id, household_id) REFERENCES household_memberships (user_id, household_id)
);

CREATE TABLE IF NOT EXISTS training_annotations (
    id TEXT PRIMARY KEY,
    household_id TEXT NOT NULL,
    owner_user_id TEXT NOT NULL,
    session_id TEXT NOT NULL,
    body TEXT NOT NULL,
    created_at TEXT NOT NULL,
    FOREIGN KEY (session_id, household_id, owner_user_id)
        REFERENCES training_sessions (id, household_id, owner_user_id) ON DELETE CASCADE
);

-- +goose Down
DROP TRIGGER IF EXISTS training_membership_revoked;
DROP TRIGGER IF EXISTS training_user_disabled;
DROP TABLE IF EXISTS training_annotations;
DROP TABLE IF EXISTS training_preferences;
DROP TABLE IF EXISTS training_plan_versions;
DROP TABLE IF EXISTS training_publish_attempts;
DROP TABLE IF EXISTS training_plans;
DROP TABLE IF EXISTS training_raw_payloads;
DROP TABLE IF EXISTS training_sets;
DROP TABLE IF EXISTS training_exercises;
DROP TABLE IF EXISTS training_sessions;
DROP TABLE IF EXISTS training_covered_windows;
DROP TABLE IF EXISTS training_connections;
