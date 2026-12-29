package coach

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"strings"
	"sync"
	"testing"
	"time"

	"recuerdos/internal/ai"
	"recuerdos/internal/identity"
	"recuerdos/internal/opengym"
	"recuerdos/internal/platform"
)

// The coach world: real SQLite + migrations + the real identity seam + the
// real engine document (the house pattern, opengym's newDocWorld), one
// owner principal, one consented document.
func newCoachWorld(t *testing.T) (*sql.DB, *opengym.DocEngine, *identity.Service, Principal) {
	t.Helper()
	ctx := context.Background()
	db, err := platform.OpenSQLite(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = db.Close() })
	if err := platform.Migrate(ctx, db); err != nil {
		t.Fatal(err)
	}
	ids := identity.NewService(db, identity.DefaultConfig())
	ownerID, householdID, err := ids.Bootstrap(ctx, "coach-owner", "Home", "VerySecurePass123!")
	if err != nil {
		t.Fatal(err)
	}
	doc := &opengym.DocEngine{DB: db}
	p := Principal{UserID: ownerID, HouseholdID: householdID}
	zero := 0
	if _, conf, err := doc.Write(ctx, p, json.RawMessage(fixtureDoc()), &zero); err != nil || conf != nil {
		t.Fatalf("seed document: %v %+v", err, conf)
	}
	return db, doc, ids, p
}

// fixtureDoc is the consented document every coach test starts from: one
// routine ("Base") with two library exercises, scheduled on weekday 1.
// The engine document keeps its categories at the top level (routines,
// week, workouts, coach), and a weekday is the list of routine ids
// trained that day.
func fixtureDoc() string {
	return `{
		"coach": {"consent": {"agreedAt": "2026-12-01T09:00:00Z"}},
		"routines": [
			{"id": "r1", "name": "Base", "ex": [
				{"id": "0001", "sets": 3, "reps": 10},
				{"id": "0002", "sets": 3, "reps": 8}
			]}
		],
		"week": {"1": ["r1"]},
		"workouts": []
	}`
}

// fixturePlan is the plan shape the validators read: the payload's cleaned
// plan (cleanPlan's output), routines and week at the top.
func fixturePlan() map[string]any {
	return map[string]any{
		"routines": []any{map[string]any{
			"id": "r1", "name": "Base",
			"ex": []any{
				map[string]any{"id": "0001", "sets": 3, "reps": 10},
				map[string]any{"id": "0002", "sets": 3, "reps": 8},
			},
		}},
		"week": map[string]any{"1": []any{"r1"}},
	}
}

// fixtureDocMap is the fixture document as the navigation helpers read it.
func fixtureDocMap() map[string]any {
	return parseDoc(json.RawMessage(fixtureDoc()))
}

// testValCtx offers the fixture's library ids so equipment never refuses.
func testValCtx() ValCtx {
	return ValCtx{
		CustomIDs:   []string{},
		CustomNames: map[string]string{},
		Offered:     map[string]bool{"0001": true, "0002": true, "0003": true, "0006": true},
	}
}

func newCoachService(t *testing.T, db *sql.DB, doc *opengym.DocEngine, provider Provider) *Service {
	t.Helper()
	s := NewService(db, doc, provider, ai.Config{BaseURL: "http://coach.test"}, DefaultConfig(),
		slog.New(slog.NewTextHandler(io.Discard, nil)))
	return s
}

// ---------- the fake provider ----------

// scriptProvider answers each call from a script (the last answer repeats
// once the script runs out) and records every request.
type scriptProvider struct {
	mu      sync.Mutex
	calls   []CompletionRequest
	answers []string
	errs    []error
}

func (p *scriptProvider) Name() string  { return "script" }
func (p *scriptProvider) Model() string { return "script-model" }

func (p *scriptProvider) Complete(_ context.Context, req CompletionRequest) (Completion, error) {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.calls = append(p.calls, req)
	i := len(p.calls) - 1
	if i < len(p.errs) && p.errs[i] != nil {
		return Completion{}, p.errs[i]
	}
	text := p.answers[len(p.answers)-1]
	if i < len(p.answers) {
		text = p.answers[i]
	}
	return Completion{Text: text, Model: "script-model", FinishReason: "stop"}, nil
}

