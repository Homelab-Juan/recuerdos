// evidence_test.go — the M4 evidence knowledge base (ADR 0029 D5):
// seed integrity against the manifest (the generator's honesty data),
// search/get semantics, the coverage labels (empty ≠ failure), the
// quotation cap, the per-source redistribution flags, the two-principal
// identity (research is not personal data), the runtime tool wiring
// and the catalog shape (27 tools = 20 reads + 7 writes).
package ai

import (
	"context"
	"encoding/json"
	"os"
	"regexp"
	"strings"
	"testing"
)

// evidenceQuoteWords counts a quotation's words (the ≤200 cap, owner
// decision 2026-12-30 #5).
func evidenceQuoteWords(q string) int { return len(strings.Fields(q)) }

// ---------- seed integrity (the manifest vs the DB vs the vendor) ----------

func TestEvidenceSeedIntegrity(t *testing.T) {
	w := newHarnessWorld(t)
	ctx := context.Background()

	m := loadEvidenceManifest()
	if !evidenceManifestParsed {
		t.Fatal("manifest did not parse")
	}
	var claims, sources, contested int
	if err := w.db.QueryRowContext(ctx, `SELECT COUNT(*) FROM ai_evidence_claims`).Scan(&claims); err != nil {
		t.Fatal(err)
	}
	if err := w.db.QueryRowContext(ctx, `SELECT COUNT(*) FROM ai_evidence_sources`).Scan(&sources); err != nil {
		t.Fatal(err)
	}
	if err := w.db.QueryRowContext(ctx, `SELECT COUNT(*) FROM ai_evidence_claims WHERE contested=1`).Scan(&contested); err != nil {
		t.Fatal(err)
	}
	if claims != m.Seed.Claims || sources != m.Seed.Sources || contested != m.Seed.Contested {
		t.Fatalf("DB = %d claims / %d sources / %d contested, manifest = %d/%d/%d",
			claims, sources, contested, m.Seed.Claims, m.Seed.Sources, m.Seed.Contested)
	}
	if m.Seed.Claims != 200 || m.Upstream.Totals.Claims != 614 || m.Upstream.Totals.Sources != 267 {
		t.Fatalf("manifest counts drifted: %+v", m.Seed)
	}

	// Referential integrity: every claim's source exists; every
	// supersession pointer resolves inside the seed (the closure).
	var orphans int
	if err := w.db.QueryRowContext(ctx, `
		SELECT COUNT(*) FROM ai_evidence_claims c
		LEFT JOIN ai_evidence_sources s ON s.key = c.source_key
		WHERE s.key IS NULL`).Scan(&orphans); err != nil {
		t.Fatal(err)
	}
	if orphans != 0 {
		t.Errorf("%d claims reference a missing source", orphans)
	}
	if err := w.db.QueryRowContext(ctx, `
		SELECT COUNT(*) FROM ai_evidence_sources s
		WHERE s.superseded_key <> '' AND NOT EXISTS (
			SELECT 1 FROM ai_evidence_sources t WHERE t.key = s.superseded_key)`).Scan(&orphans); err != nil {
		t.Fatal(err)
	}
	if orphans != 0 {
		t.Errorf("%d supersession pointers leave the seed", orphans)
	}

	// Topics are the upstream eight; contested/redistribution are honest.
	rows, err := w.db.QueryContext(ctx, `SELECT topic, contested, quote, population, number, used_for FROM ai_evidence_claims`)
	if err != nil {
		t.Fatal(err)
	}
	topicSet := evidenceTopicSet()
	for rows.Next() {
		var topic string
		var c int
		var quote, population, number, usedFor string
		if err := rows.Scan(&topic, &c, &quote, &population, &number, &usedFor); err != nil {
			t.Fatal(err)
		}
		if !topicSet[topic] {
			t.Errorf("claim topic %q outside the upstream set", topic)
		}
		if c != 0 && c != 1 {
			t.Errorf("contested = %d", c)
		}
		if n := evidenceQuoteWords(quote); n > evidenceQuoteWordLimit {
			t.Errorf("a seeded quote is %d words, want ≤%d", n, evidenceQuoteWordLimit)
		}
	}
	rows.Close()

	if err := w.db.QueryRowContext(ctx, `
		SELECT COUNT(*) FROM ai_evidence_sources
		WHERE redistribution NOT IN ('full-text','quotes-only')
		   OR ((pmcid <> '') = (redistribution = 'full-text') = 0)`).Scan(&sources); err != nil {
		t.Fatal(err)
	}
	// The count above: rows whose flag contradicts the pmcid rule.
	if sources != 0 {
		t.Errorf("%d sources have a redistribution flag contradicting the pmcid rule", sources)
	}

	// The vendor SAF file is fully covered (rule 1) and every claim the
	// seed skill cites is present (rule 2) — the generator's contract,
	// re-checked against the DB.
	safRaw, err := os.ReadFile("evidence/vendor/claims/SAF.jsonl")
	if err != nil {
		t.Fatal(err)
	}
	var missing int
	for _, line := range strings.Split(string(safRaw), "\n") {
		if strings.TrimSpace(line) == "" {
			continue
		}
		var c struct {
			ID string `json:"id"`
		}
		if err := json.Unmarshal([]byte(line), &c); err != nil {
			t.Fatal(err)
		}
		var n int
		if err := w.db.QueryRowContext(ctx, `SELECT COUNT(*) FROM ai_evidence_claims WHERE id=?`, c.ID).Scan(&n); err != nil {
			t.Fatal(err)
		}
		if n == 0 {
			missing++
		}
	}
	if missing != 0 {
		t.Errorf("%d upstream SAF claims missing from the seed", missing)
	}
	var seed *AiSkill
	for _, sk := range DefaultSkills().List() {
		if sk.ID == "evidence-coach" {
			seed = &sk
		}
	}
	if seed == nil {
		t.Fatal("seed skill not installed")
	}
	cited := regexp.MustCompile(`\b(?:SAF|POP|STR|END|CLB|MON|NUT|BEH)-\d{2}\b`).FindAllString(seed.Body, -1)
	if len(cited) == 0 {
		t.Fatal("seed skill cites no claims")
	}
	for _, id := range cited {
		var n int
		if err := w.db.QueryRowContext(ctx, `SELECT COUNT(*) FROM ai_evidence_claims WHERE id=?`, id).Scan(&n); err != nil {
			t.Fatal(err)
		}
		if n == 0 {
			t.Errorf("skill-cited claim %s missing from the seed", id)
		}
	}

	// The manifest's topic totals match the Go enum (the drift pin).
	manifestTopics := map[string]bool{}
	for k := range m.Upstream.Totals.Topics {
		manifestTopics[k] = true
	}
	if len(manifestTopics) != len(evidenceTopics) {
		t.Fatalf("manifest topics %v ≠ enum %v", manifestTopics, evidenceTopics)
	}
	for _, topic := range evidenceTopics {
		if !manifestTopics[topic] {
			t.Errorf("manifest missing topic %s", topic)
		}
	}
}

