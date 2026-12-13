package health

import (
	"context"
	"database/sql"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"
)

func newDeviceWorld(t *testing.T) (*sqlWorld, *DeviceService, *time.Time) {
	t.Helper()
	w := newSQLWorld(t)
	now := testNow
	svc := NewDeviceService(w.db)
	svc.Now = func() time.Time { return now }
	return w, svc, &now
}

func bearerReq(credential string) *http.Request {
	r := httptest.NewRequest(http.MethodPost, "/api/v1/health/measurement-events", nil)
	if credential != "" {
		r.Header.Set("Authorization", "Bearer "+credential)
	}
	return r
}

func TestPairingCreateFormatAndDigestOnly(t *testing.T) {
	w, svc, _ := newDeviceWorld(t)
	created, err := svc.CreatePairingToken(context.Background(), aliceP)
	if err != nil {
		t.Fatalf("create: %v", err)
	}
	if !validSecretFormat(created.Token, PairingTokenPrefix) {
		t.Fatalf("token format invalid: %q", created.Token)
	}
	if d := created.ExpiresAt.Sub(testNow); d != PairingTokenTTL {
		t.Fatalf("ttl = %v, want %v", d, PairingTokenTTL)
	}
	// Digest stored equals domain-separated digest; plaintext nowhere.
	var digest []byte
	var state string
	if err := w.db.QueryRowContext(context.Background(),
		`SELECT token_digest, state FROM health_pairing_tokens WHERE id=?`, created.ID).Scan(&digest, &state); err != nil {
		t.Fatal(err)
	}
	if string(digest) == created.Token || len(digest) != 32 {
		t.Fatalf("stored digest wrong len/value")
	}
	want := pairingDigest(created.Token)
	if len(want) != len(digest) {
		t.Fatal("digest len mismatch")
	}
	for i := range want {
		if want[i] != digest[i] {
			t.Fatal("stored digest != domain-separated digest of token")
		}
	}
	if dumpContains(t, w.db, created.Token) {
		t.Fatal("plaintext pairing token present in DB")
	}
	if state != "active" {
		t.Fatalf("state=%q", state)
	}
}

func dumpContains(t *testing.T, db *sql.DB, needle string) bool {
	t.Helper()
	tables := []string{"health_pairing_tokens", "health_device_credentials", "health_bindings", "audit_events"}
	for _, tbl := range tables {
		rows, err := db.QueryContext(context.Background(), "SELECT * FROM "+tbl)
		if err != nil {
			t.Fatal(err)
		}
		cols, _ := rows.Columns()
		for rows.Next() {
			vals := make([]any, len(cols))
			ptrs := make([]any, len(cols))
			for i := range vals {
				ptrs[i] = &vals[i]
			}
			if err := rows.Scan(ptrs...); err != nil {
				t.Fatal(err)
			}
			for _, v := range vals {
				switch x := v.(type) {
				case string:
					if strings.Contains(x, needle) {
						rows.Close()
						return true
					}
				case []byte:
					if strings.Contains(string(x), needle) {
						rows.Close()
						return true
					}
				}
			}
		}
		rows.Close()
	}
	return false
}

func TestPairingExchangeHappyPathAndIngest(t *testing.T) {
	w, svc, _ := newDeviceWorld(t)
	created, err := svc.CreatePairingToken(context.Background(), aliceP)
	if err != nil {
		t.Fatal(err)
	}
	ex, err := svc.ExchangePairingToken(context.Background(), created.Token, gv1Slot, "203.0.113.9")
	if err != nil {
		t.Fatalf("exchange: %v", err)
	}
	if !validSecretFormat(ex.Credential, DeviceCredentialPrefix) {
		t.Fatalf("credential format invalid")
	}
	if dumpContains(t, w.db, ex.Credential) || dumpContains(t, w.db, created.Token) {
		t.Fatal("plaintext secret present in DB")
	}
	// Token consumed.
	var state string
	if err := w.db.QueryRowContext(context.Background(),
		`SELECT state FROM health_pairing_tokens WHERE id=?`, created.ID).Scan(&state); err != nil || state != "consumed" {
		t.Fatalf("token state=%q err=%v", state, err)
	}
	// Credential resolves to alice; end-to-end ingest with GV-1 slot works.
	p, err := svc.ResolveCredential(context.Background(), bearerReq(ex.Credential))
	if err != nil || p != aliceP {
		t.Fatalf("resolve = %+v err=%v", p, err)
	}
	res, err := w.svc.Ingest(context.Background(), p, mustDecode(t, gv1Map()))
	if err != nil || res.Replayed {
		t.Fatalf("ingest via paired credential = %+v err=%v", res, err)
	}
	// Reuse of consumed token fails generically.
	if _, err := svc.ExchangePairingToken(context.Background(), created.Token, gv1Slot, "203.0.113.9"); !errors.Is(err, ErrInvalidPairing) {
		t.Fatalf("reuse err=%v", err)
	}
}

