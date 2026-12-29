package coach

import (
	"strings"
	"testing"
	"time"
)

// ---------- the conversation window (payload.js) ----------

func TestPayloadConversationWindow(t *testing.T) {
	// Ten chat lines: the last six ride, the oldest four are dropped, the
	// message being sent now is deduplicated out, and each line is capped
	// at ConvoChars runes.
	var chat []any
	for i := 0; i < 10; i++ {
		chat = append(chat, map[string]any{"role": "user", "kind": "text", "text": strings.Repeat("L", 2000)})
	}
	// The current note matches line 9's text: it must not ride twice.
	chat[9] = map[string]any{"role": "user", "kind": "text", "text": "the current note"}
	chat = append(chat,
		map[string]any{"role": "coach", "kind": "proposal", "text": "a proposal is not chat"},
		map[string]any{"role": "coach", "kind": "error", "text": "an error is not chat"},
	)
	S := fixtureDocMap()
	S["coach"] = map[string]any{"chat": chat}
	p, err := Build(S, BuildOptions{Handle: "h1", Kind: "review", Note: "the current note", Now: time.Now()})
	if err != nil {
		t.Fatal(err)
	}
	convo, _ := p["conversation"].([]any)
	if len(convo) > ConvoLines {
		t.Fatalf("expected at most %d conversation lines, got %d", ConvoLines, len(convo))
	}
	// The oldest kept line is line 5 (000000…×2000 cut to ConvoChars), and
	// the current note is not among them.
	for _, m := range convo {
		mm := m.(map[string]any)
		if mm["text"] == "the current note" {
			t.Fatal("the message being sent must not ride in the conversation window")
		}
		if len(mm["text"].(string)) > ConvoChars {
			t.Fatalf("conversation line over the cap: %d", len(mm["text"].(string)))
		}
	}
	if len(convo) == 0 {
		t.Fatal("expected the kept window to be non-empty")
	}
	// Coach text/nochange lines ride; proposal/error lines do not.
	S["coach"] = map[string]any{"chat": []any{
		map[string]any{"role": "coach", "kind": "nochange", "text": "verdict"},
		map[string]any{"role": "coach", "kind": "proposal", "text": "card"},
	}}
	p2, err := Build(S, BuildOptions{Handle: "h1", Kind: "review", Now: time.Now()})
	if err != nil {
		t.Fatal(err)
	}
	convo2, _ := p2["conversation"].([]any)
	if len(convo2) != 1 {
		t.Fatalf("expected only the verdict line, got %+v", convo2)
	}
	if who := convo2[0].(map[string]any)["who"]; who != "coach" {
		t.Fatalf("expected a coach line, got %v", who)
	}
}

// ---------- the review window (payload.js reviewWindow) ----------

func TestPayloadReviewWindowCaps(t *testing.T) {
	// Seventy-five chronological sessions inside the 12-week window: the
	// review reads at most MaxSessions of them — the newest ones.
	var workouts []any
	base := time.Date(2026, 12, 28, 12, 0, 0, 0, time.UTC)
	for i := 0; i < 75; i++ {
		// Chronological, oldest first: the engine document's own order.
		day := base.AddDate(0, 0, -(74 - i))
		workouts = append(workouts, map[string]any{
			"id": day.Format("2006-01-02"), "d": day.Format("2006-01-02"),
			"name": "Session",
			"entries": []any{map[string]any{
				"id": "0001", "sets": []any{map[string]any{"done": true, "w": 20, "r": 8}},
			}},
		})
	}
	S := fixtureDocMap()
	S["workouts"] = workouts
	p, err := Build(S, BuildOptions{Handle: "h1", Kind: "review", Now: base})
	if err != nil {
		t.Fatal(err)
	}
	window, _ := p["window"].(map[string]any)
	if window == nil {
		t.Fatal("expected a window")
	}
	list, _ := window["workouts"].([]any)
	if len(list) > MaxSessions {
		t.Fatalf("expected at most %d sessions in the window, got %d", MaxSessions, len(list))
	}
	if len(list) < MinReviewSessions {
		t.Fatalf("expected at least %d sessions in the window, got %d", MinReviewSessions, len(list))
	}
	// The newest sessions are the ones kept, last.
	newest := workouts[len(workouts)-1].(map[string]any)["d"]
	if got := list[len(list)-1].(map[string]any)["d"]; got != newest {
		t.Fatalf("the newest session should be last in the window, got %v", got)
	}
}