// ---------- search ----------

func TestEvidenceSearch(t *testing.T) {
	w := newHarnessWorld(t)
	ctx := context.Background()
	p := w.alice

	matches, total, err := w.store.SearchEvidence(ctx, p, EvidenceSearchInput{Query: "progression"})
	if err != nil {
		t.Fatal(err)
	}
	if total == 0 || len(matches) == 0 {
		t.Fatalf("query 'progression': total=%d matches=%d, want hits", total, len(matches))
	}
	for _, m := range matches {
		if m.Source.Key == "" || m.Source.Title == "" || m.Source.Redistribution == "" {
			t.Errorf("match %s carries incomplete source attribution: %+v", m.ID, m.Source)
		}
	}

	// The topic filter narrows; every match carries the filter's topic.
	topicMatches, _, err := w.store.SearchEvidence(ctx, p, EvidenceSearchInput{Query: "training", Topic: "SAF", Limit: 20})
	if err != nil {
		t.Fatal(err)
	}
	for _, m := range topicMatches {
		if m.Topic != "SAF" {
			t.Errorf("topic filter leaked %s", m.ID)
		}
	}

	// The contested filter is exact in both directions.
	yes, _, err := w.store.SearchEvidence(ctx, p, EvidenceSearchInput{Query: "training", Contested: boolPtr(true), Limit: 20})
	if err != nil {
		t.Fatal(err)
	}
	no, _, err := w.store.SearchEvidence(ctx, p, EvidenceSearchInput{Query: "training", Contested: boolPtr(false), Limit: 20})
	if err != nil {
		t.Fatal(err)
	}
	for _, m := range yes {
		if !m.Contested {
			t.Errorf("contested=true returned uncontested %s", m.ID)
		}
	}
	for _, m := range no {
		if m.Contested {
			t.Errorf("contested=false returned contested %s", m.ID)
		}
	}

	// An exact claim ID matches and ranks first.
	idMatches, _, err := w.store.SearchEvidence(ctx, p, EvidenceSearchInput{Query: "str-01"})
	if err != nil {
		t.Fatal(err)
	}
	if len(idMatches) == 0 || idMatches[0].ID != "STR-01" {
		t.Fatalf("id query = %+v, want STR-01 first", idMatches)
	}

	// Case-insensitive token matching (the unicode61 tokenizer folds
	// case; both spellings must agree).
	upper, totalUpper, err := w.store.SearchEvidence(ctx, p, EvidenceSearchInput{Query: "HYPERTROPHY", Limit: 20})
	if err != nil {
		t.Fatal(err)
	}
	lower, totalLower, err := w.store.SearchEvidence(ctx, p, EvidenceSearchInput{Query: "hypertrophy", Limit: 20})
	if err != nil {
		t.Fatal(err)
	}
	if totalUpper != totalLower || len(upper) != len(lower) {
		t.Errorf("case sensitivity: %d/%d vs %d/%d", totalUpper, len(upper), totalLower, len(lower))
	}

	// Empty ≠ failure: no match is a coverage fact with total 0 (the
	// query's tokens match nothing in the seeded subset).
	empty, emptyTotal, err := w.store.SearchEvidence(ctx, p, EvidenceSearchInput{Query: "zzzqqx"})
	if err != nil {
		t.Fatal(err)
	}
	if emptyTotal != 0 || len(empty) != 0 {
		t.Errorf("no-match query = %d/%d, want 0/0", len(empty), emptyTotal)
	}

	// Truncation is honest: limit 2 on a broad query → total > returned.
	trimmed, trimmedTotal, err := w.store.SearchEvidence(ctx, p, EvidenceSearchInput{Query: "training", Limit: 2})
	if err != nil {
		t.Fatal(err)
	}
	if trimmedTotal <= len(trimmed) || len(trimmed) > 2 {
		t.Errorf("limit 2: total=%d returned=%d, want total>2 and ≤2", trimmedTotal, len(trimmed))
	}
}

