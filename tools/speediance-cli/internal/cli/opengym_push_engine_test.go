package cli

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// fakeEngine fakes the Recuerdos engine's surface (ADR 0026 S2): the
// identity login route + the trainingdoc state routes, with the guards
// the real server enforces (session cookie on every doc call, CSRF token
// on the write). It records every PUT so tests can pin what landed.
type fakeEngine struct {
	t            *testing.T
	stored       json.RawMessage // nil = the empty document
	rev          int
	puts         []enginePut
	conflicts    int             // PUTs still to refuse with a 409
	conflictWith json.RawMessage // what the 409 (and later GETs) carry
}

type enginePut struct {
	baseRev int
	state   map[string]json.RawMessage
}

func newFakeEngine(t *testing.T) (*httptest.Server, *fakeEngine) {
	t.Helper()
	f := &fakeEngine{t: t}
	srv := httptest.NewServer(f.handler())
	t.Cleanup(srv.Close)
	return srv, f
}

func (f *fakeEngine) handler() http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch {
		case r.Method == http.MethodPost && r.URL.Path == "/api/v1/auth/login":
			http.SetCookie(w, &http.Cookie{Name: "rz_session", Value: "s1", Path: "/"})
			_, _ = w.Write([]byte(`{"authenticated":true,"user":{"id":"u1","loginName":"e@example.com"},` +
				`"household":{"id":"h1","name":"Home","role":"owner"},"csrfToken":"csrf1"}`))

		case r.URL.Path == "/api/v1/trainingdoc/state" && r.Method == http.MethodGet:
			if _, err := r.Cookie("rz_session"); err != nil {
				w.WriteHeader(http.StatusUnauthorized)
				_, _ = w.Write([]byte(`{"code":"unauthenticated","message":"authentication required"}`))
				return
			}
			state := "null"
			if len(f.stored) > 0 {
				state = string(f.stored)
			}
			fmt.Fprintf(w, `{"state":%s,"rev":%d}`, state, f.rev)

		case r.URL.Path == "/api/v1/trainingdoc/state" && r.Method == http.MethodPut:
			if _, err := r.Cookie("rz_session"); err != nil {
				w.WriteHeader(http.StatusUnauthorized)
				_, _ = w.Write([]byte(`{"code":"unauthenticated","message":"authentication required"}`))
				return
			}
			if r.Header.Get("X-CSRF-Token") != "csrf1" {
				w.WriteHeader(http.StatusForbidden)
				_, _ = w.Write([]byte(`{"code":"csrf_invalid","message":"missing or invalid CSRF token"}`))
				return
			}
			var req struct {
				State   map[string]json.RawMessage `json:"state"`
				BaseRev *int                       `json:"baseRev"`
			}
			if err := json.NewDecoder(r.Body).Decode(&req); err != nil || req.BaseRev == nil {
				w.WriteHeader(http.StatusBadRequest)
				_, _ = w.Write([]byte(`{"code":"invalid_body","message":"bad request"}`))
				return
			}
			f.puts = append(f.puts, enginePut{baseRev: *req.BaseRev, state: req.State})
			if f.conflicts > 0 {
				f.conflicts--
				if f.conflictWith != nil {
					f.stored = f.conflictWith
				}
				f.rev++
				state := "null"
				if len(f.stored) > 0 {
					state = string(f.stored)
				}
				w.WriteHeader(http.StatusConflict)
				fmt.Fprintf(w, `{"code":"conflict","message":"the document moved","rev":%d,"state":%s}`, f.rev, state)
				return
			}
			accepted, _ := json.Marshal(req.State)
			f.stored = accepted
			f.rev++
			fmt.Fprintf(w, `{"rev":%d,"unchanged":false}`, f.rev)

		default:
			f.t.Logf("fakeEngine: unhandled %s %s", r.Method, r.URL.Path)
			w.WriteHeader(http.StatusNotFound)
		}
	}
}

