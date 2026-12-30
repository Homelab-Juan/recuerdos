// harness_review_test.go — the M7 background review plane's tests
// (ADR 0027 D6). The contract under test:
//
//   - the reviewer is the SAME provider seam, judged by strict-schema
//     verdict on the verifier pattern: one round + ONE correction
//     retry, then the honest failed record — never a silent pass;
//   - the record is DATA: model/version stamp, bounded flags/notes,
//     owner-scoped (hidden ≡ missing), payload-free audit;
//   - NO autonomous mutation: the worker writes the record (+ the
//     run-review trail event) and nothing else — the proposal stays
//     pending, the run stays completed, the resolve door still works;
//   - delegation rides the run queue + the per-process cap: the
//     queue-timeout refusal is a failed record, and reviews never
//     occupy the conversation's single-flight slot.
package ai

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"testing"
	"time"
)

// ---------- the strict-schema verdict ----------

func TestParseReviewVerdictStrict(t *testing.T) {
	cases := []struct {
		name    string
		text    string
		ok      bool
		verdict string
		flags   int
	}{
		{"supports", `{"verdict": "supports", "flags": [], "note": "sound"}`, true, ReviewVerdictSupports, 0},
		{"concerns with flags", `{"verdict": "concerns", "flags": [{"kind": "grounding", "note": "x"}], "note": "y"}`, true, ReviewVerdictConcerns, 1},
		{"unclear", `{"verdict": "unclear"}`, true, ReviewVerdictUnclear, 0},
		{"wrapped in prose", "Here it is:\n" + `{"verdict": "supports", "flags": [], "note": "ok"}` + "\nHope it helps.", true, ReviewVerdictSupports, 0},
		{"merged stub shape tolerated", `{"supported": true, "strength": "strong", "verdict": "supports", "flags": [], "note": "n"}`, true, ReviewVerdictSupports, 0},
		{"verdict outside the enum", `{"verdict": "verified", "flags": [], "note": "x"}`, false, "", 0},
		{"missing verdict", `{"flags": [], "note": "x"}`, false, "", 0},
		{"flag without kind", `{"verdict": "supports", "flags": [{"kind": "  ", "note": "x"}], "note": ""}`, false, "", 0},
		{"prose without JSON", "The proposal looks great to me.", false, "", 0},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			v, ok := parseReviewVerdict(c.text)
			if ok != c.ok {
				t.Fatalf("parse(%q) ok = %v, want %v", c.text, ok, c.ok)
			}
			if !ok {
				return
			}
			if v.Verdict != c.verdict {
				t.Errorf("verdict = %q, want %q", v.Verdict, c.verdict)
			}
			if len(v.Flags) != c.flags {
				t.Errorf("flags = %d, want %d", len(v.Flags), c.flags)
			}
		})
	}
}

func TestParseReviewVerdictBounds(t *testing.T) {
	// The flags cap: a runaway flag list is bounded, whatever the model
	// returns.
	var flags []reviewVerdictFlag
	for i := 0; i < reviewMaxFlags+4; i++ {
		flags = append(flags, reviewVerdictFlag{Kind: strings.Repeat("k", reviewFlagKindMax+10), Note: strings.Repeat("n", reviewFlagNoteMax+50)})
	}
	doc, err := json.Marshal(reviewVerdict{Verdict: ReviewVerdictConcerns, Flags: flags, Note: strings.Repeat("n", reviewNoteMax+80)})
	if err != nil {
		t.Fatal(err)
	}
	v, ok := parseReviewVerdict(string(doc))
	if !ok {
		t.Fatal("bounded verdict must parse")
	}
	if len(v.Flags) != reviewMaxFlags {
		t.Errorf("flags = %d, want the cap %d", len(v.Flags), reviewMaxFlags)
	}
	for _, f := range v.Flags {
		if len([]rune(f.Kind)) != reviewFlagKindMax {
			t.Errorf("flag kind = %d runes, want %d", len([]rune(f.Kind)), reviewFlagKindMax)
		}
		if len([]rune(f.Note)) != reviewFlagNoteMax {
			t.Errorf("flag note = %d runes, want %d", len([]rune(f.Note)), reviewFlagNoteMax)
		}
	}
	if len([]rune(v.Note)) != reviewNoteMax {
		t.Errorf("note = %d runes, want %d", len([]rune(v.Note)), reviewNoteMax)
	}
}

// ---------- the worker: bounded, honest, stamped ----------

