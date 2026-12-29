package coach

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"

	"recuerdos/internal/ai"
)

// ---------- the repair round (pipeline.js / FR-48) ----------

func TestPipelineSchemaFailRepairFailAgain(t *testing.T) {
	prov := &scriptProvider{answers: []string{`{"oops"`, `{"still oops"`}}
	att := RunPipeline(context.Background(), PipelineOptions{
		Provider: prov, Kind: "review", Payload: map[string]any{}, MaxTokens: 1024,
	})
	if att.OK {
		t.Fatalf("two bad answers should fail: %+v", att)
	}
	if att.ErrorClass != ClassUnusable {
		t.Fatalf("expected unusable, got %q", att.ErrorClass)
	}
	if prov.callCount() != 2 {
		t.Fatalf("expected exactly one repair round (2 calls), got %d", prov.callCount())
	}
	if len(att.Errors) == 0 {
		t.Fatal("the failed attempt should carry the validator's/parse's errors")
	}
}

func TestPipelineOneRepairRoundSucceeds(t *testing.T) {
	prov := &scriptProvider{answers: []string{
		`{"oops"`,
		`{"summary":"Hold steady — the block is working.","changes":[]}`,
	}}
	att := RunPipeline(context.Background(), PipelineOptions{
		Provider: prov, Kind: "review", Payload: map[string]any{}, MaxTokens: 1024,
	})
	if !att.OK || !att.NoChange {
		t.Fatalf("the repaired answer should land: %+v", att)
	}
	if prov.callCount() != 2 {
		t.Fatalf("expected 2 calls, got %d", prov.callCount())
	}
	// The repair round's user turn carries the previous answer and the
	// errors (prompt.js): the second request is not byte-identical to the
	// first.
	prov.mu.Lock()
	defer prov.mu.Unlock()
	if len(prov.calls) < 2 {
		t.Fatal("no second call recorded")
	}
	if prov.calls[1].User == prov.calls[0].User {
		t.Fatal("the repair request should differ from the first")
	}
}

func TestPipelineValidatorFailThenRepair(t *testing.T) {
	// First answer: a change type outside the closed list. Second: sound.
	prov := &scriptProvider{answers: []string{
		reviewAnswer(reviewChange("explode", map[string]any{"routineId": "r1"}, nil)),
		reviewAnswer(reviewChange("sets", map[string]any{"routineId": "r1", "exId": "0001"}, 4)),
	}}
	att := RunPipeline(context.Background(), PipelineOptions{
		Provider: prov, Kind: "review",
		Payload: map[string]any{"plan": fixturePlan()}, MaxTokens: 1024,
	})
	if !att.OK {
		t.Fatalf("the repaired answer should validate: %+v (%v)", att, att.Errors)
	}
	if att.Result == nil || len(att.Result.Changes) != 1 || att.Result.Changes[0].Type != "sets" {
		t.Fatalf("unexpected proposal: %+v", att.Result)
	}
	if prov.callCount() != 2 {
		t.Fatalf("expected 2 calls, got %d", prov.callCount())
	}
}

func TestPipelineNoChangeIsNotRepaired(t *testing.T) {
	// A nochange reading is an answer, not a failure: one call only.
	prov := &scriptProvider{answers: []string{`{"nochange":true,"reading":"The block is working."}`}}
	att := RunPipeline(context.Background(), PipelineOptions{
		Provider: prov, Kind: "review", Payload: map[string]any{}, MaxTokens: 1024,
	})
	if !att.OK || !att.NoChange || att.Reading != "The block is working." {
		t.Fatalf("expected a no-change reading: %+v", att)
	}
	if prov.callCount() != 1 {
		t.Fatalf("nochange must not spend a repair round, got %d calls", prov.callCount())
	}
}

// ---------- the failure taxonomy over httptest (failure.js port) ----------

// httptestProvider builds the real adapter (ai.HomelabProvider through
// NewAIProvider) against a scripted OpenAI-compatible endpoint.
func httptestProvider(t *testing.T, handler http.HandlerFunc) (Provider, *int32) {
	t.Helper()
	var hits int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		atomic.AddInt32(&hits, 1)
		handler(w, r)
	}))
	t.Cleanup(srv.Close)
	p, err := ai.NewHomelabProvider(ai.Config{BaseURL: srv.URL, Model: "test-model"})
	if err != nil {
		t.Fatal(err)
	}
	return NewAIProvider(p), &hits
}

