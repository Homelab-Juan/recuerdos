package main

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
)

func publishServer(t *testing.T, createBody, reserveBody string) (*httptest.Server, *int) {
	t.Helper()
	var logins int
	idsRe := regexp.MustCompile(`ids=(\d+)`)
	uniRe := regexp.MustCompile(`actionLibraryGroup/(\d+)\?isDisplay=1`)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		p, q := r.URL.Path, r.URL.RawQuery
		switch {
		case strings.HasPrefix(p, "/app/v2/login/"):
			logins++
		case p == "/app/actionLibraryGroup/list":
			matches := idsRe.FindAllStringSubmatch(q, -1)
			rows := make([]string, 0, len(matches))
			for _, m := range matches {
				rows = append(rows, `{"id":`+m[1]+`,"mainMuscleGroupName":"Chest","actionLibraryList":[{"id":"`+m[1]+`0"}]}`)
			}
			_, _ = w.Write([]byte(`{"code":0,"data":[` + strings.Join(rows, ",") + `]}`))
		case uniRe.MatchString(p + "?" + q):
			_, _ = w.Write([]byte(`{"code":0,"data":{"isLeftRight":0}}`))
		case p == "/app/v2/customTrainingTemplate":
			_, _ = w.Write([]byte(createBody))
		case p == "/app/templateReservation":
			_, _ = w.Write([]byte(reserveBody))
		default:
			_, _ = w.Write([]byte(`{"code":0,"data":[]}`))
		}
	}))
	return srv, &logins
}

func writeToken(t *testing.T) (string, func(string) string) {
	t.Helper()
	dir := t.TempDir()
	path := filepath.Join(dir, "token.json")
	if err := os.WriteFile(path, []byte(`{"token":"T","user_id":"7"}`), 0o600); err != nil {
		t.Fatal(err)
	}
	return path, func(key string) string {
		switch key {
		case "SPEEDIANCE_TOKEN_CACHE":
			return path
		case "SPEEDIANCE_DEVICE_TYPE":
			return "1"
		default:
			return ""
		}
	}
}

const sampleRequest = `{"region":"Global","dry_run":false,"plan":{"name":"Pull Day","exercises":[{"id":434,"title":"Pulldown","sets":[{"reps":12,"weight":20,"mode":1,"rest":75}]}]}}`

func TestPublishRequiresTokenAndNeverLogsIn(t *testing.T) {
	srv, logins := publishServer(t, `{"code":0,"data":"tpl_1"}`, `{"code":0,"data":true}`)
	defer srv.Close()
	baseURLOverride = srv.URL
	t.Cleanup(func() { baseURLOverride = "" })

	var out, errb bytes.Buffer
	if code := runIO(strings.NewReader(sampleRequest), &out, &errb, func(string) string { return "" }); code != 1 {
		t.Errorf("missing token: exit = %d, want 1", code)
	}
	path, env := writeToken(t)
	_ = path
	var out2, errb2 bytes.Buffer
	if code := runIO(strings.NewReader(sampleRequest), &out2, &errb2, env); code != 0 {
		t.Fatalf("publish: exit = %d, stderr = %q", code, errb2.String())
	}
	var res publishResult
	if err := json.Unmarshal(out2.Bytes(), &res); err != nil || res.TemplateCode != "tpl_1" {
		t.Fatalf("result = %s (%v)", out2.String(), err)
	}
	if *logins != 0 {
		t.Errorf("login calls = %d, want 0", *logins)
	}
}

func TestPublishCode91FailsWithoutReLogin(t *testing.T) {
	srv, logins := publishServer(t, `{"code":91,"message":"expired"}`, `{}`)
	defer srv.Close()
	baseURLOverride = srv.URL
	t.Cleanup(func() { baseURLOverride = "" })
	_, env := writeToken(t)

	var out, errb bytes.Buffer
	code := runIO(strings.NewReader(sampleRequest), &out, &errb, env)
	if code != 2 {
		t.Errorf("exit = %d, want 2", code)
	}
	if *logins != 0 || strings.Contains(errb.String(), "expired") {
		t.Errorf("logins = %d, stderr = %q", *logins, errb.String())
	}
}

func TestPublishReservationFailureExitsThreeWithCode(t *testing.T) {
	srv, logins := publishServer(t, `{"code":0,"data":"tpl_2"}`, `{"code":9,"message":"SECRET"}`)
	defer srv.Close()
	baseURLOverride = srv.URL
	t.Cleanup(func() { baseURLOverride = "" })
	_, env := writeToken(t)

	req := strings.Replace(sampleRequest, `"dry_run":false`, `"dry_run":false,"date":"2099-01-01"`, 1)
	var out, errb bytes.Buffer
	code := runIO(strings.NewReader(req), &out, &errb, env)
	if code != 3 {
		t.Errorf("exit = %d, want 3", code)
	}
	var res publishResult
	if err := json.Unmarshal(out.Bytes(), &res); err != nil || res.TemplateCode != "tpl_2" {
		t.Fatalf("result = %s (%v)", out.String(), err)
	}
	if *logins != 0 || strings.Contains(errb.String(), "SECRET") {
		t.Errorf("logins = %d, stderr = %q", *logins, errb.String())
	}
}