func boolPtr(b bool) *bool { return &b }

// ---------- get ----------

func TestEvidenceGet(t *testing.T) {
	w := newHarnessWorld(t)
	ctx := context.Background()
	p := w.alice

	claim, source, err := w.store.GetEvidenceClaim(ctx, p, "STR-01")
	if err != nil {
		t.Fatal(err)
	}
	if claim == nil || source == nil {
		t.Fatalf("STR-01 = %v/%v, want a claim + source", claim, source)
	}
	if claim.SourceKey != source.Key || source.Title == "" {
		t.Errorf("claim/source mismatch: %q vs %+v", claim.SourceKey, source)
	}
	if source.Redistribution != "full-text" && source.Redistribution != "quotes-only" {
		t.Errorf("redistribution = %q", source.Redistribution)
	}
	if (source.PMID != "" || source.PMCID != "") && source.Year == nil {
		t.Errorf("year missing on a cited source")
	}
	// The quotation is capped; quote_ref is a POINTER (a filename),
	// never source content (the full texts are not ingested).
	if n := evidenceQuoteWords(claim.Quote); n > evidenceQuoteWordLimit {
		t.Errorf("quote = %d words", n)
	}
	if claim.QuoteRef != "" && !strings.HasSuffix(claim.QuoteRef, ".txt") {
		t.Errorf("quote_ref = %q, want a pointer to a source-text file", claim.QuoteRef)
	}
	if len(claim.QuoteRef) > 64 {
		t.Errorf("quote_ref looks like content: %q", claim.QuoteRef)
	}

	// Unknown claim: a coverage fact (nil, nil), never an error.
	missing, missingSrc, err := w.store.GetEvidenceClaim(ctx, p, "ZZZ-99")
	if err != nil || missing != nil || missingSrc != nil {
		t.Fatalf("ZZZ-99 = %v/%v/%v, want nil/nil/nil", missing, missingSrc, err)
	}

	// By source: the metadata + the claim IDs it backs.
	src, ids, err := w.store.GetEvidenceSource(ctx, p, source.Key)
	if err != nil || src == nil {
		t.Fatalf("source %s = %v (%v)", source.Key, src, err)
	}
	found := false
	for _, id := range ids {
		if id == "STR-01" {
			found = true
		}
	}
	if !found {
		t.Errorf("source %s claim_ids = %v, want STR-01 among them", source.Key, ids)
	}
	if _, ids2, err := w.store.GetEvidenceSource(ctx, p, "ZZZ-NOPE"); err != nil || ids2 != nil {
		t.Fatalf("unknown source = %v (%v), want nil", ids2, err)
	}
}

