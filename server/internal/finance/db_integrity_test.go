package finance

import (
	"context"
	"errors"
	"testing"

	"recuerdos/internal/identity"
)

// Query-path hardening (ADR 0010 D3): even rows that bypass the
// service (corrupted/migrated data) must not surface private or
// cross-household payee/category metadata through transaction reads.

func withForeignKeysOff(t *testing.T, w *world, fn func()) {
	t.Helper()
	ctx := context.Background()
	if _, err := w.db.ExecContext(ctx, `PRAGMA foreign_keys=OFF`); err != nil {
		t.Fatal(err)
	}
	defer func() {
		if _, err := w.db.ExecContext(ctx, `PRAGMA foreign_keys=ON`); err != nil {
			t.Fatal(err)
		}
	}()
	fn()
}

func TestCorruptPayeeRescopeScrubbedAtQuery(t *testing.T) {
	w := newWorld(t)
	ctx := context.Background()
	shared := mustAccount(t, w, w.alice, CreateAccountInput{Name: "Joint", Type: AccountChecking, Visibility: VisibilityShared})
	alicePriv := mustAccount(t, w, w.alice, CreateAccountInput{Name: "Alice priv", Type: AccountSavings, Visibility: VisibilityPrivate})

	payee, err := w.svc.CreatePayee(ctx, w.alice, CreatePayeeInput{Name: "Corner shop", Scope: VisibilityShared})
	if err != nil {
		t.Fatal(err)
	}
	tx := mustTxn(t, w, w.alice, CreateTransactionInput{
		AccountID: shared.ID, Type: TxnExpense, AmountMinor: -1000,
		TransactionDate: "2026-06-01", PayeeID: payee.ID,
	})
	got, err := w.svc.GetTransaction(ctx, w.bob, tx.ID)
	if err != nil {
		t.Fatal(err)
	}
	if got.PayeeID != payee.ID || got.PayeeName != "Corner shop" {
		t.Fatalf("authorized shared payee must project: %+v", got)
	}

	// Corrupt the stored row directly into Alice's private payee
	// referenced by a shared-account transaction.
	if _, err := w.db.ExecContext(ctx,
		`UPDATE finance_payees SET scope='private', owner_user_id=? WHERE id=?`, w.alice.UserID, payee.ID); err != nil {
		t.Fatal(err)
	}
	for name, p := range map[string]*identity.Principal{"alice": w.alice, "bob": w.bob} {
		got, err := w.svc.GetTransaction(ctx, p, tx.ID)
		if err != nil {
			t.Fatal(err)
		}
		if got.PayeeID != "" || got.PayeeName != "" {
			t.Fatalf("%s: private payee on shared txn leaked at query path: %+v", name, got)
		}
	}
	// A legitimate private-payee-on-private-account reference still
	// projects for its owner (and is invisible to Bob with the txn).
	if _, err := w.db.ExecContext(ctx,
		`UPDATE finance_payees SET scope='shared', owner_user_id=NULL WHERE id=?`, payee.ID); err != nil {
		t.Fatal(err)
	}
	privPayee, err := w.svc.CreatePayee(ctx, w.alice, CreatePayeeInput{Name: "Secret shop", Scope: VisibilityPrivate})
	if err != nil {
		t.Fatal(err)
	}
	privTx := mustTxn(t, w, w.alice, CreateTransactionInput{
		AccountID: alicePriv.ID, Type: TxnExpense, AmountMinor: -2000,
		TransactionDate: "2026-06-02", PayeeID: privPayee.ID,
	})
	got, err = w.svc.GetTransaction(ctx, w.alice, privTx.ID)
	if err != nil {
		t.Fatal(err)
	}
	if got.PayeeID != privPayee.ID || got.PayeeName != "Secret shop" {
		t.Fatalf("owner private payee must project for owner: %+v", got)
	}
}

