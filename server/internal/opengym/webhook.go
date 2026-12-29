package opengym

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"strings"
	"time"
)

// E3 (ADR 0025 D3): the outbound side. openGym's integrations outbox
// POSTs every event it owes to a configured webhook URL; the envelope is
// { version, id, type, createdAt, data } and the delivery id is stable
// across retries (at-least-once), which is exactly an idempotency key.
//
// Signature (openGym docs/INTEGRATIONS.md): X-OpenGym-Signature is
// `t=<unix seconds>,v1=<hex>` where the hex is HMAC-SHA256 of
// `<t>.<raw body>` under the webhook's secret, checked against the raw
// body before parsing.
const webhookMaxBody = 1 << 20

var (
	// ErrBadSignature: the header is missing, malformed or does not verify.
	ErrBadSignature = errors.New("opengym webhook signature did not verify")
	// ErrUnknownEvent: a version-1 event type outside the known vocabulary.
	ErrUnknownEvent = errors.New("opengym webhook event type unknown")
)

// Envelope is the openGym webhook envelope (version 1).
type Envelope struct {
	Version   int             `json:"version"`
	ID        string          `json:"id"`
	Type      string          `json:"type"`
	CreatedAt string          `json:"createdAt"`
	Test      bool            `json:"test"`
	Data      json.RawMessage `json:"data"`
}

// WebhookReport is what the route answers with.
type WebhookReport struct {
	DeliveryID string `json:"deliveryId"`
	EventType  string `json:"eventType"`
	Duplicate  bool   `json:"duplicate"`
	Test       bool   `json:"test"`
}

// WebhookReceiver verifies, dedups and mirrors openGym's deliveries.
type WebhookReceiver struct {
	DB     *sql.DB
	Secret []byte
	Now    func() time.Time // nil => time.Now
}

func (w *WebhookReceiver) now() time.Time {
	if w.Now != nil {
		return w.Now()
	}
	return time.Now()
}

// Verify checks the `t=<secs>,v1=<hex>` signature against the raw body:
// HMAC-SHA256 of `<t>.<raw body>`, timing-safe compared. The timestamp is
// not a replay window here — openGym retries minutes-to-hours later, never
// days — it only proves the secret signed this exact body at some point.
func VerifySignature(secret []byte, header, rawBody string) error {
	tPart, vPart, ok := strings.Cut(strings.TrimSpace(header), ",")
	if !ok {
		return ErrBadSignature
	}
	tKey, tVal, ok := strings.Cut(tPart, "=")
	if !ok || tKey != "t" || tVal == "" {
		return ErrBadSignature
	}
	vKey, vVal, ok := strings.Cut(vPart, "=")
	if !ok || vKey != "v1" || vVal == "" {
		return ErrBadSignature
	}
	got, err := hex.DecodeString(vVal)
	if err != nil || len(got) == 0 {
		return ErrBadSignature
	}
	mac := hmac.New(sha256.New, secret)
	mac.Write([]byte(tVal + "." + rawBody))
	if !hmac.Equal(got, mac.Sum(nil)) {
		return ErrBadSignature
	}
	return nil
}

// eventTypes is the version-1 vocabulary (openGym docs/INTEGRATIONS.md).
var eventTypes = map[string]bool{
	"workout.started":  true,
	"workout.finished": true,
	"workout.pr":       true,
	"weighin.logged":   true,
}

// Handle verifies the delivery, dedups on the delivery id and mirrors it.
// A duplicate is a 200 with Duplicate=true — openGym's outbox treats any
// 2xx as settled, and the row is never written twice.
func (w *WebhookReceiver) Handle(ctx context.Context, header, rawBody string) (WebhookReport, error) {
	if len(w.Secret) == 0 {
		return WebhookReport{}, ErrNotConfigured
	}
	if err := VerifySignature(w.Secret, header, rawBody); err != nil {
		return WebhookReport{}, err
	}
	var env Envelope
	if err := json.Unmarshal([]byte(rawBody), &env); err != nil {
		return WebhookReport{}, fmt.Errorf("opengym webhook: malformed envelope: %w", err)
	}
	delivery := env.ID
	if env.Version != 1 || !eventTypes[env.Type] {
		return WebhookReport{}, ErrUnknownEvent
	}

	// The owner scope: the sole household membership when there is exactly
	// one (ADR 0025 D4), never a guess.
	householdID := ""
	var count int
	_ = w.DB.QueryRowContext(ctx, `SELECT COUNT(*) FROM household_memberships`).Scan(&count)
	if count == 1 {
		_ = w.DB.QueryRowContext(ctx, `SELECT household_id FROM household_memberships LIMIT 1`).Scan(&householdID)
	}

	var (
		workoutID   sql.NullString
		workoutName sql.NullString
		localDate   sql.NullString
	)
	if len(env.Data) > 0 {
		var data struct {
			Workout *struct {
				ID   string `json:"id"`
				Name string `json:"name"`
				Date string `json:"date"`
			} `json:"workout"`
			WeighIn *struct {
				Date string `json:"date"`
			} `json:"weighin"`
		}
		if err := json.Unmarshal(env.Data, &data); err == nil {
			if data.Workout != nil {
				workoutID = sql.NullString{String: data.Workout.ID, Valid: data.Workout.ID != ""}
				workoutName = sql.NullString{String: data.Workout.Name, Valid: data.Workout.Name != ""}
				localDate = sql.NullString{String: data.Workout.Date, Valid: data.Workout.Date != ""}
			} else if data.WeighIn != nil {
				localDate = sql.NullString{String: data.WeighIn.Date, Valid: data.WeighIn.Date != ""}
			}
		}
	}

	res, err := w.DB.ExecContext(ctx, `
		INSERT INTO opengym_webhook_events (delivery_id, household_id, event_type, test_event,
			workout_id, workout_name, local_date, payload, received_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
		ON CONFLICT (delivery_id) DO NOTHING`,
		delivery, householdID, env.Type, b2i(env.Test), workoutID, workoutName, localDate,
		rawBody, w.now().UTC().Format(time.RFC3339Nano))
	if err != nil {
		return WebhookReport{}, err
	}
	affected, _ := res.RowsAffected()
	return WebhookReport{
		DeliveryID: delivery,
		EventType:  env.Type,
		Duplicate:  affected == 0,
		Test:       env.Test,
	}, nil
}

func b2i(b bool) int {
	if b {
		return 1
	}
	return 0
}

// readWebhookBody bounds the raw body (signatures verify over raw bytes).
func readWebhookBody(r io.Reader) (string, error) {
	raw, err := io.ReadAll(io.LimitReader(r, webhookMaxBody))
	if err != nil {
		return "", err
	}
	return string(raw), nil
}
