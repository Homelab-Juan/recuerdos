-- ADR 0027 D6 M7: the background review records — the review plane's
-- durable output. The harness DELEGATES review work to a background
-- worker (the run queue + the per-process cap ARE the scheduler — no
-- second lane); the worker stamps a verdict record per target. The
-- records are DATA, never authority (AI_ARCHITECTURE §5.1): anything
-- actionable rides the EXISTING decision doors (proposal resolve,
-- memory approve/reject, warning ack) — a review never mutates by
-- itself.
--
-- Owner-scoped like every plane (household_id + owner_user_id on every
-- query — belt and suspenders over the routes' principal middleware);
-- the partner's view is hidden ≡ missing (ErrReviewNotFound). UNIQUE
-- per (household, owner, target_kind, target_id): one record per
-- target — the target IS the key (no idempotency row needed; a retry
-- replaces a FAILED record, an ok record is replayed as-is).
--
-- A failed review is a RECORD (state=failed + failure_class), never a
-- silent pass: the honest absence is distinguishable from "not yet
-- reviewed" (row absent). Every record that reached a provider carries
-- the model/version stamp (provider_class + model_id) like every eval
-- artifact; a queue-timeout record (the worker never ran) carries
-- neither — the record says exactly what happened.

-- +goose Up

CREATE TABLE ai_reviews (
    id             TEXT PRIMARY KEY,
    household_id   TEXT NOT NULL REFERENCES households (id),
    owner_user_id  TEXT NOT NULL REFERENCES users (id),
    target_kind    TEXT NOT NULL, -- "proposal" | "run"
    target_id      TEXT NOT NULL,
    state          TEXT NOT NULL, -- "ok" | "failed"
    verdict        TEXT NOT NULL DEFAULT '', -- supports | concerns | unclear ("" when failed)
    flags          TEXT NOT NULL DEFAULT '[]', -- JSON array of {kind, note}
    note           TEXT NOT NULL DEFAULT '',
    provider_class TEXT NOT NULL DEFAULT '',
    model_id       TEXT NOT NULL DEFAULT '',
    failure_class  TEXT NOT NULL DEFAULT '',
    created_at     TEXT NOT NULL,
    updated_at     TEXT NOT NULL,
    UNIQUE (household_id, owner_user_id, target_kind, target_id)
);

CREATE INDEX idx_ai_reviews_owner ON ai_reviews (household_id, owner_user_id);

-- +goose Down

DROP TABLE ai_reviews;
