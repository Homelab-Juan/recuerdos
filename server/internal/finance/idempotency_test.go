package finance

import (
	"context"
	"errors"
	"net/http"
	"strings"
	"testing"
)

// M9 (ADR 0011 D3): transaction update/void carry durable idempotency.
// Replay is checked before revision/state rejection, so a response lost
// after commit followed by a retry with the same key replays instead of
// conflicting with the revision the original operation itself bumped.

func TestUpdateIdempotencyReplayResponseLoss(t *testing.T) {
	w := newWorld(t)
	ctx := context.Background()
	shared := mustAccount(t, w, w.alice, CreateAccountInput{Name: "Joint", Type: AccountChecking, Visibility: VisibilityShared, OpeningBalanceMinor: 10000})
	exp := mustTxn(t, w, w.alice, CreateTransactionInput{
		AccountID: shared.ID, Type: TxnExpense, AmountMinor: -1000,
		TransactionDate: "2026-06-01", Description: "coffee", IdempotencyKey: "seed-exp",
	})

	amt := int64(-2000)
	in := UpdateTransactionInput{AmountMinor: &amt, ExpectedRevision: 1, IdempotencyKey: "upd-1"}
	updated, replayed, err := w.svc.UpdateTransaction(ctx, w.alice, exp.ID, in)
	if err != nil || replayed {
		t.Fatalf("first update: replayed=%v err=%v", replayed, err)
	}
	if updated.Revision != 2 || updated.AmountMinor != -2000 {
		t.Fatalf("updated = rev %d amt %d, want rev2/-2000", updated.Revision, updated.AmountMinor)
	}

	// Response lost after commit: retry with the same key + payload.
	// expectedRevision (1) is now stale, but replay must win over the
	// revision check and must not apply twice.
	again, replayed, err := w.svc.UpdateTransaction(ctx, w.alice, exp.ID, in)
	if err != nil || !replayed {
		t.Fatalf("replay: replayed=%v err=%v", replayed, err)
	}
	if again.Revision != 2 || again.AmountMinor != -2000 {
		t.Fatalf("replay = rev %d amt %d, want rev2/-2000", again.Revision, again.AmountMinor)
	}
	ac, err := w.svc.GetAccount(ctx, w.alice, shared.ID)
	if err != nil {
		t.Fatal(err)
	}
	if ac.BalanceMinor != 8000 {
		t.Fatalf("balance = %d, want 8000 (update applied exactly once)", ac.BalanceMinor)
	}

	// A later, independent change moves the record on; replaying the
	// original key afterwards still succeeds (no re-apply) and returns
	// the current authorized projection (existing create semantics).
	amt2 := int64(-3000)
	if _, _, err := w.svc.UpdateTransaction(ctx, w.alice, exp.ID, UpdateTransactionInput{AmountMinor: &amt2, ExpectedRevision: 2, IdempotencyKey: "upd-2"}); err != nil {
		t.Fatalf("second update: %v", err)
	}
	late, replayed, err := w.svc.UpdateTransaction(ctx, w.alice, exp.ID, in)
	if err != nil || !replayed {
		t.Fatalf("late replay: replayed=%v err=%v", replayed, err)
	}
	if late.Revision != 3 || late.AmountMinor != -3000 {
		t.Fatalf("late replay = rev %d amt %d, want current rev3/-3000", late.Revision, late.AmountMinor)
	}
	ac, _ = w.svc.GetAccount(ctx, w.alice, shared.ID)
	if ac.BalanceMinor != 7000 {
		t.Fatalf("balance = %d, want 7000", ac.BalanceMinor)
	}

	// Same key + different fingerprint is a reuse conflict.
	amt3 := int64(-9999)
	if _, _, err := w.svc.UpdateTransaction(ctx, w.alice, exp.ID, UpdateTransactionInput{AmountMinor: &amt3, ExpectedRevision: 1, IdempotencyKey: "upd-1"}); !errors.Is(err, ErrIdempotencyReuse) {
		t.Fatalf("key reuse: %v, want ErrIdempotencyReuse", err)
	}
	// A genuinely stale first application (new key) still conflicts.
	if _, _, err := w.svc.UpdateTransaction(ctx, w.alice, exp.ID, UpdateTransactionInput{AmountMinor: &amt3, ExpectedRevision: 1, IdempotencyKey: "upd-3"}); err == nil {
		t.Fatal("stale first application must conflict")
	} else {
		var ce *RevisionConflictError
		if !errors.As(err, &ce) || ce.CurrentRevision != 3 {
			t.Fatalf("stale update error = %v, want currentRevision 3", err)
		}
	}
	// Missing key is refused before anything else.
	if _, _, err := w.svc.UpdateTransaction(ctx, w.alice, exp.ID, UpdateTransactionInput{AmountMinor: &amt3, ExpectedRevision: 3}); !errors.Is(err, ErrIdempotencyKeyReq) {
		t.Fatalf("missing key: %v, want ErrIdempotencyKeyReq", err)
	}

	// Replay still wins after the row was voided by another operation:
	// the state check must not reject a faithful replay.
	if _, _, err := w.svc.VoidTransaction(ctx, w.alice, exp.ID, 3, "void-after-updates"); err != nil {
		t.Fatalf("void: %v", err)
	}
	voidedReplay, replayed, err := w.svc.UpdateTransaction(ctx, w.alice, exp.ID, in)
	if err != nil || !replayed || voidedReplay.VoidedAt == nil {
		t.Fatalf("replay after void: replayed=%v err=%v voidedAt=%v", replayed, err, voidedReplay.VoidedAt)
	}
}