// ---------- two principals: research is not personal data ----------

func TestEvidenceTwoPrincipal(t *testing.T) {
	w := newHarnessWorld(t)
	ctx := context.Background()

	aMatches, aTotal, err := w.store.SearchEvidence(ctx, w.alice, EvidenceSearchInput{Query: "recovery", Limit: 20})
	if err != nil {
		t.Fatal(err)
	}
	bMatches, bTotal, err := w.store.SearchEvidence(ctx, w.bob, EvidenceSearchInput{Query: "recovery", Limit: 20})
	if err != nil {
		t.Fatal(err)
	}
	if aTotal != bTotal || len(aMatches) != len(bMatches) {
		t.Fatalf("totals = %d/%d", aTotal, bTotal)
	}
	for i := range aMatches {
		if aMatches[i].ID != bMatches[i].ID || aMatches[i].Quote != bMatches[i].Quote {
			t.Errorf("match %d differs between principals: %s vs %s", i, aMatches[i].ID, bMatches[i].ID)
		}
	}
	aClaim, _, err := w.store.GetEvidenceClaim(ctx, w.alice, "MON-05")
	if err != nil {
		t.Fatal(err)
	}
	bClaim, _, err := w.store.GetEvidenceClaim(ctx, w.bob, "MON-05")
	if err != nil {
		t.Fatal(err)
	}
	if aClaim == nil || bClaim == nil || aClaim.Summary != bClaim.Summary {
		t.Fatal("MON-05 differs between principals")
	}
}

// ---------- the quotation cap, defensively ----------

