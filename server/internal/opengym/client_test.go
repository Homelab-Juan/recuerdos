package opengym

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestClientFetchAndPutContract(t *testing.T) {
	var gotAuth string
	var gotBody map[string]any
	var putHits int
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotAuth = r.Header.Get("Authorization")
		switch r.URL.Path {
		case "/api/token/data":
			switch r.Method {
			case http.MethodGet:
				_ = json.NewEncoder(w).Encode(map[string]any{
					"state": map[string]any{"bodyweight": []any{map[string]any{"d": "2026-12-28", "w": 79.2, "t": 5}}},
					"rev":   7,
					"wid":   "w1",
				})
			case http.MethodPut:
				putHits++
				_ = json.NewDecoder(r.Body).Decode(&gotBody)
				_ = json.NewEncoder(w).Encode(map[string]any{"ok": true, "rev": 8, "wid": "w2"})
			}
		default:
			http.NotFound(w, r)
		}
	}))
	t.Cleanup(srv.Close)

	c := NewClient(Config{BaseURL: srv.URL, Token: "ogt_x"})
	c.HC = srv.Client()

	td, err := c.Fetch(context.Background())
	if err != nil {
		t.Fatalf("fetch: %v", err)
	}
	if td.Rev != 7 || td.Wid != "w1" || len(td.State) == 0 {
		t.Fatalf("unexpected token data: %+v", td)
	}
	if gotAuth != "Bearer ogt_x" {
		t.Fatalf("bearer header not sent: %q", gotAuth)
	}

	res, conf, err := c.Put(context.Background(), map[string]any{"bodyweight": []BodyweightDay{{D: "2026-12-28", W: 79.2, T: 5}}}, 7, "w1")
	if err != nil || conf != nil {
		t.Fatalf("put: res=%+v conf=%+v err=%v", res, conf, err)
	}
	if !res.OK || res.Rev != 8 || res.Wid != "w2" {
		t.Fatalf("unexpected put result: %+v", res)
	}
	if gotBody["baseRev"] != float64(7) || gotBody["baseWid"] != "w1" {
		t.Fatalf("put body lost the revision: %+v", gotBody)
	}
	if putHits != 1 {
		t.Fatalf("put hits: %d", putHits)
	}
}

func TestClientNullStateAndConflictShapes(t *testing.T) {
	nullState := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodGet {
			_ = json.NewEncoder(w).Encode(map[string]any{"state": nil, "rev": 0})
			return
		}
		w.WriteHeader(http.StatusConflict)
		_ = json.NewEncoder(w).Encode(map[string]any{"error": "this profile has not synced from a device yet", "code": "not-synced"})
	}))
	t.Cleanup(nullState.Close)
	c := NewClient(Config{BaseURL: nullState.URL, Token: "ogt_x"})
	c.HC = nullState.Client()

	td, err := c.Fetch(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if td.State != nil {
		t.Fatalf("null state must stay nil: %+v", td)
	}
	_, conf, err := c.Put(context.Background(), map[string]any{}, 1, "")
	if err != nil || conf == nil || !conf.NotSynced {
		t.Fatalf("not-synced 409: conf=%+v err=%v", conf, err)
	}

	conflict := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusConflict)
		_ = json.NewEncoder(w).Encode(map[string]any{
			"error": "conflict", "rev": 9, "wid": "w9",
			"state": map[string]any{"bodyweight": []any{}},
		})
	}))
	t.Cleanup(conflict.Close)
	c2 := NewClient(Config{BaseURL: conflict.URL, Token: "ogt_x"})
	c2.HC = conflict.Client()
	res, conf, err := c2.Put(context.Background(), map[string]any{}, 1, "w1")
	if err != nil || conf == nil || conf.NotSynced {
		t.Fatalf("expected conflict: res=%+v conf=%+v err=%v", res, conf, err)
	}
	if conf.Rev != 9 || conf.Wid != "w9" || len(conf.State) == 0 {
		t.Fatalf("conflict lost its payload: %+v", conf)
	}
}

func TestClientErrors(t *testing.T) {
	// Unconfigured: no server at all.
	c := NewClient(Config{BaseURL: "http://unused", Token: ""})
	if _, err := c.Fetch(context.Background()); !errors.Is(err, ErrNotConfigured) {
		t.Fatalf("expected ErrNotConfigured, got %v", err)
	}
	if _, _, err := c.Put(context.Background(), map[string]any{}, 0, ""); !errors.Is(err, ErrNotConfigured) {
		t.Fatalf("expected ErrNotConfigured on put, got %v", err)
	}

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusServiceUnavailable)
		_ = json.NewEncoder(w).Encode(map[string]any{"error": "state unreadable"})
	}))
	t.Cleanup(srv.Close)
	c.HC = srv.Client()
	c.Token = "ogt_x"
	if _, err := c.Fetch(context.Background()); err == nil {
		t.Fatal("expected fetch error on 503")
	}
	if _, _, err := c.Put(context.Background(), map[string]any{}, 1, ""); err == nil {
		t.Fatal("expected put error on 503")
	}
}
