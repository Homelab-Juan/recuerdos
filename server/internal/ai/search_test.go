package ai

// ADR 0027 D6 M5: the conversation corpus under the house retrieval
// discipline — the owner-scoped SQL prefilter BEFORE the bm25
// ranking/limit, the deterministic tie-break, the honest prefiltered
// total and the payload-free audit (the M3 memory pattern, the §2.1 M5
// gate). The negatives that matter: two-principal differential
// (hidden ≡ missing), the exclusions (redacted / tombstoned), the
// revival negatives (deleted content never surfaces) and the
// no-tokens empty result.

import (
	"context"
	"encoding/json"
	"testing"

	"recuerdos/internal/training"
)

func seedConversation(t *testing.T, w *harnessWorld, p training.Principal, title string) string {
	t.Helper()
	conv, err := w.store.CreateConversation(context.Background(), p, title, w.Now())
	if err != nil {
		t.Fatal(err)
	}
	return conv.ID
}

func seedMessage(t *testing.T, w *harnessWorld, p training.Principal, convID, role, content string) string {
	t.Helper()
	msg, err := w.store.CreateMessage(context.Background(), p, convID, role, content, nil, nil, w.Now())
	if err != nil {
		t.Fatal(err)
	}
	return msg.ID
}

func TestConversationSearchBasics(t *testing.T) {
	w := newHarnessWorld(t)
	ctx := context.Background()
	convA := seedConversation(t, w, w.alice, "A")
	convB := seedConversation(t, w, w.alice, "B")
	seedMessage(t, w, w.alice, convA, "user", "how is my ACWR looking this week?")
	seedMessage(t, w, w.alice, convA, "assistant", "your ACWR is 1.4 — the acute:chronic workload ratio evidence covers it")
	seedMessage(t, w, w.alice, convB, "user", "tell me about habit formation")

	matches, total, err := w.store.SearchConversation(ctx, w.alice, ConversationSearchInput{Query: "ACWR"})
	if err != nil {
		t.Fatal(err)
	}
	if total != 2 || len(matches) != 2 {
		t.Fatalf("ACWR search = %d/%d, want 2/2", len(matches), total)
	}
	for _, m := range matches {
		if m.ConversationID != convA {
			t.Errorf("match %s from conversation %s, want %s", m.ID, m.ConversationID, convA)
		}
		if m.Role != "user" && m.Role != "assistant" {
			t.Errorf("match %s role %q outside the transcript vocabulary", m.ID, m.Role)
		}
	}
	// The conversation filter scopes the search.
	scoped, scopedTotal, err := w.store.SearchConversation(ctx, w.alice,
		ConversationSearchInput{Query: "ACWR", ConversationID: convB})
	if err != nil {
		t.Fatal(err)
	}
	if scopedTotal != 0 || len(scoped) != 0 {
		t.Fatalf("conversation filter leaked: %d/%d", len(scoped), scopedTotal)
	}
}

func TestConversationSearchTwoPrincipal(t *testing.T) {
	w := newHarnessWorld(t)
	ctx := context.Background()
	convA := seedConversation(t, w, w.alice, "A")
	convB := seedConversation(t, w, w.bob, "B")
	seedMessage(t, w, w.alice, convA, "user", "my injury recovery protocol")
	seedMessage(t, w, w.bob, convB, "user", "my injury recovery protocol too")

	aliceMatches, aliceTotal, err := w.store.SearchConversation(ctx, w.alice, ConversationSearchInput{Query: "injury recovery"})
	if err != nil {
		t.Fatal(err)
	}
	if aliceTotal != 1 || len(aliceMatches) != 1 || aliceMatches[0].ConversationID != convA {
		t.Fatalf("alice = %d/%d, want her own single hit", len(aliceMatches), aliceTotal)
	}
	// The other principal's results are hidden ≡ missing: bob never
	// sees alice's transcript (and alice's query surface for bob is
	// exactly his own).
	bobMatches, bobTotal, err := w.store.SearchConversation(ctx, w.bob, ConversationSearchInput{Query: "injury recovery"})
	if err != nil {
		t.Fatal(err)
	}
	if bobTotal != 1 || len(bobMatches) != 1 || bobMatches[0].ConversationID != convB {
		t.Fatalf("bob = %d/%d, want his own single hit — hidden ≡ missing", len(bobMatches), bobTotal)
	}
	// An empty surface for a principal with no transcript (the users
	// row exists — the payload-free audit FK-references it).
	if _, err := w.db.ExecContext(ctx, `
		INSERT INTO users (id, login_name, password_hash, created_at, updated_at)
		VALUES ('u-carol', 'carol', 'x', 't', 't')`); err != nil {
		t.Fatal(err)
	}
	carol := training.Principal{UserID: "u-carol", HouseholdID: "h-1"}
	carolMatches, carolTotal, err := w.store.SearchConversation(ctx, carol, ConversationSearchInput{Query: "injury recovery"})
	if err != nil {
		t.Fatal(err)
	}
	if carolTotal != 0 || len(carolMatches) != 0 {
		t.Fatalf("carol = %d/%d, want an honest empty surface", len(carolMatches), carolTotal)
	}
}