func TestVoidIdempotencyReplayResponseLoss(t *testing.T) {
	w := newWorld(t)
	ctx := context.Background()
	shared := mustAccount(t, w, w.alice, CreateAccountInput{Name: "Joint", Type: AccountChecking, Visibility: VisibilityShared, OpeningBalanceMinor: 10000})
	exp := mustTxn(t, w, w.alice, CreateTransactionInput{
		AccountID: shared.ID, Type: TxnExpense, AmountMinor: -1000,
		TransactionDate: "2026-06-01", Description: "coffee", IdempotencyKey: "seed-exp-v",
	})

	v, replayed, err := w.svc.VoidTransaction(ctx, w.alice, exp.ID, 1, "void-1")
	if err != nil || replayed || v.VoidedAt == nil || v.Revision != 2 {
		t.Fatalf("first void: replayed=%v err=%v voided=%v rev=%d", replayed, err, v.VoidedAt, v.Revision)
	}
	// Retry after a lost response: replay, not ErrInvalidState, and the
	// revision must not bump a second time.
	v2, replayed, err := w.svc.VoidTransaction(ctx, w.alice, exp.ID, 1, "void-1")
	if err != nil || !replayed || v2.Revision != 2 || v2.VoidedAt == nil {
		t.Fatalf("void replay: replayed=%v err=%v rev=%d voided=%v", replayed, err, v2.Revision, v2.VoidedAt)
	}
	ac, _ := w.svc.GetAccount(ctx, w.alice, shared.ID)
	if ac.BalanceMinor != 10000 {
		t.Fatalf("balance = %d, want 10000 (void applied exactly once)", ac.BalanceMinor)
	}
	// A new-key void of the already-voided row is invalid state.
	if _, _, err := w.svc.VoidTransaction(ctx, w.alice, exp.ID, 2, "void-2"); !errors.Is(err, ErrInvalidState) {
		t.Fatalf("re-void new key: %v, want ErrInvalidState", err)
	}
	// Same key + different expectedRevision is a reuse conflict.
	if _, _, err := w.svc.VoidTransaction(ctx, w.alice, exp.ID, 2, "void-1"); !errors.Is(err, ErrIdempotencyReuse) {
		t.Fatalf("void key reuse: %v, want ErrIdempotencyReuse", err)
	}
	// Missing key refused.
	if _, _, err := w.svc.VoidTransaction(ctx, w.alice, exp.ID, 2, ""); !errors.Is(err, ErrIdempotencyKeyReq) {
		t.Fatalf("void missing key: %v, want ErrIdempotencyKeyReq", err)
	}

	// Stale-revision void (first application, new key) conflicts with
	// the current revision only; the correct revision then succeeds.
	exp2 := mustTxn(t, w, w.alice, CreateTransactionInput{
		AccountID: shared.ID, Type: TxnExpense, AmountMinor: -500,
		TransactionDate: "2026-06-02", Description: "tea", IdempotencyKey: "seed-exp2",
	})
	amt := int64(-600)
	if _, _, err := w.svc.UpdateTransaction(ctx, w.alice, exp2.ID, UpdateTransactionInput{AmountMinor: &amt, ExpectedRevision: 1, IdempotencyKey: "upd-exp2"}); err != nil {
		t.Fatalf("update exp2: %v", err)
	}
	if _, _, err := w.svc.VoidTransaction(ctx, w.alice, exp2.ID, 1, "void-exp2"); err == nil {
		t.Fatal("stale void must conflict")
	} else {
		var ce *RevisionConflictError
		if !errors.As(err, &ce) || ce.CurrentRevision != 2 {
			t.Fatalf("stale void error = %v, want currentRevision 2", err)
		}
	}
	if _, _, err := w.svc.VoidTransaction(ctx, w.alice, exp2.ID, 2, "void-exp2"); err != nil {
		t.Fatalf("void at current revision after stale attempt (same key, failures do not burn keys): %v", err)
	}
}

