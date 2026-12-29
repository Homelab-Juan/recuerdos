package opengym

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func signWebhook(secret string, body string) string {
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write([]byte("1766784000." + body))
	return "t=1766784000,v1=" + hex.EncodeToString(mac.Sum(nil))
}

func deliverWebhook(t *testing.T, mux *http.ServeMux, secret string, body string) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest(http.MethodPost, "/api/v1/integrations/opengym/webhook", strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	if secret != "" {
		req.Header.Set("X-OpenGym-Signature", signWebhook(secret, body))
	}
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	return rec
}

func TestWebhookVerifiesDedupsAndMirrors(t *testing.T) {
	db, _, owner := newWorld(t)
	rec := &WebhookReceiver{DB: db, Secret: []byte("s3cret")}
	mux := http.NewServeMux()
	(&Handler{Webhook: rec}).Register(mux)

	// Unconfigured is a different receiver: honest 503, no secret.
	bare := http.NewServeMux()
	(&Handler{Webhook: &WebhookReceiver{DB: db}}).Register(bare)
	body := `{"version":1,"id":"evt_1","type":"workout.finished","createdAt":"2026-12-28T18:00:00.000Z","data":{"workout":{"id":"w_1","name":"Push","date":"2026-12-28"}}}`
	if rec := deliverWebhook(t, bare, "", body); rec.Code != http.StatusServiceUnavailable {
		t.Fatalf("expected 503 unconfigured, got %d", rec.Code)
	}

	// Bad signature: 401, nothing stored.
	if rec := deliverWebhook(t, mux, "wrong", body); rec.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 bad signature, got %d", rec.Code)
	}
	var rows int
	_ = db.QueryRow(`SELECT COUNT(*) FROM opengym_webhook_events`).Scan(&rows)
	if rows != 0 {
		t.Fatalf("bad signature stored a row: %d", rows)
	}

	// A first delivery mirrors and reports.
	rec1 := deliverWebhook(t, mux, "s3cret", body)
	if rec1.Code != http.StatusOK || !strings.Contains(rec1.Body.String(), `"duplicate":false`) {
		t.Fatalf("first delivery: %d %s", rec1.Code, rec1.Body.String())
	}
	var (
		dType, dHouse, dName, dDate, dPayload string
	)
	_ = db.QueryRow(`SELECT event_type, household_id, workout_name, local_date, payload
		FROM opengym_webhook_events WHERE delivery_id='evt_1'`).
		Scan(&dType, &dHouse, &dName, &dDate, &dPayload)
	if dType != "workout.finished" || dName != "Push" || dDate != "2026-12-28" {
		t.Fatalf("mirror lost the event: %q %q %q", dType, dName, dDate)
	}
	if dHouse != owner.HouseholdID {
		t.Fatalf("mirror not owner-scoped: %q vs %q", dHouse, owner.HouseholdID)
	}
	if dPayload != body {
		t.Fatal("mirror must keep the envelope verbatim")
	}

	// The same delivery id again: a duplicate, never a second row.
	rec2 := deliverWebhook(t, mux, "s3cret", body)
	if rec2.Code != http.StatusOK || !strings.Contains(rec2.Body.String(), `"duplicate":true`) {
		t.Fatalf("redelivery: %d %s", rec2.Code, rec2.Body.String())
	}
	_ = db.QueryRow(`SELECT COUNT(*) FROM opengym_webhook_events`).Scan(&rows)
	if rows != 1 {
		t.Fatalf("redelivery wrote a second row: %d", rows)
	}

	// A weigh-in carries its own date field.
	weigh := `{"version":1,"id":"evt_2","type":"weighin.logged","createdAt":"2026-12-28T18:00:00.000Z","data":{"weighin":{"date":"2026-12-28","weight":79.2,"unit":"kg"}}}`
	if rec := deliverWebhook(t, mux, "s3cret", weigh); rec.Code != http.StatusOK {
		t.Fatalf("weighin: %d %s", rec.Code, rec.Body.String())
	}
	_ = db.QueryRow(`SELECT local_date FROM opengym_webhook_events WHERE delivery_id='evt_2'`).Scan(&dDate)
	if dDate != "2026-12-28" {
		t.Fatalf("weighin date lost: %q", dDate)
	}

	// Unknown vocabulary: 422, nothing stored.
	unknown := `{"version":1,"id":"evt_3","type":"workout.exploded","createdAt":"2026-12-28T18:00:00.000Z","data":{}}`
	if rec := deliverWebhook(t, mux, "s3cret", unknown); rec.Code != http.StatusUnprocessableEntity {
		t.Fatalf("expected 422 unknown event, got %d", rec.Code)
	}
}

func TestVerifySignatureTamper(t *testing.T) {
	secret := []byte("s3cret")
	body := `{"a":1}`
	good := signWebhook("s3cret", body)
	if err := VerifySignature(secret, good, body); err != nil {
		t.Fatalf("good signature rejected: %v", err)
	}
	// Same signature over a different body must not verify.
	if err := VerifySignature(secret, good, `{"a":2}`); err == nil {
		t.Fatal("tampered body verified")
	}
	for _, bad := range []string{"", "t=1", "t=1,v1=zz", "v1=aa,t=1", "t=1,v1="} {
		if err := VerifySignature(secret, bad, body); err == nil {
			t.Fatalf("malformed signature accepted: %q", bad)
		}
	}
}