func TestEvidenceQuoteCap(t *testing.T) {
	w := newHarnessWorld(t)
	ctx := context.Background()

	// A future port's drift: an over-long stored quote clamps at the
	// cap and SAYS so — in search AND get. The claim is inserted
	// AFTER the migration backfill: a claim outside the seed carries
	// its own FTS row (the KB's write path would too — the seed
	// migration is not the only door).
	long := strings.TrimSuffix(strings.Repeat("word ", 250), " ")
	if _, err := w.db.ExecContext(ctx, `
		INSERT INTO ai_evidence_claims (id, topic, source_key, summary, contested, used_for, quote, quote_ref, check_label)
		VALUES ('TST-99', 'STR', 'ACSM2026-RT', 'synthetic over-long quote', 0, '', ?, 'pmc_x.txt', 'auto')`, long); err != nil {
		t.Fatal(err)
	}
	if _, err := w.db.ExecContext(ctx, `
		INSERT INTO ai_evidence_fts (claim_id, summary, quote, used_for, population, number)
		VALUES ('TST-99', 'synthetic over-long quote', ?, '', '', '')`, long); err != nil {
		t.Fatal(err)
	}
	// "synthetic" is unique to TST-99 in the seeded subset — the OR'd
	// token query finds exactly the drifted claim.
	matches, _, err := w.store.SearchEvidence(ctx, w.alice, EvidenceSearchInput{Query: "synthetic"})
	if err != nil {
		t.Fatal(err)
	}
	if len(matches) != 1 || !matches[0].QuoteTruncated {
		t.Fatalf("search clamp = %+v, want one truncated match", matches)
	}
	if n := evidenceQuoteWords(strings.TrimSuffix(matches[0].Quote, " …(quote truncated at the 200-word cap)")); n != evidenceQuoteWordLimit {
		t.Errorf("clamped quote = %d words, want %d", n, evidenceQuoteWordLimit)
	}
	claim, _, err := w.store.GetEvidenceClaim(ctx, w.alice, "TST-99")
	if err != nil {
		t.Fatal(err)
	}
	if claim == nil || !claim.QuoteTruncated || evidenceQuoteWords(claim.Quote) > evidenceQuoteWordLimit+8 {
		t.Fatalf("get clamp = %+v", claim)
	}

	// The in-seed quotes never trip the clamp: no seeded match is
	// truncated.
	all, _, err := w.store.SearchEvidence(ctx, w.alice, EvidenceSearchInput{Query: "the", Limit: 20})
	if err != nil {
		t.Fatal(err)
	}
	for _, m := range all {
		if m.ID != "TST-99" && m.QuoteTruncated {
			t.Errorf("seeded claim %s trips the quote clamp", m.ID)
		}
	}
}

// ---------- the runtime tool wiring ----------

