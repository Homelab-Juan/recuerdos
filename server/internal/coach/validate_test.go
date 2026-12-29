package coach

import (
	"strings"
	"testing"
)

// ---------- the 20-type closed change list (FR-23 / C3) ----------

// TestReviewChangeTypesTable walks the closed list: every type with a
// change that names the fixture plan's routine and its own exercises must
// validate, and the type outside the list must be refused by name.
func TestReviewChangeTypesTable(t *testing.T) {
	ctx := testValCtx()
	plan := fixturePlan()
	rt := map[string]any{"routineId": "r1"}
	rtEx := func(exID string) map[string]any {
		return map[string]any{"routineId": "r1", "exId": exID}
	}
	cases := []struct {
		ctype  string
		change map[string]any
		// check inspects the accepted change (nil when the type lands as a
		// drop or a no-change).
		check func(t *testing.T, ch Change)
	}{
		{"add-exercise", reviewChange("add-exercise", rt, map[string]any{"id": "0003", "sets": 3, "reps": 8}),
			func(t *testing.T, ch Change) {
				if ch.Target.ExID != "" {
					t.Fatalf("add-exercise should not pin a target exId: %+v", ch.Target)
				}
			}},
		{"remove-exercise", reviewChange("remove-exercise", rtEx("0001"), nil),
			func(t *testing.T, ch Change) {
				// The removal carries no after: nil or the JSON null, both
				// read as "nothing replaces it".
				if len(ch.After) > 0 && string(ch.After) != "null" {
					t.Fatalf("remove-exercise after should be null, got %s", ch.After)
				}
			}},
		{"swap-exercise", reviewChange("swap-exercise", rtEx("0001"), map[string]any{"id": "0003"}), nil},
		{"sets", reviewChange("sets", rtEx("0001"), 4), nil},
		{"reps", reviewChange("reps", rtEx("0001"), 8), nil},
		{"repsMin", reviewChange("repsMin", rtEx("0001"), 6), nil},
		{"repsMax", reviewChange("repsMax", rtEx("0001"), 12), nil},
		{"sec", reviewChange("sec", rtEx("0001"), 45), nil},
		{"cardio", reviewChange("cardio", rtEx("0001"), map[string]any{"min": 20}), nil},
		{"reorder", reviewChange("reorder", rt, []any{"0002", "0001"}), nil},
		{"superset", reviewChange("superset", rtEx("0001"), map[string]any{"link": true, "with": "0002"}), nil},
		{"routine-prog", reviewChange("routine-prog", rt, "linear"), nil},
		{"exercise-prog", reviewChange("exercise-prog", rtEx("0001"), "linear"), nil},
		{"inc", reviewChange("inc", rtEx("0001"), 2.5), nil},
		{"add-routine", reviewChange("add-routine", rt, map[string]any{"name": "Fresh", "ex": []any{map[string]any{"id": "0003"}}}), nil},
		{"remove-routine", reviewChange("remove-routine", rt, nil), nil},
		{"rename-routine", reviewChange("rename-routine", rt, "Base v2"), nil},
		{"week", reviewChange("week", map[string]any{"weekday": 1}, "rest"), nil},
		{"warmup", reviewChange("warmup", rtEx("0001"), map[string]any{"mode": "own",
			"rows": []any{map[string]any{"pct": 50, "reps": 5}, map[string]any{"pct": 70, "reps": 3}}}), nil},
		{"programme", reviewChange("programme", map[string]any{}, map[string]any{
			"name": "Prog",
			"weeks": []any{map[string]any{
				"targets": []any{map[string]any{"exId": "0001", "pct": 70}},
			}},
		}), nil},
	}
	if len(ChangeTypes) != 20 {
		t.Fatalf("the closed list should hold 20 types, holds %d", len(ChangeTypes))
	}
	for _, ctype := range ChangeTypes {
		found := false
		for _, c := range cases {
			if c.ctype == ctype {
				found = true
				break
			}
		}
		if !found {
			t.Fatalf("no fixture for change type %q", ctype)
		}
	}
	for _, tc := range cases {
		t.Run(tc.ctype, func(t *testing.T) {
			res := ValidateReview(map[string]any{
				"summary": "The block is working; one change.",
				"changes": []any{tc.change},
			}, plan, ctx)
			if !res.OK {
				t.Fatalf("type %q should validate: %v", tc.ctype, res.Errors)
			}
			if res.Proposal == nil || len(res.Proposal.Changes) != 1 {
				t.Fatalf("type %q should land one change: %+v", tc.ctype, res.Proposal)
			}
			ch := res.Proposal.Changes[0]
			if ch.Type != tc.ctype {
				t.Fatalf("type mismatch: %q", ch.Type)
			}
			// Status is computed on read (MarkStale), never at validation:
			// "" or "proposed" both mean the change stands.
			if ch.Status != "" && ch.Status != "proposed" {
				t.Fatalf("a fresh change should stand: %+v", ch)
			}
			if tc.check != nil {
				tc.check(t, ch)
			}
		})
	}
}

