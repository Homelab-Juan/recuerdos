package health

import (
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// Mock device-credential resolver: maps bearer tokens to resolved
// owner principals. token-alice-rotated simulates a rotated
// credential for the SAME owner (resolution lands on the same
// Principal, so idempotency scope is unchanged).
func testAuthenticator(r *http.Request) (Principal, error) {
	switch r.Header.Get("Authorization") {
	case "Bearer token-alice", "Bearer token-alice-rotated":
		return aliceP, nil
	case "Bearer token-bob":
		return bobP, nil
	default:
		return Principal{}, errors.New("unknown credential")
	}
}

func newTestServer(t *testing.T) (*httptest.Server, *fakeRepo) {
	t.Helper()
	svc, repo := newService()
	mux := http.NewServeMux()
	(&Handler{Service: svc, Authenticate: testAuthenticator}).Register(mux)
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)
	return srv, repo
}

func post(t *testing.T, srv *httptest.Server, token, idemKey string, body []byte) (int, http.Header, string) {
	t.Helper()
	req, err := http.NewRequest(http.MethodPost, srv.URL+"/api/v1/health/measurement-events", strings.NewReader(string(body)))
	if err != nil {
		t.Fatal(err)
	}
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	if idemKey != "" {
		req.Header.Set("Idempotency-Key", idemKey)
	}
	req.Header.Set("Content-Type", "application/json")
	resp, err := srv.Client().Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	b, _ := io.ReadAll(resp.Body)
	return resp.StatusCode, resp.Header, string(b)
}

func TestHTTPHappyPathAndReplay(t *testing.T) {
	srv, _ := newTestServer(t)
	body := mustJSON(t, gv1Map())
	code, _, text := post(t, srv, "token-alice", "", body)
	// Exact ack shape (frozen): no revision/status/values/timestamps,
	// and no extra fields.
	if code != http.StatusCreated || text != "{\"eventId\":\"00000000-0000-4000-8000-0000000000a1\",\"replayed\":false}\n" {
		t.Fatalf("first = %d %q", code, text)
	}
	code, hdr, text := post(t, srv, "token-alice", "", body)
	if code != http.StatusOK || hdr.Get("Idempotent-Replay") != "true" || !strings.Contains(text, `"replayed":true`) {
		t.Fatalf("replay = %d hdr=%v %s", code, hdr, text)
	}
	// Credential rotation to the same owner: same resolved principal.
	code, _, text = post(t, srv, "token-alice-rotated", "", body)
	if code != http.StatusOK || !strings.Contains(text, `"replayed":true`) {
		t.Fatalf("rotated replay = %d %s", code, text)
	}
}

func TestHTTPCredentialRotationDoesNotChangePrincipal(t *testing.T) {
	srv, _ := newTestServer(t)
	m := gv1Map()
	valueOf(m, "weight")["value"] = "72.0"
	code, _, _ := post(t, srv, "token-alice", "", mustJSON(t, m))
	if code != http.StatusCreated {
		t.Fatalf("seed code = %d", code)
	}
	// Same event, different spelling, presented after rotation:
	// still the same owner scope => reuse conflict, not a new event.
	valueOf(m, "weight")["value"] = "72.00"
	code, _, text := post(t, srv, "token-alice-rotated", "", mustJSON(t, m))
	if code != http.StatusConflict || !strings.Contains(text, "idempotency_key_reuse") {
		t.Fatalf("rotated reuse = %d %s", code, text)
	}
}

func TestHTTPGeneric401IsByteIdentical(t *testing.T) {
	srv, _ := newTestServer(t)
	body := mustJSON(t, gv1Map())
	var bodies []string
	for _, token := range []string{"", "nope", "revoked-token"} {
		code, _, text := post(t, srv, token, "", body)
		if code != http.StatusUnauthorized {
			t.Fatalf("token %q code = %d %s", token, code, text)
		}
		bodies = append(bodies, text)
	}
	if bodies[0] != bodies[1] || bodies[1] != bodies[2] {
		t.Fatalf("401 bodies differ (oracle): %q %q %q", bodies[0], bodies[1], bodies[2])
	}
	if !strings.Contains(bodies[0], `"code":"unauthenticated"`) {
		t.Fatalf("401 body = %s", bodies[0])
	}
	// Authentication precedes decode: garbage body + no credential => 401.
	code, _, _ := post(t, srv, "", "", []byte("{"))
	if code != http.StatusUnauthorized {
		t.Fatalf("unauthenticated garbage = %d, want 401 before 400", code)
	}
	// Fail-closed: handler without a resolver never accepts.
	svc, _ := newService()
	mux := http.NewServeMux()
	(&Handler{Service: svc}).Register(mux)
	srv2 := httptest.NewServer(mux)
	defer srv2.Close()
	code, _, _ = post(t, srv2, "token-alice", "", body)
	if code != http.StatusUnauthorized {
		t.Fatalf("nil-authenticator code = %d, want 401 fail-closed", code)
	}
}

