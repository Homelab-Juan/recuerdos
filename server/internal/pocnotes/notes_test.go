package pocnotes

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func mustCreate(t *testing.T, s Store, principal, key string, n Note) (Note, bool) {
	t.Helper()
	stored, replay, err := s.CreateIdempotent(context.Background(), principal, key, Fingerprint(n), n)
	if err != nil {
		t.Fatalf("create: %v", err)
	}
	return stored, replay
}

func TestIdempotentReplaySamePayload(t *testing.T) {
	s := NewMemoryStore()
	n := Note{ID: "n1", Text: "hello"}
	first, replay := mustCreate(t, s, "alice", "k1", n)
	if replay {
		t.Fatal("first delivery must not be a replay")
	}
	second, replay := mustCreate(t, s, "alice", "k1", n)
	if !replay || second.ID != first.ID || !second.CreatedAt.Equal(first.CreatedAt) {
		t.Fatalf("replay mismatch: %+v vs %+v replay=%v", first, second, replay)
	}
	list, _ := s.List(context.Background(), "alice")
	if len(list) != 1 {
		t.Fatalf("repeated delivery created %d notes, want 1", len(list))
	}
}

func TestSameKeyDifferentPayloadRejected(t *testing.T) {
	s := NewMemoryStore()
	mustCreate(t, s, "alice", "k1", Note{ID: "n1", Text: "hello"})
	_, _, err := s.CreateIdempotent(context.Background(), "alice", "k1",
		Fingerprint(Note{ID: "n1", Text: "CHANGED"}), Note{ID: "n1", Text: "CHANGED"})
	if !errors.Is(err, ErrKeyReuse) {
		t.Fatalf("want ErrKeyReuse, got %v", err)
	}
}

func TestSameIDDifferentKeyRejected(t *testing.T) {
	s := NewMemoryStore()
	mustCreate(t, s, "alice", "k1", Note{ID: "n1", Text: "hello"})
	_, _, err := s.CreateIdempotent(context.Background(), "alice", "k2",
		Fingerprint(Note{ID: "n1", Text: "again"}), Note{ID: "n1", Text: "again"})
	if !errors.Is(err, ErrIDConflict) {
		t.Fatalf("want ErrIDConflict, got %v", err)
	}
}

func TestPrincipalScoping(t *testing.T) {
	s := NewMemoryStore()
	mustCreate(t, s, "alice", "k1", Note{ID: "n1", Text: "alice note"})
	// Bob: same key and same payload are a different namespace entirely.
	_, replay := mustCreate(t, s, "bob", "k1", Note{ID: "n1", Text: "alice note"})
	if replay {
		t.Fatal("bob must not replay alice's idempotency entry")
	}
	alice, _ := s.List(context.Background(), "alice")
	bob, _ := s.List(context.Background(), "bob")
	if len(alice) != 1 || len(bob) != 1 {
		t.Fatalf("scoping: alice=%d bob=%d", len(alice), len(bob))
	}
}

func TestHTTPContract(t *testing.T) {
	h := &Handler{Store: NewMemoryStore()}
	mux := http.NewServeMux()
	h.Register(mux)

	do := func(method, principal, key, body string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(method, "/api/v1/poc/notes", strings.NewReader(body))
		if principal != "" {
			req.Header.Set("X-Poc-Principal", principal)
		}
		if key != "" {
			req.Header.Set("Idempotency-Key", key)
		}
		rec := httptest.NewRecorder()
		mux.ServeHTTP(rec, req)
		return rec
	}

	// Missing idempotency key → 400.
	if rec := do(http.MethodPost, "alice", "", `{"id":"n1","text":"x"}`); rec.Code != 400 {
		t.Fatalf("missing key: %d %s", rec.Code, rec.Body)
	}
	// Missing principal → 400.
	if rec := do(http.MethodPost, "", "k1", `{"id":"n1","text":"x"}`); rec.Code != 400 {
		t.Fatalf("missing principal: %d %s", rec.Code, rec.Body)
	}
	// Create → 201.
	rec := do(http.MethodPost, "alice", "k1", `{"id":"n1","text":"first"}`)
	if rec.Code != 201 || !strings.Contains(rec.Body.String(), `"replayed":false`) {
		t.Fatalf("create: %d %s", rec.Code, rec.Body)
	}
	// Same key+payload → 200 replay, still one note.
	rec = do(http.MethodPost, "alice", "k1", `{"id":"n1","text":"first"}`)
	if rec.Code != 200 || !strings.Contains(rec.Body.String(), `"replayed":true`) {
		t.Fatalf("replay: %d %s", rec.Code, rec.Body)
	}
	// Same key, different payload → 409.
	rec = do(http.MethodPost, "alice", "k1", `{"id":"n1","text":"tampered"}`)
	if rec.Code != 409 || !strings.Contains(rec.Body.String(), "idempotency_key_reuse") {
		t.Fatalf("key reuse: %d %s", rec.Code, rec.Body)
	}
	// List is principal-scoped.
	rec = do(http.MethodGet, "bob", "", "")
	if !strings.Contains(rec.Body.String(), `"notes":[]`) {
		t.Fatalf("bob list must be empty: %s", rec.Body)
	}
	// Validation → 422.
	rec = do(http.MethodPost, "alice", "k9", `{"id":"","text":""}`)
	if rec.Code != 422 {
		t.Fatalf("validation: %d %s", rec.Code, rec.Body)
	}
}