func TestReviewRejectsUnknownType(t *testing.T) {
	res := ValidateReview(map[string]any{
		"summary": "x",
		"changes": []any{reviewChange("explode", map[string]any{"routineId": "r1"}, nil)},
	}, fixturePlan(), testValCtx())
	if res.OK {
		t.Fatal("an unknown type should be refused")
	}
	if len(res.Errors) == 0 || !strings.Contains(res.Errors[0], "is not allowed") {
		t.Fatalf("expected the closed-list refusal, got %v", res.Errors)
	}
}

func TestReviewRequiresWhyAndTargets(t *testing.T) {
	t.Run("why", func(t *testing.T) {
		ch := reviewChange("sets", map[string]any{"routineId": "r1", "exId": "0001"}, 4)
		delete(ch, "why")
		res := ValidateReview(map[string]any{"summary": "x", "changes": []any{ch}}, fixturePlan(), testValCtx())
		if res.OK || !strings.Contains(strings.Join(res.Errors, ";"), "why is required") {
			t.Fatalf("expected the why refusal, got %+v", res)
		}
	})
	t.Run("routineId", func(t *testing.T) {
		res := ValidateReview(map[string]any{
			"summary": "x",
			"changes": []any{reviewChange("sets", map[string]any{"routineId": "r9", "exId": "0001"}, 4)},
		}, fixturePlan(), testValCtx())
		if res.OK || !strings.Contains(strings.Join(res.Errors, ";"), "not one of the routines") {
			t.Fatalf("expected the routine refusal, got %+v", res)
		}
	})
	t.Run("exIdNotInRoutine", func(t *testing.T) {
		res := ValidateReview(map[string]any{
			"summary": "x",
			"changes": []any{reviewChange("sets", map[string]any{"routineId": "r1", "exId": "0009"}, 4)},
		}, fixturePlan(), testValCtx())
		if res.OK || !strings.Contains(strings.Join(res.Errors, ";"), "not in routine") {
			t.Fatalf("expected the exercise refusal, got %+v", res)
		}
	})
	t.Run("changesNotAnArray", func(t *testing.T) {
		res := ValidateReview(map[string]any{"summary": "x", "changes": "nope"}, fixturePlan(), testValCtx())
		if res.OK {
			t.Fatal("a non-array changes should be refused")
		}
	})
}