// TestOpengymPushEngineHappyPath: --engine logs into the fake Recuerdos
// server with the config credentials, reads the (empty) document, merges
// the built workout by provenance note and PUTs it with baseRev 0. The
// report names the engine target; the PUT carries the session cookie,
// the CSRF token and the workout itself.
func TestOpengymPushEngineHappyPath(t *testing.T) {
	cloud := fakeAPI(t)
	defer cloud.Close()
	eng, f := newFakeEngine(t)

	_, errOut, err := runCLI(t, cloud.URL, "opengym-push", "--engine", "--engine-url", eng.URL)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(errOut, "engine target "+eng.URL) {
		t.Errorf("report must name the engine target:\n%s", errOut)
	}
	if !strings.Contains(errOut, "rev 0 -> 1") {
		t.Errorf("expected rev 0 -> 1:\n%s", errOut)
	}
	if len(f.puts) != 1 {
		t.Fatalf("expected exactly one engine PUT, got %d", len(f.puts))
	}
	put := f.puts[0]
	if put.baseRev != 0 {
		t.Errorf("the first write must go over rev 0, got %d", put.baseRev)
	}
	var workouts []struct {
		Note string `json:"note"`
	}
	if err := json.Unmarshal(put.state["workouts"], &workouts); err != nil {
		t.Fatal(err)
	}
	if len(workouts) != 1 || workouts[0].Note != "speediance:123" {
		t.Errorf("the built workout did not land: %s", put.state["workouts"])
	}
	if f.rev != 1 {
		t.Errorf("engine revision did not move: %d", f.rev)
	}
}

// TestOpengymPushEngineConflictRetriesOnce is the negative-and-recovery
// guard: a 409 (the document moved) re-reads, re-merges over whatever
// landed — the matching provenance note upserts, keeping the stored id —
// and retries once over the conflict's revision.
func TestOpengymPushEngineConflictRetriesOnce(t *testing.T) {
	cloud := fakeAPI(t)
	defer cloud.Close()
	eng, f := newFakeEngine(t)
	f.conflicts = 1
	f.conflictWith = json.RawMessage(`{"workouts":[{"id":"pwStored","note":"speediance:123","d":"2024-06-15"}]}`)

	_, errOut, err := runCLI(t, cloud.URL, "opengym-push", "--engine", "--engine-url", eng.URL)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(errOut, "engine target") || !strings.Contains(errOut, "rev 1 -> 2") {
		t.Errorf("report must name the engine target and the retried revision:\n%s", errOut)
	}
	if len(f.puts) != 2 {
		t.Fatalf("expected one retry, got %d PUTs", len(f.puts))
	}
	if f.puts[0].baseRev != 0 || f.puts[1].baseRev != 1 {
		t.Errorf("PUT revisions wrong: %d then %d", f.puts[0].baseRev, f.puts[1].baseRev)
	}
	// The retry upserted the stored workout (its id kept), not appended a
	// second one.
	var workouts []struct {
		ID string `json:"id"`
	}
	if err := json.Unmarshal(f.puts[1].state["workouts"], &workouts); err != nil {
		t.Fatal(err)
	}
	if len(workouts) != 1 || workouts[0].ID != "pwStored" {
		t.Errorf("the retry must upsert by provenance note, keeping the stored id: %s", f.puts[1].state["workouts"])
	}
}

// TestOpengymPushEngineNeedsCredentials is the negative guard: the
// engine logs in with the config's credentials, and a run without them
// fails honestly instead of anonymous-writing.
func TestOpengymPushEngineNeedsCredentials(t *testing.T) {
	cloud := fakeAPI(t)
	defer cloud.Close()
	eng, f := newFakeEngine(t)

	dir := t.TempDir()
	t.Chdir(dir)
	for _, k := range []string{"SPEEDIANCE_EMAIL", "SPEEDIANCE_PASSWORD", "SPEEDIANCE_CONFIG", "SPEEDIANCE_TOKEN_CACHE"} {
		t.Setenv(k, "")
		_ = os.Unsetenv(k)
	}
	tokenPath := filepath.Join(dir, ".token.json")
	if err := os.WriteFile(tokenPath, []byte(`{"token":"T","user_id":"1"}`), 0o600); err != nil {
		t.Fatal(err)
	}
	t.Setenv("SPEEDIANCE_TOKEN_CACHE", tokenPath)
	baseURLOverride = cloud.URL
	t.Cleanup(func() { baseURLOverride = "" })

	root := NewRootCmd()
	var out, errb bytes.Buffer
	root.SetOut(&out)
	root.SetErr(&errb)
	root.SetArgs([]string{"opengym-push", "--engine", "--engine-url", eng.URL})
	err := root.Execute()
	if err == nil || !strings.Contains(err.Error(), "credentials") {
		t.Fatalf("expected an honest credentials error, got %v", err)
	}
	if len(f.puts) != 0 {
		t.Errorf("nothing must be written without credentials: %d PUTs", len(f.puts))
	}
}
