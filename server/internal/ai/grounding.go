// grounding.go — M4 grounding (ADR 0029 D4): citation/provenance is
// NOT semantic support. The pipeline separates the two:
//
//  1. the RUN-LOCAL EVIDENCE SET — the claims THIS run's evidence
//     tools returned, captured like runProposals (local to the run,
//     never shared between runs);
//  2. the MECHANICAL check (attribution only) — every claim ID the
//     answer cites exists in that run's set, the stored source
//     metadata matches, the quoted span matches the stored text;
//  3. the SEMANTIC verifier (support) — a separate pass on the SAME
//     provider: does the cited evidence support the answer's claims?
//     Strict-schema verdict; malformed/unavailable gets ONE bounded
//     retry with a correction (the ask.go validator pattern);
//     unsupported gets ONE answer repair. Any path that is not
//     "supported" labels honestly — the answer is NEVER "verified"
//     without the verifier (DATA_GOVERNANCE §8's labelling discipline
//     applied to the "verified" claim itself).
//
// The citation form is the seed skill's own convention: bracketed
// claim IDs — [STR-01], or groups [STR-01, STR-05]. The harness system
// prompt carries the contract; the skill carries the advisory.
package ai

import (
	"context"
	"encoding/json"
	"fmt"
	"regexp"
	"strings"

	"recuerdos/internal/training"
)

// ---------- the labels (the honest vocabulary) ----------

const (
	// GroundingLabelVerified: mechanical attribution passed AND the
	// semantic verifier supported the answer. The only path to the
	// word "verified" (DATA_GOVERNANCE §8).
	GroundingLabelVerified = "verified"
	// GroundingLabelCited: attribution passed; semantic support
	// unproven (unsupported, or the verifier unavailable/unvalidated).
	// Cited is NOT verified — the distinction IS the product.
	GroundingLabelCited = "cited"
	// GroundingLabelUngrounded: the answer cites claims the run never
	// saw, or the stored provenance drifted from what the run's tools
	// returned.
	GroundingLabelUngrounded = "ungrounded"

	GroundingMechanicalPassed = "passed"
	GroundingMechanicalFailed = "failed"

	GroundingSemanticVerified    = "verified"
	GroundingSemanticUnsupported = "unsupported"
	GroundingSemanticUnvalidated = "unvalidated"
)

// groundingMaxProviderRounds is the bounded budget the grounding stage
// may spend BEYOND the tool loop: verifier attempt, the bounded
// correction retry, ONE answer repair and the post-repair verdict —
// four worst case. The run's deadline accounts for them (NewRuntime).
const groundingMaxProviderRounds = 4

// groundingVerifierMaxTokens bounds the verdict round. The first live
// run (2026-12-30, Pyroclast Qwen4) measured the old 512 as too small:
// the model thinks before it answers, and the budget truncated the
// thinking away from the verdict ("finished with length and no
// content"). 2048 leaves the reasoning room; the verdict itself stays
// strict-schema parsed, so the round remains cheap and bounded.
const groundingVerifierMaxTokens = 2048

// ---------- the persisted record ----------

// AiMessageGrounding is one assistant message's grounding record
// (ai_messages.grounding): the claims it cited, the mechanical
// attribution verdict, the semantic verifier outcome and the label.
// nil (the ” column) means the answer makes no evidence claim — an
// uncited answer carries no grounding record, never a silent "verified".
type AiMessageGrounding struct {
	CitedClaims []string           `json:"cited_claims"`
	Mechanical  string             `json:"mechanical"`
	Failures    []string           `json:"failures,omitempty"`
	Semantic    *GroundingSemantic `json:"semantic,omitempty"`
	Label       string             `json:"label"`
}

// GroundingSemantic is the verifier's outcome, as the record keeps it.
type GroundingSemantic struct {
	Status    string `json:"status"`
	Supported *bool  `json:"supported,omitempty"`
	Strength  string `json:"strength,omitempty"`
}

