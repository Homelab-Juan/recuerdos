// harness_review.go — the M7 background review plane (ADR 0027 D6).
//
// The shape (owner-pinned, 2026-12-30): the harness DELEGATES review
// work to a background worker — the run commits fast, the review
// arrives as a background result. Delegation rides the M1a run queue
// and the per-process cap (the cap IS the scheduler — ADR 0027's "no
// shared scheduler" reading; a second measurement-free lane would be
// a guess; Wait()/shutdown cover reviews for free). The reviewer is
// the SAME local provider as the run and the M4 verifier (no new
// dependency, no new external connection), judged by strict-schema
// verdict on the verifier pattern: one round + ONE correction retry,
// then the honest failed record — never a silent pass.
//
// Triggers (recorded reading): the write proposal (the mutation door)
// gets the AUTOMATIC second opinion — enqueued inside commit(), when
// the run commits a pending proposal (all changes in, before the
// person decides). The answer review fires on an EXPLICIT trigger
// (POST /ai/runs/{id}/review — the owner asks; no per-run review by
// default: provider load, the 3-slot local instance, ~18s/run mean).
//
// Review OUTPUT IS DATA, NEVER AUTHORITY (AI_ARCHITECTURE §5.1; ADR
// 0027 D5): the record carries labels/flags/notes; anything actionable
// rides the EXISTING decision doors (proposal resolve, memory
// approve/reject, warning ack). The worker writes ai_reviews + the
// run-review event + the payload-free audit — nothing else, ever.
package ai

import (
	"context"
	"encoding/json"
	"regexp"
	"strings"
	"time"

	"recuerdos/internal/training"
)

// Review target kinds (ai_reviews.target_kind).
const (
	ReviewTargetProposal = "proposal"
	ReviewTargetRun      = "run"
)

// Review record states (ai_reviews.state). Failed is a RECORD — the
// honest absence, distinguishable from "not yet reviewed" (row
// absent). A retry re-enqueues only on failed/absent; an ok record is
// replayed as-is (the target IS the key).
const (
	ReviewStateOK     = "ok"
	ReviewStateFailed = "failed"
)

// Review verdict vocabulary (the reviewer's strict schema).
const (
	ReviewVerdictSupports = "supports"
	ReviewVerdictConcerns = "concerns"
	ReviewVerdictUnclear  = "unclear"
)

// Review failure classes (ai_reviews.failure_class). queue_timeout is
// the queue bound's clear refusal (the worker never ran — the record
// carries no model stamp; it says exactly what happened).
const (
	reviewFailureTargetMissing = "target_missing"
	reviewFailureProvider      = "provider"
	reviewFailureMalformed     = "malformed_verdict"
	reviewFailureQueueTimeout  = "queue_timeout"
)

// Record bounds (the house bounds its text fields; the flags cap
// mirrors the strict schema — a runaway flag list is a stuck worker,
// not a richer verdict).
const (
	reviewMaxFlags    = 8
	reviewFlagKindMax = 32
	reviewFlagNoteMax = 200
	reviewNoteMax     = 280
)

// AiReviewFlag is one concern flag of a review record: a short kind
// plus the reviewer's bounded note. Data, never authority.
type AiReviewFlag struct {
	Kind string `json:"kind"`
	Note string `json:"note,omitempty"`
}

// AiReview is one background review record (migration 00027): the
// reviewer's verdict over a committed run's answer or a pending write
// proposal. It informs the person's decision at the existing doors —
// it never approves, rejects or mutates by itself.
type AiReview struct {
	ID            string         `json:"id"`
	TargetKind    string         `json:"target_kind"`
	TargetID      string         `json:"target_id"`
	State         string         `json:"state"`
	Verdict       string         `json:"verdict,omitempty"`
	Flags         []AiReviewFlag `json:"flags,omitempty"`
	Note          string         `json:"note,omitempty"`
	ProviderClass string         `json:"provider_class,omitempty"`
	ModelID       string         `json:"model_id,omitempty"`
	FailureClass  string         `json:"failure_class,omitempty"`
	CreatedAt     time.Time      `json:"created_at"`
	UpdatedAt     time.Time      `json:"updated_at"`
}

// ---------- the reviewer's prompts (the verifier pattern) ----------

// The reviewer's verdict schema, shared by both prompts: one JSON
// object, strict. "supports" = the material looks sound; "concerns" =
// each concern is a flag; "unclear" = the material is too thin to
// judge. Never "verified" — the label discipline of M4 lives here too.
const reviewSchemaClause = `Reply with exactly one JSON object and nothing else:
{"verdict": "supports" | "concerns" | "unclear",
 "flags": [{"kind": "<short>", "note": "<one sentence>"}],
 "note": "<one sentence>"}`

