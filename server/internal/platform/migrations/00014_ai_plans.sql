-- AI workout plans: the household record of AI-drafted, owner-confirmed
-- plans (AI_PERSONAL_TRAINER_ARCHITECTURE §6; ADR 0019 Slice 4, scoped by
-- ADR 0022 D4 — openGym's Coach owns the training UI, Recuerdos keeps the
-- household record). Versioned: every edit creates a new immutable
-- version with a revision guard (no silent LWW); an AI plan is
-- source='ai' and never enters training measurements or PR calculations.

-- +goose Up

CREATE TABLE IF NOT EXISTS ai_workout_plans (
    id TEXT PRIMARY KEY,
    household_id TEXT NOT NULL,
    owner_user_id TEXT NOT NULL,
    name TEXT NOT NULL,
    source TEXT NOT NULL DEFAULT 'ai' CHECK (source IN ('user','ai')),
    provider_class TEXT NOT NULL,
    model_id TEXT NOT NULL DEFAULT '',
    prompt_ref TEXT,
    status TEXT NOT NULL CHECK (status IN ('draft','accepted','archived','superseded')),
    revision INTEGER NOT NULL DEFAULT 1,
    deleted_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    accepted_at TEXT,
    UNIQUE (id, household_id, owner_user_id),
    FOREIGN KEY (owner_user_id, household_id) REFERENCES household_memberships (user_id, household_id)
);
CREATE INDEX IF NOT EXISTS idx_ai_plans_owner
    ON ai_workout_plans (household_id, owner_user_id, updated_at) WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS ai_workout_plan_versions (
    id TEXT PRIMARY KEY,
    household_id TEXT NOT NULL,
    owner_user_id TEXT NOT NULL,
    plan_id TEXT NOT NULL,
    revision INTEGER NOT NULL,
    name TEXT NOT NULL,
    plan_json TEXT NOT NULL,
    rationale_refs TEXT NOT NULL DEFAULT '[]',
    derivation_version INTEGER NOT NULL DEFAULT 0,
    catalogue_labels TEXT NOT NULL DEFAULT '[]',
    created_by TEXT NOT NULL,
    created_at TEXT NOT NULL,
    UNIQUE (plan_id, revision),
    FOREIGN KEY (plan_id, household_id, owner_user_id)
        REFERENCES ai_workout_plans (id, household_id, owner_user_id) ON DELETE CASCADE,
    FOREIGN KEY (created_by, household_id)
        REFERENCES household_memberships (user_id, household_id)
);

CREATE TABLE IF NOT EXISTS ai_plan_feedback (
    id TEXT PRIMARY KEY,
    household_id TEXT NOT NULL,
    owner_user_id TEXT NOT NULL,
    plan_id TEXT NOT NULL,
    body TEXT NOT NULL,
    created_at TEXT NOT NULL,
    FOREIGN KEY (plan_id, household_id, owner_user_id)
        REFERENCES ai_workout_plans (id, household_id, owner_user_id) ON DELETE CASCADE,
    FOREIGN KEY (owner_user_id, household_id)
        REFERENCES household_memberships (user_id, household_id)
);
CREATE INDEX IF NOT EXISTS idx_ai_plan_feedback_plan
    ON ai_plan_feedback (plan_id, household_id, created_at);

CREATE TABLE IF NOT EXISTS ai_idempotency (
    principal_user_id TEXT NOT NULL REFERENCES users (id),
    operation         TEXT NOT NULL,
    idem_key          TEXT NOT NULL,
    fingerprint       TEXT NOT NULL,
    result_id         TEXT NOT NULL,
    created_at        TEXT NOT NULL,
    PRIMARY KEY (principal_user_id, operation, idem_key)
);

-- +goose Down

DROP TABLE IF EXISTS ai_idempotency;
DROP TABLE IF EXISTS ai_plan_feedback;
DROP TABLE IF EXISTS ai_workout_plan_versions;
DROP TABLE IF EXISTS ai_workout_plans;