func TestHTTPTwoPrincipalDifferentialInvariance(t *testing.T) {
	srv, _ := newTestServer(t)
	body := mustJSON(t, gv1Map())
	if code, _, text := post(t, srv, "token-alice", "", body); code != http.StatusCreated {
		t.Fatalf("seed = %d %s", code, text)
	}
	// Bob replays alice's exact payload: generic id_conflict.
	codeSame, _, same := post(t, srv, "token-bob", "", body)
	// Bob submits a different payload under alice's eventId (with
	// bob's enrolled slot so attribution would pass): the response
	// must be byte-identical — no existence/fingerprint oracle.
	m := gv1Map()
	valueOf(m, "weight")["value"] = "55.5"
	m["deviceSlot"] = "11111111-2222-4333-8444-555555555555"
	codeDiff, _, diff := post(t, srv, "token-bob", "", mustJSON(t, m))
	if codeSame != http.StatusConflict || codeDiff != http.StatusConflict {
		t.Fatalf("codes = %d/%d, want 409/409", codeSame, codeDiff)
	}
	if same != diff {
		t.Fatalf("cross-principal bodies differ:\n%q\n%q", same, diff)
	}
	if !strings.Contains(same, `"code":"id_conflict"`) {
		t.Fatalf("body = %s", same)
	}
	// Identical invalid payloads produce byte-identical generic
	// validation bodies for both principals.
	bad := gv1Map()
	bad["profileSnapshot"].(map[string]any)["ageYears"] = 12
	valueOf(bad, "water_percent")["value"] = "0"
	bad["eventId"] = "00000000-0000-4000-8000-0000000000c3"
	bad["deviceSlot"] = "11111111-2222-4333-8444-555555555555"
	_, _, badBob := post(t, srv, "token-bob", "", mustJSON(t, bad))
	bad["deviceSlot"] = gv1Slot
	_, _, badAlice := post(t, srv, "token-alice", "", mustJSON(t, bad))
	if badBob != badAlice {
		t.Fatalf("validation bodies differ across principals:\n%q\n%q", badAlice, badBob)
	}
	// Error bodies never carry payload values or identities.
	for _, leak := range []string{"82.340", "user-alice", "user-bob", "hh-1", gv1Slot} {
		if strings.Contains(badAlice, leak) || strings.Contains(same, leak) {
			t.Fatalf("error body leaks %q: %q", leak, badAlice)
		}
	}
}

func TestHTTPDecodeAndHeaderTaxonomy(t *testing.T) {
	srv, _ := newTestServer(t)
	// Malformed JSON => 400 invalid_body.
	code, _, text := post(t, srv, "token-alice", "", []byte("{"))
	if code != http.StatusBadRequest || !strings.Contains(text, "invalid_body") {
		t.Fatalf("malformed = %d %s", code, text)
	}
	// Forbidden owner field => 400 (never trusted as authority).
	m := gv1Map()
	m["userId"] = "user-bob"
	code, _, _ = post(t, srv, "token-alice", "", mustJSON(t, m))
	if code != http.StatusBadRequest {
		t.Fatalf("userId payload = %d, want 400", code)
	}
	// Differing Idempotency-Key header => 400; matching => accepted.
	m = gv1Map()
	code, _, _ = post(t, srv, "token-alice", "00000000-0000-4000-8000-0000000000ff", mustJSON(t, m))
	if code != http.StatusBadRequest {
		t.Fatalf("mismatched key = %d, want 400", code)
	}
	code, _, _ = post(t, srv, "token-alice", "00000000-0000-4000-8000-0000000000a1", mustJSON(t, m))
	if code != http.StatusCreated {
		t.Fatalf("matching key = %d, want 201", code)
	}
	// Oversized body => 413.
	big := strings.Repeat("x", MaxBodyBytes+1024)
	code, _, text = post(t, srv, "token-alice", "", []byte(big))
	if code != http.StatusRequestEntityTooLarge || !strings.Contains(text, "payload_too_large") {
		t.Fatalf("oversized = %d %s", code, text)
	}
	// Contract version taxonomy (GV-6i).
	m = gv1Map()
	m["eventId"] = "00000000-0000-4000-8000-0000000000d4"
	m["contractVersion"] = "9.9"
	code, _, text = post(t, srv, "token-alice", "", mustJSON(t, m))
	if code != http.StatusUnprocessableEntity || !strings.Contains(text, "unsupported_contract_version") {
		t.Fatalf("unknown major = %d %s", code, text)
	}
	delete(m, "contractVersion")
	code, _, _ = post(t, srv, "token-alice", "", mustJSON(t, m))
	if code != http.StatusBadRequest {
		t.Fatalf("missing contractVersion = %d, want 400", code)
	}
}

func TestHTTPContentTypeMustBeJSONWhenPresent(t *testing.T) {
	srv, _ := newTestServer(t)
	req, _ := http.NewRequest(http.MethodPost, srv.URL+"/api/v1/health/measurement-events", strings.NewReader(string(mustJSON(t, gv1Map()))))
	req.Header.Set("Authorization", "Bearer token-alice")
	req.Header.Set("Content-Type", "text/plain")
	resp, err := srv.Client().Do(req)
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusBadRequest {
		t.Fatalf("text/plain = %d, want 400 malformed", resp.StatusCode)
	}
}

func TestHTTPMethodNotAllowedAndNoProductionMount(t *testing.T) {
	srv, repo := newTestServer(t)
	req, _ := http.NewRequest(http.MethodGet, srv.URL+"/api/v1/health/measurement-events", nil)
	req.Header.Set("Authorization", "Bearer token-alice")
	resp, err := srv.Client().Do(req)
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusMethodNotAllowed {
		t.Fatalf("GET = %d, want 405 (single POST scope)", resp.StatusCode)
	}
	if repo.eventCount() != 0 {
		t.Fatalf("GET stored an event")
	}
}