// reviewRunWorld is the shared shape: a conversation, a run whose fake
// carries the scripted rounds (run rounds first, review rounds after).
func reviewRunWorld(t *testing.T, rounds []fakeRound) (*harnessWorld, *fakeToolLoop, *Runtime, AiRun) {
	t.Helper()
	w := newHarnessWorld(t)
	fake := &fakeToolLoop{rounds: rounds}
	rt := newHarnessRuntime(t, w, fake, nil, nil, nil)
	ctx := context.Background()
	conv, err := rt.CreateConversation(ctx, w.alice, "Review")
	if err != nil {
		t.Fatal(err)
	}
	run, err := rt.StartRun(ctx, w.alice, StartRunInput{
		ConversationID: conv.ID, Content: "make me a plan", IdempotencyKey: "k-1",
	})
	if err != nil {
		t.Fatal(err)
	}
	rt.Wait()
	return w, fake, rt, run
}

func TestReviewCorrectionRetryThenHonestRecord(t *testing.T) {
	w, fake, _, run := reviewRunWorld(t, []fakeRound{
		{toolCalls: []ToolLoopToolCall{{ID: "c1", Type: "function",
			Function: ToolLoopFunctionCall{Name: "create_plan", Arguments: string(proposalArgs)}}},
			finish: "tool_calls"},
		{content: "Proposed a plan — confirm the card.", finish: "stop"},
		// Round 3: a malformed verdict (the bounded retry's trigger).
		{content: "I think the proposal looks great, honestly!", finish: "stop"},
		// Round 4: the correction round answers in the strict schema.
		{content: `{"verdict": "concerns", "flags": [{"kind": "scope", "note": "exceeds the question"}], "note": "one concern"}`, finish: "stop"},
	})
	props, err := w.store.ListProposals(context.Background(), w.alice, run.ConversationID, 10)
	if err != nil || len(props) != 1 {
		t.Fatalf("proposals = %+v (%v), want one", props, err)
	}
	rev, err := w.store.GetReview(context.Background(), w.alice, ReviewTargetProposal, props[0].ID)
	if err != nil {
		t.Fatalf("review: %v", err)
	}
	if rev.State != ReviewStateOK || rev.Verdict != ReviewVerdictConcerns {
		t.Fatalf("review = %+v, want the retry's ok concerns record", rev)
	}
	if len(rev.Flags) != 1 || rev.Flags[0].Kind != "scope" {
		t.Errorf("flags = %+v, want the scope flag", rev.Flags)
	}
	if rev.ProviderClass != "fake-tool-loop" || rev.ModelID != "fake-model" {
		t.Errorf("stamp = %q/%q, want the provider's class + model", rev.ProviderClass, rev.ModelID)
	}
	if fake.callCount() != 4 { // two run rounds + the malformed round + the correction round
		t.Errorf("provider calls = %d, want 4 (one retry only)", fake.callCount())
	}
}

func TestReviewFailureNeverSilentPass(t *testing.T) {
	w, fake, _, run := reviewRunWorld(t, []fakeRound{
		{toolCalls: []ToolLoopToolCall{{ID: "c1", Type: "function",
			Function: ToolLoopFunctionCall{Name: "create_plan", Arguments: string(proposalArgs)}}},
			finish: "tool_calls"},
		{content: "Proposed a plan — confirm the card.", finish: "stop"},
		// Two malformed rounds: the retry spent, the record must say so.
		{content: "Looks great!", finish: "stop"},
		{content: "Still looks great!", finish: "stop"},
	})
	ctx := context.Background()
	props, err := w.store.ListProposals(ctx, w.alice, run.ConversationID, 10)
	if err != nil || len(props) != 1 {
		t.Fatalf("proposals = %+v (%v), want one", props, err)
	}

	// NO autonomous mutation: the proposal is still pending and the run
	// still completed — the record failed, the doors are untouched.
	if props[0].Status != ProposalStatusPending {
		t.Errorf("proposal status = %q, want pending (a review never decides)", props[0].Status)
	}
	got, err := w.store.GetRun(ctx, w.alice, run.ID)
	if err != nil || got.Status != RunStatusCompleted {
		t.Errorf("run = %+v (%v), want completed (a review never rewrites the run)", got, err)
	}

	rev, err := w.store.GetReview(ctx, w.alice, ReviewTargetProposal, props[0].ID)
	if err != nil {
		t.Fatalf("review: %v", err)
	}
	if rev.State != ReviewStateFailed || rev.FailureClass != reviewFailureMalformed {
		t.Fatalf("review = %+v, want a failed malformed_verdict record — never a silent pass", rev)
	}
	if rev.Verdict != "" || len(rev.Flags) != 0 {
		t.Errorf("failed record carries verdict/flags: %+v", rev)
	}
	// The model stamp rides the record even when the verdict failed
	// (the provider answered; the schema did not).
	if rev.ProviderClass != "fake-tool-loop" || rev.ModelID != "fake-model" {
		t.Errorf("stamp = %q/%q, want the provider's class + model", rev.ProviderClass, rev.ModelID)
	}
	if fake.callCount() != 4 { // two run rounds + the malformed round + the retry
		t.Errorf("provider calls = %d, want 4", fake.callCount())
	}
}

