package main

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
)

func TestProvisionSuccess(t *testing.T) {
	var appType, versioncode, tokenHeader string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		appType = r.Header.Get("App_type")
		versioncode = r.Header.Get("Versioncode")
		tokenHeader = r.Header.Get("Token")
		switch r.URL.Path {
		case "/app/v2/login/verifyIdentity":
			_, _ = w.Write([]byte(`{"code":0,"data":{"isExist":true,"hasPwd":true}}`))
		case "/app/v2/login/byPass":
			_, _ = w.Write([]byte(`{"code":0,"data":{"token":"TOKEN_123","appUserId":42}}`))
		default:
			t.Errorf("unexpected path %s", r.URL.Path)
		}
	}))
	defer srv.Close()
	baseURLOverride = srv.URL
	t.Cleanup(func() { baseURLOverride = "" })

	cwd := t.TempDir()
	t.Chdir(cwd)
	var out, errb bytes.Buffer
	in := strings.NewReader(`{"email":"a@example.com","password":"SECRET_PW","region":"EU"}`)
	if code := runIO(in, &out, &errb); code != 0 {
		t.Fatalf("exit = %d, stderr = %q", code, errb.String())
	}
	var res response
	if err := json.Unmarshal(out.Bytes(), &res); err != nil {
		t.Fatalf("bad output: %v (%s)", err, out.String())
	}
	if res.UserID != "42" || res.Token != "TOKEN_123" || res.Region != "EU" {
		t.Errorf("response = %+v", res)
	}
	if appType != "SOFTWARE" || versioncode != "40400" || tokenHeader != "" {
		t.Errorf("headers App_type=%q Versioncode=%q Token=%q", appType, versioncode, tokenHeader)
	}
	if strings.Contains(out.String()+errb.String(), "SECRET_PW") {
		t.Error("password leaked into output")
	}
	entries, err := os.ReadDir(cwd)
	if err != nil || len(entries) != 0 {
		t.Errorf("provision wrote files: %v (%v)", entries, err)
	}
}

func TestProvisionRejectsUnsupportedRegion(t *testing.T) {
	var calls int
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		calls++
	}))
	defer srv.Close()
	baseURLOverride = srv.URL
	t.Cleanup(func() { baseURLOverride = "" })

	var out, errb bytes.Buffer
	code := runIO(strings.NewReader(`{"email":"a@example.com","password":"pw","region":"Unknown"}`), &out, &errb)
	if code != 1 {
		t.Errorf("exit = %d, want 1", code)
	}
	if calls != 0 {
		t.Errorf("HTTP calls = %d, want 0 (no silent region fallback)", calls)
	}
}

func TestProvisionAuthFailureRedactsDetails(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/app/v2/login/verifyIdentity" {
			_, _ = w.Write([]byte(`{"code":0,"data":{"isExist":true,"hasPwd":true}}`))
			return
		}
		_, _ = w.Write([]byte(`{"code":1,"message":"UPSTREAM_SECRET_DETAIL"}`))
	}))
	defer srv.Close()
	baseURLOverride = srv.URL
	t.Cleanup(func() { baseURLOverride = "" })

	var out, errb bytes.Buffer
	code := runIO(strings.NewReader(`{"email":"a@example.com","password":"SECRET_PW","region":"Global"}`), &out, &errb)
	if code != 2 {
		t.Errorf("exit = %d, want 2", code)
	}
	if strings.Contains(errb.String(), "UPSTREAM_SECRET_DETAIL") || strings.Contains(errb.String(), "SECRET_PW") {
		t.Errorf("stderr leaked details: %q", errb.String())
	}
}
