-- +goose Up
-- +goose NO TRANSACTION
-- ADR 0035 addendum (2027-01-01): nutrition daily aggregates.
-- Additive CHECK extension over 00033_health_events.sql: health_events
-- admits kind 'nutrition_daily_aggregate' and health_event_values admits
-- the four dietary metric ids with their unit/scale rows. SQLite cannot
-- alter CHECK constraints in place, so both tables are rebuilt verbatim
-- except for the extended CHECK lists and every existing row is copied
-- untouched (standard 12-step shape). PRAGMA foreign_keys is a
-- per-connection, non-transactional statement, hence NO TRANSACTION.
-- No column, index or v1-table change.
PRAGMA foreign_keys = OFF;

CREATE TABLE health_events_new (
    id               TEXT PRIMARY KEY,
    household_id     TEXT NOT NULL,
    owner_user_id    TEXT NOT NULL,
    binding_id       TEXT NOT NULL,
    origin_system    TEXT NOT NULL,
    acquired_via     TEXT NOT NULL,
    decoder_id       TEXT NOT NULL,
    contract_version TEXT NOT NULL,
    kind             TEXT NOT NULL CHECK (kind IN
        ('body_mass_observation', 'activity_sample', 'activity_daily_aggregate',
         'sleep_session', 'workout', 'nutrition_daily_aggregate')),
    value_class      TEXT NOT NULL CHECK (value_class IN
        ('direct', 'provider_aggregate')),
    timezone         TEXT NOT NULL,
    offset_seconds   INTEGER NOT NULL CHECK (offset_seconds >= -50400 AND offset_seconds <= 50400),
    measured_at_utc  TEXT,
    start_at_utc     TEXT,
    end_at_utc       TEXT,
    local_date       TEXT CHECK (local_date IS NULL OR local_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
    activity_type    TEXT CHECK (activity_type IS NULL OR activity_type IN
        ('running', 'walking', 'cycling', 'swimming', 'strength_training', 'hiit',
         'yoga', 'hiking', 'rowing', 'elliptical', 'other')),
    fingerprint      TEXT NOT NULL CHECK (length(fingerprint) = 64),
    extensions_json  TEXT NOT NULL DEFAULT '{}',
    received_at      TEXT NOT NULL,
    lifecycle_state  TEXT NOT NULL DEFAULT 'accepted' CHECK (lifecycle_state IN ('accepted')),
    deleted_at       TEXT,
    revision         INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
    UNIQUE (household_id, id),
    FOREIGN KEY (household_id, binding_id)
        REFERENCES health_bindings (household_id, id),
    FOREIGN KEY (owner_user_id, household_id)
        REFERENCES household_memberships (user_id, household_id)
);
INSERT INTO health_events_new SELECT * FROM health_events;
DROP TABLE health_events;
ALTER TABLE health_events_new RENAME TO health_events;
CREATE INDEX idx_health_events_owner_sort
    ON health_events (household_id, owner_user_id, start_at_utc DESC, id ASC);
CREATE INDEX idx_health_events_measured_at
    ON health_events (household_id, owner_user_id, measured_at_utc);
CREATE INDEX idx_health_events_kind
    ON health_events (household_id, owner_user_id, kind);
CREATE INDEX idx_health_events_local_date
    ON health_events (household_id, owner_user_id, local_date);

CREATE TABLE health_event_values_new (
    event_id        TEXT NOT NULL,
    ordinal         INTEGER NOT NULL CHECK (ordinal >= 1),
    metric_id       TEXT NOT NULL CHECK (metric_id IN
        ('weight', 'steps', 'active_energy', 'distance', 'workout_duration',
         'sleep_asleep_duration', 'sleep_in_bed_duration',
         'dietary_energy', 'dietary_carbohydrates', 'dietary_fat_total',
         'dietary_protein')),
    presence_status TEXT NOT NULL CHECK (presence_status IN
        ('reported', 'missing', 'unsupported', 'not_applicable', 'unreadable', 'sentinel_missing')),
    value_decimal   TEXT,
    value_scaled    INTEGER,
    unit            TEXT,
    scale           INTEGER,
    PRIMARY KEY (event_id, ordinal),
    CHECK ((presence_status = 'reported' AND value_decimal IS NOT NULL
            AND value_scaled IS NOT NULL AND unit IS NOT NULL AND scale IS NOT NULL)
        OR (presence_status <> 'reported' AND value_decimal IS NULL
            AND value_scaled IS NULL AND unit IS NULL AND scale IS NULL)),
    CHECK (presence_status <> 'reported' OR (
        (metric_id = 'weight' AND unit = 'kg' AND scale = 1000)
        OR (metric_id = 'steps' AND unit = '{count}' AND scale = 1)
        OR (metric_id IN ('active_energy') AND unit = 'kcal' AND scale = 1000)
        OR (metric_id = 'distance' AND unit = 'km' AND scale = 1000)
        OR (metric_id = 'workout_duration' AND unit = 's' AND scale = 1)
        OR (metric_id IN ('sleep_asleep_duration', 'sleep_in_bed_duration')
            AND unit = 's' AND scale = 1)
        OR (metric_id IN ('dietary_energy') AND unit = 'kcal' AND scale = 1000)
        OR (metric_id IN ('dietary_carbohydrates', 'dietary_fat_total', 'dietary_protein')
            AND unit = 'g' AND scale = 1000))),
    FOREIGN KEY (event_id) REFERENCES health_events (id)
);
INSERT INTO health_event_values_new SELECT * FROM health_event_values;
DROP TABLE health_event_values;
ALTER TABLE health_event_values_new RENAME TO health_event_values;
CREATE INDEX idx_health_event_values_metric
    ON health_event_values (metric_id, event_id);

PRAGMA foreign_keys = ON;

-- +goose Down
-- +goose NO TRANSACTION
-- Rollback removes the admitted vocabulary: nutrition events (with their
-- value and idempotency rows) are deleted, then both tables are rebuilt
-- with the pre-addendum CHECK lists. All other rows are preserved.
PRAGMA foreign_keys = OFF;

DELETE FROM health_event_values
 WHERE metric_id IN ('dietary_energy', 'dietary_carbohydrates',
                     'dietary_fat_total', 'dietary_protein');
DELETE FROM health_event_idempotency
 WHERE event_id IN (SELECT id FROM health_events
                    WHERE kind = 'nutrition_daily_aggregate');
DELETE FROM health_events WHERE kind = 'nutrition_daily_aggregate';

CREATE TABLE health_events_old (
    id               TEXT PRIMARY KEY,
    household_id     TEXT NOT NULL,
    owner_user_id    TEXT NOT NULL,
    binding_id       TEXT NOT NULL,
    origin_system    TEXT NOT NULL,
    acquired_via     TEXT NOT NULL,
    decoder_id       TEXT NOT NULL,
    contract_version TEXT NOT NULL,
    kind             TEXT NOT NULL CHECK (kind IN
        ('body_mass_observation', 'activity_sample', 'activity_daily_aggregate',
         'sleep_session', 'workout')),
    value_class      TEXT NOT NULL CHECK (value_class IN
        ('direct', 'provider_aggregate')),
    timezone         TEXT NOT NULL,
    offset_seconds   INTEGER NOT NULL CHECK (offset_seconds >= -50400 AND offset_seconds <= 50400),
    measured_at_utc  TEXT,
    start_at_utc     TEXT,
    end_at_utc       TEXT,
    local_date       TEXT CHECK (local_date IS NULL OR local_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
    activity_type    TEXT CHECK (activity_type IS NULL OR activity_type IN
        ('running', 'walking', 'cycling', 'swimming', 'strength_training', 'hiit',
         'yoga', 'hiking', 'rowing', 'elliptical', 'other')),
    fingerprint      TEXT NOT NULL CHECK (length(fingerprint) = 64),
    extensions_json  TEXT NOT NULL DEFAULT '{}',
    received_at      TEXT NOT NULL,
    lifecycle_state  TEXT NOT NULL DEFAULT 'accepted' CHECK (lifecycle_state IN ('accepted')),
    deleted_at       TEXT,
    revision         INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
    UNIQUE (household_id, id),
    FOREIGN KEY (household_id, binding_id)
        REFERENCES health_bindings (household_id, id),
    FOREIGN KEY (owner_user_id, household_id)
        REFERENCES household_memberships (user_id, household_id)
);
INSERT INTO health_events_old SELECT * FROM health_events;
DROP TABLE health_events;
ALTER TABLE health_events_old RENAME TO health_events;
CREATE INDEX idx_health_events_owner_sort
    ON health_events (household_id, owner_user_id, start_at_utc DESC, id ASC);
CREATE INDEX idx_health_events_measured_at
    ON health_events (household_id, owner_user_id, measured_at_utc);
CREATE INDEX idx_health_events_kind
    ON health_events (household_id, owner_user_id, kind);
CREATE INDEX idx_health_events_local_date
    ON health_events (household_id, owner_user_id, local_date);

CREATE TABLE health_event_values_old (
    event_id        TEXT NOT NULL,
    ordinal         INTEGER NOT NULL CHECK (ordinal >= 1),
    metric_id       TEXT NOT NULL CHECK (metric_id IN
        ('weight', 'steps', 'active_energy', 'distance', 'workout_duration',
         'sleep_asleep_duration', 'sleep_in_bed_duration')),
    presence_status TEXT NOT NULL CHECK (presence_status IN
        ('reported', 'missing', 'unsupported', 'not_applicable', 'unreadable', 'sentinel_missing')),
    value_decimal   TEXT,
    value_scaled    INTEGER,
    unit            TEXT,
    scale           INTEGER,
    PRIMARY KEY (event_id, ordinal),
    CHECK ((presence_status = 'reported' AND value_decimal IS NOT NULL
            AND value_scaled IS NOT NULL AND unit IS NOT NULL AND scale IS NOT NULL)
        OR (presence_status <> 'reported' AND value_decimal IS NULL
            AND value_scaled IS NULL AND unit IS NULL AND scale IS NULL)),
    CHECK (presence_status <> 'reported' OR (
        (metric_id = 'weight' AND unit = 'kg' AND scale = 1000)
        OR (metric_id = 'steps' AND unit = '{count}' AND scale = 1)
        OR (metric_id IN ('active_energy') AND unit = 'kcal' AND scale = 1000)
        OR (metric_id = 'distance' AND unit = 'km' AND scale = 1000)
        OR (metric_id = 'workout_duration' AND unit = 's' AND scale = 1)
        OR (metric_id IN ('sleep_asleep_duration', 'sleep_in_bed_duration')
            AND unit = 's' AND scale = 1))),
    FOREIGN KEY (event_id) REFERENCES health_events (id)
);
INSERT INTO health_event_values_old SELECT * FROM health_event_values;
DROP TABLE health_event_values;
ALTER TABLE health_event_values_old RENAME TO health_event_values;
CREATE INDEX idx_health_event_values_metric
    ON health_event_values (metric_id, event_id);

PRAGMA foreign_keys = ON;