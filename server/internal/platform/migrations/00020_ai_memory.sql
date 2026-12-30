-- ADR 0028 M3: the Personal Context memory plane. Items are IMMUTABLE
-- REVISIONS (ADR 0028 §1.3): one row per revision, grouped by topic_key,
-- linked by supersedes/superseded_by. Origin/provenance/confidence/
-- visibility are server-stamped columns — the model never supplies them
-- (§1.4/§1.6: origin is immutable per revision, visibility server-derived,
-- confidence on inferred items only). Owner-scoped like every harness
-- table (household_id + owner_user_id, FK on household_memberships): the
-- other household member sees none of it (hidden ≡ missing); SHARED
-- items carry household membership with attribution (§1.6). Status is
-- pending | live | rejected | superseded | deleted; "conflicting" and
-- "expired" are DERIVED states (two live rows on one topic; the validity
-- window past) — never statuses of their own. ai_memory_fts (FTS5, §2)
-- indexes LIVE items only: one row per live revision, purged on
-- rejection/supersession-purge/deletion; retrieval prefilters in SQL
-- before ranking/limit (§1.7). modernc.org/sqlite/vec stays unimported
-- (§2: no embeddings provider in the picture).

-- +goose Up

CREATE TABLE IF NOT EXISTS ai_memory_items (
    id TEXT PRIMARY KEY,
    household_id TEXT NOT NULL,
    owner_user_id TEXT NOT NULL,
    topic_key TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('profile', 'preference', 'fact',
        'goal', 'rule', 'constraint', 'habit')),
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending',
        'live', 'rejected', 'superseded', 'deleted')),
    revision INTEGER NOT NULL,
    origin TEXT NOT NULL CHECK (origin IN ('user_declared', 'ai_inferred')),
    -- Confidence applies to inferred items only (§1.5); user-declared
    -- items are asserted, never confidence-scored. The shape is a
    -- provisional discrete ordinal (M3 default — the ADR's open decision
    -- on scale/label shape stays open).
    confidence TEXT CHECK (confidence IS NULL OR confidence IN ('low', 'medium', 'high')),
    -- Server-derived (§1.6): private is owner-only; shared carries
    -- household membership with attribution. Inferred items default to
    -- private and the AI cannot change visibility.
    visibility TEXT NOT NULL DEFAULT 'private' CHECK (visibility IN ('private', 'shared')),
    -- The item's text. Purged to '' on supersession-purge and deletion
    -- (default 2: no history-permission mechanism in M3) — the row is
    -- the record, the text is the content.
    statement TEXT NOT NULL DEFAULT '',
    details TEXT NOT NULL DEFAULT '{}',
    domain_scope TEXT NOT NULL DEFAULT 'general' CHECK (domain_scope IN
        ('finance', 'health', 'training', 'general')),
    entity_refs TEXT NOT NULL DEFAULT '[]',
    valid_from TEXT,
    valid_until TEXT,
    supersedes TEXT,
    superseded_by TEXT,
    -- Provenance (§1.4): source kind, author, recording time, originating
    -- run/message/tool refs. Conversation deletion detaches the dangling
    -- message ref (§3); the run/conversation refs keep the tombstoned row.
    source_kind TEXT NOT NULL DEFAULT 'conversation',
    source_run_id TEXT NOT NULL DEFAULT '',
    source_conversation_id TEXT NOT NULL DEFAULT '',
    source_message_id TEXT NOT NULL DEFAULT '',
    source_tool TEXT NOT NULL DEFAULT '',
    recorded_at TEXT NOT NULL,
    -- The non-content deletion marker (§3): memory deletion leaves the
    -- row for propagation (fail-closed snapshots, derivative
    -- invalidation) — content purged, marker kept.
    deleted_at TEXT,
    updated_at TEXT NOT NULL,
    UNIQUE (id, household_id, owner_user_id),
    FOREIGN KEY (owner_user_id, household_id) REFERENCES household_memberships (user_id, household_id)
);

CREATE INDEX IF NOT EXISTS idx_ai_memory_topic
    ON ai_memory_items (household_id, owner_user_id, topic_key, status);
CREATE INDEX IF NOT EXISTS idx_ai_memory_review
    ON ai_memory_items (household_id, owner_user_id, status, recorded_at);

-- FTS5 (§2): the v1 retrieval index — one row per LIVE revision.
-- item_id is UNINDEXED (the join key, never searched); statement is the
-- searched column. Purged whenever a revision stops being live.
CREATE VIRTUAL TABLE IF NOT EXISTS ai_memory_fts USING fts5(item_id UNINDEXED, statement);

-- +goose Down

DROP TABLE IF EXISTS ai_memory_fts;
DROP TABLE IF EXISTS ai_memory_items;
