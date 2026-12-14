-- +goose NO TRANSACTION
-- +goose Up
-- ADR 0016: OkOK cloud pull provider. health_bindings,
-- health_measurement_events and health_metric_values are rebuilt
-- with relaxed CHECKs admitting the cloud provenance vocabulary
-- (origin 'okok_cloud', acquired_via 'okok_cloud_api',
-- provenance_epoch 'cloud', time_basis 'local_unzoned',
-- calculation_location 'vendor_cloud'); all other constraints are
-- byte-identical to 00005. Plus health_cloud_links: one subject-
-- confirmed link per (household, owner, provider) and per external
-- role. Rebuild follows the 00004 pattern (foreign_keys OFF,
-- legacy_alter_table ON, manual transaction); existing rows are
-- copied verbatim.

PRAGMA foreign_keys=OFF;
PRAGMA legacy_alter_table=ON;
BEGIN;

CREATE TABLE health_bindings_new (
    id            TEXT PRIMARY KEY,
    household_id  TEXT NOT NULL REFERENCES households (id),
    owner_user_id TEXT NOT NULL,
    origin_system TEXT NOT NULL CHECK (origin_system IN ('okok', 'okok_cloud')),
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
INSERT INTO health_bindings_new (id, household_id, owner_user_id, origin_system, slot_digest, state, created_at, updated_at, revoked_at)
    SELECT id, household_id, owner_user_id, origin_system, slot_digest, state, created_at, updated_at, revoked_at FROM health_bindings;
DROP TABLE health_bindings;
ALTER TABLE health_bindings_new RENAME TO health_bindings;
CREATE UNIQUE INDEX ux_health_bindings_active_owner
    ON health_bindings (household_id, owner_user_id, origin_system)
    WHERE state = 'active';
CREATE UNIQUE INDEX ux_health_bindings_active_slot
    ON health_bindings (household_id, origin_system, slot_digest)
    WHERE state = 'active' AND slot_digest IS NOT NULL;

CREATE TABLE health_measurement_events_new (
    id                        TEXT PRIMARY KEY,
    household_id              TEXT NOT NULL,
    owner_user_id             TEXT NOT NULL,
    source_binding_id         TEXT NOT NULL,
    event_kind                TEXT NOT NULL CHECK (event_kind = 'weigh_in'),
    attribution_status        TEXT NOT NULL CHECK (attribution_status IN
        ('confirmed_subject', 'bound_profile_asserted', 'manual_entry', 'legacy_single_profile_confirmed')),
    origin_system             TEXT NOT NULL CHECK (origin_system IN ('okok', 'okok_cloud')),
    acquired_via              TEXT NOT NULL CHECK (acquired_via IN
        ('native_ios_app', 'file_import', 'manual_entry', 'integration', 'okok_cloud_api')),
    contract_version          TEXT NOT NULL,
    decoder_version           TEXT,
    normalization_version     TEXT NOT NULL CHECK (normalization_version = 'v1'),
    derivation_version        TEXT NOT NULL DEFAULT 'v1',
    provenance_epoch          TEXT NOT NULL CHECK (provenance_epoch IN ('stamped', 'legacy', 'cloud')),
    measured_at_utc           TEXT,
    measured_local            TEXT,
    measured_timezone         TEXT,
    measured_offset_seconds   INTEGER CHECK (measured_offset_seconds IS NULL
        OR (measured_offset_seconds >= -43200 AND measured_offset_seconds <= 50400)),
    time_basis                TEXT NOT NULL CHECK (time_basis IN
        ('instant_reported', 'derived_from_local', 'local_unzoned')),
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
INSERT INTO health_measurement_events_new (id, household_id, owner_user_id, source_binding_id, event_kind, attribution_status, origin_system, acquired_via, contract_version, decoder_version, normalization_version, derivation_version, provenance_epoch, measured_at_utc, measured_local, measured_timezone, measured_offset_seconds, time_basis, time_derivation_status, timestamp_disagreement, future_at_ingest, epoch_suspect, client_created_at, device_class_reported, slot_digest, payload_fingerprint, extensions_canonical, lifecycle_state, deleted_at, deletion_provenance, created_at, updated_at, revision)
    SELECT id, household_id, owner_user_id, source_binding_id, event_kind, attribution_status, origin_system, acquired_via, contract_version, decoder_version, normalization_version, derivation_version, provenance_epoch, measured_at_utc, measured_local, measured_timezone, measured_offset_seconds, time_basis, time_derivation_status, timestamp_disagreement, future_at_ingest, epoch_suspect, client_created_at, device_class_reported, slot_digest, payload_fingerprint, extensions_canonical, lifecycle_state, deleted_at, deletion_provenance, created_at, updated_at, revision FROM health_measurement_events;
DROP TABLE health_measurement_events;
ALTER TABLE health_measurement_events_new RENAME TO health_measurement_events;
CREATE INDEX idx_health_events_owner_time
    ON health_measurement_events (owner_user_id, measured_at_utc DESC, created_at DESC, id ASC);
CREATE INDEX idx_health_events_household_owner
    ON health_measurement_events (household_id, owner_user_id);

CREATE TABLE health_metric_values_new (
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
        ('none', 'native_client', 'recuerdos_server', 'vendor_cloud', 'unknown_legacy')),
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
INSERT INTO health_metric_values_new (event_id, household_id, canonical_metric_id, value_class, presence_status, original_value_text, original_unit, normalized_value_scaled, normalized_unit, normalization_version, calculation_location, calculator_id, decoder_id)
    SELECT event_id, household_id, canonical_metric_id, value_class, presence_status, original_value_text, original_unit, normalized_value_scaled, normalized_unit, normalization_version, calculation_location, calculator_id, decoder_id FROM health_metric_values;
DROP TABLE health_metric_values;
ALTER TABLE health_metric_values_new RENAME TO health_metric_values;
CREATE INDEX idx_health_values_kind_event
    ON health_metric_values (canonical_metric_id, event_id);

CREATE TABLE health_cloud_links (
    id                      TEXT PRIMARY KEY,
    household_id            TEXT NOT NULL,
    owner_user_id           TEXT NOT NULL,
    provider                TEXT NOT NULL CHECK (provider = 'okok_cloud'),
    binding_id              TEXT NOT NULL,
    external_role_id        INTEGER NOT NULL,
    external_role_nickname  TEXT,
    state                   TEXT NOT NULL CHECK (state IN ('active', 'revoked')),
    last_sync_at            TEXT,
    last_fetched            INTEGER,
    last_inserted           INTEGER,
    last_replayed           INTEGER,
    last_skipped            INTEGER,
    last_failed             INTEGER,
    created_at              TEXT NOT NULL,
    updated_at              TEXT NOT NULL,
    revoked_at              TEXT,
    UNIQUE (household_id, id),
    CHECK ((state = 'active' AND revoked_at IS NULL)
        OR (state <> 'active' AND revoked_at IS NOT NULL)),
    FOREIGN KEY (household_id, binding_id)
        REFERENCES health_bindings (household_id, id),
    FOREIGN KEY (owner_user_id, household_id)
        REFERENCES household_memberships (user_id, household_id)
);
CREATE UNIQUE INDEX ux_health_cloud_links_active_owner
    ON health_cloud_links (household_id, owner_user_id, provider)
    WHERE state = 'active';
CREATE UNIQUE INDEX ux_health_cloud_links_active_role
    ON health_cloud_links (provider, external_role_id)
    WHERE state = 'active';
CREATE INDEX idx_health_cloud_links_owner
    ON health_cloud_links (household_id, owner_user_id);

COMMIT;
PRAGMA legacy_alter_table=OFF;
PRAGMA foreign_keys=ON;

-- +goose Down
-- Rebuilds restore the 00005 strict CHECKs and drop the links
-- table. Fails (fail-closed) if cloud-provenance rows exist.

PRAGMA foreign_keys=OFF;
PRAGMA legacy_alter_table=ON;
BEGIN;
DROP TABLE health_cloud_links;

CREATE TABLE health_metric_values_old (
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
INSERT INTO health_metric_values_old (event_id, household_id, canonical_metric_id, value_class, presence_status, original_value_text, original_unit, normalized_value_scaled, normalized_unit, normalization_version, calculation_location, calculator_id, decoder_id)
    SELECT event_id, household_id, canonical_metric_id, value_class, presence_status, original_value_text, original_unit, normalized_value_scaled, normalized_unit, normalization_version, calculation_location, calculator_id, decoder_id FROM health_metric_values;
DROP TABLE health_metric_values;
ALTER TABLE health_metric_values_old RENAME TO health_metric_values;
CREATE INDEX idx_health_values_kind_event
    ON health_metric_values (canonical_metric_id, event_id);

CREATE TABLE health_measurement_events_old (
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
    payload_fingerprint       BLOB NOT NULL CHECK (payload_fingerprint IS NOT NULL AND length (payload_fingerprint) = 32),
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
INSERT INTO health_measurement_events_old (id, household_id, owner_user_id, source_binding_id, event_kind, attribution_status, origin_system, acquired_via, contract_version, decoder_version, normalization_version, derivation_version, provenance_epoch, measured_at_utc, measured_local, measured_timezone, measured_offset_seconds, time_basis, time_derivation_status, timestamp_disagreement, future_at_ingest, epoch_suspect, client_created_at, device_class_reported, slot_digest, payload_fingerprint, extensions_canonical, lifecycle_state, deleted_at, deletion_provenance, created_at, updated_at, revision)
    SELECT id, household_id, owner_user_id, source_binding_id, event_kind, attribution_status, origin_system, acquired_via, contract_version, decoder_version, normalization_version, derivation_version, provenance_epoch, measured_at_utc, measured_local, measured_timezone, measured_offset_seconds, time_basis, time_derivation_status, timestamp_disagreement, future_at_ingest, epoch_suspect, client_created_at, device_class_reported, slot_digest, payload_fingerprint, extensions_canonical, lifecycle_state, deleted_at, deletion_provenance, created_at, updated_at, revision FROM health_measurement_events;
DROP TABLE health_measurement_events;
ALTER TABLE health_measurement_events_old RENAME TO health_measurement_events;
CREATE INDEX idx_health_events_owner_time
    ON health_measurement_events (owner_user_id, measured_at_utc DESC, created_at DESC, id ASC);
CREATE INDEX idx_health_events_household_owner
    ON health_measurement_events (household_id, owner_user_id);

CREATE TABLE health_bindings_old (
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
INSERT INTO health_bindings_old (id, household_id, owner_user_id, origin_system, slot_digest, state, created_at, updated_at, revoked_at)
    SELECT id, household_id, owner_user_id, origin_system, slot_digest, state, created_at, updated_at, revoked_at FROM health_bindings;
DROP TABLE health_bindings;
ALTER TABLE health_bindings_old RENAME TO health_bindings;
CREATE UNIQUE INDEX ux_health_bindings_active_owner
    ON health_bindings (household_id, owner_user_id, origin_system)
    WHERE state = 'active';
CREATE UNIQUE INDEX ux_health_bindings_active_slot
    ON health_bindings (household_id, origin_system, slot_digest)
    WHERE state = 'active' AND slot_digest IS NOT NULL;

COMMIT;
PRAGMA legacy_alter_table=OFF;
PRAGMA foreign_keys=ON;
