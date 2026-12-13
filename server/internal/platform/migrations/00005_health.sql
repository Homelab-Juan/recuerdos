-- +goose Up
-- M10.6 Health persistence (ADR 0013/0014 as amended by the M10.6 gate
-- assessment; DOMAIN_MODEL §5.2; API_CONTRACT §3.6). Health-specific
-- tables only — no generic integration core, no raw-payload archive.
-- All timestamps are RFC3339Nano UTC TEXT. SHA-256 digests are fixed
-- 32-byte BLOBs. Finite vocabularies are constrained TEXT. Event IDs
-- are client UUIDs verbatim; server-generated IDs are UUIDv4 strings.
-- Idempotency retention is indefinite in v1; there is no hard purge.

CREATE TABLE health_bindings (
    id            TEXT PRIMARY KEY,
    household_id  TEXT NOT NULL REFERENCES households (id),
    owner_user_id TEXT NOT NULL,
    origin_system TEXT NOT NULL CHECK (origin_system = 'okok'),
    slot_digest   BLOB CHECK (slot_digest IS NULL OR length (slot_digest) = 32),
    state         TEXT NOT NULL CHECK (state IN ('active', 'unmapped', 'revoked')),
    created_at    TEXT NOT NULL,
    updated_at    TEXT NOT NULL,
    revoked_at    TEXT,
    UNIQUE (household_id, id),
    CHECK ((state = 'active' AND revoked_at IS NULL)
        OR (state <> 'active' AND revoked_at IS NOT NULL)),
    FOREIGN KEY (owner_user_id, household_id)
        REFERENCES household_memberships (user_id, household_id)
);
-- One active binding per owner per origin, and per enrolled slot.
CREATE UNIQUE INDEX ux_health_bindings_active_owner
    ON health_bindings (household_id, owner_user_id, origin_system)
    WHERE state = 'active';
CREATE UNIQUE INDEX ux_health_bindings_active_slot
    ON health_bindings (household_id, origin_system, slot_digest)
    WHERE state = 'active' AND slot_digest IS NOT NULL;

CREATE TABLE health_device_credentials (
    id                TEXT PRIMARY KEY,
    household_id      TEXT NOT NULL,
    owner_user_id     TEXT NOT NULL,
    binding_id        TEXT NOT NULL,
    credential_digest BLOB NOT NULL CHECK (length (credential_digest) = 32),
    state             TEXT NOT NULL CHECK (state IN ('active', 'revoked')),
    created_at        TEXT NOT NULL,
    last_used_at      TEXT,
    revoked_at        TEXT,
    UNIQUE (credential_digest),
    CHECK ((state = 'active' AND revoked_at IS NULL)
        OR (state = 'revoked' AND revoked_at IS NOT NULL)),
    FOREIGN KEY (household_id, binding_id)
        REFERENCES health_bindings (household_id, id),
    FOREIGN KEY (owner_user_id, household_id)
        REFERENCES household_memberships (user_id, household_id)
);
CREATE UNIQUE INDEX ux_health_credentials_active_binding
    ON health_device_credentials (binding_id) WHERE state = 'active';
CREATE INDEX idx_health_credentials_owner
    ON health_device_credentials (household_id, owner_user_id);

CREATE TABLE health_pairing_tokens (
    id            TEXT PRIMARY KEY,
    household_id  TEXT NOT NULL,
    owner_user_id TEXT NOT NULL,
    token_digest  BLOB NOT NULL UNIQUE CHECK (length (token_digest) = 32),
    state         TEXT NOT NULL CHECK (state IN ('active', 'consumed', 'revoked')),
    created_at    TEXT NOT NULL,
    expires_at    TEXT NOT NULL,
    consumed_at   TEXT,
    revoked_at    TEXT,
    CHECK (expires_at > created_at),
    CHECK ((state = 'active' AND consumed_at IS NULL AND revoked_at IS NULL)
        OR (state = 'consumed' AND consumed_at IS NOT NULL AND revoked_at IS NULL)
        OR (state = 'revoked' AND revoked_at IS NOT NULL AND consumed_at IS NULL)),
    FOREIGN KEY (owner_user_id, household_id)
        REFERENCES household_memberships (user_id, household_id)
);
-- At most one active unconsumed pairing token per owner.
CREATE UNIQUE INDEX ux_health_pairing_active_owner
    ON health_pairing_tokens (owner_user_id) WHERE state = 'active';