// decodeMessageGrounding reads the persisted record; drifted or
// unparseable JSON degrades to no record (the prescreen columns' rule —
// a corrupt record is an absence, never a guess).
func decodeMessageGrounding(raw string) *AiMessageGrounding {
	if strings.TrimSpace(raw) == "" {
		return nil
	}
	var g AiMessageGrounding
	if err := json.Unmarshal([]byte(raw), &g); err != nil {
		return nil
	}
	if g.Label == "" {
		return nil
	}
	return &g
}

// groundingEventSummary is the run.finished payload's grounding
// projection: label + cited claim IDs + verdict statuses — the outcome
// without the answer text (the event stream stays a summary).
func groundingEventSummary(g *AiMessageGrounding) map[string]any {
	if g == nil {
		return nil
	}
	out := map[string]any{
		"label":        g.Label,
		"cited_claims": g.CitedClaims,
		"mechanical":   g.Mechanical,
	}
	if g.Semantic != nil {
		out["semantic_status"] = g.Semantic.Status
	}
	return out
}

// ---------- citation extraction ----------

var (
	// bracketSpanRe matches every bracketed span (the citation carrier);
	// the span's CONTENT is then claim-filtered — prose brackets hold
	// nothing, and a citation is the claim, not the bracket.
	bracketSpanRe = regexp.MustCompile(`\[([^\]\[]*)\]`)
	// claimIDRe pins the seed's claim-ID shape (all 200 seeded claims
	// match ^[A-Z]+-\d+$): topic prefix + number.
	claimIDRe = regexp.MustCompile(`^[A-Z]+-[0-9]{1,4}$`)
)

// extractCitedClaims returns the claim IDs an answer cites — bracket
// form [STR-01] or groups [STR-01, STR-05] (the seed skill's own
// convention). First-appearance order, deduplicated.
func extractCitedClaims(text string) []string {
	var out []string
	seen := map[string]bool{}
	for _, m := range bracketSpanRe.FindAllStringSubmatch(text, -1) {
		for _, tok := range strings.Split(m[1], ",") {
			tok = strings.TrimSpace(tok)
			if claimIDRe.MatchString(tok) && !seen[tok] {
				seen[tok] = true
				out = append(out, tok)
			}
		}
	}
	return out
}

// ---------- the run-local evidence set ----------

// runEvidenceEntry is one claim AS THIS RUN'S TOOLS RETURNED IT — the
// attribution baseline. full=false marks a bare ID reference (an
// evidence.get-by-source hit: the ID and its source key, no claim
// content) — such an entry can only be checked for source attribution.
type runEvidenceEntry struct {
	claimID    string
	sourceKey  string
	summary    string
	number     string
	population string
	usedFor    string
	quote      string
	contested  bool
	full       bool
	title      string
	year       *int
	level      string
}

// runEvidence is one run's evidence set (ADR 0029 D4): the claims THIS
// run's evidence tools returned. Captured like runProposals — local to
// the run, never shared. A claim the run never saw is outside its
// evidence, whatever the KB holds: grounding checks attribution against
// THIS set and provenance against the store.
type runEvidence struct {
	entries map[string]runEvidenceEntry
}

func newRunEvidence() *runEvidence {
	return &runEvidence{entries: map[string]runEvidenceEntry{}}
}

// evidenceCaptureDoc is the shape of an evidence tool's result payload
// (the three lookup modes of executeEvidenceToolCall).
type evidenceCaptureDoc struct {
	Matches  []EvidenceMatch   `json:"matches"`
	Found    *bool             `json:"found"`
	Claim    *AiEvidenceClaim  `json:"claim"`
	Source   *AiEvidenceSource `json:"source"`
	ClaimIDs []string          `json:"claim_ids"`
}