func TestReviewNoChangeAndRedundancy(t *testing.T) {
	// nochange with a reading is an answer.
	res := ValidateReview(map[string]any{"nochange": true, "reading": "The block is working."}, fixturePlan(), testValCtx())
	if !res.OK || !res.NoChange || res.Reading != "The block is working." {
		t.Fatalf("expected a no-change reading: %+v", res)
	}
	// A change that restates the plan is dropped, not proposed — when a
	// real change rides with it, the review survives on the real one.
	red := reviewChange("sets", map[string]any{"routineId": "r1", "exId": "0001"}, 3)
	red["before"] = 3
	real := reviewChange("reps", map[string]any{"routineId": "r1", "exId": "0002"}, 12)
	res = ValidateReview(map[string]any{
		"summary": "x",
		"changes": []any{red, real},
	}, fixturePlan(), testValCtx())
	if !res.OK || res.Proposal == nil || len(res.Proposal.Changes) != 1 {
		t.Fatalf("the redundant change should be dropped, the real one kept: %+v (%v)", res, res.Errors)
	}
	if res.Proposal.Changes[0].Type != "reps" {
		t.Fatalf("the kept change should be the reps one: %+v", res.Proposal.Changes[0])
	}
	// All restating: the answer says nothing the plan does not — refused,
	// so the repair round gets to say something real.
	res = ValidateReview(map[string]any{
		"summary": "x",
		"changes": []any{red},
	}, fixturePlan(), testValCtx())
	if res.OK || !strings.Contains(strings.Join(res.Errors, ";"), "restates the plan") {
		t.Fatalf("an all-redundant answer should be refused: %+v", res)
	}
	// An exercise already in the routine is refused by name.
	res = ValidateReview(map[string]any{
		"summary": "x",
		"changes": []any{reviewChange("add-exercise", map[string]any{"routineId": "r1"}, map[string]any{"id": "0001"})},
	}, fixturePlan(), testValCtx())
	if res.OK || !strings.Contains(strings.Join(res.Errors, ";"), "already in routine") {
		t.Fatalf("expected the duplicate refusal, got %+v", res)
	}
}

// ---------- the ask action list (10 types) ----------

func TestAskActionsTable(t *testing.T) {
	ctx := testValCtx()
	payload := map[string]any{
		"plan":           fixturePlan(),
		"routineLibrary": []any{map[string]any{"id": "lib1", "title": "A library routine"}},
	}
	cases := []struct {
		name   string
		action map[string]any
		// extra actions that must ride along (routine+schedule form a plan).
		extra  []map[string]any
		wantOK bool
		kind   string // the Kind the answer settles as
	}{
		{name: "routine", action: map[string]any{"type": "routine", "name": "Fresh", "items": []any{map[string]any{"id": "0001"}}},
			wantOK: true, kind: "create"},
		{name: "routine+schedule", action: map[string]any{"type": "routine", "name": "Fresh", "items": []any{map[string]any{"id": "0001"}}},
			extra: []map[string]any{{"type": "schedule", "name": "Fresh", "day": 1}}, wantOK: true, kind: "create"},
		{name: "swap", action: map[string]any{"type": "swap", "routineId": "r1", "exId": "0001", "to": "0003"},
			wantOK: true, kind: "review"},
		{name: "target", action: map[string]any{"type": "target", "routineId": "r1", "exId": "0001", "sets": 4},
			wantOK: true, kind: "review"},
		{name: "schedule-existing", action: map[string]any{"type": "schedule", "routineId": "r1", "day": 3},
			wantOK: true, kind: "review"},
		{name: "workout", action: map[string]any{"type": "workout", "name": "X", "items": []any{map[string]any{"id": "0001"}}},
			wantOK: true, kind: "ask"},
		{name: "start", action: map[string]any{"type": "start", "routineId": "r1"}, wantOK: true, kind: "ask"},
		{name: "note", action: map[string]any{"type": "note", "text": "the knee is stiff"}, wantOK: true, kind: "ask"},
		{name: "exercise", action: map[string]any{"type": "exercise", "name": "Frog", "bp": "waist"}, wantOK: true, kind: "ask"},
		{name: "show", action: map[string]any{"type": "show", "exId": "0001"}, wantOK: true, kind: "ask"},
		{name: "import", action: map[string]any{"type": "import", "libraryId": "lib1"}, wantOK: true, kind: "ask"},
		{name: "fly", action: map[string]any{"type": "fly"}, wantOK: false},
	}
	if len(ActionTypes) != 10 {
		t.Fatalf("the action list should hold 10 types, holds %d", len(ActionTypes))
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			actions := append([]map[string]any{tc.action}, tc.extra...)
			res := ValidateAsk(map[string]any{
				"answer":  "Here is what I would do.",
				"actions": toRawActions(actions),
			}, payload, ctx)
			if res.OK != tc.wantOK {
				t.Fatalf("wantOK=%v: %+v (%v)", tc.wantOK, res, res.Errors)
			}
			if !tc.wantOK {
				return
			}
			if res.Kind != tc.kind {
				t.Fatalf("expected kind %q, got %q", tc.kind, res.Kind)
			}
		})
	}
}