func (p *scriptProvider) callCount() int {
	p.mu.Lock()
	defer p.mu.Unlock()
	return len(p.calls)
}

// gateProvider blocks every Complete on a release channel (or the job's
// context, which is what the timeout tests read): the single-flight,
// orphan and timeout seams.
type gateProvider struct {
	mu      sync.Mutex
	started chan struct{}
	release chan struct{}
	once    sync.Once
	ans     Completion
}

func newGateProvider() *gateProvider {
	return &gateProvider{started: make(chan struct{}), release: make(chan struct{})}
}

func (g *gateProvider) Name() string  { return "gate" }
func (g *gateProvider) Model() string { return "gate-model" }

func (g *gateProvider) Complete(ctx context.Context, _ CompletionRequest) (Completion, error) {
	g.once.Do(func() { close(g.started) })
	select {
	case <-g.release:
		return g.ans, nil
	case <-ctx.Done():
		// Mirror ai.coachTransportError: the job budget running out is a
		// timeout, a process going down is a cancellation.
		if ctx.Err() == context.DeadlineExceeded {
			return Completion{}, fmt.Errorf("%w: %v", ai.ErrProviderTimeout, ctx.Err())
		}
		return Completion{}, fmt.Errorf("%w: %v", ai.ErrProviderCanceled, ctx.Err())
	}
}

func (g *gateProvider) releaseAll() {
	g.mu.Lock()
	defer g.mu.Unlock()
	select {
	case <-g.release:
	default:
		close(g.release)
	}
}

func (g *gateProvider) waitStarted(t *testing.T) {
	t.Helper()
	select {
	case <-g.started:
	case <-time.After(5 * time.Second):
		t.Fatal("the provider was never called")
	}
}

// ---------- record seams ----------

func readRec(t *testing.T, s *Service, p Principal) coachRecord {
	t.Helper()
	rec, err := s.store.read(context.Background(), p)
	if err != nil {
		t.Fatal(err)
	}
	return rec
}

// waitForCurrentJob polls until the principal's current job reaches the
// given state (markRunning writes "running").
func waitForCurrentJob(t *testing.T, s *Service, p Principal, state string) coachRecord {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		rec := readRec(t, s, p)
		if rec.CurrentJob != nil && rec.CurrentJob.State == state {
			return rec
		}
		time.Sleep(5 * time.Millisecond)
	}
	t.Fatalf("current job never reached state %q", state)
	return coachRecord{}
}

func lastHistory(t *testing.T, s *Service, p Principal) HistoryRow {
	t.Helper()
	rec := readRec(t, s, p)
	if len(rec.History) == 0 {
		t.Fatal("no history rows")
	}
	return rec.History[len(rec.History)-1]
}

// docState reads the principal's engine document as a map.
func docState(t *testing.T, doc *opengym.DocEngine, p Principal) map[string]any {
	t.Helper()
	snap, err := doc.Load(context.Background(), p)
	if err != nil {
		t.Fatal(err)
	}
	return parseDoc(snap.Doc)
}

func docRev(t *testing.T, doc *opengym.DocEngine, p Principal) int {
	t.Helper()
	snap, err := doc.Load(context.Background(), p)
	if err != nil {
		t.Fatal(err)
	}
	return snap.Rev
}

// reviewAnswer is a valid review answer carrying one change.
func reviewAnswer(changes ...map[string]any) string {
	var sb strings.Builder
	sb.WriteString(`{"summary":"Read the block: one change proposed.","changes":[`)
	for i, c := range changes {
		if i > 0 {
			sb.WriteString(",")
		}
		b, _ := json.Marshal(c)
		sb.Write(b)
	}
	sb.WriteString("]}")
	return sb.String()
}

func reviewChange(ctype string, target map[string]any, after any) map[string]any {
	return map[string]any{
		"type":   ctype,
		"target": target,
		"after":  after,
		"why":    "the evidence behind it, in plain words",
	}
}

func mustJSON(t *testing.T, v any) string {
	t.Helper()
	b, err := json.Marshal(v)
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}