func TestCrossHouseholdCorruptReferencesScrubbed(t *testing.T) {
	w := newWorld(t)
	ctx := context.Background()
	shared := mustAccount(t, w, w.alice, CreateAccountInput{Name: "Joint", Type: AccountChecking, Visibility: VisibilityShared, OpeningBalanceMinor: 10000})
	ts := "2026-01-01T00:00:00Z"

	// A second household with its own user/category/payee.
	withForeignKeysOff(t, w, func() {
		stmts := []struct {
			q    string
			args []any
		}{
			{`INSERT INTO users (id, login_name, password_hash, created_at, updated_at) VALUES ('ux','other','x',?,?)`, []any{ts, ts}},
			{`INSERT INTO households (id, name, created_at, updated_at) VALUES ('hx','Other',?,?)`, []any{ts, ts}},
			{`INSERT INTO household_memberships (id, user_id, household_id, role, state, created_at, updated_at) VALUES ('mx','ux','hx','owner','active',?,?)`, []any{ts, ts}},
			{`INSERT INTO finance_categories (id, household_id, name, kind, created_by, updated_by, created_at, updated_at) VALUES ('cx','hx','OtherHH category','expense','ux','ux',?,?)`, []any{ts, ts}},
			{`INSERT INTO finance_payees (id, household_id, name, scope, created_by, updated_by, created_at, updated_at) VALUES ('px','hx','OtherHH payee','shared','ux','ux',?,?)`, []any{ts, ts}},
			{`INSERT INTO finance_transactions (id, household_id, account_id, type, amount_minor, currency_code, transaction_date, description, payee_id, category_id, created_by, updated_by, created_at, updated_at) VALUES ('tx-corrupt','` + w.alice.HouseholdID + `',?,'expense',-700,'EUR','2026-06-03','corrupt','px','cx',?,?,?,?)`, []any{shared.ID, w.alice.UserID, w.alice.UserID, ts, ts}},
		}
		for _, s := range stmts {
			if _, err := w.db.ExecContext(ctx, s.q, s.args...); err != nil {
				t.Fatalf("seed corrupt row: %v", err)
			}
		}
	})

	other := &identity.Principal{UserID: "ux", LoginName: "other", HouseholdID: "hx", HouseholdName: "Other", MembershipID: "mx", Role: "owner"}

	for name, p := range map[string]*identity.Principal{"alice": w.alice, "bob": w.bob} {
		got, err := w.svc.GetTransaction(ctx, p, "tx-corrupt")
		if err != nil {
			t.Fatal(err)
		}
		if got.PayeeID != "" || got.PayeeName != "" || got.CategoryID != "" || got.CategoryName != "" {
			t.Fatalf("%s: cross-household metadata leaked: %+v", name, got)
		}
		if got.AmountMinor != -700 {
			t.Fatalf("%s: visible shared txn amount lost: %+v", name, got)
		}
	}
	// The other household's principal cannot see the h1 transaction,
	// and its aggregates exclude it.
	if _, err := w.svc.GetTransaction(ctx, other, "tx-corrupt"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("other household reading corrupt txn: %v", err)
	}
	sum, err := w.svc.Summary(ctx, other, "", "")
	if err != nil {
		t.Fatal(err)
	}
	if sum.TotalBalanceMinor != 0 || sum.ExpenseMinor != 0 {
		t.Fatalf("other household summary leaked h1 amounts: %+v", sum)
	}
	// Bob's category aggregate must not name the other household's
	// category (the corrupt row aggregates as uncategorised).
	bobSum, err := w.svc.Summary(ctx, w.bob, "2026-06-01", "2026-06-30")
	if err != nil {
		t.Fatal(err)
	}
	for _, ct := range bobSum.ByCategory {
		if ct.CategoryName == "OtherHH category" || ct.CategoryID == "cx" {
			t.Fatalf("bob by-category leaked other household category: %+v", ct)
		}
	}
}

func TestPrivateOwnerMembershipEnforcedAtServiceBoundary(t *testing.T) {
	// Referencing a private payee that belongs to the other member
	// yields the identical validation error as a nonexistent payee
	// (no existence oracle through taxonomy validation).
	w := newWorld(t)
	ctx := context.Background()
	shared := mustAccount(t, w, w.alice, CreateAccountInput{Name: "Joint", Type: AccountChecking, Visibility: VisibilityShared})
	bobPrivPayee, err := w.svc.CreatePayee(ctx, w.bob, CreatePayeeInput{Name: "Bob secret", Scope: VisibilityPrivate})
	if err != nil {
		t.Fatal(err)
	}
	mkErr := func(payeeID string) error {
		_, _, err := w.svc.CreateTransaction(ctx, w.alice, CreateTransactionInput{
			AccountID: shared.ID, Type: TxnExpense, AmountMinor: -100,
			TransactionDate: "2026-06-04", PayeeID: payeeID, IdempotencyKey: "oracle-" + payeeID,
		})
		return err
	}
	errHidden := mkErr(bobPrivPayee.ID)
	errMissing := mkErr("no-such-payee")
	if !errors.Is(errHidden, ErrValidation) || !errors.Is(errMissing, ErrValidation) {
		t.Fatalf("hidden=%v missing=%v, want both validation", errHidden, errMissing)
	}
	if errHidden.Error() != errMissing.Error() {
		t.Fatalf("payee validation oracle: hidden %q vs missing %q", errHidden, errMissing)
	}
}