func TestEvidenceRuntimeTool(t *testing.T) {
	w := newHarnessWorld(t)
	ctx := context.Background()

	fake := &fakeToolLoop{
		name: "homelab-llm",
		rounds: []fakeRound{
			{toolCalls: []ToolLoopToolCall{{
				ID: "c1", Type: "function",
				Function: ToolLoopFunctionCall{Name: "evidence.search", Arguments: `{"query":"progression","limit":5}`},
			}}, finish: "tool_calls"},
			{toolCalls: []ToolLoopToolCall{{
				ID: "c2", Type: "function",
				Function: ToolLoopFunctionCall{Name: "evidence.get", Arguments: `{"id":"STR-01","source":"ACSM2026-RT"}`},
			}}, finish: "tool_calls"},
			{toolCalls: []ToolLoopToolCall{{
				ID: "c3", Type: "function",
				Function: ToolLoopFunctionCall{Name: "evidence.search", Arguments: `{"query":"x","topic":"NOPE"}`},
			}}, finish: "tool_calls"},
			{content: "Done.", finish: "stop"},
		},
	}
	rt := newHarnessRuntime(t, w, fake, nil, nil, nil)
	conv, err := rt.CreateConversation(ctx, w.alice, "Evidence")
	if err != nil {
		t.Fatal(err)
	}
	run, err := rt.StartRun(ctx, w.alice, StartRunInput{
		ConversationID: conv.ID, Content: "plan me", IdempotencyKey: "k-evidence",
	})
	if err != nil {
		t.Fatal(err)
	}
	rt.Wait()
	if got, err := rt.GetRun(ctx, w.alice, run.ID); err != nil || got.Status != RunStatusCompleted {
		t.Fatalf("run = %+v (%v), want completed", got, err)
	}

	calls := fake.callList()
	if len(calls) != 4 {
		t.Fatalf("calls = %d, want 4", len(calls))
	}
	// The catalog the provider sees: 27 tools (20 reads + 7 writes —
	// publish_plan joined the training writes per ADR 0021 D3's
	// addendum), evidence.search/evidence.get among them (M5 adds
	// conversation.search — the transcript corpus).
	catalog := harnessCatalog()
	if len(catalog) != 27 {
		t.Errorf("catalog = %d tools, want 27", len(catalog))
	}
	if len(calls[0].Tools) != len(catalog) {
		t.Errorf("provider tools = %d, want %d", len(calls[0].Tools), len(catalog))
	}
	reads := 0
	for _, tool := range catalog {
		if isHarnessWrite(tool.Name) {
			continue
		}
		reads++
	}
	if reads != 20 || len(catalog)-reads != 7 {
		t.Errorf("catalog = %d reads + %d writes, want 20+7", reads, len(catalog)-reads)
	}

	toolMsg := func(callID string) map[string]any {
		t.Helper()
		// Key by ToolCallID: the conversation history carries EVERY
		// past tool result, so name-matching would find the wrong one.
		for _, call := range calls {
			for _, m := range call.Messages {
				if m.Role == ToolLoopRoleTool && m.ToolCallID == callID {
					var doc map[string]any
					if err := json.Unmarshal([]byte(m.Content), &doc); err != nil {
						t.Fatalf("tool result %s: %v (%s)", callID, err, m.Content)
					}
					return doc
				}
			}
		}
		t.Fatalf("no tool result for %s", callID)
		return nil
	}

	// Round 1's result: matches + the coverage label (the honesty
	// contract — the numbers the model may quote are labelled).
	search := toolMsg("c1")
	data, _ := search["data"].(map[string]any)
	if data == nil {
		t.Fatalf("search result = %+v", search)
	}
	matches, _ := data["matches"].([]any)
	if len(matches) == 0 {
		t.Errorf("search found no matches for 'progression'")
	}
	total, _ := data["total"].(float64)
	completeness, _ := search["completeness"].(map[string]any)
	coverage, _ := completeness["coverage"].(string)
	if !strings.Contains(coverage, "seeded subset — 200 of 614 upstream claims") ||
		!strings.Contains(coverage, "ac8f8a7") {
		t.Errorf("coverage label = %q", coverage)
	}
	// Truncation honesty: limit 5 against a larger total IS labelled.
	trunc, _ := completeness["truncated"].(bool)
	if trunc != (total > float64(len(matches))) {
		t.Errorf("truncated = %v, want total(%v) > returned(%d)", trunc, total, len(matches))
	}

	// Round 2's result: evidence.get with BOTH keys is a validation
	// error (exactly one), honestly reported.
	get := toolMsg("c2")
	if errMsg, _ := get["error"].(string); !strings.Contains(errMsg, "exactly one") {
		t.Errorf("evidence.get both-keys = %+v, want an 'exactly one' validation error", get)
	}

	// Round 3's result: the unknown topic fails validation, never an
	// empty result set.
	badTopic := toolMsg("c3")
	if errMsg, _ := badTopic["error"].(string); !strings.Contains(errMsg, "must be one of") {
		t.Errorf("bad topic = %+v, want a topic enum error", badTopic)
	}

	// The audit: the tool calls are recorded with the evidence domain.
	var domains string
	if err := w.db.QueryRowContext(ctx, `
		SELECT GROUP_CONCAT(domain, ',') FROM ai_tool_calls WHERE run_id=?`, run.ID).Scan(&domains); err != nil {
		t.Fatal(err)
	}
	if domains != "evidence,evidence,evidence" {
		t.Errorf("tool call domains = %q", domains)
	}
}

// ---------- the coverage label ----------

func TestEvidenceCoverageLabel(t *testing.T) {
	label := evidenceCoverageLabel()
	if label == nil {
		t.Fatal("no coverage label — the manifest did not parse")
	}
	cov, _ := label["coverage"].(string)
	for _, want := range []string{
		"seeded subset — 200 of 614 upstream claims",
		"121 of 267 sources",
		"0x2668/evidence-coach@ac8f8a7",
		"coverage gap, never a verdict",
	} {
		if !strings.Contains(cov, want) {
			t.Errorf("coverage label missing %q:\n%s", want, cov)
		}
	}
}