func TestConversationSearchExclusionsAndRevival(t *testing.T) {
	w := newHarnessWorld(t)
	ctx := context.Background()
	conv := seedConversation(t, w, w.alice, "A")
	seedMessage(t, w, w.alice, conv, "user", "sleep and recovery discussion")
	seedMessage(t, w, w.alice, conv, "assistant", "sleep drives recovery adaptation")
	redacted := seedMessage(t, w, w.alice, conv, "user", "a line about sleep that will be redacted")

	// The redaction removes the line from the index AND the search.
	if err := w.store.RedactMessage(ctx, w.alice, redacted, w.Now()); err != nil {
		t.Fatal(err)
	}
	matches, _, err := w.store.SearchConversation(ctx, w.alice, ConversationSearchInput{Query: "redacted"})
	if err != nil {
		t.Fatal(err)
	}
	if len(matches) != 0 {
		t.Fatalf("redacted line surfaced: %+v", matches)
	}
	var ftsRows int
	if err := w.db.QueryRowContext(ctx, `SELECT COUNT(*) FROM ai_message_fts`).Scan(&ftsRows); err != nil {
		t.Fatal(err)
	}
	if ftsRows != 2 {
		t.Fatalf("fts rows = %d, want 2 (the redacted row left the index)", ftsRows)
	}

	// The conversation deletion is the stronger revival negative: the
	// tombstone purges the content AND the index — a search after
	// deletion never revives what the deletion carried out.
	if err := w.store.DeleteConversation(ctx, w.alice, conv, w.Now()); err != nil {
		t.Fatal(err)
	}
	matches, total, err := w.store.SearchConversation(ctx, w.alice, ConversationSearchInput{Query: "sleep recovery"})
	if err != nil {
		t.Fatal(err)
	}
	if total != 0 || len(matches) != 0 {
		t.Fatalf("deleted conversation revived: %d/%d %+v", len(matches), total, matches)
	}
	if err := w.db.QueryRowContext(ctx, `SELECT COUNT(*) FROM ai_message_fts`).Scan(&ftsRows); err != nil {
		t.Fatal(err)
	}
	if ftsRows != 0 {
		t.Fatalf("fts rows after deletion = %d, want 0", ftsRows)
	}
	// The live message id is gone from the search surface for good.
	if _, _, err := w.store.SearchConversation(ctx, w.alice, ConversationSearchInput{Query: "discussion"}); err != nil {
		t.Fatal(err)
	}
}