func chatOK(t *testing.T, w http.ResponseWriter, content string) {
	t.Helper()
	w.Header().Set("Content-Type", "application/json")
	_, _ = w.Write([]byte(`{"choices":[{"message":{"content":` + jsonQuoted(content) + `},"finish_reason":"stop"}],"usage":{"total_tokens":5}}`))
}

func jsonQuoted(s string) string {
	b, _ := json.Marshal(s)
	return string(b)
}

func classifyViaPipeline(t *testing.T, prov Provider) *Attempt {
	t.Helper()
	return RunPipeline(context.Background(), PipelineOptions{
		Provider: prov, Kind: "review", Payload: map[string]any{}, MaxTokens: 1024,
	})
}

func TestPipelineOutageTaxonomy(t *testing.T) {
	cases := []struct {
		name   string
		status int
		body   string
		want   ErrorClass
	}{
		{"auth401", http.StatusUnauthorized, `{"error":"invalid api key"}`, ClassAuth},
		{"quota429", http.StatusTooManyRequests, `{"error":"rate limit"}`, ClassQuota},
		{"quota402words", http.StatusPaymentRequired, `{"error":"credit balance too low"}`, ClassQuota},
		{"outage500", http.StatusInternalServerError, `{"error":"boom"}`, ClassOutage},
		{"outage503", http.StatusServiceUnavailable, `upstream unreachable`, ClassOutage},
		{"provider400", http.StatusBadRequest, `{"error":"something else entirely"}`, ClassProvider},
		{"auth403words", http.StatusForbidden, `{"error":"forbidden"}`, ClassAuth},
		{"quota403words", http.StatusForbidden, `{"error":"quota exceeded on this plan"}`, ClassQuota},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			prov, _ := httptestProvider(t, func(w http.ResponseWriter, r *http.Request) {
				if strings.HasSuffix(r.URL.Path, "/chat/completions") {
					w.WriteHeader(tc.status)
					_, _ = w.Write([]byte(tc.body))
					return
				}
				serveProbe(t, w, r)
			})
			att := classifyViaPipeline(t, prov)
			if att.OK {
				t.Fatalf("expected a failure, got %+v", att)
			}
			if att.ErrorClass != tc.want {
				t.Fatalf("status %d body %q: expected %q, got %q (%q)",
					tc.status, tc.body, tc.want, att.ErrorClass, att.Detail)
			}
		})
	}
}

// serveProbe answers the capability negotiation (GET /health, GET
// /v1/models) so CoachComplete's probe passes.
func serveProbe(t *testing.T, w http.ResponseWriter, r *http.Request) {
	t.Helper()
	w.Header().Set("Content-Type", "application/json")
	switch {
	case strings.HasSuffix(r.URL.Path, "/health"):
		_, _ = w.Write([]byte(`{"tools":false,"max_ctx":32000}`))
	case strings.HasSuffix(r.URL.Path, "/v1/models"):
		_, _ = w.Write([]byte(`{"data":[{"id":"test-model"}]}`))
	default:
		w.WriteHeader(http.StatusNotFound)
	}
}

func TestPipelineSchemaRungLadder(t *testing.T) {
	// The endpoint refuses the json_schema rung with a schema-shaped 400;
	// the ladder walks down to json_object and the job succeeds. The
	// rung it settled on is remembered (coachRungs), so the next job
	// starts one rung lower.
	var schemaCalls, objectCalls int32
	prov, _ := httptestProvider(t, func(w http.ResponseWriter, r *http.Request) {
		if !strings.HasSuffix(r.URL.Path, "/chat/completions") {
			serveProbe(t, w, r)
			return
		}
		var body struct {
			ResponseFormat *struct {
				Type string `json:"type"`
			} `json:"response_format"`
		}
		_ = json.NewDecoder(r.Body).Decode(&body)
		rung := "plain"
		if body.ResponseFormat != nil {
			rung = body.ResponseFormat.Type
		}
		switch rung {
		case "json_schema":
			atomic.AddInt32(&schemaCalls, 1)
			w.WriteHeader(http.StatusBadRequest)
			_, _ = w.Write([]byte(`{"error":"response_format json_schema is not supported"}`))
		case "json_object":
			atomic.AddInt32(&objectCalls, 1)
			chatOK(t, w, `{"nochange":true,"reading":"Fine as it stands."}`)
		default:
			chatOK(t, w, `{"nochange":true,"reading":"Fine as it stands."}`)
		}
	})
	att := classifyViaPipeline(t, prov)
	if !att.OK || !att.NoChange {
		t.Fatalf("the ladder should have settled on json_object: %+v", att)
	}
	if atomic.LoadInt32(&schemaCalls) != 1 || atomic.LoadInt32(&objectCalls) != 1 {
		t.Fatalf("expected one json_schema refusal then one json_object answer, got %d/%d",
			atomic.LoadInt32(&schemaCalls), atomic.LoadInt32(&objectCalls))
	}
}