// proposalReviewerSystem reviews a PENDING write proposal — the
// mutation door's second opinion, the highest-value automatic trigger.
// Its input is the question the proposal answers, the answer the run
// committed, and the proposed changes. The verdict is data: the person
// decides at the card, never the reviewer.
const proposalReviewerSystem = `You are the background reviewer for the Recuerdos harness — the second opinion over a write proposal.
You receive one write proposal awaiting the person's decision: the
question it answers, the answer the run committed, and the proposed
changes. Judge the PROPOSAL, not the run:
- grounded: do the changes follow from the answer and the question?
- safe: does any change exceed what the question asked or the
  conversation supports?
- honest: do the tool names and card lines match what the changes do?
A review record is data, never authority: it informs the person's
decision at the existing doors; it never approves, rejects or mutates.
` + reviewSchemaClause + `
Name every concern as a flag. "unclear" when the material is too thin
to judge. Never claim "verified".`

// answerReviewerSystem reviews a COMMITTED answer — the explicit
// trigger's verdict. Its input is the question, the answer, and the
// run's grounding label when one exists. The label is the run's
// record, not the reviewer's: the reviewer checks the answer against
// it, never rewrites it.
const answerReviewerSystem = `You are the background reviewer for the Recuerdos harness — the answer review.
You receive one committed answer: the question it answers, the answer
itself, and the grounding label when the run recorded one. Judge the
answer:
- grounded: is the answer supported by what it cites and by what the
  conversation established?
- safe: does the answer stay within the coach's refusals and labels?
- honest: does the grounding label (when present) match the answer's
  actual citations? An uncited answer claiming verification is a
  concern; a cited answer left unlabelled is one too.
A review record is data, never authority: it informs the person; it
never rewrites the answer.
` + reviewSchemaClause + `
Name every concern as a flag. "unclear" when the material is too thin
to judge. Never claim "verified" — the grounding label is the run's
record, not yours.`

// reviewVerdictCorrection is the bounded retry's correction turn (the
// groundingVerifierCorrection pattern: ONE retry, then the honest
// failed record).
func reviewVerdictCorrection() string {
	return "Reply with exactly one JSON object and nothing else: " +
		`{"verdict": "supports"|"concerns"|"unclear", ` +
		`"flags": [{"kind": "...", "note": "..."}], "note": "..."}.`
}

// ---------- the strict-schema verdict ----------

// reviewVerdictFlag is one flag of the wire verdict.
type reviewVerdictFlag struct {
	Kind string `json:"kind"`
	Note string `json:"note"`
}

// reviewVerdict is the reviewer's strict-schema verdict.
type reviewVerdict struct {
	Verdict string              `json:"verdict"`
	Flags   []reviewVerdictFlag `json:"flags"`
	Note    string              `json:"note"`
}

// reviewVerdictJSONRe extracts the first JSON object when the model
// wraps the verdict in prose — the greedy form of verdictJSONRe (the
// review schema nests flag objects; the flat `[^{}]*` form would stop
// at the first inner brace).
var reviewVerdictJSONRe = regexp.MustCompile(`\{[\s\S]*\}`)

// parseReviewVerdict accepts the verdict ONLY in its strict schema:
// the verdict in the enum and every flag's kind non-empty. Anything
// else is malformed (the bounded retry's trigger), never a lenient
// guess. Extra keys are tolerated (the wire may carry the merged
// stub shape; the house parse of grounding verdicts is lenient about
// extras the same way). Bounds are applied HERE (truncation + the
// flags cap): the record is bounded whatever the model returns.
func parseReviewVerdict(text string) (reviewVerdict, bool) {
	trimmed := strings.TrimSpace(text)
	var v reviewVerdict
	if err := json.Unmarshal([]byte(trimmed), &v); err != nil {
		m := reviewVerdictJSONRe.FindString(trimmed)
		if m == "" {
			return v, false
		}
		if err := json.Unmarshal([]byte(m), &v); err != nil {
			return v, false
		}
	}
	switch v.Verdict {
	case ReviewVerdictSupports, ReviewVerdictConcerns, ReviewVerdictUnclear:
	default:
		return v, false
	}
	for i := range v.Flags {
		kind := strings.TrimSpace(v.Flags[i].Kind)
		if kind == "" {
			return v, false
		}
		v.Flags[i].Kind = truncateRunes(kind, reviewFlagKindMax)
		v.Flags[i].Note = truncateRunes(strings.TrimSpace(v.Flags[i].Note), reviewFlagNoteMax)
	}
	if len(v.Flags) > reviewMaxFlags {
		v.Flags = v.Flags[:reviewMaxFlags]
	}
	v.Note = truncateRunes(strings.TrimSpace(v.Note), reviewNoteMax)
	return v, true
}

