-- +goose NO TRANSACTION
-- +goose Up
-- ADR 0029 D3 (M4): the safety plane's write gate adds 'blocked' to
-- the tool-call status vocabulary. A gated call COMPLETED — it was
-- gated, not failed — and the result carries the reason, so 'blocked'
-- is a terminal verdict alongside ok/failed/cancelled. SQLite cannot
-- extend an inline CHECK in place; the supported path is a rebuild
-- (the 00011 precedent).

PRAGMA foreign_keys=OFF;
PRAGMA legacy_alter_table=ON;
BEGIN;
CREATE TABLE ai_tool_calls_new (
    run_id TEXT NOT NULL,
    household_id TEXT NOT NULL,
    owner_user_id TEXT NOT NULL,
    seq INTEGER NOT NULL,
    tool_name TEXT NOT NULL,
    domain TEXT NOT NULL DEFAULT '',
    args TEXT NOT NULL DEFAULT '{}',
    result TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL CHECK (status IN ('started','ok','failed','cancelled','blocked')),
    result_ref TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (run_id, seq),
    FOREIGN KEY (run_id, household_id, owner_user_id)
        REFERENCES ai_runs (id, household_id, owner_user_id) ON DELETE CASCADE,
    FOREIGN KEY (owner_user_id, household_id) REFERENCES household_memberships (user_id, household_id)
);
INSERT INTO ai_tool_calls_new SELECT
    run_id, household_id, owner_user_id, seq, tool_name, domain,
    args, result, status, result_ref, created_at, updated_at
FROM ai_tool_calls;
DROP TABLE ai_tool_calls;
ALTER TABLE ai_tool_calls_new RENAME TO ai_tool_calls;
CREATE INDEX idx_ai_tool_calls_run ON ai_tool_calls (run_id, seq);
COMMIT;
PRAGMA foreign_keys=ON;
PRAGMA legacy_alter_table=OFF;

-- +goose Down
-- Forward to the M1a vocabulary. 'blocked' rows predate the gate:
-- they map to 'ok' (the gate's verdict survives in result/result_ref;
-- only the status label is lost on downgrade).
PRAGMA foreign_keys=OFF;
PRAGMA legacy_alter_table=ON;
BEGIN;
CREATE TABLE ai_tool_calls_old (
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
INSERT INTO ai_tool_calls_old SELECT
    run_id, household_id, owner_user_id, seq, tool_name, domain,
    args, result, CASE WHEN status = 'blocked' THEN 'ok' ELSE status END,
    result_ref, created_at, updated_at
FROM ai_tool_calls;
DROP TABLE ai_tool_calls;
ALTER TABLE ai_tool_calls_old RENAME TO ai_tool_calls;
CREATE INDEX idx_ai_tool_calls_run ON ai_tool_calls (run_id, seq);
COMMIT;
PRAGMA foreign_keys=ON;
PRAGMA legacy_alter_table=OFF;