func TestAskRequiresAnswer(t *testing.T) {
	res := ValidateAsk(map[string]any{"actions": []any{}}, map[string]any{}, testValCtx())
	if res.OK || !strings.Contains(strings.Join(res.Errors, ";"), "answer is required") {
		t.Fatalf("expected the answer refusal, got %+v", res)
	}
	// An answer carrying changes is refused: chat actions, not changes.
	res = ValidateAsk(map[string]any{
		"answer":  "x",
		"changes": []any{map[string]any{}},
	}, map[string]any{}, testValCtx())
	if res.OK || !strings.Contains(strings.Join(res.Errors, ";"), `no "changes"`) {
		t.Fatalf("expected the changes refusal, got %+v", res)
	}
}

func toRawActions(actions []map[string]any) []any {
	out := make([]any, 0, len(actions))
	for _, a := range actions {
		out = append(out, a)
	}
	return out
}

// ---------- debriefs: read-only ----------

func TestDebriefValidation(t *testing.T) {
	res := ValidateDebrief(map[string]any{
		"summary":    "A solid session.",
		"score":      7,
		"highlights": []any{"the first set was clean"},
		"watch":      []any{"the last set drifted"},
		"nextTime":   []any{"warm up longer"},
	})
	if !res.OK || res.Proposal == nil || res.Proposal.Score == nil || *res.Proposal.Score != 7 {
		t.Fatalf("expected a debrief proposal: %+v", res)
	}
	if len(res.Proposal.Highlights) != 1 || len(res.Proposal.Watch) != 1 || len(res.Proposal.NextTime) != 1 {
		t.Fatalf("expected the lists to ride: %+v", res.Proposal)
	}

	// A debrief carries no changes and no nochange.
	res = ValidateDebrief(map[string]any{"summary": "x", "score": 5, "changes": []any{map[string]any{}}})
	if res.OK || !strings.Contains(strings.Join(res.Errors, ";"), "no plan changes") {
		t.Fatalf("expected the changes refusal, got %+v", res)
	}
	res = ValidateDebrief(map[string]any{"nochange": true})
	if res.OK || !strings.Contains(strings.Join(res.Errors, ";"), "a debrief was requested") {
		t.Fatalf("expected the nochange refusal, got %+v", res)
	}
	// Score is required.
	res = ValidateDebrief(map[string]any{"summary": "x", "highlights": []any{"a"}})
	if res.OK || !strings.Contains(strings.Join(res.Errors, ";"), "score") {
		t.Fatalf("expected the score refusal, got %+v", res)
	}
	// At least one list item.
	res = ValidateDebrief(map[string]any{"summary": "x", "score": 5})
	if res.OK || !strings.Contains(strings.Join(res.Errors, ";"), "at least one") {
		t.Fatalf("expected the list refusal, got %+v", res)
	}
}

// ---------- adapt: the workout in progress ----------

func adaptToday() map[string]any {
	return map[string]any{
		"entries": []any{
			map[string]any{
				"id": "0001", "name": "3/4 sit-up",
				"sets": []any{
					map[string]any{"done": false, "w": 20, "r": 8},
					map[string]any{"done": false, "w": 20, "r": 8},
					map[string]any{"done": false, "w": 20, "r": 8},
				},
			},
			map[string]any{
				"id": "0002", "name": "Pull-up",
				"sets": []any{
					map[string]any{"done": false, "w": 0, "r": 5},
				},
			},
		},
	}
}