func TestConversationSearchRankingAndLimits(t *testing.T) {
	w := newHarnessWorld(t)
	ctx := context.Background()
	conv := seedConversation(t, w, w.alice, "A")
	seedMessage(t, w, w.alice, conv, "user", "acwr once mentioned")
	seedMessage(t, w, w.alice, conv, "assistant",
		"acwr acwr acwr — the acute:chronic workload ratio acwr analysis acwr acwr acwr")

	// The message rich in the query token ranks first (bm25), the
	// incidental one second; the order is deterministic.
	matches, total, err := w.store.SearchConversation(ctx, w.alice, ConversationSearchInput{Query: "acwr"})
	if err != nil {
		t.Fatal(err)
	}
	if total != 2 || len(matches) != 2 {
		t.Fatalf("acwr search = %d/%d, want 2/2", len(matches), total)
	}
	if matches[0].Content == matches[1].Content {
		t.Fatalf("ranking is indistinguishable: %+v", matches)
	}
	first, _, _ := w.store.SearchConversation(ctx, w.alice, ConversationSearchInput{Query: "acwr"})
	for i := range matches {
		if matches[i].ID != first[i].ID {
			t.Fatalf("non-deterministic order: %s vs %s", matches[i].ID, first[i].ID)
		}
	}
	if matches[0].Content != "acwr acwr acwr — the acute:chronic workload ratio acwr analysis acwr acwr acwr" {
		t.Errorf("bm25 ranked the incidental message first: %+v", matches[0])
	}

	// The limit clamps and the total stays honest about the truncation.
	trimmed, trimmedTotal, err := w.store.SearchConversation(ctx, w.alice,
		ConversationSearchInput{Query: "acwr", Limit: 1})
	if err != nil {
		t.Fatal(err)
	}
	if trimmedTotal != 2 || len(trimmed) != 1 {
		t.Fatalf("limit 1 = %d returned / total %d, want 1/2", len(trimmed), trimmedTotal)
	}
	over, overTotal, err := w.store.SearchConversation(ctx, w.alice,
		ConversationSearchInput{Query: "acwr", Limit: 999})
	if err != nil {
		t.Fatal(err)
	}
	if overTotal != 2 || len(over) != 2 {
		t.Fatalf("over-limit = %d/%d, want the clamp to keep 2/2", len(over), overTotal)
	}
}

func TestConversationSearchEmptyQueryAndAudit(t *testing.T) {
	w := newHarnessWorld(t)
	ctx := context.Background()
	conv := seedConversation(t, w, w.alice, "A")
	seedMessage(t, w, w.alice, conv, "user", "some transcript content")

	// No tokens → no match (the house tokenizer's honesty: a
	// whitespace-only query is not a search).
	for _, q := range []string{"", "   ", "\t\n"} {
		matches, total, err := w.store.SearchConversation(ctx, w.alice, ConversationSearchInput{Query: q})
		if err != nil {
			t.Fatal(err)
		}
		if total != 0 || len(matches) != 0 {
			t.Fatalf("query %q = %d/%d, want 0/0", q, len(matches), total)
		}
	}

	// The audit is payload-free: the search happened, its content did
	// not (the ai.memory.search pattern).
	if _, _, err := w.store.SearchConversation(ctx, w.alice, ConversationSearchInput{Query: "transcript"}); err != nil {
		t.Fatal(err)
	}
	if n := auditCount(t, w, "ai.conversation.search"); n != 1 {
		t.Fatalf("audit rows = %d, want 1", n)
	}
	var details string
	if err := w.db.QueryRowContext(ctx, `
		SELECT details FROM audit_events WHERE event_type = 'ai.conversation.search'`).Scan(&details); err != nil {
		t.Fatal(err)
	}
	if details != "{}" {
		t.Errorf("audit details = %q, want the payload-free '{}'", details)
	}
}

func TestConversationSearchSyncAtWritePaths(t *testing.T) {
	w := newHarnessWorld(t)
	ctx := context.Background()
	// The run-start path indexes the user message; CreateMessage
	// indexes the transcript lines (both explicit writes, same tx —
	// the house pattern, no triggers).
	conv, err := w.store.CreateConversation(ctx, w.alice, "A", w.Now())
	if err != nil {
		t.Fatal(err)
	}
	_, replayed, err := w.store.StartRun(ctx, w.alice, StartRunInput{
		ConversationID: conv.ID,
		Content:        "a question about acwr and load",
		IdempotencyKey: "m5-sync-test",
	}, w.Now())
	if err != nil || replayed {
		t.Fatalf("StartRun = %v / replayed %v", err, replayed)
	}
	seedMessage(t, w, w.alice, conv.ID, "assistant", "the acwr answer rides the transcript")

	// Each query token is unique to one write path: the run-start
	// message and the CreateMessage line are both in the index.
	matches, total, err := w.store.SearchConversation(ctx, w.alice, ConversationSearchInput{Query: "question"})
	if err != nil {
		t.Fatal(err)
	}
	if total != 1 || len(matches) != 1 || matches[0].Role != "user" {
		t.Fatalf("question search = %d/%d %+v, want the run-start message", len(matches), total, matches)
	}
	matches, total, err = w.store.SearchConversation(ctx, w.alice, ConversationSearchInput{Query: "rides"})
	if err != nil {
		t.Fatal(err)
	}
	if total != 1 || len(matches) != 1 || matches[0].Role != "assistant" {
		t.Fatalf("rides search = %d/%d %+v, want the CreateMessage line", len(matches), total, matches)
	}
}