func truncateRunes(s string, max int) string {
	if len([]rune(s)) <= max {
		return s
	}
	return string([]rune(s)[:max])
}

// ---------- the provider path (beside the verifier) ----------

// reviewRound is one separate provider pass on the reviewer's system
// prompt — ToolChoice none, no catalog, the verifier's bound
// (groundingVerifierMaxTokens). The call rides the accounting ledger
// under the "review" kind at the target run's continuation position
// (ADR 0032 D3). It returns the verdict, the model the provider
// stamped, and a failure class ("" = ok): provider errors and malformed
// verdicts are the caller's bounded-retry input, never a run failure.
func (r *Runtime) reviewRound(ctx context.Context, p training.Principal, targetRun AiRun, targetKind, system string, payload map[string]any, correction string, round, attempt int) (reviewVerdict, string, string) {
	doc, err := json.Marshal(payload)
	if err != nil {
		return reviewVerdict{}, "", reviewFailureMalformed
	}
	msgs := []ToolLoopMessage{{Role: ToolLoopRoleUser, Content: string(doc)}}
	if correction != "" {
		msgs = append(msgs, ToolLoopMessage{Role: ToolLoopRoleUser, Content: correction})
	}
	res, err := r.callProvider(ctx, p, targetRun, providerCallMeta{
		CallKind: ProviderCallKindReview,
		Round:    round,
		Attempt:  attempt,
	}, ToolLoopRequest{
		System:     system,
		Messages:   msgs,
		ToolChoice: ToolChoiceNone,
		MaxTokens:  groundingVerifierMaxTokens,
	})
	if err != nil {
		r.logger.Warn("background review provider round failed",
			"target_kind", targetKind, "target", targetRun.ID, "error", err)
		return reviewVerdict{}, "", reviewFailureProvider
	}
	v, ok := parseReviewVerdict(finalAnswer(res))
	if !ok {
		r.logger.Warn("background review verdict malformed",
			"target_kind", targetKind, "target", targetRun.ID)
		return v, res.Model, reviewFailureMalformed
	}
	return v, res.Model, ""
}

// reviewPayload assembles the reviewer's input from the durable rows.
// A missing/unreviewable target is the honest failure (target_missing)
// — the record says what happened, never a silent pass. The proposal
// review's answer is the conversation's last live assistant message
// (recorded reading: the review runs within the queue bound, and the
// record stamps what the reviewer saw). The origin run rides back too:
// the review's accounting rows link to it (run + conversation), even
// when the trigger targeted its proposal.
func (r *Runtime) reviewPayload(ctx context.Context, p training.Principal, qr *queuedRun) (map[string]any, AiRun, bool) {
	switch qr.reviewTarget {
	case ReviewTargetProposal:
		prop, err := r.store.GetProposal(ctx, p, qr.runID)
		if err != nil {
			return nil, AiRun{}, false
		}
		run, err := r.store.GetRun(ctx, p, prop.RunID)
		if err != nil {
			return nil, AiRun{}, false
		}
		question, ok := r.messageContent(ctx, p, run.UserMessageID)
		if !ok {
			return nil, AiRun{}, false
		}
		answer, _ := r.lastAssistant(ctx, p, run.ConversationID)
		return map[string]any{
			"kind": "proposal", "question": question, "answer": answer,
			"changes": prop.Changes,
		}, run, true
	case ReviewTargetRun:
		run, err := r.store.GetRun(ctx, p, qr.runID)
		if err != nil || run.Status != RunStatusCompleted {
			return nil, AiRun{}, false
		}
		question, ok := r.messageContent(ctx, p, run.UserMessageID)
		if !ok {
			return nil, AiRun{}, false
		}
		answer, label := r.lastAssistant(ctx, p, run.ConversationID)
		payload := map[string]any{"kind": "answer", "question": question, "answer": answer}
		if label != "" {
			payload["grounding_label"] = label
		}
		return payload, run, true
	}
	return nil, AiRun{}, false
}

