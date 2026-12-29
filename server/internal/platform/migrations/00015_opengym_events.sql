-- +goose Up

-- at least once with a stable delivery id; the primary key IS the
-- idempotency key (a retry of a delivery lands on the same row and is
-- reported as a duplicate, never stored twice). The payload is the
-- envelope verbatim — the mirror records what openGym said, and the
-- training/health surfaces decide later what to read from it.
--
-- household_id is the owner scope when exactly one household membership
-- exists (ADR 0025 D4: openGym profiles map 1:1 to the Recuerdos
-- principal); NULL while the instance is ambiguous, never guessed.

CREATE TABLE opengym_webhook_events (
    delivery_id   TEXT PRIMARY KEY,
    household_id  TEXT,
    event_type    TEXT NOT NULL CHECK (event_type IN
        ('workout.started', 'workout.finished', 'workout.pr', 'weighin.logged')),
    test_event    INTEGER NOT NULL DEFAULT 0 CHECK (test_event IN (0, 1)),
    workout_id    TEXT,
    workout_name  TEXT,
    local_date    TEXT,
    payload       TEXT NOT NULL,
    received_at   TEXT NOT NULL
);

CREATE INDEX idx_opengym_events_owner_time
    ON opengym_webhook_events (household_id, received_at DESC, delivery_id DESC);

-- +goose Down
DROP TABLE IF EXISTS opengym_webhook_events;