func TestPayloadReviewWindowOlderThanMaxWeeks(t *testing.T) {
	// Sessions older than MaxWeeks never ride, however few there are.
	old := time.Date(2026, 1, 1, 12, 0, 0, 0, time.UTC)
	S := fixtureDocMap()
	S["workouts"] = []any{map[string]any{
		"id": "w0", "d": old.Format("2006-01-02"), "name": "Ancient",
		"entries": []any{},
	}}
	p, err := Build(S, BuildOptions{Handle: "h1", Kind: "review", Now: time.Date(2026, 12, 28, 12, 0, 0, 0, time.UTC)})
	if err != nil {
		t.Fatal(err)
	}
	window, _ := p["window"].(map[string]any)
	if window == nil {
		t.Fatal("expected a window")
	}
	if list, ok := window["workouts"].([]any); ok && len(list) > 0 {
		t.Fatalf("an ancient session should not ride: %+v", list)
	}
}

// ---------- field bounds (FR-22) ----------

func TestPayloadFieldBounds(t *testing.T) {
	S := fixtureDocMap()
	S["workouts"] = []any{map[string]any{
		"id": "w0", "d": "2026-12-20", "name": strings.Repeat("N", 500),
		"note": strings.Repeat("x", NoteMax+500),
		"entries": []any{map[string]any{
			"id": "0001", "name": strings.Repeat("E", 400),
			"note": strings.Repeat("e", ExNoteMax+100),
			"sets": []any{map[string]any{"done": true, "w": 20, "r": 8, "note": strings.Repeat("s", SetNoteMax+100)}},
		}},
	}}
	p, err := Build(S, BuildOptions{Handle: "h1", Kind: "review", Note: strings.Repeat("q", MaxNoteChars+500), Now: time.Now()})
	if err != nil {
		t.Fatal(err)
	}
	// The review note rides clamped.
	if q, _ := p["userNote"].(string); len(q) > MaxNoteChars {
		t.Fatalf("userNote over the cap: %d", len(q))
	}
	// Everything marshals, and the payload is within the gate.
	compact, err := marshalCompact(p)
	if err != nil {
		t.Fatal(err)
	}
	if len(compact) > MaxPayloadChars {
		t.Fatalf("payload over the gate: %d", len(compact))
	}
	// The session window carries the clamped session note.
	window, _ := p["window"].(map[string]any)
	if window == nil {
		t.Fatal("expected a window")
	}
	list, _ := window["workouts"].([]any)
	if len(list) == 0 {
		t.Fatal("expected the session in the window")
	}
	wm, _ := list[0].(map[string]any)
	if note, _ := wm["note"].(string); len(note) > NoteMax {
		t.Fatalf("session note over the cap: %d", len(note))
	}
}

func TestBuildRequiresHandle(t *testing.T) {
	if _, err := Build(fixtureDocMap(), BuildOptions{Kind: "review"}); err == nil {
		t.Fatal("a payload without a handle should be refused")
	}
}

// ---------- the library slice ----------

func TestLibrarySliceIsBoundedAndDeterministic(t *testing.T) {
	S := fixtureDocMap()
	a, err := Build(S, BuildOptions{Handle: "h1", Kind: "review", Now: time.Now()})
	if err != nil {
		t.Fatal(err)
	}
	b, err := Build(S, BuildOptions{Handle: "h1", Kind: "review", Now: time.Now()})
	if err != nil {
		t.Fatal(err)
	}
	// The slice is a typed one (it marshals, it is not a []any): compare
	// the JSON both builds produced.
	la := mustJSON(t, a["library"])
	lb := mustJSON(t, b["library"])
	if la == "" || la == "null" || la == "[]" {
		t.Fatal("expected a library slice")
	}
	if la != lb {
		t.Fatal("the slice should be deterministic between builds")
	}
}