func TestReviewProviderErrorHonestRecord(t *testing.T) {
	w, _, _, run := reviewRunWorld(t, []fakeRound{
		{toolCalls: []ToolLoopToolCall{{ID: "c1", Type: "function",
			Function: ToolLoopFunctionCall{Name: "create_plan", Arguments: string(proposalArgs)}}},
			finish: "tool_calls"},
		{content: "Proposed a plan — confirm the card.", finish: "stop"},
		// The provider is down for the review: both rounds error.
		{err: errors.New("review outage")},
		{err: errors.New("review outage")},
	})
	ctx := context.Background()
	props, err := w.store.ListProposals(ctx, w.alice, run.ConversationID, 10)
	if err != nil || len(props) != 1 {
		t.Fatalf("proposals = %+v (%v), want one", props, err)
	}
	rev, err := w.store.GetReview(ctx, w.alice, ReviewTargetProposal, props[0].ID)
	if err != nil {
		t.Fatalf("review: %v", err)
	}
	if rev.State != ReviewStateFailed || rev.FailureClass != reviewFailureProvider {
		t.Fatalf("review = %+v, want a failed provider record", rev)
	}
	if rev.ProviderClass != "fake-tool-loop" || rev.ModelID != "" {
		t.Errorf("stamp = %q/%q, want the class with no model (the provider never answered)",
			rev.ProviderClass, rev.ModelID)
	}
}

// ---------- the explicit answer-review trigger's worker shape ----------

func TestReviewRunRecordAndTrailEvent(t *testing.T) {
	w, fake, rt, run := reviewRunWorld(t, []fakeRound{
		// A plain answer run (no proposal — the review is the explicit
		// trigger's target, enqueued below).
		{content: "Your plan is ready.", finish: "stop"},
		// The run review's verdict round.
		{content: `{"verdict": "supports", "flags": [], "note": "the answer holds"}`, finish: "stop"},
	})
	ctx := context.Background()
	got, err := rt.GetRun(ctx, w.alice, run.ID)
	if err != nil || got.Status != RunStatusCompleted {
		t.Fatalf("run = %+v (%v), want completed", got, err)
	}
	run = got

	// The EXPLICIT trigger (the route rides slice 2): delegate the
	// completed run's answer review to the queue.
	rt.enqueueReview(w.alice, ReviewTargetRun, run.ID, run.ConversationID)
	rt.Wait()

	rev, err := w.store.GetReview(ctx, w.alice, ReviewTargetRun, run.ID)
	if err != nil {
		t.Fatalf("review: %v", err)
	}
	if rev.State != ReviewStateOK || rev.Verdict != ReviewVerdictSupports {
		t.Fatalf("review = %+v, want an ok supports record", rev)
	}
	if fake.callCount() != 2 { // the run round + the review round
		t.Errorf("provider calls = %d, want 2", fake.callCount())
	}

	// The trail event lands on the run's stream AFTER the terminal one
	// (durable trail — the chat's replay stops at run.finished; the
	// record is the surface, the event is the trail: recorded).
	types := harnessEventTypes(t, w, w.alice, run.ID)
	if len(types) == 0 || types[len(types)-1] != RunEventReviewed {
		t.Fatalf("event types = %v, want run.reviewed last", types)
	}
	if !strings.Contains(strings.Join(types, ","), RunEventFinished+","+RunEventReviewed) {
		t.Errorf("event types = %v, want the review event after the terminal one", types)
	}
}

