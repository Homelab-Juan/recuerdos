-- ADR 0032 D3: the per-provider-call token accounting plane — a
-- PAYLOAD-FREE inference ledger. Every provider inference attempt
-- (assistant rounds, retries and compaction calls) records ONE row:
-- run + conversation linkage, the call kind and its round/attempt
-- position, the provider/model/shim identity, the effective context
-- capacity the estimate was judged against (min(negotiated provider
-- max, deployment maximum)), the estimator version + estimated prompt
-- tokens + component breakdown, the provider-reported usage WHEN the
-- engine reported it (NULL = not reported, never zero — a failed
-- attempt may carry no usage at all), the outcome + failure class and
-- the timestamps. No prompt or completion payload rides: the breakdown
-- is component TOKENS, the outcome a label.
--
-- The rows calibrate the conservative estimator (D3): estimated vs
-- actual per run/model, grouped by the calibration index below.
-- Owner-scoped like every plane — (household_id + owner_user_id) with
-- foreign keys onto the run, the conversation and the household
-- membership: the other household member sees none of it (hidden ≡
-- missing), and a foreign run/conversation is a constraint failure,
-- never a silent row.

-- +goose Up

CREATE TABLE IF NOT EXISTS ai_provider_calls (
    id TEXT PRIMARY KEY,
    household_id TEXT NOT NULL,
    owner_user_id TEXT NOT NULL,
    run_id TEXT NOT NULL,
    conversation_id TEXT NOT NULL,
    -- call_kind is the attempt's purpose ('assistant', 'compaction', ...):
    -- a bounded label, deliberately NOT a CHECK — the vocabulary grows
    -- with the planes that record attempts (the store validates).
    call_kind TEXT NOT NULL,
    -- round/attempt position the call occupied in its run (round >= 0;
    -- attempt >= 1: the first attempt of a round is 1).
    round INTEGER NOT NULL DEFAULT 0,
    attempt INTEGER NOT NULL DEFAULT 1,
    -- Identity: the provider class, the resolved model and the serving
    -- shim's id/version when known (empty = not reported; the shim
    -- version's explicit unknown is the store's label, never blank).
    provider TEXT NOT NULL DEFAULT '',
    model TEXT NOT NULL DEFAULT '',
    shim_id TEXT NOT NULL DEFAULT '',
    shim_version TEXT NOT NULL DEFAULT '',
    -- The estimate: the effective capacity the verdict was judged
    -- against (0 = unknown), the estimator version, the estimated
    -- prompt tokens and the component breakdown JSON (system, safety,
    -- skills, personal_context, tools, summary, transcript, framing,
    -- output_reservation). Every attempt records the estimate — even
    -- one that failed before any usage was reported.
    context_capacity_tokens INTEGER NOT NULL DEFAULT 0,
    estimator_version TEXT NOT NULL DEFAULT '',
    estimated_prompt_tokens INTEGER NOT NULL DEFAULT 0,
    breakdown TEXT NOT NULL DEFAULT '{}',
    -- The actuals: the provider-reported usage, NULL when the engine
    -- did not report it (never zero-for-unknown).
    actual_prompt_tokens INTEGER,
    actual_completion_tokens INTEGER,
    actual_cached_tokens INTEGER,
    -- The verdict: '' while the attempt is open; ok/failed/canceled
    -- once closed, with the failure class ("" = none) alongside.
    outcome TEXT NOT NULL DEFAULT '',
    failure_class TEXT NOT NULL DEFAULT '',
    started_at TEXT NOT NULL,
    finished_at TEXT,
    UNIQUE (id, household_id, owner_user_id),
    FOREIGN KEY (run_id, household_id, owner_user_id)
        REFERENCES ai_runs (id, household_id, owner_user_id) ON DELETE CASCADE,
    FOREIGN KEY (conversation_id, household_id, owner_user_id)
        REFERENCES ai_conversations (id, household_id, owner_user_id),
    FOREIGN KEY (owner_user_id, household_id) REFERENCES household_memberships (user_id, household_id)
);
-- The run's call ledger: every attempt in (round, attempt) order.
CREATE INDEX IF NOT EXISTS idx_ai_provider_calls_run
    ON ai_provider_calls (run_id, round, attempt);
-- The calibration queries: estimated-vs-actual grouped by owner scope,
-- model and call kind (the estimator's calibration basis, D3).
CREATE INDEX IF NOT EXISTS idx_ai_provider_calls_calibration
    ON ai_provider_calls (household_id, owner_user_id, model, call_kind);

-- +goose Down

DROP TABLE IF EXISTS ai_provider_calls;