// capture records what one successful evidence tool call returned.
// Called from the runtime's evidence dispatch — a failed or blocked
// call captures nothing.
func (e *runEvidence) capture(data any) {
	raw, err := json.Marshal(data)
	if err != nil {
		return
	}
	var doc evidenceCaptureDoc
	if err := json.Unmarshal(raw, &doc); err != nil {
		return
	}
	switch {
	case doc.Matches != nil:
		// evidence.search: every match is a full entry (claim + source
		// metadata as the search returned it).
		for _, m := range doc.Matches {
			e.entries[m.ID] = runEvidenceEntry{
				claimID: m.ID, sourceKey: m.Source.Key,
				summary: m.Summary, number: m.Number, population: m.Population,
				usedFor: m.UsedFor, quote: m.Quote, contested: m.Contested,
				full: true, title: m.Source.Title, year: m.Source.Year, level: m.Source.Level,
			}
		}
	case doc.Found != nil && *doc.Found && doc.Claim != nil && doc.Source != nil:
		// evidence.get by ID: the full claim + source.
		e.entries[doc.Claim.ID] = runEvidenceEntry{
			claimID: doc.Claim.ID, sourceKey: doc.Claim.SourceKey,
			summary: doc.Claim.Summary, number: doc.Claim.Number,
			population: doc.Claim.Population, usedFor: doc.Claim.UsedFor,
			quote: doc.Claim.Quote, contested: doc.Claim.Contested,
			full: true, title: doc.Source.Title, year: doc.Source.Year, level: doc.Source.Level,
		}
	case doc.Found != nil && *doc.Found && doc.Source != nil:
		// evidence.get by source: the claim IDs the source backs —
		// bare ID references (source attribution only).
		for _, id := range doc.ClaimIDs {
			if _, exists := e.entries[id]; exists {
				continue
			}
			e.entries[id] = runEvidenceEntry{claimID: id, sourceKey: doc.Source.Key}
		}
	}
}

// verifierPayload is the entry as the semantic verifier sees it: the
// claim content + its attribution, nothing else (no raw pointers).
func (e runEvidenceEntry) verifierPayload() map[string]any {
	out := map[string]any{"id": e.claimID, "source_key": e.sourceKey, "contested": e.contested}
	if e.full {
		out["summary"] = e.summary
		if e.number != "" {
			out["number"] = e.number
		}
		if e.population != "" {
			out["population"] = e.population
		}
		if e.usedFor != "" {
			out["used_for"] = e.usedFor
		}
		out["quote"] = e.quote
		out["source_title"] = e.title
		out["source_level"] = e.level
		if e.year != nil {
			out["source_year"] = *e.year
		}
	}
	return out
}

// ---------- the mechanical check (attribution only) ----------

// mechanicalGroundingCheck proves attribution, never support: every
// cited claim ID exists in the RUN's evidence set; the stored claim's
// source key matches what the run's tools returned; for full entries
// the stored source metadata and the stored quotation match. Failures
// are "CLAIM-ID: reason" strings, in citation order.
func (r *Runtime) mechanicalGroundingCheck(ctx context.Context, p training.Principal, cited []string, ev *runEvidence) (bool, []string) {
	var failures []string
	for _, id := range cited {
		e, ok := ev.entries[id]
		if !ok {
			failures = append(failures, id+": outside-run-set")
			continue
		}
		claim, source, err := r.store.GetEvidenceClaim(ctx, p, id)
		if err != nil || claim == nil || source == nil {
			failures = append(failures, id+": missing-in-kb")
			continue
		}
		if claim.SourceKey != e.sourceKey || source.Key != e.sourceKey {
			failures = append(failures, id+": source-drift")
			continue
		}
		if !e.full {
			// A bare ID reference: the source-key match IS the
			// attribution check (the run never saw the content).
			continue
		}
		if e.title != source.Title || e.level != source.Level || !sameEvidenceYear(e.year, source.Year) {
			failures = append(failures, id+": metadata-drift")
			continue
		}
		stored, _ := clampEvidenceQuote(claim.Quote)
		if e.quote != stored {
			failures = append(failures, id+": quote-drift")
		}
	}
	return len(failures) == 0, failures
}

func sameEvidenceYear(a, b *int) bool {
	if a == nil || b == nil {
		return a == nil && b == nil
	}
	return *a == *b
}