func TestPairingExpiredRevokedAndReplacementSemantics(t *testing.T) {
	w, svc, now := newDeviceWorld(t)
	ctx := context.Background()
	// Token A paired.
	a, err := svc.CreatePairingToken(ctx, aliceP)
	if err != nil {
		t.Fatal(err)
	}
	exA, err := svc.ExchangePairingToken(ctx, a.Token, gv1Slot, "198.51.100.1")
	if err != nil {
		t.Fatal(err)
	}
	// Issuing token B alone does NOT revoke credential A.
	b, err := svc.CreatePairingToken(ctx, aliceP)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := svc.ResolveCredential(ctx, bearerReq(exA.Credential)); err != nil {
		t.Fatalf("issuing token revoked existing credential: %v", err)
	}
	// Token B exchange atomically replaces: old credential dead, new live.
	exB, err := svc.ExchangePairingToken(ctx, b.Token, gv1Slot, "198.51.100.1")
	if err != nil {
		t.Fatalf("replacement exchange: %v", err)
	}
	if _, err := svc.ResolveCredential(ctx, bearerReq(exA.Credential)); err == nil {
		t.Fatal("replaced credential still resolves")
	}
	if _, err := svc.ResolveCredential(ctx, bearerReq(exB.Credential)); err != nil {
		t.Fatalf("new credential does not resolve: %v", err)
	}
	// Old binding segment ended (unmapped), exactly one active binding.
	var active, unmapped int
	if err := w.db.QueryRowContext(ctx, `SELECT COUNT(*) FROM health_bindings WHERE owner_user_id=? AND state='active'`, aliceP.UserID).Scan(&active); err != nil {
		t.Fatal(err)
	}
	if err := w.db.QueryRowContext(ctx, `SELECT COUNT(*) FROM health_bindings WHERE owner_user_id=? AND state='unmapped'`, aliceP.UserID).Scan(&unmapped); err != nil {
		t.Fatal(err)
	}
	// Seeded binding was the replaced one; replacements add segments.
	if active != 1 || unmapped < 1 {
		t.Fatalf("active=%d unmapped=%d, want 1/>=1", active, unmapped)
	}
	// Expired token: create then advance clock past TTL.
	c, err := svc.CreatePairingToken(ctx, aliceP)
	if err != nil {
		t.Fatal(err)
	}
	*now = now.Add(PairingTokenTTL + time.Minute)
	if _, err := svc.ExchangePairingToken(ctx, c.Token, gv1Slot, "198.51.100.2"); !errors.Is(err, ErrInvalidPairing) {
		t.Fatalf("expired exchange err=%v", err)
	}
	// Revoked-by-reissue: token D invalidated by issuing E.
	*now = testNow
	d, err := svc.CreatePairingToken(ctx, aliceP)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := svc.CreatePairingToken(ctx, aliceP); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.ExchangePairingToken(ctx, d.Token, gv1Slot, "198.51.100.3"); !errors.Is(err, ErrInvalidPairing) {
		t.Fatalf("revoked token exchange err=%v", err)
	}
}

