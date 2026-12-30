-- ADR 0027 M1a: the Personal AI Harness transcript plane (ADR 0027 D2):
-- conversations, messages, runs, ordered run events, tool calls and
-- reference-only context snapshots. Every table is owner-scoped
-- (household_id + owner_user_id, FK on household_memberships): the other
-- household member sees none of it (hidden ≡ missing). The audit plane
-- stays separate — audit_events carries no payloads (existing rule);
-- context references are references plus hashes, never payload copies
-- that outlive their target (ADR 0028). Run idempotency reuses
-- ai_idempotency (migration 00014) with operation 'ai.run.start'; no new
-- idempotency table.

-- +goose Up

CREATE TABLE IF NOT EXISTS ai_conversations (
    id TEXT PRIMARY KEY,
    household_id TEXT NOT NULL,
    owner_user_id TEXT NOT NULL,
    title TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted_at TEXT,
    UNIQUE (id, household_id, owner_user_id),
    FOREIGN KEY (owner_user_id, household_id) REFERENCES household_memberships (user_id, household_id)
);
CREATE INDEX IF NOT EXISTS idx_ai_conversations_owner
    ON ai_conversations (household_id, owner_user_id, updated_at) WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS ai_messages (
    id TEXT PRIMARY KEY,
    household_id TEXT NOT NULL,
    owner_user_id TEXT NOT NULL,
    conversation_id TEXT NOT NULL,
    seq INTEGER NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('user','assistant','system')),
    content TEXT NOT NULL,
    source_refs TEXT NOT NULL DEFAULT '[]',
    redacted INTEGER NOT NULL DEFAULT 0 CHECK (redacted IN (0,1)),
    invalidated_at TEXT,
    created_at TEXT NOT NULL,
    UNIQUE (id, household_id, owner_user_id),
    UNIQUE (conversation_id, seq),
    FOREIGN KEY (conversation_id, household_id, owner_user_id)
        REFERENCES ai_conversations (id, household_id, owner_user_id),
    FOREIGN KEY (owner_user_id, household_id) REFERENCES household_memberships (user_id, household_id)
);
CREATE INDEX IF NOT EXISTS idx_ai_messages_conversation
    ON ai_messages (conversation_id, seq);

CREATE TABLE IF NOT EXISTS ai_runs (
    id TEXT PRIMARY KEY,
    household_id TEXT NOT NULL,
    owner_user_id TEXT NOT NULL,
    conversation_id TEXT NOT NULL,
    user_message_id TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('queued','running','cancelled','completed','failed','interrupted')),
    provider_class TEXT NOT NULL DEFAULT '',
    model_id TEXT NOT NULL DEFAULT '',
    idem_key TEXT NOT NULL DEFAULT '',
    idem_fingerprint TEXT NOT NULL DEFAULT '',
    started_at TEXT,
    finished_at TEXT,
    cancel_requested_at TEXT,
    failure_class TEXT NOT NULL DEFAULT '',
    failure_detail TEXT NOT NULL DEFAULT '',
    last_seq INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE (id, household_id, owner_user_id),
    FOREIGN KEY (conversation_id, household_id, owner_user_id)
        REFERENCES ai_conversations (id, household_id, owner_user_id),
    FOREIGN KEY (user_message_id, household_id, owner_user_id)
        REFERENCES ai_messages (id, household_id, owner_user_id),
    FOREIGN KEY (owner_user_id, household_id) REFERENCES household_memberships (user_id, household_id)
);
CREATE INDEX IF NOT EXISTS idx_ai_runs_conversation ON ai_runs (conversation_id, created_at);
CREATE INDEX IF NOT EXISTS idx_ai_runs_owner ON ai_runs (household_id, owner_user_id, updated_at);
CREATE INDEX IF NOT EXISTS idx_ai_runs_active ON ai_runs (status) WHERE status IN ('queued','running');

CREATE TABLE IF NOT EXISTS ai_run_events (
    run_id TEXT NOT NULL,
    household_id TEXT NOT NULL,
    owner_user_id TEXT NOT NULL,
    seq INTEGER NOT NULL,
    event_type TEXT NOT NULL,
    event_key TEXT,
    payload TEXT NOT NULL DEFAULT '{}',
    payload_ref TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    PRIMARY KEY (run_id, seq),
    -- Dedup-safe appends: at most one keyed event per run (run.started,
    -- run.finished, run.failed, run.cancelled, run.retracted,
    -- run.interrupted); unkeyed events (message.delta, tool_call_*) are
    -- NULL here — SQLite's UNIQUE lets multiple NULLs through — and
    -- append in seq order.
    UNIQUE (run_id, event_key),
    FOREIGN KEY (run_id, household_id, owner_user_id)
        REFERENCES ai_runs (id, household_id, owner_user_id) ON DELETE CASCADE,
    FOREIGN KEY (owner_user_id, household_id) REFERENCES household_memberships (user_id, household_id)
);
CREATE INDEX IF NOT EXISTS idx_ai_run_events_run_seq ON ai_run_events (run_id, seq);

CREATE TABLE IF NOT EXISTS ai_tool_calls (
    run_id TEXT NOT NULL,
    household_id TEXT NOT NULL,
    owner_user_id TEXT NOT NULL,
    seq INTEGER NOT NULL,
    tool_name TEXT NOT NULL,
    domain TEXT NOT NULL DEFAULT '',
    args TEXT NOT NULL DEFAULT '{}',
    result TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL CHECK (status IN ('started','ok','failed','cancelled')),
    result_ref TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (run_id, seq),
    FOREIGN KEY (run_id, household_id, owner_user_id)
        REFERENCES ai_runs (id, household_id, owner_user_id) ON DELETE CASCADE,
    FOREIGN KEY (owner_user_id, household_id) REFERENCES household_memberships (user_id, household_id)
);
CREATE INDEX IF NOT EXISTS idx_ai_tool_calls_run ON ai_tool_calls (run_id, seq);

CREATE TABLE IF NOT EXISTS ai_context_snapshots (
    id TEXT PRIMARY KEY,
    run_id TEXT NOT NULL,
    household_id TEXT NOT NULL,
    owner_user_id TEXT NOT NULL,
    refs TEXT NOT NULL DEFAULT '[]',
    state TEXT NOT NULL DEFAULT 'valid' CHECK (state IN ('valid','retracted')),
    revalidated_at TEXT,
    retracted_at TEXT,
    retraction_reason TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    UNIQUE (id, household_id, owner_user_id),
    FOREIGN KEY (run_id, household_id, owner_user_id)
        REFERENCES ai_runs (id, household_id, owner_user_id) ON DELETE CASCADE,
    FOREIGN KEY (owner_user_id, household_id) REFERENCES household_memberships (user_id, household_id)
);
CREATE INDEX IF NOT EXISTS idx_ai_context_snapshots_run ON ai_context_snapshots (run_id, created_at);

-- +goose Down

DROP TABLE IF EXISTS ai_context_snapshots;
DROP TABLE IF EXISTS ai_tool_calls;
DROP TABLE IF EXISTS ai_run_events;
DROP TABLE IF EXISTS ai_runs;
DROP TABLE IF EXISTS ai_messages;
DROP TABLE IF EXISTS ai_conversations;