// ---------- the semantic verifier (support) ----------

// groundingVerifierSystem is the verifier's stable system prompt: the
// pass is a SEPARATE model round on the same provider (owner decision
// #3), judged by strict-schema verdict. Its input is the answer (which
// this provider already produced this run) + the run's own evidence
// entries (publisher research, never personal data) — no new egress
// surface for any provider class.
const groundingVerifierSystem = `You are the grounding verifier for the Recuerdos evidence coach.
You receive one answer and the knowledge-base claims it cites.
Decide ONLY whether the cited evidence supports the answer's claims:
attribution is not support — check entailment, population and strength.
Each cited_claim may include summary, number, population, used_for and quote;
use those fields as the evidence, and do not infer missing values or details.
Check every factual and numeric assertion in the answer against the cited claims,
including sample/population details; unrelated or insufficient citations do not support it.
An accurate paraphrase of a supplied summary/number/population is supported;
do not reject it only because the answer uses different words. Do reject any
added specifics or a shift in the claim's stated outcome, population or used_for.
The answer's own prose is not evidence. A contested claim supports only
a contested-statement use of it.
Reply with exactly one JSON object and nothing else:
{"supported": true, "strength": "strong"}
"supported" is true only when every cited claim backs the answer's
stated use of it; "strength" rates the support: strong, moderate or weak.`

// groundingVerdict is the verifier's strict-schema verdict.
type groundingVerdict struct {
	Supported *bool  `json:"supported"`
	Strength  string `json:"strength"`
}

// verdictJSONRe extracts the first JSON object when the model wraps
// the verdict in prose (the shim validates nothing — M0).
var verdictJSONRe = regexp.MustCompile(`\{[^{}]*\}`)

// parseGroundingVerdict accepts the verdict ONLY in its strict schema:
// a boolean "supported" and a strength in the enum. Anything else is
// malformed (the bounded retry's trigger), never a lenient guess.
func parseGroundingVerdict(text string) (groundingVerdict, bool) {
	trimmed := strings.TrimSpace(text)
	var v groundingVerdict
	if err := json.Unmarshal([]byte(trimmed), &v); err != nil {
		m := verdictJSONRe.FindString(trimmed)
		if m == "" {
			return v, false
		}
		if err := json.Unmarshal([]byte(m), &v); err != nil {
			return v, false
		}
	}
	if v.Supported == nil {
		return v, false
	}
	switch v.Strength {
	case "strong", "moderate", "weak":
		return v, true
	}
	return v, false
}

// groundingVerifierCorrection is the bounded retry's correction turn
// (the ask.go ResponseValidator pattern: one retry, then the honest
// label).
func groundingVerifierCorrection() string {
	return "Reply with exactly one JSON object and nothing else: " +
		`{"supported": true|false, "strength": "strong"|"moderate"|"weak"}.`
}

// groundingRepairInstruction is the ONE answer repair's correction
// turn: restate within the evidence or drop the claim.
func groundingRepairInstruction(cited []string) string {
	return "The grounding verifier did not support the answer's claims: " +
		strings.Join(cited, ", ") + ". Restate the answer using only what " +
		"the cited evidence fields (summary, number, population, used_for and quote) support, " +
		"or drop the unsupported claim. Do not add study details or numbers " +
		"from memory. Return only the final user-facing answer: do not mention " +
		"the verifier, repair, prior draft, dropped claims or tool calls. Keep it " +
		"to at most three concise bullets. Every factual sentence must end with " +
		"one of these exact bracketed IDs; do not add a different claim ID: " +
		strings.Join(cited, ", ") + ". If the cited claims provide no supported number, " +
		"state that briefly and stop."
}

func isSupported(v groundingVerdict) bool { return v.Supported != nil && *v.Supported }

