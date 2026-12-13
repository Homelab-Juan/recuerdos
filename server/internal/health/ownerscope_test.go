package health

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"testing"
)

// M10.8 Slice A: stable opaque owner scope. Synthetic principals and
// slots only.

// pairDeviceWithScope is pairDevice plus the M10.8 ownerScope field.
func (w *integWorld) pairDeviceWithScope(t *testing.T, cookie, csrf, slot string) (string, string) {
	t.Helper()
	code, _, body := w.do(t, "POST", "/api/v1/health/pairing-tokens", "{}", cookie, csrf, nil)
	if code != http.StatusCreated {
		t.Fatalf("create pairing token: %d %s", code, body)
	}
	var created map[string]any
	if err := json.Unmarshal([]byte(body), &created); err != nil {
		t.Fatal(err)
	}
	token, _ := created["pairingToken"].(string)
	exchangeBody := `{"pairingToken":"` + token + `","deviceSlot":"` + slot + `"}`
	code, _, body = w.do(t, "POST", "/api/v1/health/pairing-tokens/exchange", exchangeBody, "", "", nil)
	if code != http.StatusCreated {
		t.Fatalf("exchange: %d %s", code, body)
	}
	var ex map[string]any
	if err := json.Unmarshal([]byte(body), &ex); err != nil {
		t.Fatal(err)
	}
	cred, _ := ex["credential"].(string)
	scope, _ := ex["ownerScope"].(string)
	if cred == "" || scope == "" {
		t.Fatalf("exchange missing credential/ownerScope: %s", body)
	}
	return cred, scope
}

func pairOwner(t *testing.T, svc *DeviceService, p Principal, slot, ip string) ExchangeResult {
	t.Helper()
	created, err := svc.CreatePairingToken(context.Background(), p)
	if err != nil {
		t.Fatalf("create pairing token: %v", err)
	}
	ex, err := svc.ExchangePairingToken(context.Background(), created.Token, slot, ip)
	if err != nil {
		t.Fatalf("exchange: %v", err)
	}
	if !validOwnerScopeFormat(ex.OwnerScope) {
		t.Fatalf("owner scope format invalid: %q", ex.OwnerScope)
	}
	if !validSecretFormat(ex.Credential, DeviceCredentialPrefix) {
		t.Fatalf("credential format invalid")
	}
	if ex.OwnerScope == ex.Credential || strings.Contains(ex.OwnerScope, ex.Credential) {
		t.Fatal("owner scope must be independent of the credential")
	}
	return ex
}

func TestOwnerScopeStableAcrossRotationAndRevoke(t *testing.T) {
	w, svc, _ := newDeviceWorld(t)
	ctx := context.Background()

	first := pairOwner(t, svc, aliceP, gv1Slot, "203.0.113.1")
	// Credential rotation (replacement pairing) keeps the scope.
	second := pairOwner(t, svc, aliceP, gv1Slot, "203.0.113.1")
	if second.OwnerScope != first.OwnerScope {
		t.Fatalf("scope changed across rotation: %q vs %q", first.OwnerScope, second.OwnerScope)
	}
	if second.Credential == first.Credential {
		t.Fatal("rotation must mint a fresh credential")
	}
	// Exactly one scope row persists for the owner.
	if n := w.count(t, "health_owner_scopes"); n != 1 {
		t.Fatalf("owner scope rows = %d, want 1", n)
	}
	// Revoke + re-pair still keeps the same scope.
	if err := svc.RevokeDevice(ctx, aliceP); err != nil {
		t.Fatal(err)
	}
	third := pairOwner(t, svc, aliceP, gv1Slot, "203.0.113.2")
	if third.OwnerScope != first.OwnerScope {
		t.Fatal("scope changed across revoke/re-pair")
	}
}

