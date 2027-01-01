-- +goose Up
-- ADR 0035 Health events v2: additive owner-scoped tables for the
-- HealthKit activity/sleep/workout/body-mass contract (route
-- POST /api/v1/health/events, contractVersion "2.0"). Purely additive:
-- the frozen v1 health tables (00005/00006/00007) are untouched.
-- All timestamps are RFC3339 UTC TEXT in fixed nine-digit fractional
-- seconds ("2006-01-02T15:04:05.000000000Z"), which is valid RFC3339
-- and lexicographically ordered (== chronological), so the owner-scoped
-- keyset list over COALESCE(measured_at_utc, start_at_utc) is exact.
-- Fingerprints are 64-char lowercase SHA-256 hex TEXT (the task's
-- additive shape; v1 keeps its 32-byte BLOBs).

CREATE TABLE health_events (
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
-- Owner-scoped list ordering: sort instant DESC, id ASC. Point events
-- (body_mass_observation) carry measured_at_utc; span events carry
-- start_at_utc. Reads order by COALESCE(measured_at_utc, start_at_utc);
-- fixed-width timestamps make the text comparison chronological.
CREATE INDEX idx_health_events_owner_sort
    ON health_events (household_id, owner_user_id, start_at_utc DESC, id ASC);
CREATE INDEX idx_health_events_measured_at
    ON health_events (household_id, owner_user_id, measured_at_utc);
CREATE INDEX idx_health_events_kind
    ON health_events (household_id, owner_user_id, kind);
CREATE INDEX idx_health_events_local_date
    ON health_events (household_id, owner_user_id, local_date);

CREATE TABLE health_event_values (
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
CREATE INDEX idx_health_event_values_metric
    ON health_event_values (metric_id, event_id);

CREATE TABLE health_event_stages (
    event_id     TEXT NOT NULL,
    ordinal      INTEGER NOT NULL CHECK (ordinal >= 1),
    stage        TEXT NOT NULL CHECK (stage IN
        ('in_bed', 'asleep_unspecified', 'asleep_core', 'asleep_deep', 'asleep_rem', 'awake')),
    start_at_utc TEXT NOT NULL,
    end_at_utc   TEXT NOT NULL,
    PRIMARY KEY (event_id, ordinal),
    CHECK (end_at_utc > start_at_utc),
    FOREIGN KEY (event_id) REFERENCES health_events (id)
);

CREATE TABLE health_event_idempotency (
    owner_user_id   TEXT NOT NULL,
    operation       TEXT NOT NULL CHECK (operation = 'health.event.create'),
    event_id        TEXT NOT NULL,
    fingerprint     TEXT NOT NULL CHECK (length(fingerprint) = 64),
    response_status INTEGER NOT NULL,
    received_at     TEXT NOT NULL,
    PRIMARY KEY (owner_user_id, operation, event_id)
);

-- +goose Down
DROP TABLE health_event_idempotency;
DROP TABLE health_event_stages;
DROP TABLE health_event_values;
DROP TABLE health_events;