func TestPipelineBadBodyIsProviderNotRepair(t *testing.T) {
	// A 200 with unparseable JSON is a provider problem for this call, but
	// the pipeline still spends its one repair round on it (the repair
	// prompt is the only recovery a schema-constrained API offers).
	prov, _ := httptestProvider(t, func(w http.ResponseWriter, r *http.Request) {
		if strings.HasSuffix(r.URL.Path, "/chat/completions") {
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"choices":[{"message":{"content":"not json at all"},"finish_reason":"stop"}]}`))
			return
		}
		serveProbe(t, w, r)
	})
	att := classifyViaPipeline(t, prov)
	if att.OK {
		t.Fatal("expected failure")
	}
	if att.ErrorClass != ClassUnusable {
		t.Fatalf("expected unusable, got %q", att.ErrorClass)
	}
}

// ---------- the prompt split (prompt.js) ----------

func TestPromptPartsSplitAndTasks(t *testing.T) {
	payload := map[string]any{"handle": "abc123", "kind": "review"}
	parts, err := BuildPromptParts("review", payload, nil)
	if err != nil {
		t.Fatal(err)
	}
	if parts.Task != "review" {
		t.Fatalf("task: %q", parts.Task)
	}
	if !strings.Contains(parts.User, "## Payload") || !strings.Contains(parts.User, "```json") {
		t.Fatalf("the user turn should be the fenced payload:\n%s", parts.User)
	}
	if strings.Contains(parts.System, "abc123") {
		t.Fatal("the system turn must be free of user-specific content (prefix cache)")
	}
	// The system turn is the common rules plus the task's own rules:
	// the corpus split pyroclast's prefix cache is meant to reuse.
	if !strings.Contains(parts.System, "coaching engine") || !strings.Contains(parts.System, "Task: review") {
		t.Fatal("the system turn should carry the common rules and the review task rules")
	}
	// A create job carrying a revision runs the refine rules.
	refineParts, err := BuildPromptParts("create", map[string]any{"refine": map[string]any{"previous": map[string]any{}}}, nil)
	if err != nil {
		t.Fatal(err)
	}
	if refineParts.Task != "refine" {
		t.Fatalf("a revision should run the refine task, got %q", refineParts.Task)
	}
	// The repair round's user turn carries the previous answer + errors.
	repairParts, err := BuildPromptParts("review", payload, &RepairInput{Previous: `{"oops"`, Errors: []string{"changes must be an array"}})
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(repairParts.User, "changes must be an array") {
		t.Fatal("the repair turn should quote the validator's errors")
	}
}

func TestExtractJSONShapes(t *testing.T) {
	// parse.js: bare JSON, fenced blocks, think-blocks removed, and the
	// first-brace-to-last-brace slice.
	if got := ExtractJSON(`{"a":1}`); got.Error != "" {
		t.Fatalf("bare JSON: %v", got)
	}
	if got := ExtractJSON("```json\n{\"a\":1}\n```"); got.Error != "" {
		t.Fatalf("fenced: %v", got)
	}
	if got := ExtractJSON("<think>braces { here</think>\n{\"a\":1}"); got.Error != "" {
		t.Fatalf("think block: %v", got)
	}
	if got := ExtractJSON(`prefix {"a":1} suffix`); got.Error != "" {
		t.Fatalf("braced slice: %v", got)
	}
	if got := ExtractJSON(`nothing at all`); got.Error == "" {
		t.Fatal("no JSON at all should error")
	}
}