func TestReviewRunMissingTargetHonestRecord(t *testing.T) {
	w := newHarnessWorld(t)
	fake := &fakeToolLoop{}
	rt := newHarnessRuntime(t, w, fake, nil, nil, nil)

	// A review of a run the principal does not have: the record says
	// target_missing (the event cannot ride a run that does not exist —
	// the append fails closed, the record stands).
	rt.enqueueReview(w.alice, ReviewTargetRun, "no-such-run", "no-such-conv")
	rt.Wait()

	rev, err := w.store.GetReview(context.Background(), w.alice, ReviewTargetRun, "no-such-run")
	if err != nil {
		t.Fatalf("review: %v", err)
	}
	if rev.State != ReviewStateFailed || rev.FailureClass != reviewFailureTargetMissing {
		t.Fatalf("review = %+v, want a failed target_missing record", rev)
	}
	if fake.callCount() != 0 {
		t.Errorf("provider calls = %d, want 0 (a missing target never reaches the provider)", fake.callCount())
	}
}

// ---------- delegation mechanics: the queue + the cap ----------

func TestReviewQueueTimeoutHonestRecord(t *testing.T) {
	w := newHarnessWorld(t)
	// blockEvery: the admitted run holds the ONLY slot until its
	// timeout; the review waits in the queue behind it.
	fake := &fakeToolLoop{blockEvery: true, rounds: []fakeRound{{content: "x"}}}
	rt := newHarnessRuntime(t, w, fake, nil, nil, func(c Config) Config {
		c.HarnessConcurrency = 1
		c.Timeout = 20 * time.Millisecond // the run's bound: 13 * 20ms
		return c
	})
	ctx := context.Background()
	conv, err := rt.CreateConversation(ctx, w.alice, "Bound")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := rt.StartRun(ctx, w.alice, StartRunInput{
		ConversationID: conv.ID, Content: "hold the slot", IdempotencyKey: "k-1",
	}); err != nil {
		t.Fatal(err)
	}
	// The review queues behind the held slot; expire it directly (the
	// queue-timeout timer would fire at the same bound).
	rt.enqueueReview(w.alice, ReviewTargetRun, "review-target", conv.ID)
	rt.expireQueued("review-target", w.alice, queueKindReview)

	rev, err := w.store.GetReview(ctx, w.alice, ReviewTargetRun, "review-target")
	if err != nil {
		t.Fatalf("review: %v", err)
	}
	if rev.State != ReviewStateFailed || rev.FailureClass != reviewFailureQueueTimeout {
		t.Fatalf("review = %+v, want a failed queue_timeout record", rev)
	}
	if rev.ProviderClass != "" || rev.ModelID != "" {
		t.Errorf("stamp = %q/%q, want none (the worker never ran)", rev.ProviderClass, rev.ModelID)
	}
	rt.Wait() // let the blocked run fail its bound
}

func TestReviewNeverOccupiesSingleFlight(t *testing.T) {
	w := newHarnessWorld(t)
	fake := &fakeToolLoop{rounds: []fakeRound{
		{content: "A plain answer.", finish: "stop"}, // run 1
		// The review and run 2 race for the slots below (pump admits
		// both at once): EVERY contested round is a strict-schema
		// verdict, so whichever consumer takes it, both settle — the
		// review parses it; run 2 commits it as its answer (unasserted).
		{content: `{"verdict": "supports", "flags": [], "note": "x"}`, finish: "stop"},
		{content: `{"verdict": "supports", "flags": [], "note": "x"}`, finish: "stop"},
	}}
	rt := newHarnessRuntime(t, w, fake, nil, nil, nil)
	ctx := context.Background()
	conv, err := rt.CreateConversation(ctx, w.alice, "Single flight")
	if err != nil {
		t.Fatal(err)
	}
	run, err := rt.StartRun(ctx, w.alice, StartRunInput{
		ConversationID: conv.ID, Content: "question", IdempotencyKey: "k-1",
	})
	if err != nil {
		t.Fatal(err)
	}
	rt.Wait()
	got, err := rt.GetRun(ctx, w.alice, run.ID)
	if err != nil || got.Status != RunStatusCompleted {
		t.Fatalf("run = %+v (%v), want completed", got, err)
	}
	run = got

	// The review of the settled run, then a second run of the SAME
	// conversation BEFORE waiting: a queued or running review must not
	// occupy the conversation's single-flight slot (ErrConversationBusy
	// would mean the review wedged it). Both settle — the review's
	// record is asserted below.
	rt.enqueueReview(w.alice, ReviewTargetRun, run.ID, run.ConversationID)
	if _, err := rt.StartRun(ctx, w.alice, StartRunInput{
		ConversationID: conv.ID, Content: "another question", IdempotencyKey: "k-2",
	}); err != nil {
		t.Fatalf("a review must never occupy the conversation's single flight: %v", err)
	}
	rt.Wait()

	rev, err := w.store.GetReview(ctx, w.alice, ReviewTargetRun, run.ID)
	if err != nil || rev.State != ReviewStateOK {
		t.Fatalf("review = %+v (%v), want an ok record", rev, err)
	}
	// The slot is clean after everything settles.
	rt.mu.Lock()
	inflight := rt.inflight[conv.ID]
	rt.mu.Unlock()
	if inflight != "" {
		t.Fatalf("inflight = %q after terminal runs + review, want empty", inflight)
	}
}

