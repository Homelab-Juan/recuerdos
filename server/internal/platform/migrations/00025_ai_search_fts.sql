-- ADR 0027 D6 M5: FTS5 conversation/document search. Two corpora join
-- ai_memory_fts (M3) as the v1 retrieval index: the transcript plane
-- (the person's own live messages — conversation recall) and the
-- evidence KB (the seeded document corpus — ADR 0029's "retrieved
-- documents"; web evidence stays deferred). FTS5 only: modernc.org/
-- sqlite v1.64.0 compiles FTS5 (no FTS3/4) and modernc.org/sqlite/vec
-- stays unimported (ADR 0028 §2 — no embeddings provider in the
-- picture; Pyroclast has no /v1/embeddings).
--
-- House shape, identical to ai_memory_fts: the id column is UNINDEXED
-- and the FTS tables carry the searchable text only — principal scope,
-- redaction and tombstones live in the SOURCE tables, and every search
-- prefilters in SQL before the bm25 ranking/limit (§2.1 M5 gate). The
-- backfill below is the one-time seed for existing deployments; the
-- store keeps the rows in sync with explicit writes at the mutation
-- paths (the house pattern — no triggers). The evidence KB is immutable
-- at runtime (the seed migration is its write path), so its FTS rows
-- need no sync; a future re-seed migration must rebuild them.

-- +goose Up

CREATE VIRTUAL TABLE IF NOT EXISTS ai_message_fts USING fts5(message_id UNINDEXED, content);

CREATE VIRTUAL TABLE IF NOT EXISTS ai_evidence_fts USING fts5(
    claim_id UNINDEXED, summary, quote, used_for, population, number);

-- The transcript corpus: live user/assistant messages only — redacted
-- lines (single redaction or conversation deletion's purge) left the
-- transcript and never index; system messages are not transcript
-- vocabulary. Search never revives what the redacted=0 filter drops.
INSERT INTO ai_message_fts (message_id, content)
SELECT id, content FROM ai_messages
WHERE redacted = 0 AND role IN ('user', 'assistant');

-- The document corpus: the whole seeded KB, 1:1 with the claims.
INSERT INTO ai_evidence_fts (claim_id, summary, quote, used_for, population, number)
SELECT id, summary, quote, used_for, population, number FROM ai_evidence_claims;

-- +goose Down

DROP TABLE IF EXISTS ai_evidence_fts;
DROP TABLE IF EXISTS ai_message_fts;