func TestOwnerScopeDistinctPerOwnerAndHousehold(t *testing.T) {
	w, svc, _ := newDeviceWorld(t)
	alice := pairOwner(t, svc, aliceP, gv1Slot, "203.0.113.3")
	bob := pairOwner(t, svc, bobP, "11111111-2222-4333-8444-555555555555", "203.0.113.3")
	if bob.OwnerScope == alice.OwnerScope {
		t.Fatal("different owners in one household share a scope")
	}
	// Same user id shape in a different household is a different scope.
	carol := Principal{UserID: "user-carol", HouseholdID: "hh-2"}
	seedPrincipal(t, w.db, carol.UserID, carol.HouseholdID)
	carolEx := pairOwner(t, svc, carol, "22222222-3333-4444-8555-666666666666", "203.0.113.4")
	if carolEx.OwnerScope == alice.OwnerScope || carolEx.OwnerScope == bob.OwnerScope {
		t.Fatal("different household shares a scope")
	}
	if n := w.count(t, "health_owner_scopes"); n != 3 {
		t.Fatalf("owner scope rows = %d, want 3", n)
	}
}

func TestOwnerScopeFailuresRevealNothingAndMintNothing(t *testing.T) {
	w, svc, _ := newDeviceWorld(t)
	ctx := context.Background()

	// Bad token: generic failure, empty scope, and no scope row minted.
	ex, err := svc.ExchangePairingToken(ctx, "hpair_invalidtokeninvalidtokeninvalid12", gv1Slot, "203.0.113.9")
	if !errors.Is(err, ErrInvalidPairing) {
		t.Fatalf("bad token err=%v", err)
	}
	if ex.OwnerScope != "" || ex.Credential != "" {
		t.Fatalf("failure revealed material: %+v", ex)
	}
	if n := w.count(t, "health_owner_scopes"); n != 0 {
		t.Fatalf("failed exchange minted a scope row (n=%d)", n)
	}

	// A scope is never a credential: presenting it as Bearer fails.
	paired := pairOwner(t, svc, aliceP, gv1Slot, "203.0.113.10")
	req := bearerReq(paired.OwnerScope)
	if _, err := svc.ResolveCredential(ctx, req); err == nil {
		t.Fatal("owner scope accepted as a device credential")
	}
	// And a credential is never a scope.
	if validOwnerScopeFormat(paired.Credential) {
		t.Fatal("device credential passes owner-scope format")
	}
}

func TestOwnerScopeNeverInAuditOrOtherTables(t *testing.T) {
	w, svc, _ := newDeviceWorld(t)
	ex := pairOwner(t, svc, aliceP, gv1Slot, "203.0.113.11")
	// dumpContains scans pairing tokens, credentials, bindings and
	// audit_events — the scope may exist ONLY in health_owner_scopes.
	if dumpContains(t, w.db, ex.OwnerScope) {
		t.Fatal("owner scope present outside health_owner_scopes (audit/other tables)")
	}
	// Positive control: the scope row itself holds it.
	var stored string
	if err := w.db.QueryRowContext(context.Background(),
		`SELECT owner_scope FROM health_owner_scopes WHERE owner_user_id=? AND household_id=?`,
		aliceP.UserID, aliceP.HouseholdID).Scan(&stored); err != nil {
		t.Fatal(err)
	}
	if stored != ex.OwnerScope {
		t.Fatalf("stored scope %q != returned %q", stored, ex.OwnerScope)
	}
}

