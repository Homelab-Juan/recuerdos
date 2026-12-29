-- +goose Up

-- ADR 0026 S4: the Coach's server-owned records, per principal — the Go
-- replacement for the pod's data/coach/<uid>.json (jobs.js) plus the
-- client's undo ring (frontend lib/coach.js snapshots). The job pipeline
-- (single-flight per user, ≤2 concurrent, ten-minute budget, restart
-- orphans marked failed) lives here between jobs; `pending` is the one
-- proposal waiting for a decision (fourteen-day expiry, enforced lazily
-- on read); `history` is the capped job log (≤20 rows — the cadence's
-- reviewed-at source and the eta hint's durations); `snapshots` is the
-- undo ring (≤3, the unit of revert). The plan itself is NOT here: the
-- apply layer writes the engine document (migration 00016) and only the
-- decision record lives in this row. One row per principal (ADR 0025 D4:
-- profiles map 1:1 to the Recuerdos principal); the key is the owner
-- scope.

CREATE TABLE coach_records (
    household_id   TEXT NOT NULL,
    owner_user_id  TEXT NOT NULL,
    daily_date     TEXT,
    daily_count    INTEGER NOT NULL DEFAULT 0 CHECK (daily_count >= 0),
    current_job    TEXT,
    pending        TEXT,
    history        TEXT NOT NULL DEFAULT '[]',
    snapshots      TEXT NOT NULL DEFAULT '[]',
    updated_at     TEXT NOT NULL,
    PRIMARY KEY (household_id, owner_user_id),
    FOREIGN KEY (owner_user_id, household_id) REFERENCES household_memberships (user_id, household_id)
);

-- +goose Down
DROP TABLE IF EXISTS coach_records;