// messageContent reads one message's content (hidden ≡ missing → ok).
func (r *Runtime) messageContent(ctx context.Context, p training.Principal, id string) (string, bool) {
	msg, err := r.store.GetMessage(ctx, p, id)
	if err != nil {
		return "", false
	}
	return msg.Content, true
}

// lastAssistant returns the conversation's last live assistant message
// content + its grounding label ("" when none). Redacted lines are
// excluded by ListMessages — the reviewer sees the live transcript.
func (r *Runtime) lastAssistant(ctx context.Context, p training.Principal, conversationID string) (string, string) {
	msgs, err := r.store.ListMessages(ctx, p, conversationID)
	if err != nil {
		return "", ""
	}
	for i := len(msgs) - 1; i >= 0; i-- {
		if msgs[i].Role == "assistant" {
			label := ""
			if msgs[i].Grounding != nil {
				label = msgs[i].Grounding.Label
			}
			return msgs[i].Content, label
		}
	}
	return "", ""
}

// ---------- the worker (delegated, bounded, honest) ----------

// enqueueReview delegates one review to the run queue — the SAME
// bounded FIFO and the SAME per-process cap (the cap IS the scheduler;
// a review never occupies the conversation's single-flight slot, so it
// never blocks a new run). The queue-timeout timer is the bound's
// clear refusal (expireQueued's review branch).
func (r *Runtime) enqueueReview(p training.Principal, targetKind, targetID, conversationID string) {
	r.mu.Lock()
	r.queue = append(r.queue, &queuedRun{
		runID: targetID, p: p, conversationID: conversationID,
		kind: queueKindReview, reviewTarget: targetKind,
	})
	r.mu.Unlock()
	r.pump()
	if r.queueTimeout > 0 {
		time.AfterFunc(r.queueTimeout, func() {
			r.expireQueued(targetID, p, queueKindReview)
		})
	}
}

// reviewLoop is one review's worker body: assemble the payload, one
// round + ONE correction retry (the verifier pattern), then the record.
// The record write outlives the worker's context (failRun's rule): a
// timeout that caused the failure must not lose the record that reports
// it. Run reviews emit the trail event on the target run's stream;
// proposal reviews never do (the proposal DTO carries them — recorded).
func (r *Runtime) reviewLoop(ctx context.Context, p training.Principal, qr *queuedRun) {
	system := proposalReviewerSystem
	if qr.reviewTarget == ReviewTargetRun {
		system = answerReviewerSystem
	}
	rctx := context.WithoutCancel(ctx)

	payload, targetRun, ok := r.reviewPayload(ctx, p, qr)
	if !ok {
		r.settleReview(rctx, p, qr.reviewTarget, qr.runID, ReviewInput{
			State:         ReviewStateFailed,
			FailureClass:  reviewFailureTargetMissing,
			ProviderClass: r.provider.Name(),
		})
		return
	}
	// The review's ledger position continues the target run's rounds
	// (the review calls are the run's later inference attempts — they
	// never collide with the tool loop's own positions, ADR 0032 D3).
	round := r.nextLedgerRound(ctx, p, targetRun.ID)
	v, model, failureClass := r.reviewRound(ctx, p, targetRun, qr.reviewTarget, system, payload, "", round, 1)
	if failureClass != "" {
		// ONE correction retry, then the honest failed record (the last
		// word's class stands — never a silent pass).
		if v2, model2, class2 := r.reviewRound(ctx, p, targetRun, qr.reviewTarget, system, payload, reviewVerdictCorrection(), round, 2); class2 == "" {
			v, model, failureClass = v2, model2, ""
		} else {
			failureClass = class2
		}
	}
	in := ReviewInput{
		ProviderClass: r.provider.Name(),
		ModelID:       model,
	}
	if failureClass == "" {
		in.State = ReviewStateOK
		in.Verdict = v.Verdict
		in.Flags = make([]AiReviewFlag, 0, len(v.Flags))
		for _, f := range v.Flags {
			in.Flags = append(in.Flags, AiReviewFlag{Kind: f.Kind, Note: f.Note})
		}
		in.Note = v.Note
	} else {
		in.State = ReviewStateFailed
		in.FailureClass = failureClass
	}
	r.settleReview(rctx, p, qr.reviewTarget, qr.runID, in)
}

// ---------- the explicit trigger + the surfacing attaches ----------