// verifierRound is one separate provider pass — the ledger's "grounding"
// kind at its round/attempt position (the stage's calls continue the
// run's round numbering after the settling round; the correction retry
// shares the verifier's round as attempt 2). Err/malformed return
// ok=false — the caller's bounded-retry logic, never a run failure.
func (r *Runtime) verifierRound(ctx context.Context, p training.Principal, run AiRun, round, attempt int, answer string, cited []string, ev *runEvidence, correction string) (groundingVerdict, bool) {
	entries := make([]map[string]any, 0, len(cited))
	for _, id := range cited {
		if e, ok := ev.entries[id]; ok {
			entries = append(entries, e.verifierPayload())
		}
	}
	payload, err := json.Marshal(map[string]any{"answer": answer, "cited_claims": entries})
	if err != nil {
		return groundingVerdict{}, false
	}
	msgs := []ToolLoopMessage{{Role: ToolLoopRoleUser, Content: string(payload)}}
	if correction != "" {
		msgs = append(msgs, ToolLoopMessage{Role: ToolLoopRoleUser, Content: correction})
	}
	res, err := r.callProvider(ctx, p, run, providerCallMeta{
		CallKind: ProviderCallKindGrounding,
		Round:    round,
		Attempt:  attempt,
	}, ToolLoopRequest{
		System:     groundingVerifierSystem,
		Messages:   msgs,
		ToolChoice: ToolChoiceNone,
		MaxTokens:  groundingVerifierMaxTokens,
	})
	if err != nil {
		r.logger.Warn("grounding verifier round failed", "run", run.ID, "error", err)
		return groundingVerdict{}, false
	}
	v, ok := parseGroundingVerdict(finalAnswer(res))
	if !ok {
		r.logger.Warn("grounding verifier verdict malformed", "run", run.ID)
	}
	return v, ok
}

// ---------- the grounding stage ----------

// groundAnswer is the M4 grounding stage, run before the final commit:
// extract the answer's cited claims, prove attribution (mechanical),
// then prove support (the semantic verifier) within the bounded budget
// — at most ONE correction retry and ONE answer repair. It returns the
// (possibly repaired) answer and the record to persist. An uncited
// answer returns nil: no evidence claim, no grounding record.
//
// baseRound is the run's next ledger round: the stage's provider calls
// continue the run's round numbering after the settling round (the
// verifier's round, its correction retry sharing the round as attempt
// 2, the repair and the post-repair verdict each their own round) —
// they never collide with the tool loop's own positions.
func (r *Runtime) groundAnswer(ctx context.Context, p training.Principal, run AiRun, prompt runPrompt, final string, ev *runEvidence, baseRound int) (string, *AiMessageGrounding) {
	cited := extractCitedClaims(final)
	if len(cited) == 0 {
		return final, nil
	}
	if passed, failures := r.mechanicalGroundingCheck(ctx, p, cited, ev); !passed {
		return final, &AiMessageGrounding{
			CitedClaims: cited, Mechanical: GroundingMechanicalFailed,
			Failures: failures, Label: GroundingLabelUngrounded,
		}
	}

	verdict, ok := r.verifierRound(ctx, p, run, baseRound, 1, final, cited, ev, "")
	if ok && isSupported(verdict) {
		return final, verifiedRecord(cited, verdict)
	}
	if !ok {
		// Malformed or unavailable: ONE bounded retry with a correction
		// (the ask.go validator pattern), then the honest label.
		verdict, ok = r.verifierRound(ctx, p, run, baseRound, 2, final, cited, ev, groundingVerifierCorrection())
		if !ok {
			return final, unvalidatedRecord(cited)
		}
		if !isSupported(verdict) {
			return r.repairGroundedAnswer(ctx, p, run, prompt, final, cited, ev, baseRound+1)
		}
		return final, verifiedRecord(cited, verdict)
	}
	return r.repairGroundedAnswer(ctx, p, run, prompt, final, cited, ev, baseRound+1)
}