func TestVoidTransferLegIdempotencyReplay(t *testing.T) {
	w := newWorld(t)
	ctx := context.Background()
	shared := mustAccount(t, w, w.alice, CreateAccountInput{Name: "Joint", Type: AccountChecking, Visibility: VisibilityShared, OpeningBalanceMinor: 10000})
	priv := mustAccount(t, w, w.alice, CreateAccountInput{Name: "Alice priv", Type: AccountSavings, Visibility: VisibilityPrivate, OpeningBalanceMinor: 0})
	tr, _, err := w.svc.CreateTransfer(ctx, w.alice, CreateTransferInput{
		FromAccountID: shared.ID, ToAccountID: priv.ID, AmountMinor: 5000,
		TransactionDate: "2026-06-03", IdempotencyKey: "tr-void-1",
	})
	if err != nil {
		t.Fatal(err)
	}

	v, replayed, err := w.svc.VoidTransaction(ctx, w.alice, tr.FromTransaction.ID, 1, "void-tr-1")
	if err != nil || replayed || v.VoidedAt == nil {
		t.Fatalf("void leg: replayed=%v err=%v voided=%v", replayed, err, v.VoidedAt)
	}
	// Retry replays; both legs stay voided exactly once.
	if _, replayed, err := w.svc.VoidTransaction(ctx, w.alice, tr.FromTransaction.ID, 1, "void-tr-1"); err != nil || !replayed {
		t.Fatalf("void leg replay: replayed=%v err=%v", replayed, err)
	}
	for _, tc := range []struct {
		acct string
		want int64
	}{{shared.ID, 10000}, {priv.ID, 0}} {
		ac, err := w.svc.GetAccount(ctx, w.alice, tc.acct)
		if err != nil {
			t.Fatal(err)
		}
		if ac.BalanceMinor != tc.want {
			t.Fatalf("account %s balance = %d, want %d", tc.acct, ac.BalanceMinor, tc.want)
		}
	}
	detail, err := w.svc.GetTransfer(ctx, w.alice, tr.ID)
	if err != nil {
		t.Fatal(err)
	}
	if detail.FromTransaction.VoidedAt == nil || detail.ToTransaction.VoidedAt == nil {
		t.Fatal("both legs must be voided (never half-voided)")
	}
	if detail.FromTransaction.Revision != 2 || detail.ToTransaction.Revision != 2 {
		t.Fatalf("leg revisions = %d/%d, want 2/2 (void applied once)",
			detail.FromTransaction.Revision, detail.ToTransaction.Revision)
	}
}