CREATE TABLE health_measurement_events (
    id                        TEXT PRIMARY KEY,
    household_id              TEXT NOT NULL,
    owner_user_id             TEXT NOT NULL,
    source_binding_id         TEXT NOT NULL,
    event_kind                TEXT NOT NULL CHECK (event_kind = 'weigh_in'),
    attribution_status        TEXT NOT NULL CHECK (attribution_status IN
        ('confirmed_subject', 'bound_profile_asserted', 'manual_entry', 'legacy_single_profile_confirmed')),
    origin_system             TEXT NOT NULL CHECK (origin_system = 'okok'),
    acquired_via              TEXT NOT NULL CHECK (acquired_via IN
        ('native_ios_app', 'file_import', 'manual_entry', 'integration')),
    contract_version          TEXT NOT NULL,
    decoder_version           TEXT,
    normalization_version     TEXT NOT NULL CHECK (normalization_version = 'v1'),
    derivation_version        TEXT NOT NULL DEFAULT 'v1',
    provenance_epoch          TEXT NOT NULL CHECK (provenance_epoch IN ('stamped', 'legacy')),
    measured_at_utc           TEXT,
    measured_local            TEXT,
    measured_timezone         TEXT,
    measured_offset_seconds   INTEGER CHECK (measured_offset_seconds IS NULL
        OR (measured_offset_seconds >= -43200 AND measured_offset_seconds <= 50400)),
    time_basis                TEXT NOT NULL CHECK (time_basis IN
        ('instant_reported', 'derived_from_local')),
    time_derivation_status    TEXT NOT NULL CHECK (time_derivation_status IN
        ('none_known', 'derived', 'dst_gap', 'dst_ambiguous', 'offset_mismatch', 'offset_timezone_mismatch')),
    timestamp_disagreement    INTEGER NOT NULL DEFAULT 0 CHECK (timestamp_disagreement IN (0, 1)),
    future_at_ingest          INTEGER NOT NULL DEFAULT 0 CHECK (future_at_ingest IN (0, 1)),
    epoch_suspect             INTEGER NOT NULL DEFAULT 0 CHECK (epoch_suspect IN (0, 1)),
    client_created_at         TEXT,
    device_class_reported     TEXT,
    slot_digest               BLOB CHECK (slot_digest IS NULL OR length (slot_digest) = 32),
    payload_fingerprint       BLOB NOT NULL CHECK (length (payload_fingerprint) = 32),
    extensions_canonical      TEXT CHECK (extensions_canonical IS NULL OR length (extensions_canonical) <= 8192),
    lifecycle_state           TEXT NOT NULL DEFAULT 'accepted' CHECK (lifecycle_state IN
        ('accepted', 'owner_deleted', 'manual_deleted')),
    deleted_at                TEXT,
    deletion_provenance       TEXT CHECK (deletion_provenance IS NULL
        OR deletion_provenance IN ('owner_deleted', 'manual_deleted')),
    created_at                TEXT NOT NULL,
    updated_at                TEXT NOT NULL,
    revision                  INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
    UNIQUE (household_id, id),
    CHECK ((lifecycle_state = 'accepted' AND deleted_at IS NULL AND deletion_provenance IS NULL)
        OR (lifecycle_state = 'owner_deleted' AND deleted_at IS NOT NULL AND deletion_provenance = 'owner_deleted')
        OR (lifecycle_state = 'manual_deleted' AND deleted_at IS NOT NULL AND deletion_provenance = 'manual_deleted')),
    FOREIGN KEY (household_id, source_binding_id)
        REFERENCES health_bindings (household_id, id),
    FOREIGN KEY (owner_user_id, household_id)
        REFERENCES household_memberships (user_id, household_id)
);
CREATE INDEX idx_health_events_owner_time
    ON health_measurement_events (owner_user_id, measured_at_utc DESC, created_at DESC, id ASC);
CREATE INDEX idx_health_events_household_owner
    ON health_measurement_events (household_id, owner_user_id);