func TestPairingConcurrentExchangeExactlyOneSucceeds(t *testing.T) {
	_, svc, _ := newDeviceWorld(t)
	created, err := svc.CreatePairingToken(context.Background(), bobP)
	if err != nil {
		t.Fatal(err)
	}
	const n = 12
	var wg sync.WaitGroup
	errs := make([]error, n)
	creds := make([]string, n)
	for i := range n {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			ex, err := svc.ExchangePairingToken(context.Background(), created.Token,
				"11111111-2222-4333-8444-555555555555", "203.0.113.50")
			errs[i] = err
			creds[i] = ex.Credential
		}(i)
	}
	wg.Wait()
	ok := 0
	for i := range n {
		if errs[i] == nil {
			ok++
			if creds[i] == "" {
				t.Fatalf("winner %d empty credential", i)
			}
		} else if !errors.Is(errs[i], ErrInvalidPairing) && !errors.Is(errs[i], ErrRateLimited) {
			t.Fatalf("goroutine %d err=%v", i, errs[i])
		}
	}
	if ok != 1 {
		t.Fatalf("successful exchanges=%d, want exactly 1", ok)
	}
}

func TestPairingRateLimits(t *testing.T) {
	_, svc, _ := newDeviceWorld(t)
	ctx := context.Background()
	// Exchange failures from one IP trip the limiter.
	for i := 0; i < PairingExchangeMaxPerWindow; i++ {
		if _, err := svc.ExchangePairingToken(ctx, "hpair_invalidtokeninvalidtokeninvalid12", gv1Slot, "203.0.113.77"); !errors.Is(err, ErrInvalidPairing) {
			t.Fatalf("failure %d err=%v", i, err)
		}
	}
	if _, err := svc.ExchangePairingToken(ctx, "hpair_invalidtokeninvalidtokeninvalid12", gv1Slot, "203.0.113.77"); !errors.Is(err, ErrRateLimited) {
		t.Fatalf("over-limit err=%v, want rate limited", err)
	}
	// A different IP is unaffected.
	if _, err := svc.ExchangePairingToken(ctx, "hpair_invalidtokeninvalidtokeninvalid12", gv1Slot, "203.0.113.78"); !errors.Is(err, ErrInvalidPairing) {
		t.Fatalf("other-IP err=%v", err)
	}
	// Creation limit per owner.
	for i := 0; i < PairingCreateMaxPerWindow; i++ {
		if _, err := svc.CreatePairingToken(ctx, aliceP); err != nil {
			t.Fatalf("create %d: %v", i, err)
		}
	}
	if _, err := svc.CreatePairingToken(ctx, aliceP); !errors.Is(err, ErrRateLimited) {
		t.Fatalf("create over-limit err=%v", err)
	}
}

func TestPairingBurstCannotExceedLimiter(t *testing.T) {
	_, svc, _ := newDeviceWorld(t)
	ctx := context.Background()
	// Concurrent invalid exchanges from one IP: at most the window
	// budget may reach token validation; the rest are rate-limited
	// at the gate (record-at-gate, no check-then-record TOCTOU).
	const n = 24
	var wg sync.WaitGroup
	errs := make([]error, n)
	for i := range n {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			_, errs[i] = svc.ExchangePairingToken(ctx,
				"hpair_invalidtokeninvalidtokeninvalid12", gv1Slot, "203.0.113.200")
		}(i)
	}
	wg.Wait()
	invalid, limited := 0, 0
	for i := range n {
		switch {
		case errors.Is(errs[i], ErrInvalidPairing):
			invalid++
		case errors.Is(errs[i], ErrRateLimited):
			limited++
		default:
			t.Fatalf("goroutine %d err=%v", i, errs[i])
		}
	}
	if invalid > PairingExchangeMaxPerWindow || limited != n-invalid {
		t.Fatalf("invalid=%d limited=%d, want invalid<=%d", invalid, limited, PairingExchangeMaxPerWindow)
	}
	if invalid == 0 {
		t.Fatal("no exchange reached validation (limiter over-blocks)")
	}
	// Concurrent creates for one owner: at most the budget succeeds.
	var wg2 sync.WaitGroup
	errs2 := make([]error, n)
	for i := range n {
		wg2.Add(1)
		go func(i int) {
			defer wg2.Done()
			_, errs2[i] = svc.CreatePairingToken(ctx, aliceP)
		}(i)
	}
	wg2.Wait()
	ok, limited2 := 0, 0
	for i := range n {
		switch {
		case errs2[i] == nil:
			ok++
		case errors.Is(errs2[i], ErrRateLimited):
			limited2++
		default:
			t.Fatalf("create goroutine %d err=%v", i, errs2[i])
		}
	}
	if ok > PairingCreateMaxPerWindow || limited2 != n-ok {
		t.Fatalf("creates ok=%d limited=%d, want ok<=%d", ok, limited2, PairingCreateMaxPerWindow)
	}
}