// repairGroundedAnswer is the ONE bounded re-grounding round: the
// conversation (which already ends with the answer's assistant turn)
// plus the repair instruction — a narration retry (no tools). The
// repaired answer stands on its own: re-extracted citations,
// re-checked attribution, one final verdict. A repair that delivers
// nothing (error, empty, or an echo) leaves the ORIGINAL answer
// standing, honestly labelled unsupported.
//
// round is the repair call's ledger round (the verifier's next round;
// the post-repair verdict takes round+1).
func (r *Runtime) repairGroundedAnswer(ctx context.Context, p training.Principal, run AiRun, prompt runPrompt, final string, cited []string, ev *runEvidence, round int) (string, *AiMessageGrounding) {
	res, err := r.callProvider(ctx, p, run, providerCallMeta{
		CallKind: ProviderCallKindGrounding,
		Round:    round,
		Attempt:  1,
		Prompt:   prompt,
	}, ToolLoopRequest{
		System: harnessSystemPrompt,
		Messages: append(prompt.wireMessages(),
			ToolLoopMessage{Role: ToolLoopRoleUser, Content: groundingRepairInstruction(cited)}),
		ToolChoice: ToolChoiceNone,
	})
	if err != nil {
		r.logger.Warn("grounding repair round failed", "run", run.ID, "error", err)
		return final, unsupportedRecord(cited, nil)
	}
	repaired := finalAnswer(res)
	if len([]rune(repaired)) > messageContentLimit {
		repaired = string([]rune(repaired)[:messageContentLimit])
	}
	if strings.TrimSpace(repaired) == "" || repaired == final {
		return final, unsupportedRecord(cited, nil)
	}

	repairedCited := extractCitedClaims(repaired)
	if len(repairedCited) == 0 {
		// The repair dropped every claim: nothing left to ground.
		return repaired, nil
	}
	if passed, failures := r.mechanicalGroundingCheck(ctx, p, repairedCited, ev); !passed {
		return repaired, &AiMessageGrounding{
			CitedClaims: repairedCited, Mechanical: GroundingMechanicalFailed,
			Failures: failures, Label: GroundingLabelUngrounded,
		}
	}
	verdict, ok := r.verifierRound(ctx, p, run, round+1, 1, repaired, repairedCited, ev, "")
	switch {
	case ok && isSupported(verdict):
		return repaired, verifiedRecord(repairedCited, verdict)
	case ok:
		return repaired, unsupportedRecord(repairedCited, &verdict)
	default:
		return repaired, unvalidatedRecord(repairedCited)
	}
}

// ---------- record builders ----------

func verifiedRecord(cited []string, v groundingVerdict) *AiMessageGrounding {
	supported := true
	return &AiMessageGrounding{
		CitedClaims: cited, Mechanical: GroundingMechanicalPassed,
		Semantic: &GroundingSemantic{
			Status: GroundingSemanticVerified, Supported: &supported, Strength: v.Strength,
		},
		Label: GroundingLabelVerified,
	}
}

func unsupportedRecord(cited []string, v *groundingVerdict) *AiMessageGrounding {
	supported := false
	rec := &AiMessageGrounding{
		CitedClaims: cited, Mechanical: GroundingMechanicalPassed,
		Semantic: &GroundingSemantic{Status: GroundingSemanticUnsupported, Supported: &supported},
		Label:    GroundingLabelCited,
	}
	if v != nil {
		rec.Semantic.Strength = v.Strength
	}
	return rec
}

func unvalidatedRecord(cited []string) *AiMessageGrounding {
	return &AiMessageGrounding{
		CitedClaims: cited, Mechanical: GroundingMechanicalPassed,
		Semantic: &GroundingSemantic{Status: GroundingSemanticUnvalidated},
		Label:    GroundingLabelCited,
	}
}

// String renders the record for logs (payload-free: IDs + statuses).
func (g AiMessageGrounding) String() string {
	parts := []string{fmt.Sprintf("label=%s cited=%d", g.Label, len(g.CitedClaims))}
	if g.Semantic != nil {
		parts = append(parts, "semantic="+g.Semantic.Status)
	}
	if len(g.Failures) > 0 {
		parts = append(parts, "failures="+strings.Join(g.Failures, ";"))
	}
	return strings.Join(parts, " ")
}