CREATE TABLE health_metric_values (
    event_id                TEXT NOT NULL,
    household_id            TEXT NOT NULL,
    canonical_metric_id     TEXT NOT NULL CHECK (canonical_metric_id IN
        ('weight', 'impedance', 'body_fat_percent', 'water_percent', 'muscle_percent',
         'protein_percent', 'bone_mass', 'lean_body_mass', 'basal_metabolic_rate',
         'visceral_fat_index', 'metabolic_age')),
    value_class             TEXT NOT NULL CHECK (value_class IN
        ('direct', 'client_calculated', 'vendor_formula_index')),
    presence_status         TEXT NOT NULL CHECK (presence_status IN
        ('reported', 'missing', 'unsupported', 'not_applicable', 'unreadable', 'sentinel_missing')),
    original_value_text     TEXT,
    original_unit           TEXT,
    normalized_value_scaled INTEGER,
    normalized_unit         TEXT,
    normalization_version   TEXT NOT NULL CHECK (normalization_version = 'v1'),
    calculation_location    TEXT NOT NULL CHECK (calculation_location IN
        ('none', 'native_client', 'recuerdos_server', 'unknown_legacy')),
    calculator_id           TEXT NOT NULL,
    decoder_id              TEXT NOT NULL,
    PRIMARY KEY (event_id, canonical_metric_id),
    CHECK ((presence_status = 'reported' AND original_value_text IS NOT NULL
            AND normalized_value_scaled IS NOT NULL)
        OR (presence_status <> 'reported' AND original_value_text IS NULL
            AND original_unit IS NULL AND normalized_value_scaled IS NULL
            AND normalized_unit IS NULL)),
    CHECK (presence_status <> 'reported' OR normalized_unit IS NOT 'unitless'),
    CHECK ((canonical_metric_id IN ('weight', 'impedance') AND value_class = 'direct')
        OR (canonical_metric_id IN ('visceral_fat_index', 'metabolic_age') AND value_class = 'vendor_formula_index')
        OR (canonical_metric_id NOT IN ('weight', 'impedance', 'visceral_fat_index', 'metabolic_age')
            AND value_class = 'client_calculated')),
    CHECK (presence_status <> 'reported' OR (
        (canonical_metric_id IN ('weight', 'bone_mass', 'lean_body_mass') AND normalized_unit = 'kg')
        OR (canonical_metric_id = 'impedance' AND normalized_unit = 'Ohm')
        OR (canonical_metric_id IN ('body_fat_percent', 'water_percent', 'muscle_percent', 'protein_percent')
            AND normalized_unit = '%')
        OR (canonical_metric_id = 'basal_metabolic_rate' AND normalized_unit = 'kcal')
        OR (canonical_metric_id IN ('visceral_fat_index', 'metabolic_age') AND normalized_unit IS NULL))),
    FOREIGN KEY (household_id, event_id)
        REFERENCES health_measurement_events (household_id, id)
);
CREATE INDEX idx_health_values_kind_event
    ON health_metric_values (canonical_metric_id, event_id);

CREATE TABLE health_profile_snapshots (
    event_id                  TEXT PRIMARY KEY,
    household_id              TEXT NOT NULL,
    owner_user_id             TEXT NOT NULL,
    disposition               TEXT NOT NULL CHECK (disposition IN
        ('complete_for_source', 'missing', 'not_applicable', 'partial')),
    age_years                 INTEGER CHECK (age_years IS NULL OR age_years >= 0),
    sex_category              TEXT,
    sex_encoding              TEXT,
    height_value_text         TEXT,
    height_unit               TEXT,
    height_normalized_mm      INTEGER,
    profile_config_status     TEXT CHECK (profile_config_status IS NULL OR profile_config_status IN
        ('user_configured', 'app_default_fabricated', 'unknown_legacy')),
    unit_preferences_reported TEXT,
    activity_level_reported   TEXT,
    athlete_mode_reported     TEXT,
    snapshot_source           TEXT NOT NULL CHECK (snapshot_source IN
        ('device_app_profile', 'manual_entry', 'unknown')),
    CHECK ((sex_category IS NULL AND sex_encoding IS NULL)
        OR (sex_category IS NOT NULL AND sex_encoding IS NOT NULL)),
    CHECK (disposition NOT IN ('missing', 'not_applicable')
        OR (age_years IS NULL AND sex_category IS NULL AND sex_encoding IS NULL
            AND height_value_text IS NULL AND height_unit IS NULL
            AND height_normalized_mm IS NULL AND profile_config_status IS NULL
            AND unit_preferences_reported IS NULL AND activity_level_reported IS NULL
            AND athlete_mode_reported IS NULL)),
    CHECK (disposition <> 'complete_for_source'
        OR (age_years IS NOT NULL AND sex_category IS NOT NULL AND sex_encoding IS NOT NULL
            AND height_value_text IS NOT NULL AND height_unit IS NOT NULL
            AND profile_config_status IS NOT NULL)),
    FOREIGN KEY (household_id, event_id)
        REFERENCES health_measurement_events (household_id, id),
    FOREIGN KEY (owner_user_id, household_id)
        REFERENCES household_memberships (user_id, household_id)
);

CREATE TABLE health_idempotency (
    principal_user_id TEXT NOT NULL,
    household_id      TEXT NOT NULL,
    operation         TEXT NOT NULL CHECK (operation = 'health.measurement_event.create'),
    event_id          TEXT NOT NULL,
    fingerprint       BLOB NOT NULL CHECK (length (fingerprint) = 32),
    state             TEXT NOT NULL DEFAULT 'accepted' CHECK (state IN ('accepted', 'tombstoned')),
    created_at        TEXT NOT NULL,
    PRIMARY KEY (principal_user_id, operation, event_id),
    UNIQUE (event_id),
    FOREIGN KEY (principal_user_id, household_id)
        REFERENCES household_memberships (user_id, household_id)
);

-- +goose Down
DROP TABLE health_idempotency;
DROP TABLE health_profile_snapshots;
DROP TABLE health_metric_values;
DROP TABLE health_measurement_events;
DROP TABLE health_pairing_tokens;
DROP TABLE health_device_credentials;
DROP TABLE health_bindings;
