package ai

// ADR 0027 D6 M5: FTS5 conversation/document search — the transcript
// corpus joins ai_memory_fts (M3) and the evidence KB (M4) under ONE
// retrieval discipline: the house FTS5 expression, the SQL prefilter
// BEFORE the bm25 ranking/limit, the deterministic tie-break and the
// honest prefiltered total (the M3 pattern, TESTING_STRATEGY §2.1 M5
// gate). "Documents" are the evidence KB's claims (ADR 0029's v1
// retrieved-document corpus; web evidence stays deferred); "context"
// search is memory.search, untouched.
//
// No vectors: FTS5 only, no embeddings provider in the picture (ADR
// 0028 §2). The surface is the in-run TOOL (conversation.search, the
// memory.search/evidence.search precedent — the model explicitly
// selects the retrieval, ADR 0028 §1.8); no HTTP route is registered
// (recorded deviation, API_CONTRACT §3.7).

import (
	"context"
	"strings"
	"time"

	"recuerdos/internal/training"
)

// ftsExpression tokenises a search query into an OR'd, quoted FTS5
// expression: every whitespace-separated token is double-quoted
// (internal quotes doubled), so special characters are inert and a
// malformed-looking query still searches honestly. No tokens → no
// match. ONE tokenizer discipline for all three corpora (memory,
// conversation, evidence) — the M3 pattern extended, never forked.
func ftsExpression(query string) (string, bool) {
	tokens := strings.Fields(query)
	if len(tokens) == 0 {
		return "", false
	}
	quoted := make([]string, 0, len(tokens))
	for _, tok := range tokens {
		quoted = append(quoted, `"`+strings.ReplaceAll(tok, `"`, `""`)+`"`)
	}
	return strings.Join(quoted, " OR "), true
}

const (
	// conversationSearchDefaultLimit / conversationSearchMaxLimit
	// bound the conversation corpus exactly like the memory corpus.
	conversationSearchDefaultLimit = 10
	conversationSearchMaxLimit     = 20
)

// ConversationMatch is one transcript hit: the message as the
// principal's own recall surface sees it. The row IS the person's own
// transcript text (no redistribution rule applies to it — the
// evidence corpus's quotation caps govern the KB, not the chat).
type ConversationMatch struct {
	ID             string    `json:"id"`
	ConversationID string    `json:"conversation_id"`
	Role           string    `json:"role"`
	Content        string    `json:"content"`
	CreatedAt      time.Time `json:"created_at"`
}

// ConversationSearchInput scopes one conversation.search call.
type ConversationSearchInput struct {
	Query          string
	ConversationID string // "" = every conversation the principal owns
	Limit          int    // clamped to 1..conversationSearchMaxLimit
}

// conversationPrefilter is the SQL prefilter that runs BEFORE the FTS
// ranking/limit (the M5 gate): the owner scope, the live transcript
// (redacted lines never surface — single redaction or the conversation
// deletion's purge) and the user/assistant vocabulary. The
// conversation tombstone check is belt-and-suspenders: DeleteConversation
// redacts the messages, so the two filters agree by construction —
// "search results never revive deleted content" holds even if a future
// path tombstones without redacting.
const conversationPrefilter = `
	FROM ai_message_fts
	JOIN ai_messages m ON m.id = ai_message_fts.message_id
	JOIN ai_conversations c ON c.id = m.conversation_id
		WHERE m.household_id = ?
		AND m.owner_user_id = ?
		AND m.redacted = 0
		AND m.role IN ('user', 'assistant')
		AND c.deleted_at IS NULL`

// SearchConversation is the conversation.search tool's store path: the
// SQL PREFILTER (owner scope, live transcript) scopes the matches, the
// FTS5 bm25 ranking narrows within it, ties break deterministically
// (bm25, then message id) and the total is the prefiltered match count
// (the honest truncation basis). Deleted and redacted content never
// surfaces — the rows leave the index at the mutation paths (append,
// redact, conversation deletion), and the prefilter excludes them even
// if a sync ever lagged. Audited payload-free ("ai.conversation.search",
// the ai.memory.search pattern). One held tx for total + ranking +
// audit: MaxOpenConns(1) never contends.
func (s *HarnessStore) SearchConversation(ctx context.Context, p training.Principal, in ConversationSearchInput) ([]ConversationMatch, int, error) {
	limit := in.Limit
	if limit <= 0 || limit > conversationSearchMaxLimit {
		limit = conversationSearchDefaultLimit
	}
	match, ok := ftsExpression(in.Query)
	if !ok {
		return nil, 0, nil
	}
	args := []any{p.HouseholdID, p.UserID}
	if cid := strings.TrimSpace(in.ConversationID); cid != "" {
		args = append(args, cid)
	}
	where := conversationPrefilter
	if len(args) > 2 {
		where += "\n\t\tAND m.conversation_id = ?"
	}
	where += "\n\t\tAND ai_message_fts MATCH ?"

	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return nil, 0, err
	}
	defer func() { _ = tx.Rollback() }()

	// The total: the same prefilter + match, no limit (the truncation
	// basis — the envelope's completeness label is honest about it).
	var total int
	if err := tx.QueryRowContext(ctx, `
		SELECT COUNT(*)`+where,
		append(append([]any{}, args...), match)...).Scan(&total); err != nil {
		return nil, 0, err
	}

	rows, err := tx.QueryContext(ctx, `
		SELECT m.id, m.conversation_id, m.role, m.content, m.created_at`+where+`
		ORDER BY bm25(ai_message_fts), m.id ASC
		LIMIT ?`,
		append(append([]any{}, args...), match, limit)...)
	if err != nil {
		return nil, 0, err
	}
	out := make([]ConversationMatch, 0, limit)
	for rows.Next() {
		var (
			m       ConversationMatch
			created string
		)
		if err := rows.Scan(&m.ID, &m.ConversationID, &m.Role, &m.Content, &created); err != nil {
			rows.Close()
			return nil, 0, err
		}
		m.CreatedAt = parseTime(created)
		out = append(out, m)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return nil, 0, err
	}
	rows.Close()

	// Payload-free audit: the search happened, never its content.
	if err := commitAuditTx(ctx, tx, "ai.conversation.search", p.UserID, p.HouseholdID); err != nil {
		return nil, 0, err
	}
	if err := tx.Commit(); err != nil {
		return nil, 0, err
	}
	return out, total, nil
}
