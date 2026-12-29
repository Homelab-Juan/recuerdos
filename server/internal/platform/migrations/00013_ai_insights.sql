-- AI insights: explicitly saved AI answers with their provenance
-- (DOMAIN_MODEL §5.3, ADR 0019 Slice 2b). Ephemeral answers are not
-- insights until saved; visibility never exceeds the requester's rights
-- over the cited sources; AI outputs stay excluded from deterministic
-- aggregates (DATA_GOVERNANCE §8).

-- +goose Up

CREATE TABLE IF NOT EXISTS ai_insights (
    id TEXT PRIMARY KEY,
    household_id TEXT NOT NULL,
    requested_by TEXT NOT NULL,
    question TEXT NOT NULL,
    response_text TEXT NOT NULL,
    provider_class TEXT NOT NULL CHECK (provider_class IN ('homelab-llm', 'deterministic', 'external')),
    model_id TEXT NOT NULL DEFAULT '',
    scope_digest TEXT NOT NULL,
    scope_labels TEXT NOT NULL DEFAULT '[]',
    source_refs TEXT NOT NULL DEFAULT '{}',
    sync_snapshot TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL,
    FOREIGN KEY (requested_by, household_id) REFERENCES household_memberships (user_id, household_id)
);
CREATE INDEX IF NOT EXISTS idx_ai_insights_owner
    ON ai_insights (household_id, requested_by, created_at DESC);

-- +goose Down

DROP TABLE IF EXISTS ai_insights;