func TestAdaptValidation(t *testing.T) {
	ctx := testValCtx()
	today := adaptToday()
	cases := []struct {
		name   string
		change map[string]any
		ok     bool
	}{
		{"swap", map[string]any{"type": "swap", "entry": 0, "to": "0003", "why": "the shoulder"}, true},
		{"sets", map[string]any{"type": "sets", "entry": 0, "sets": 1, "why": "tired"}, true},
		{"reps", map[string]any{"type": "reps", "entry": 0, "reps": 5, "why": "slow bar"}, true},
		{"weight", map[string]any{"type": "weight", "entry": 0, "pct": -10, "why": "heavy"}, true},
		{"skip", map[string]any{"type": "skip", "entry": 0, "why": "pain"}, true},
		{"move", map[string]any{"type": "move", "entry": 0, "place": "next", "why": "fresh"}, true},
		{"rest", map[string]any{"type": "rest", "entry": 0, "rest": 90, "why": "breath"}, true},
		{"add", map[string]any{"type": "add", "to": "0006", "why": "more core"}, true},
		// Refusals.
		{"swap-for-itself", map[string]any{"type": "swap", "entry": 0, "to": "0001", "why": "x"}, false},
		{"swap-in-session", map[string]any{"type": "swap", "entry": 0, "to": "0002", "why": "x"}, false},
		{"bad-type", map[string]any{"type": "explode", "entry": 0, "why": "x"}, false},
		{"no-why", map[string]any{"type": "swap", "entry": 0, "to": "0003"}, false},
		{"entry-out-of-range", map[string]any{"type": "swap", "entry": 5, "to": "0003", "why": "x"}, false},
		{"sets-same-as-left", map[string]any{"type": "sets", "entry": 0, "sets": 3, "why": "x"}, false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			res := ValidateAdapt(map[string]any{
				"summary": "Here is what I suggest.",
				"changes": []any{tc.change},
			}, today, ctx)
			if res.OK != tc.ok {
				t.Fatalf("wantOK=%v: %+v (%v)", tc.ok, res, res.Errors)
			}
			if tc.ok && res.Proposal != nil && len(res.Proposal.Changes) != 1 {
				t.Fatalf("expected one change: %+v", res.Proposal)
			}
		})
	}
	// More than six changes: the list is cut, the answer stands.
	var many []any
	for i := 0; i < 9; i++ {
		many = append(many, map[string]any{"type": "note-less", "why": "x"})
	}
	res := ValidateAdapt(map[string]any{"summary": "x", "changes": many}, today, ctx)
	// All nine are unknown types: every one refused (the cut happens after
	// the type check, at maxAdaptChanges).
	if res.OK {
		t.Fatal("expected refusals")
	}
	// nochange is an answer here.
	res = ValidateAdapt(map[string]any{"nochange": true, "reading": "Fine as it is."}, today, ctx)
	if !res.OK || !res.NoChange {
		t.Fatalf("expected no-change: %+v", res)
	}
	// No running session: refused.
	res = ValidateAdapt(map[string]any{"summary": "x", "changes": []any{}}, map[string]any{}, ctx)
	if res.OK {
		t.Fatal("expected the no-session refusal")
	}
}

// ---------- created plans ----------

func TestPlanValidation(t *testing.T) {
	ctx := testValCtx()
	good := map[string]any{
		"name":    "Fresh start",
		"summary": "Three days a week.",
		"week":    map[string]any{"1": "r0", "3": "r0"},
		"routines": []any{map[string]any{
			"id": "r0", "name": "Base",
			"ex": []any{map[string]any{"id": "0001", "sets": 3, "reps": 10}},
		}},
	}
	res := ValidatePlan(good, ctx)
	if !res.OK || res.Bundle == nil {
		t.Fatalf("expected a bundle: %+v (%v)", res, res.Errors)
	}
	if res.Bundle.Name != "Fresh start" || len(res.Bundle.Routines) != 1 {
		t.Fatalf("unexpected bundle: %+v", res.Bundle)
	}

	// An unknown exercise id is refused.
	bad := map[string]any{
		"routines": []any{map[string]any{
			"id": "r0", "name": "Base",
			"ex": []any{map[string]any{"id": "abcd", "sets": 3}},
		}},
	}
	res = ValidatePlan(bad, ctx)
	if res.OK || !strings.Contains(strings.Join(res.Errors, ";"), "not in the exercise library") {
		t.Fatalf("expected the library refusal, got %+v", res)
	}

	// A week pointing at a routine the plan does not define is refused.
	badWeek := map[string]any{
		"week": map[string]any{"1": "rX"},
		"routines": []any{map[string]any{
			"id": "r0", "name": "Base",
			"ex": []any{map[string]any{"id": "0001"}},
		}},
	}
	res = ValidatePlan(badWeek, ctx)
	if res.OK || !strings.Contains(strings.Join(res.Errors, ";"), "not one of the routines in this plan") {
		t.Fatalf("expected the week refusal, got %+v", res)
	}

	// A custom id shadowing a library id is refused, not remapped.
	shadow := map[string]any{
		"customEx": []any{map[string]any{"id": "0001", "n": "My own"}},
		"routines": []any{map[string]any{
			"id": "r0", "name": "Base",
			"ex": []any{map[string]any{"id": "0001"}},
		}},
	}
	res = ValidatePlan(shadow, ctx)
	if res.OK || !strings.Contains(strings.Join(res.Errors, ";"), "already a library exercise id") {
		t.Fatalf("expected the shadow refusal, got %+v", res)
	}

	// A plan asked for and answered with nochange is refused.
	res = ValidatePlan(map[string]any{"nochange": true}, ctx)
	if res.OK || !strings.Contains(strings.Join(res.Errors, ";"), "no change") {
		t.Fatalf("expected the nochange refusal, got %+v", res)
	}

	// A change list where a plan was asked for: the refine message.
	res = ValidatePlan(map[string]any{"changes": []any{map[string]any{}}}, ctx)
	if res.OK || !strings.Contains(strings.Join(res.Errors, ";"), "complete plan") {
		t.Fatalf("expected the complete-plan refusal, got %+v", res)
	}
}

