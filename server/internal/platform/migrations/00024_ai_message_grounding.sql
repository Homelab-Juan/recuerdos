-- ADR 0029 D4 (M4): message-level grounding. The assistant message
-- carries its grounding record — the claims it cited, the mechanical
-- attribution verdict, the semantic verifier outcome and the honest
-- label ("verified" only after the verifier succeeded). '' means the
-- answer makes no evidence claim (uncited) — no grounding record,
-- never a silent "verified". Owner-scoped like every ai_messages
-- column; drifted JSON degrades to no record on read.

-- +goose Up

ALTER TABLE ai_messages ADD COLUMN grounding TEXT NOT NULL DEFAULT '';

-- +goose Down

ALTER TABLE ai_messages DROP COLUMN grounding;