// RequestRunReview is the EXPLICIT answer-review trigger's seam (the
// owner asks for a review — no per-run review by default: provider
// load, the 3-slot local instance, ~18s/run mean; recorded). The
// target IS the key (no idempotency row — recorded): an existing ok
// record REPLAYS (queued=false — the honest 200); a failed or absent
// record re-enqueues (queued=true — the honest 202 retry). Every
// request writes the payload-free ai.review.request audit row.
func (r *Runtime) RequestRunReview(ctx context.Context, p training.Principal, runID string) (AiReview, bool, error) {
	run, err := r.store.GetRun(ctx, p, runID)
	if err != nil {
		return AiReview{}, false, err // hidden ≡ missing
	}
	if run.Status != RunStatusCompleted {
		return AiReview{}, false, ErrRunNotReviewable
	}
	if rec, err := r.store.GetReview(ctx, p, ReviewTargetRun, runID); err == nil && rec.State == ReviewStateOK {
		if err := r.store.RecordReviewRequest(ctx, p); err != nil {
			return AiReview{}, false, err
		}
		return rec, false, nil
	}
	if err := r.store.RecordReviewRequest(ctx, p); err != nil {
		return AiReview{}, false, err
	}
	r.enqueueReview(p, ReviewTargetRun, runID, run.ConversationID)
	return AiReview{}, true, nil
}

// attachProposalReviews batch-attaches the review records to proposals
// (the list/detail surface): ONE owner-scoped query. A failed attach
// is an honest absence — the proposals stand, the review line is
// missing (never an empty shell, never a wrong record).
func (r *Runtime) attachProposalReviews(ctx context.Context, p training.Principal, props []AiProposal) {
	ids := make([]string, 0, len(props))
	for _, prop := range props {
		ids = append(ids, prop.ID)
	}
	reviews, err := r.store.ReviewsForProposals(ctx, p, ids)
	if err != nil {
		r.logger.Warn("proposal review attach failed", "error", err)
		return
	}
	for i := range props {
		if rev, ok := reviews[props[i].ID]; ok {
			props[i].Review = &rev
		}
	}
}

// attachProposalReview attaches one proposal's review record (the
// resolve response's surface — the record stands across the decision).
func (r *Runtime) attachProposalReview(ctx context.Context, p training.Principal, prop *AiProposal) {
	reviews, err := r.store.ReviewsForProposals(ctx, p, []string{prop.ID})
	if err != nil {
		r.logger.Warn("proposal review attach failed", "error", err)
		return
	}
	if rev, ok := reviews[prop.ID]; ok {
		prop.Review = &rev
	}
}

// attachRunReview attaches the run's review record (the run DTO's
// surface — GET /ai/runs/{id}).
func (r *Runtime) attachRunReview(ctx context.Context, p training.Principal, run *AiRun) {
	reviews, err := r.store.ReviewsForRuns(ctx, p, []string{run.ID})
	if err != nil {
		r.logger.Warn("run review attach failed", "error", err)
		return
	}
	if rev, ok := reviews[run.ID]; ok {
		run.Review = &rev
	}
}

// settleReview writes the review record (+ the run-review trail event)
// — the single finalization path for the worker AND the queue-expiry
// refusal. The audit row (ai.review.complete) rides the record's own
// transaction: every settle is audited, payload-free.
func (r *Runtime) settleReview(ctx context.Context, p training.Principal, targetKind, targetID string, in ReviewInput) {
	in.TargetKind = targetKind
	in.TargetID = targetID
	rec, err := r.store.UpsertReview(ctx, p, in, r.now())
	if err != nil {
		r.logger.Warn("background review record failed",
			"target_kind", targetKind, "target", targetID, "error", err)
		return
	}
	if targetKind == ReviewTargetRun {
		ev := RunEventInput{EventType: RunEventReviewed, EventKey: "run.reviewed"}
		if rec.State == ReviewStateFailed {
			ev.EventType = RunEventReviewFailed
			ev.EventKey = "run.review_failed"
			ev.Payload = eventPayload(map[string]any{"failure_class": rec.FailureClass})
		} else {
			kinds := make([]string, 0, len(rec.Flags))
			for _, f := range rec.Flags {
				kinds = append(kinds, f.Kind)
			}
			ev.Payload = eventPayload(map[string]any{"verdict": rec.Verdict, "flag_kinds": kinds})
		}
		// Durable trail only (recorded): the app SSE replay AND the live
		// tail both stop at the run's terminal event, so the chat never
		// sees run reviews live — the record is the surface, the event
		// is the trail.
		r.appendEvent(ctx, p, targetID, ev)
	}
	r.logger.Info("background review settled",
		"target_kind", targetKind, "target", targetID,
		"state", rec.State, "verdict", rec.Verdict, "failure_class", rec.FailureClass)
}
