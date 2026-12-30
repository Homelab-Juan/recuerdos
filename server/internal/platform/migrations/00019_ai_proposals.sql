-- ADR 0027 M1c: the write-proposal plane. A run's write-tool calls
-- become ONE proposal — a pending change list that waits for the
-- person's decision (the ADR 0026 S5b seam reused through the harness):
-- models never mutate directly. Owner-scoped like every harness table
-- (household_id + owner_user_id, FK on household_memberships): the
-- other household member sees none of it (hidden ≡ missing). The
-- changes/outcomes JSON columns carry ProposedTool records (id/tool/
-- args/idempotencyKey/description) and the per-change decisions
-- (pending/applied/conflict/rejected + the write's own honest text
-- when it stopped the resolve). Decision idempotency reuses
-- ai_idempotency (migration 00014) with operation 'ai.proposal.resolve';
-- no new idempotency table.

-- +goose Up

CREATE TABLE IF NOT EXISTS ai_proposals (
    id TEXT PRIMARY KEY,
    run_id TEXT NOT NULL,
    conversation_id TEXT NOT NULL,
    household_id TEXT NOT NULL,
    owner_user_id TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','stale','resolved')),
    changes TEXT NOT NULL DEFAULT '[]',
    outcomes TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL,
    decided_at TEXT,
    UNIQUE (id, household_id, owner_user_id),
    FOREIGN KEY (run_id, household_id, owner_user_id)
        REFERENCES ai_runs (id, household_id, owner_user_id) ON DELETE CASCADE,
    FOREIGN KEY (conversation_id, household_id, owner_user_id)
        REFERENCES ai_conversations (id, household_id, owner_user_id),
    FOREIGN KEY (owner_user_id, household_id) REFERENCES household_memberships (user_id, household_id)
);
CREATE INDEX IF NOT EXISTS idx_ai_proposals_conversation
    ON ai_proposals (conversation_id, created_at);
CREATE INDEX IF NOT EXISTS idx_ai_proposals_run ON ai_proposals (run_id);

-- +goose Down

DROP TABLE IF EXISTS ai_proposals;