// ---------- scope, audit, the catalog ----------

func TestReviewTwoPrincipalHidden(t *testing.T) {
	w := newHarnessWorld(t)
	ctx := context.Background()
	now := w.Now()
	in := ReviewInput{
		TargetKind: ReviewTargetProposal, TargetID: "prop-1",
		State: ReviewStateOK, Verdict: ReviewVerdictSupports,
		ProviderClass: "fake-tool-loop", ModelID: "fake-model",
	}
	if _, err := w.store.UpsertReview(ctx, w.alice, in, now); err != nil {
		t.Fatal(err)
	}
	// The partner's view: hidden ≡ missing (the owner-scope belt —
	// same household, different owner_user).
	if _, err := w.store.GetReview(ctx, w.bob, ReviewTargetProposal, "prop-1"); !errors.Is(err, ErrReviewNotFound) {
		t.Fatalf("bob's review = %+v (%v), want ErrReviewNotFound", err, err)
	}
	rev, err := w.store.GetReview(ctx, w.alice, ReviewTargetProposal, "prop-1")
	if err != nil {
		t.Fatal(err)
	}
	if rev.State != ReviewStateOK || rev.Verdict != ReviewVerdictSupports {
		t.Fatalf("alice's review = %+v, want the ok record", rev)
	}
	// The batch attach paths hide identically.
	mine, err := w.store.ReviewsForProposals(ctx, w.alice, []string{"prop-1"})
	if err != nil || len(mine) != 1 {
		t.Fatalf("alice's batch = %+v (%v), want the record", mine, err)
	}
	theirs, err := w.store.ReviewsForProposals(ctx, w.bob, []string{"prop-1"})
	if err != nil || len(theirs) != 0 {
		t.Fatalf("bob's batch = %+v (%v), want empty (absent ≡ hidden)", theirs, err)
	}
}

func TestReviewAuditPayloadFree(t *testing.T) {
	w := newHarnessWorld(t)
	ctx := context.Background()
	in := ReviewInput{
		TargetKind: ReviewTargetRun, TargetID: "run-1",
		State: ReviewStateFailed, FailureClass: reviewFailureProvider,
		ProviderClass: "fake-tool-loop",
	}
	if _, err := w.store.UpsertReview(ctx, w.alice, in, w.Now()); err != nil {
		t.Fatal(err)
	}
	if err := w.store.RecordReviewRequest(ctx, w.alice); err != nil {
		t.Fatal(err)
	}
	for _, op := range []string{harnessReviewCompleteOperation, harnessReviewRequestOperation} {
		if n := auditCount(t, w, op); n != 1 {
			t.Errorf("audit %s count = %d, want 1", op, n)
		}
		var details string
		err := w.db.QueryRowContext(ctx,
			`SELECT details FROM audit_events WHERE event_type=?`, op).Scan(&details)
		if err != nil {
			t.Fatal(err)
		}
		if details != "{}" {
			t.Errorf("audit %s details = %q, want payload-free '{}'", op, details)
		}
	}
}

func TestReviewToolNotInCatalog(t *testing.T) {
	// The review plane adds NO catalog tool (the 27-tool drift test
	// stays green): review output is data, and the review worker is a
	// provider path, not a tool. Segment matching — "preview_plan_
	// publish" carries "review" inside "preview" and is not one.
	for _, tool := range harnessCatalog() {
		for _, seg := range strings.Split(tool.Name, "_") {
			if seg == "review" {
				t.Errorf("catalog carries review tool %q — the review plane is not a tool", tool.Name)
			}
		}
	}
	if len(harnessCatalog()) != 27 {
		t.Errorf("catalog = %d tools, want 27 (M7 adds none)", len(harnessCatalog()))
	}
}

func TestReviewEventsAreNonTerminal(t *testing.T) {
	// The review events arrive AFTER the run's terminal event by design:
	// they must not re-open the run's terminal state (the SSE replay
	// and the live tail both stop at the run's own terminal event).
	if isTerminalRunEventType(RunEventReviewed) || isTerminalRunEventType(RunEventReviewFailed) {
		t.Error("review events must be non-terminal")
	}
}
