package health

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func okokTestServer(t *testing.T, loginCode int) *httptest.Server {
	t.Helper()
	mux := http.NewServeMux()
	mux.HandleFunc("/account/login", func(w http.ResponseWriter, r *http.Request) {
		if loginCode != 200 {
			w.WriteHeader(loginCode)
			return
		}
		var body map[string]any
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			t.Errorf("login body decode: %v", err)
		}
		if body["uid"] != "owner@example.com" {
			t.Errorf("uid=%v", body["uid"])
		}
		// MD5("secret") = 5ebe2294ecd0e0f08eab7690d2a6ee69.
		if body["password"] != "5ebe2294ecd0e0f08eab7690d2a6ee69" {
			t.Errorf("password hash=%v", body["password"])
		}
		w.Header().Set("Cs-Token", "tok-1")
		w.Header().Set("Cs-Token-Expirytime", "9999999999")
		_, _ = w.Write([]byte(`{"code":200,"data":{"account":{"id":1}}}`))
	})
	mux.HandleFunc("/roles", func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("cs-token") != "tok-1" {
			t.Errorf("roles missing token, got %q", r.Header.Get("cs-token"))
		}
		_, _ = w.Write([]byte(`{"code":200,"data":[{"id":7,"nickname":"Me","height":178,"sex":0,"birthday":"1992-01-01","weight_goal":75}]}`))
	})
	mux.HandleFunc("/mdata_ex", func(w http.ResponseWriter, r *http.Request) {
		q := r.URL.Query()
		if q.Get("role_id") != "7" || q.Get("start") != "1000" || q.Get("end") != "2000" {
			t.Errorf("mdata params=%v", q)
		}
		_, _ = w.Write([]byte(`{"code":200,"data":{"mdata":[{"id":4242,"role_id":7,"weight":82.34,"weight_time":"2026-01-15 07:30:00","axunge":21.5,"bone":2.9,"muscle":34.1,"water":48.2,"metabolism":1712,"body_age":31,"viscera":7,"score":85,"bmi":25.1,"height":178,"sex":0,"age":34}]}}`))
	})
	return httptest.NewServer(mux)
}

func TestHTTPOkokClientLoginRolesFetch(t *testing.T) {
	srv := okokTestServer(t, 200)
	defer srv.Close()
	c := &HTTPOkokClient{BaseURL: srv.URL}
	roles, err := c.Login(context.Background(), "owner@example.com", "secret")
	if err != nil {
		t.Fatalf("login: %v", err)
	}
	if len(roles) != 1 || roles[0].ID != 7 || roles[0].Nickname != "Me" || !roles[0].SexMale {
		t.Fatalf("roles=%+v", roles)
	}
	rows, err := c.FetchMeasurements(context.Background(), 7, 1000, 2000)
	if err != nil {
		t.Fatalf("fetch: %v", err)
	}
	if len(rows) != 1 || rows[0].ID != 4242 || rows[0].WeightKg != 82.34 || rows[0].FatPct != 21.5 {
		t.Fatalf("rows=%+v", rows)
	}
}

func TestHTTPOkokClientAuthFailureIsGeneric(t *testing.T) {
	srv := okokTestServer(t, 401)
	defer srv.Close()
	c := &HTTPOkokClient{BaseURL: srv.URL}
	_, err := c.Login(context.Background(), "owner@example.com", "wrong")
	if !errors.Is(err, ErrOkokAuth) {
		t.Fatalf("err=%v want ErrOkokAuth", err)
	}
	if strings.Contains(err.Error(), "wrong") || strings.Contains(err.Error(), "401") && strings.Contains(err.Error(), "owner") {
		t.Fatalf("error leaks input: %v", err)
	}
}