// TestIntegrationOwnerScopeQueueSemantics walks the M10.8
// cross-repository scenario at the HTTP seam: owner A's event is
// accepted, A's credential rotates (scope unchanged) and an exact
// replay under the new credential acks 200; owner B (different
// scope) operates independently and neither list leaks the other
// owner's event. The native queue half (never sending A's entries
// under B) is proven in openScale's HealthSyncTests.
func TestIntegrationOwnerScopeQueueSemantics(t *testing.T) {
	w := newIntegWorld(t)
	aCookie, aCSRF := w.login(t, itAliceLogin, itAlicePW)
	bCookie, bCSRF := w.login(t, itBobLogin, itBobPW)

	credA1, scopeA := w.pairDeviceWithScope(t, aCookie, aCSRF, gv1Slot)
	if code, _ := w.ingest(t, credA1, mustJSON(t, gv1Map())); code != http.StatusCreated {
		t.Fatalf("A first ingest = %d", code)
	}
	// Rotation: new credential, same scope; old credential dead.
	credA2, scopeA2 := w.pairDeviceWithScope(t, aCookie, aCSRF, gv1Slot)
	if scopeA2 != scopeA {
		t.Fatal("scope changed across credential rotation")
	}
	if code, _ := w.ingest(t, credA1, mustJSON(t, gv1Map())); code != http.StatusUnauthorized {
		t.Fatalf("rotated-out credential ingest = %d, want 401", code)
	}
	// Exact replay under the new credential is safe (200 replay).
	if code, body := w.ingest(t, credA2, mustJSON(t, gv1Map())); code != http.StatusOK || !strings.Contains(body, `"replayed":true`) {
		t.Fatalf("replay after rotation = %d %s", code, body)
	}
	// Owner B: different scope, independent event space.
	credB, scopeB := w.pairDeviceWithScope(t, bCookie, bCSRF, "11111111-2222-4333-8444-555555555555")
	if scopeB == scopeA {
		t.Fatal("owner B scope equals owner A scope")
	}
	bobMap := gv1Map()
	bobMap["eventId"] = "00000000-0000-4000-8000-0000000000b9"
	bobMap["deviceSlot"] = "11111111-2222-4333-8444-555555555555"
	if code, _ := w.ingest(t, credB, mustJSON(t, bobMap)); code != http.StatusCreated {
		t.Fatalf("B ingest = %d", code)
	}
	// A's event can never replay into B's space (generic conflict),
	// and owner lists stay disjoint.
	if code, _ := w.ingest(t, credB, mustJSON(t, gv1Map())); code != http.StatusConflict {
		t.Fatalf("cross-owner replay = %d, want 409", code)
	}
	_, _, listA := w.do(t, "GET", "/api/v1/health/measurement-events", "", aCookie, "", nil)
	_, _, listB := w.do(t, "GET", "/api/v1/health/measurement-events", "", bCookie, "", nil)
	if !strings.Contains(listA, "00000000-0000-4000-8000-0000000000a1") || strings.Contains(listA, "000000000000b9") {
		t.Fatalf("A list wrong: %s", listA)
	}
	if !strings.Contains(listB, "00000000-0000-4000-8000-0000000000b9") || strings.Contains(listB, "000000000000a1") {
		t.Fatalf("B list wrong: %s", listB)
	}
}

func TestOwnerScopeHTTPOnlyOnExchange(t *testing.T) {
	w := newIntegWorld(t)
	aCookie, aCSRF := w.login(t, itAliceLogin, itAlicePW)

	cred, scope := w.pairDeviceWithScope(t, aCookie, aCSRF, gv1Slot)
	if !validOwnerScopeFormat(scope) {
		t.Fatalf("exchange ownerScope missing/malformed: %q", scope)
	}
	// Ordinary device status never carries the scope.
	code, _, body := w.do(t, "GET", "/api/v1/health/device", "", aCookie, "", nil)
	if code != 200 || strings.Contains(body, scope) || strings.Contains(body, "ownerScope") {
		t.Fatalf("device status leaks scope: %d %s", code, body)
	}
	// Measurement writes/reads never carry it.
	if code, _ := w.ingest(t, cred, mustJSON(t, gv1Map())); code != http.StatusCreated {
		t.Fatalf("ingest = %d", code)
	}
	for _, path := range []string{
		"/api/v1/health/measurement-events",
		"/api/v1/health/measurement-events/00000000-0000-4000-8000-0000000000a1",
		"/api/v1/health/measurements?kind=weight",
	} {
		code, _, body := w.do(t, "GET", path, "", aCookie, "", nil)
		if code != 200 || strings.Contains(body, scope) || strings.Contains(body, "ownerScope") {
			t.Fatalf("%s leaks scope: %d %s", path, code, body)
		}
	}
	// Failed exchange over HTTP: generic 401, no scope field at all.
	code, _, body = w.do(t, "POST", "/api/v1/health/pairing-tokens/exchange",
		`{"pairingToken":"hpair_invalidtokeninvalidtokeninvalid12","deviceSlot":"`+gv1Slot+`"}`, "", "", nil)
	if code != http.StatusUnauthorized || strings.Contains(body, "ownerScope") || strings.Contains(body, scope) {
		t.Fatalf("failed exchange leaks scope: %d %s", code, body)
	}
	// Re-pairing the same owner over HTTP returns the same scope.
	_, scope2 := w.pairDeviceWithScope(t, aCookie, aCSRF, gv1Slot)
	if scope2 != scope {
		t.Fatal("HTTP re-pair returned a different scope")
	}
}