func TestDeviceCredentialResolutionStrictnessAndRevocation(t *testing.T) {
	w, svc, _ := newDeviceWorld(t)
	ctx := context.Background()
	created, err := svc.CreatePairingToken(ctx, aliceP)
	if err != nil {
		t.Fatal(err)
	}
	ex, err := svc.ExchangePairingToken(ctx, created.Token, gv1Slot, "203.0.113.88")
	if err != nil {
		t.Fatal(err)
	}
	header := func(h string) *http.Request {
		r := httptest.NewRequest(http.MethodPost, "/", nil)
		r.Header.Set("Authorization", h)
		return r
	}
	// Strict parsing: lowercase scheme ok; everything else 401-class error.
	if _, err := svc.ResolveCredential(ctx, header("bearer "+ex.Credential)); err != nil {
		t.Fatalf("lowercase bearer rejected: %v", err)
	}
	// Tamper the last character deterministically: appending a fixed
	// "A" is a no-op (and resolves!) whenever the random credential
	// itself ends in "A" — a ~1/16 flake seen in CI. Pick a different char.
	tamperedLast := byte('A')
	if ex.Credential[len(ex.Credential)-1] == 'A' {
		tamperedLast = 'B'
	}
	tampered := ex.Credential[:len(ex.Credential)-1] + string(tamperedLast)
	bad := []string{
		"", "Bearer", "Bearer ", "Basic " + ex.Credential,
		"Bearer  " + ex.Credential, "Bearer " + ex.Credential + " ",
		"Bearer " + tampered,
		"Bearer hpair_" + strings.TrimPrefix(ex.Credential, DeviceCredentialPrefix),
		"Bearer token-alice", // browser-session-shaped / mock token
	}
	for _, h := range bad {
		if _, err := svc.ResolveCredential(ctx, header(h)); err == nil {
			t.Fatalf("bad header %q resolved", h)
		}
	}
	// Cookie-style session value grants nothing.
	r := httptest.NewRequest(http.MethodPost, "/", nil)
	r.AddCookie(&http.Cookie{Name: "__Host-recuerdos_session", Value: ex.Credential})
	if _, err := svc.ResolveCredential(ctx, r); err == nil {
		t.Fatal("cookie credential resolved as device credential")
	}
	// Nowhere membership disable / revocation is immediate.
	if err := w.svc.Repo.(*SQLiteRepository).DB.PingContext(ctx); err != nil {
		t.Fatal(err)
	}
	// Status/revoke.
	st, err := svc.Status(ctx, aliceP)
	if err != nil || !st.Paired || !st.CredentialActive || !st.SlotEnrolled {
		t.Fatalf("status=%+v err=%v", st, err)
	}
	if err := svc.RevokeDevice(ctx, aliceP); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.ResolveCredential(ctx, bearerReq(ex.Credential)); err == nil {
		t.Fatal("revoked credential still resolves")
	}
	st, err = svc.Status(ctx, aliceP)
	if err != nil || st.Paired {
		t.Fatalf("post-revoke status=%+v err=%v", st, err)
	}
	// Re-pair, then disable membership: credential dies immediately.
	c2, err := svc.CreatePairingToken(ctx, aliceP)
	if err != nil {
		t.Fatal(err)
	}
	ex2, err := svc.ExchangePairingToken(ctx, c2.Token, gv1Slot, "203.0.113.89")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := w.db.ExecContext(ctx, `UPDATE household_memberships SET state='revoked' WHERE user_id=?`, aliceP.UserID); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.ResolveCredential(ctx, bearerReq(ex2.Credential)); err == nil {
		t.Fatal("credential resolves for revoked membership")
	}
}