func TestUpdateVoidIdempotencyHTTPAndPrincipalScoping(t *testing.T) {
	w := newWorld(t)
	ctx := context.Background()
	aliceCookie, aliceCSRF := loginCookies(t, w.handler, aliceLogin, alicePW)
	bobCookie, bobCSRF := loginCookies(t, w.handler, bobLogin, bobPW)

	shared := mustAccount(t, w, w.alice, CreateAccountInput{Name: "Joint", Type: AccountChecking, Visibility: VisibilityShared, OpeningBalanceMinor: 10000})
	priv := mustAccount(t, w, w.alice, CreateAccountInput{Name: "Alice priv", Type: AccountSavings, Visibility: VisibilityPrivate})
	privTxn := mustTxn(t, w, w.alice, CreateTransactionInput{
		AccountID: priv.ID, Type: TxnExpense, AmountMinor: -700,
		TransactionDate: "2026-06-04", IdempotencyKey: "seed-priv-txn",
	})
	sharedTxn := mustTxn(t, w, w.alice, CreateTransactionInput{
		AccountID: shared.ID, Type: TxnExpense, AmountMinor: -1000,
		TransactionDate: "2026-06-04", IdempotencyKey: "seed-shared-txn",
	})

	// Missing key on PATCH/DELETE: 400 missing_idempotency_key.
	rec := httpDo(t, w.handler, "PATCH", "/api/v1/finance/transactions/"+sharedTxn.ID,
		`{"amountMinor":-1100,"expectedRevision":1}`, aliceCookie, aliceCSRF, "")
	if rec.Code != http.StatusBadRequest || !strings.Contains(rec.Body.String(), "missing_idempotency_key") {
		t.Fatalf("patch without key: %d %s", rec.Code, rec.Body)
	}
	rec = httpDo(t, w.handler, "DELETE", "/api/v1/finance/transactions/"+sharedTxn.ID,
		`{"expectedRevision":1}`, aliceCookie, aliceCSRF, "")
	if rec.Code != http.StatusBadRequest || !strings.Contains(rec.Body.String(), "missing_idempotency_key") {
		t.Fatalf("void without key: %d %s", rec.Code, rec.Body)
	}

	// Alice updates the shared txn; retry replays (200 + replayed flag +
	// Idempotent-Replay header) instead of record_conflict.
	body := `{"amountMinor":-1100,"expectedRevision":1}`
	rec = httpDo(t, w.handler, "PATCH", "/api/v1/finance/transactions/"+sharedTxn.ID, body, aliceCookie, aliceCSRF, "alice-shared-upd")
	if rec.Code != http.StatusOK {
		t.Fatalf("alice patch: %d %s", rec.Code, rec.Body)
	}
	rec = httpDo(t, w.handler, "PATCH", "/api/v1/finance/transactions/"+sharedTxn.ID, body, aliceCookie, aliceCSRF, "alice-shared-upd")
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"replayed":true`) {
		t.Fatalf("alice patch replay: %d %s", rec.Code, rec.Body)
	}
	if rec.Header().Get("Idempotent-Replay") != "true" {
		t.Fatalf("replay header = %q", rec.Header().Get("Idempotent-Replay"))
	}

	// Bob reusing Alice's key is scoped to Bob: on the shared record it
	// is a first application for him and conflicts on revision (he sees
	// currentRevision of a record he may see — nothing private).
	recB := httpDo(t, w.handler, "PATCH", "/api/v1/finance/transactions/"+sharedTxn.ID, body, bobCookie, bobCSRF, "alice-shared-upd")
	if recB.Code != http.StatusConflict || !strings.Contains(recB.Body.String(), `"record_conflict"`) || strings.Contains(recB.Body.String(), "replayed") {
		t.Fatalf("bob reusing alice key on shared: %d %s", recB.Code, recB.Body)
	}
	// On Alice's private record, Bob's attempts are byte-identical to
	// missing-ID responses (existence hiding, key included).
	hidden := httpDo(t, w.handler, "PATCH", "/api/v1/finance/transactions/"+privTxn.ID,
		`{"amountMinor":-701,"expectedRevision":1}`, bobCookie, bobCSRF, "bob-priv-upd")
	missing := httpDo(t, w.handler, "PATCH", "/api/v1/finance/transactions/no-such-txn",
		`{"amountMinor":-701,"expectedRevision":1}`, bobCookie, bobCSRF, "bob-priv-upd")
	if hidden.Code != http.StatusNotFound || missing.Code != http.StatusNotFound || hidden.Body.String() != missing.Body.String() {
		t.Fatalf("bob patch hidden (%d %s) != missing (%d %s)", hidden.Code, hidden.Body, missing.Code, missing.Body)
	}
	hiddenDel := httpDo(t, w.handler, "DELETE", "/api/v1/finance/transactions/"+privTxn.ID,
		`{"expectedRevision":1}`, bobCookie, bobCSRF, "bob-priv-void")
	missingDel := httpDo(t, w.handler, "DELETE", "/api/v1/finance/transactions/no-such-txn",
		`{"expectedRevision":1}`, bobCookie, bobCSRF, "bob-priv-void")
	if hiddenDel.Code != http.StatusNotFound || missingDel.Code != http.StatusNotFound || hiddenDel.Body.String() != missingDel.Body.String() {
		t.Fatalf("bob void hidden (%d %s) != missing (%d %s)", hiddenDel.Code, hiddenDel.Body, missingDel.Code, missingDel.Body)
	}
	_ = ctx
}