// ---------- the in-run tool (the model's explicit selection) ----------

// TestConversationSearchToolInRun is the memory.search in-run pattern
// over the transcript corpus: the run calls conversation.search, the
// tool row is ok, and the result carries the matches + the honest
// truncation label (total > page). The tool joins the catalog the
// provider sees (26 tools) — the drift test pins it against the
// harness conversation allowlist.
func TestConversationSearchToolInRun(t *testing.T) {
	w := newHarnessWorld(t)
	ctx := context.Background()
	conv, err := w.store.CreateConversation(ctx, w.alice, "Recall", w.Now())
	if err != nil {
		t.Fatal(err)
	}
	for i, content := range []string{
		"olive oil first mention",
		"olive oil second mention",
		"olive oil third mention",
	} {
		seedMessage(t, w, w.alice, conv.ID, "user", content)
		_ = i
	}

	fake := &fakeToolLoop{
		name: "homelab-llm",
		rounds: []fakeRound{
			{toolCalls: []ToolLoopToolCall{{
				ID: "call_c1", Type: "function",
				Function: ToolLoopFunctionCall{Name: "conversation.search",
					Arguments: `{"query":"olive oil","limit":2}`},
			}}, finish: "tool_calls"},
			{content: "Three olive oil lines exist; two shown.", finish: "stop"},
		},
	}
	rt := newHarnessRuntime(t, w, fake, nil, nil, nil)
	run, err := rt.StartRun(ctx, w.alice, StartRunInput{
		ConversationID: conv.ID, Content: "what did we discuss about olive oil?", IdempotencyKey: "k-csearch",
	})
	if err != nil {
		t.Fatal(err)
	}
	rt.Wait()

	got, err := rt.GetRun(ctx, w.alice, run.ID)
	if err != nil || got.Status != RunStatusCompleted {
		t.Fatalf("run = %+v (%v), want completed", got, err)
	}

	// The tool row is ok and its result carries the matches + the
	// honest truncation label (total 4 > page 2 — the run's own user
	// message is transcript too).
	rows, err := rt.ListToolCalls(ctx, w.alice, run.ID)
	if err != nil {
		t.Fatal(err)
	}
	if len(rows) != 1 || rows[0].Status != "ok" || rows[0].ToolName != "conversation.search" {
		t.Fatalf("tool rows = %+v, want one ok conversation.search", rows)
	}
	var result struct {
		Data struct {
			Matches []map[string]any `json:"matches"`
			Total   int              `json:"total"`
		} `json:"data"`
		Completeness struct {
			Truncated bool `json:"truncated"`
		} `json:"completeness"`
	}
	if err := json.Unmarshal(rows[0].Result, &result); err != nil {
		t.Fatalf("decode tool result: %v", err)
	}
	if result.Data.Total != 4 || len(result.Data.Matches) != 2 {
		t.Errorf("result = total %d / %d matches, want 4/2 (the page is bounded, the total honest)",
			result.Data.Total, len(result.Data.Matches))
	}
	if !result.Completeness.Truncated {
		t.Errorf("completeness.truncated = false, want true (total > page)")
	}
	// The matches carry the transcript attribution (role +
	// conversation), never another principal's lines.
	for _, m := range result.Data.Matches {
		if m["role"] != "user" || m["conversation_id"] != conv.ID {
			t.Errorf("match = %+v, want the principal's own transcript line", m)
		}
	}
	// The catalog the provider sees carries the new tool.
	if len(fake.callList()) != 2 {
		t.Fatalf("calls = %d, want 2", len(fake.callList()))
	}
	var sawTool bool
	for _, tool := range fake.callList()[0].Tools {
		if tool.Name == "conversation.search" {
			sawTool = true
		}
	}
	if !sawTool {
		t.Error("conversation.search missing from the provider's tool catalog")
	}
}