// ---------- glyphs (a routine's icon) ----------

func TestGlyphStr(t *testing.T) {
	// An icon key the app knows rides through.
	if got := GlyphStr("figureStrength"); got != "figureStrength" {
		t.Fatalf("known glyph: %q", got)
	}
	if got := GlyphStr("trophy"); got != "trophy" {
		t.Fatalf("legacy glyph: %q", got)
	}
	// A legacy emoji of pictographs and joiners rides through.
	if got := GlyphStr("🏋️"); got != "🏋️" {
		t.Fatalf("emoji: %q", got)
	}
	// A flag pair rides through.
	if got := GlyphStr("🇵🇹"); got != "🇵🇹" {
		t.Fatalf("flag: %q", got)
	}
	// Words, digits and empty do not: the default icon.
	if got := GlyphStr("Upper body"); got != defaultGlyph {
		t.Fatalf("words: %q", got)
	}
	if got := GlyphStr(""); got != defaultGlyph {
		t.Fatalf("empty: %q", got)
	}
	if got := GlyphStr(nil); got != defaultGlyph {
		t.Fatalf("nil: %q", got)
	}
}

// ---------- revisions: change lists laid onto the plan they revise ----------

func TestRefineChangeListLaidOntoPlan(t *testing.T) {
	changes := []any{reviewChange("sets", map[string]any{"routineId": "r1", "exId": "0001"}, 5)}
	if !IsChangeList(map[string]any{"summary": "x", "changes": changes}) {
		t.Fatal("a summary+changes object is a change list")
	}
	if IsChangeList(map[string]any{"routines": []any{}}) {
		t.Fatal("a plan is not a change list")
	}
	laid := ChangesOntoPlan(fixturePlan(), map[string]any{"summary": "x", "changes": changes})
	if laid == nil {
		t.Fatal("the change list should lay onto the plan")
	}
	// The laid plan carries the change: routine r1's 0001 now says 5 sets.
	var found bool
	for _, r := range dlist(laid["routines"]) {
		rm := dmap(r)
		if rm == nil || strOf(rm["id"]) != "r1" {
			continue
		}
		for _, e := range dlist(rm["ex"]) {
			em := dmap(e)
			if em != nil && strOf(em["id"]) == "0001" {
				if n, _ := dfint(em["sets"]); n == 5 {
					found = true
				}
			}
		}
	}
	if !found {
		t.Fatalf("the laid plan should carry the change: %s", mustJSON(t, laid))
	}
	// A change list that cannot be placed (unknown routine AND unknown
	// exercise) lays to nil.
	unplaceable := []any{reviewChange("sets", map[string]any{"routineId": "rX", "exId": "0009"}, 5)}
	if ChangesOntoPlan(fixturePlan(), map[string]any{"changes": unplaceable}) != nil {
		t.Fatal("an unplaceable change list should lay to nil")
	}
}
