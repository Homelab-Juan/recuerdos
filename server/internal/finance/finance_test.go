package finance

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"

	"recuerdos/internal/identity"
	"recuerdos/internal/platform"
)

const (
	aliceLogin = "alice1"
	bobLogin   = "bob1"
	alicePW    = "alice-password-123"
	bobPW      = "bob-password-1234"
)

type world struct {
	db      *sql.DB
	idSvc   *identity.Service
	svc     *Service
	alice   *identity.Principal
	bob     *identity.Principal
	handler http.Handler
}

func testIdentityConfig() identity.Config {
	cfg := identity.DefaultConfig()
	cfg.Environment = identity.EnvTest
	cfg.CookieSecure = false
	cfg.PasswordParams = identity.PasswordParams{MemoryKiB: 64, Iterations: 1, Parallelism: 1, KeyLen: 32, SaltLen: 16}
	cfg.SessionRotationEvery = 0
	return cfg
}

func principalFromAuth(a identity.Authenticated) *identity.Principal {
	return &identity.Principal{
		UserID: a.UserID, LoginName: a.LoginName, HouseholdID: a.HouseholdID,
		HouseholdName: a.HouseholdName, MembershipID: a.MembershipID, Role: a.Role,
		SessionID: a.SessionID,
	}
}

func newWorld(t *testing.T) *world {
	t.Helper()
	ctx := context.Background()
	db, err := platform.OpenSQLite(":memory:")
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	t.Cleanup(func() { db.Close() })
	if err := platform.Migrate(ctx, db); err != nil {
		t.Fatalf("migrate: %v", err)
	}
	idSvc := identity.NewService(db, testIdentityConfig())
	if _, _, err := idSvc.Bootstrap(ctx, aliceLogin, "Test Household", alicePW); err != nil {
		t.Fatalf("bootstrap: %v", err)
	}
	aliceAuth, err := idSvc.Login(ctx, identity.LoginRequest{LoginName: aliceLogin, Password: alicePW})
	if err != nil {
		t.Fatalf("alice login: %v", err)
	}
	alice := principalFromAuth(aliceAuth)
	inv, raw, err := idSvc.CreateInvitation(ctx, alice, "test", "127.0.0.1")
	if err != nil {
		t.Fatalf("create invitation: %v", err)
	}
	_ = inv
	if _, err := idSvc.AcceptInvitation(ctx, identity.AcceptInvitationInput{
		Token: raw, LoginName: bobLogin, Password: bobPW,
	}); err != nil {
		t.Fatalf("accept invitation: %v", err)
	}
	bobAuth, err := idSvc.Login(ctx, identity.LoginRequest{LoginName: bobLogin, Password: bobPW})
	if err != nil {
		t.Fatalf("bob login: %v", err)
	}
	bob := principalFromAuth(bobAuth)
	svc := NewService(db, idSvc)
	mux := http.NewServeMux()
	(&identity.Handler{Service: idSvc}).Register(mux)
	(&Handler{Service: svc, Identity: idSvc}).Register(mux)
	return &world{db: db, idSvc: idSvc, svc: svc, alice: alice, bob: bob, handler: mux}
}

func mustAccount(t *testing.T, w *world, p *identity.Principal, in CreateAccountInput) Account {
	t.Helper()
	if in.IdempotencyKey == "" {
		in.IdempotencyKey = "acct-" + in.Name + "-" + p.LoginName
	}
	ac, replayed, err := w.svc.CreateAccount(context.Background(), p, in)
	if err != nil {
		t.Fatalf("create account %+v: %v", in, err)
	}
	if replayed {
		t.Fatalf("unexpected replay for %s", in.Name)
	}
	return ac
}

func mustTxn(t *testing.T, w *world, p *identity.Principal, in CreateTransactionInput) Transaction {
	t.Helper()
	if in.IdempotencyKey == "" {
		in.IdempotencyKey = "txn-" + in.AccountID + "-" + in.TransactionDate + "-" + in.Description
	}
	tx, replayed, err := w.svc.CreateTransaction(context.Background(), p, in)
	if err != nil {
		t.Fatalf("create transaction %+v: %v", in, err)
	}
	if replayed {
		t.Fatalf("unexpected replay for %+v", in)
	}
	return tx
}

func TestMoneyValidationBoundaries(t *testing.T) {
	if err := ValidateAmount(0); !errors.Is(err, ErrInvalidAmount) {
		t.Fatalf("zero amount: %v", err)
	}
	if err := ValidateAmount(MaxMinor + 1); !errors.Is(err, ErrInvalidAmount) {
		t.Fatalf("over-max amount: %v", err)
	}
	if err := ValidateAmount(-(MaxMinor + 1)); !errors.Is(err, ErrInvalidAmount) {
		t.Fatalf("under-min amount: %v", err)
	}
	if err := ValidateAmount(MaxMinor); err != nil {
		t.Fatalf("max amount: %v", err)
	}
	c, err := LookupCurrency("eur")
	if err != nil || c.Exponent != 2 || c.Code != "EUR" {
		t.Fatalf("EUR lookup: %+v %v", c, err)
	}
	if _, err := LookupCurrency("USD"); !errors.Is(err, ErrUnsupportedCurrency) {
		t.Fatalf("USD must be unsupported in v1: %v", err)
	}
	if _, err := CheckedAdd(MaxMinor, MaxMinor); err == nil {
		t.Fatal("checked add overflow must error")
	}
	if sum, err := CheckedAdd(250000, -8240); err != nil || sum != 241760 {
		t.Fatalf("checked add: %d %v", sum, err)
	}
}

func TestAccountVisibilityAndBalances(t *testing.T) {
	w := newWorld(t)
	ctx := context.Background()
	shared := mustAccount(t, w, w.alice, CreateAccountInput{Name: "Joint checking", Type: AccountChecking, Visibility: VisibilityShared, OpeningBalanceMinor: 100000})
	alicePriv := mustAccount(t, w, w.alice, CreateAccountInput{Name: "Alice savings", Type: AccountSavings, Visibility: VisibilityPrivate, OpeningBalanceMinor: 5000})
	if alicePriv.OwnerUserID != w.alice.UserID {
		t.Fatalf("private owner = %q, want alice", alicePriv.OwnerUserID)
	}
	if shared.OwnerUserID != "" {
		t.Fatalf("shared owner must be empty, got %q", shared.OwnerUserID)
	}
	// Bob sees only the shared account.
	bobAccounts, err := w.svc.ListAccounts(ctx, w.bob, false)
	if err != nil {
		t.Fatal(err)
	}
	if len(bobAccounts) != 1 || bobAccounts[0].ID != shared.ID {
		t.Fatalf("bob accounts = %+v, want only shared", bobAccounts)
	}
	if bobAccounts[0].BalanceMinor != 100000 {
		t.Fatalf("shared balance = %d, want 100000 (opening leg)", bobAccounts[0].BalanceMinor)
	}
	if _, err := w.svc.GetAccount(ctx, w.bob, alicePriv.ID); !errors.Is(err, ErrNotFound) {
		t.Fatalf("bob reading alice private: %v", err)
	}
	// Bob can create his own private account; Alice cannot see it.
	bobPriv := mustAccount(t, w, w.bob, CreateAccountInput{Name: "Bob cash", Type: AccountCash, Visibility: VisibilityPrivate})
	if _, err := w.svc.GetAccount(ctx, w.alice, bobPriv.ID); !errors.Is(err, ErrNotFound) {
		t.Fatalf("alice reading bob private: %v", err)
	}
	// Validation.
	if _, _, err := w.svc.CreateAccount(ctx, w.alice, CreateAccountInput{Name: "X", Type: "credit_card", Visibility: VisibilityShared, IdempotencyKey: "k-type"}); !errors.Is(err, ErrValidation) {
		t.Fatalf("bad type: %v", err)
	}
	if _, _, err := w.svc.CreateAccount(ctx, w.alice, CreateAccountInput{Name: "X", Type: AccountCash, CurrencyCode: "USD", Visibility: VisibilityShared, IdempotencyKey: "k-cur"}); !errors.Is(err, ErrUnsupportedCurrency) {
		t.Fatalf("bad currency: %v", err)
	}
	if _, _, err := w.svc.CreateAccount(ctx, w.alice, CreateAccountInput{Name: "X", Type: AccountCash, Visibility: VisibilityShared}); !errors.Is(err, ErrIdempotencyKeyReq) {
		t.Fatalf("missing idempotency key: %v", err)
	}
}

func TestTransactionSignsRevisionsAndVoid(t *testing.T) {
	w := newWorld(t)
	ctx := context.Background()
	shared := mustAccount(t, w, w.alice, CreateAccountInput{Name: "Joint", Type: AccountChecking, Visibility: VisibilityShared, OpeningBalanceMinor: 10000})

	// Sign/type coherence.
	if _, _, err := w.svc.CreateTransaction(ctx, w.alice, CreateTransactionInput{AccountID: shared.ID, Type: TxnExpense, AmountMinor: 500, TransactionDate: "2026-01-05", IdempotencyKey: "bad-sign"}); !errors.Is(err, ErrValidation) {
		t.Fatalf("positive expense: %v", err)
	}
	if _, _, err := w.svc.CreateTransaction(ctx, w.alice, CreateTransactionInput{AccountID: shared.ID, Type: TxnIncome, AmountMinor: 0, TransactionDate: "2026-01-05", IdempotencyKey: "zero"}); !errors.Is(err, ErrInvalidAmount) {
		t.Fatalf("zero amount: %v", err)
	}
	if _, _, err := w.svc.CreateTransaction(ctx, w.alice, CreateTransactionInput{AccountID: shared.ID, Type: TxnTransferLeg, AmountMinor: -100, TransactionDate: "2026-01-05", IdempotencyKey: "leg"}); !errors.Is(err, ErrValidation) {
		t.Fatalf("direct transfer leg: %v", err)
	}

	exp := mustTxn(t, w, w.bob, CreateTransactionInput{AccountID: shared.ID, Type: TxnExpense, AmountMinor: -8240, TransactionDate: "2026-01-06", Description: "Groceries"})
	ac, err := w.svc.GetAccount(ctx, w.alice, shared.ID)
	if err != nil {
		t.Fatal(err)
	}
	if ac.BalanceMinor != 1760 {
		t.Fatalf("balance = %d, want 1760", ac.BalanceMinor)
	}
	// Optimistic concurrency: stale revision conflicts with current.
	newAmt := int64(-9000)
	if _, _, err := w.svc.UpdateTransaction(ctx, w.alice, exp.ID, UpdateTransactionInput{AmountMinor: &newAmt, ExpectedRevision: 99, IdempotencyKey: "upd-stale"}); err == nil {
		t.Fatal("stale revision must conflict")
	} else {
		var ce *RevisionConflictError
		if !errors.As(err, &ce) || ce.CurrentRevision != 1 {
			t.Fatalf("conflict error = %v, want currentRevision 1", err)
		}
	}
	updated, _, err := w.svc.UpdateTransaction(ctx, w.bob, exp.ID, UpdateTransactionInput{AmountMinor: &newAmt, ExpectedRevision: 1, IdempotencyKey: "upd-ok"})
	if err != nil {
		t.Fatalf("update: %v", err)
	}
	if updated.Revision != 2 {
		t.Fatalf("revision = %d, want 2", updated.Revision)
	}
	// Account move is forbidden.
	other := mustAccount(t, w, w.alice, CreateAccountInput{Name: "Other", Type: AccountCash, Visibility: VisibilityShared})
	if _, _, err := w.svc.UpdateTransaction(ctx, w.alice, exp.ID, UpdateTransactionInput{AccountID: &other.ID, ExpectedRevision: 2, IdempotencyKey: "upd-move"}); !errors.Is(err, ErrValidation) {
		t.Fatalf("account move: %v", err)
	}
	// Void excludes from balance.
	if _, _, err := w.svc.VoidTransaction(ctx, w.alice, exp.ID, 2, "void-ok"); err != nil {
		t.Fatalf("void: %v", err)
	}
	ac, _ = w.svc.GetAccount(ctx, w.bob, shared.ID)
	if ac.BalanceMinor != 10000 {
		t.Fatalf("balance after void = %d, want 10000", ac.BalanceMinor)
	}
	// Editing a voided transaction is invalid.
	if _, _, err := w.svc.UpdateTransaction(ctx, w.alice, exp.ID, UpdateTransactionInput{AmountMinor: &newAmt, ExpectedRevision: 3, IdempotencyKey: "upd-voided"}); !errors.Is(err, ErrInvalidState) {
		t.Fatalf("edit voided: %v", err)
	}
}

func TestIdempotencyReplayAndReuse(t *testing.T) {
	w := newWorld(t)
	ctx := context.Background()
	shared := mustAccount(t, w, w.alice, CreateAccountInput{Name: "Joint", Type: AccountChecking, Visibility: VisibilityShared})
	in := CreateTransactionInput{AccountID: shared.ID, Type: TxnIncome, AmountMinor: 12345, TransactionDate: "2026-02-01", IdempotencyKey: "key-1"}
	first, replayed, err := w.svc.CreateTransaction(ctx, w.alice, in)
	if err != nil || replayed {
		t.Fatalf("first create: %v replayed=%v", err, replayed)
	}
	second, replayed, err := w.svc.CreateTransaction(ctx, w.alice, in)
	if err != nil || !replayed || second.ID != first.ID {
		t.Fatalf("replay: %v replayed=%v same=%v", err, replayed, second.ID == first.ID)
	}
	ac, _ := w.svc.GetAccount(ctx, w.alice, shared.ID)
	if ac.BalanceMinor != 12345 {
		t.Fatalf("balance = %d, want single application 12345", ac.BalanceMinor)
	}
	diff := in
	diff.AmountMinor = 999
	if _, _, err := w.svc.CreateTransaction(ctx, w.alice, diff); !errors.Is(err, ErrIdempotencyReuse) {
		t.Fatalf("key reuse different payload: %v", err)
	}
	// Concurrent duplicate submissions apply once.
	var wg sync.WaitGroup
	results := make([]string, 8)
	errs := make(chan error, 8)
	for i := range 8 {
		wg.Add(1)
		go func(slot int) {
			defer wg.Done()
			tx, _, err := w.svc.CreateTransaction(ctx, w.bob, CreateTransactionInput{
				AccountID: shared.ID, Type: TxnExpense, AmountMinor: -100,
				TransactionDate: "2026-02-02", IdempotencyKey: "race-key",
			})
			if err == nil {
				results[slot] = tx.ID
			}
			errs <- err
		}(i)
	}
	wg.Wait()
	close(errs)
	for err := range errs {
		if err != nil {
			t.Fatalf("concurrent create: %v", err)
		}
	}
	for _, id := range results {
		if id != results[0] || id == "" {
			t.Fatalf("concurrent creates diverged: %v", results)
		}
	}
	ac, _ = w.svc.GetAccount(ctx, w.alice, shared.ID)
	if ac.BalanceMinor != 12245 {
		t.Fatalf("balance after race = %d, want 12245", ac.BalanceMinor)
	}
}

func TestSharedToPrivateTransferPrivacy(t *testing.T) {
	w := newWorld(t)
	ctx := context.Background()
	shared := mustAccount(t, w, w.alice, CreateAccountInput{Name: "Joint checking", Type: AccountChecking, Visibility: VisibilityShared, OpeningBalanceMinor: 100000})
	alicePriv := mustAccount(t, w, w.alice, CreateAccountInput{Name: "Alice private savings", Type: AccountSavings, Visibility: VisibilityPrivate})

	tr, replayed, err := w.svc.CreateTransfer(ctx, w.alice, CreateTransferInput{
		FromAccountID: shared.ID, ToAccountID: alicePriv.ID, AmountMinor: 50000,
		TransactionDate: "2026-03-01", Description: "Savings move", IdempotencyKey: "tr-1",
	})
	if err != nil || replayed {
		t.Fatalf("create transfer: %v replayed=%v", err, replayed)
	}
	if tr.FromTransaction.AmountMinor != -50000 || tr.ToTransaction.AmountMinor != 50000 {
		t.Fatalf("leg amounts: %+v %+v", tr.FromTransaction, tr.ToTransaction)
	}
	// Alice sees both legs linked.
	got, err := w.svc.GetTransfer(ctx, w.alice, tr.ID)
	if err != nil {
		t.Fatalf("alice get transfer: %v", err)
	}
	if got.FromTransaction.ID != tr.FromTransaction.ID || got.ToTransaction.AccountID != alicePriv.ID {
		t.Fatalf("alice projection wrong: %+v", got)
	}
	// Bob: transfer detail is hidden (404).
	if _, err := w.svc.GetTransfer(ctx, w.bob, tr.ID); !errors.Is(err, ErrNotFound) {
		t.Fatalf("bob get transfer: %v", err)
	}
	// Bob sees the shared leg with NO counterpart fields.
	bobLeg, err := w.svc.GetTransaction(ctx, w.bob, tr.FromTransaction.ID)
	if err != nil {
		t.Fatalf("bob leg: %v", err)
	}
	if bobLeg.TransferID != "" || bobLeg.CounterpartAccountID != "" || bobLeg.CounterpartAccountName != "" || bobLeg.CounterpartTransactionID != "" {
		t.Fatalf("bob leg leaked counterpart: %+v", bobLeg)
	}
	if bobLeg.AmountMinor != -50000 {
		t.Fatalf("bob leg amount = %d", bobLeg.AmountMinor)
	}
	// Bob cannot fetch the private leg, nor list it.
	if _, err := w.svc.GetTransaction(ctx, w.bob, tr.ToTransaction.ID); !errors.Is(err, ErrNotFound) {
		t.Fatalf("bob private leg: %v", err)
	}
	bobPage, _, err := w.svc.ListTransactions(ctx, w.bob, TxnFilter{Limit: 50})
	if err != nil {
		t.Fatal(err)
	}
	for _, tx := range bobPage {
		if tx.ID == tr.ToTransaction.ID || tx.AccountID == alicePriv.ID {
			t.Fatalf("bob list leaked private leg: %+v", tx)
		}
	}
	// Balances: Bob's summary excludes Alice's private account entirely.
	bobSum, err := w.svc.Summary(ctx, w.bob, "", "")
	if err != nil {
		t.Fatal(err)
	}
	if bobSum.PrivateBalanceMinor != 0 || bobSum.TotalBalanceMinor != bobSum.SharedBalanceMinor || bobSum.SharedBalanceMinor != 50000 {
		t.Fatalf("bob summary leaked: %+v", bobSum)
	}
	aliceSum, err := w.svc.Summary(ctx, w.alice, "", "")
	if err != nil {
		t.Fatal(err)
	}
	if aliceSum.PrivateBalanceMinor != 50000 || aliceSum.TotalBalanceMinor != 100000 {
		t.Fatalf("alice summary: %+v", aliceSum)
	}
	// Transfers are not income/expense.
	if aliceSum.IncomeMinor != 0 || aliceSum.ExpenseMinor != 0 {
		t.Fatalf("transfer counted as flow: %+v", aliceSum)
	}
	// Bob cannot void the transfer (requires both-legs rights); the
	// refusal is the generic invalid-state error (ADR 0010 D1).
	if _, _, err := w.svc.VoidTransaction(ctx, w.bob, tr.FromTransaction.ID, 1, "void-bob-tr"); !errors.Is(err, ErrInvalidState) {
		t.Fatalf("bob void cross-visibility transfer: %v", err)
	}
	// Alice voids: both legs disappear from balances atomically.
	if _, _, err := w.svc.VoidTransaction(ctx, w.alice, tr.FromTransaction.ID, 1, "void-alice-tr"); err != nil {
		t.Fatalf("alice void transfer: %v", err)
	}
	ac, _ := w.svc.GetAccount(ctx, w.alice, shared.ID)
	privAc, _ := w.svc.GetAccount(ctx, w.alice, alicePriv.ID)
	if ac.BalanceMinor != 100000 || privAc.BalanceMinor != 0 {
		t.Fatalf("after void balances: shared=%d priv=%d", ac.BalanceMinor, privAc.BalanceMinor)
	}
}

func TestPrivateToSharedAndTransferCombinations(t *testing.T) {
	w := newWorld(t)
	ctx := context.Background()
	shared := mustAccount(t, w, w.alice, CreateAccountInput{Name: "Joint", Type: AccountChecking, Visibility: VisibilityShared, OpeningBalanceMinor: 1000})
	alicePriv := mustAccount(t, w, w.alice, CreateAccountInput{Name: "Alice priv", Type: AccountSavings, Visibility: VisibilityPrivate, OpeningBalanceMinor: 7000})
	bobPriv := mustAccount(t, w, w.bob, CreateAccountInput{Name: "Bob priv", Type: AccountCash, Visibility: VisibilityPrivate, OpeningBalanceMinor: 3000})
	shared2 := mustAccount(t, w, w.bob, CreateAccountInput{Name: "Joint savings", Type: AccountSavings, Visibility: VisibilityShared})

	// private -> shared: Bob sees the shared inflow scrubbed.
	tr, _, err := w.svc.CreateTransfer(ctx, w.alice, CreateTransferInput{
		FromAccountID: alicePriv.ID, ToAccountID: shared.ID, AmountMinor: 2000,
		TransactionDate: "2026-04-01", IdempotencyKey: "tr-ps",
	})
	if err != nil {
		t.Fatalf("private->shared: %v", err)
	}
	bobLeg, err := w.svc.GetTransaction(ctx, w.bob, tr.ToTransaction.ID)
	if err != nil {
		t.Fatal(err)
	}
	if bobLeg.TransferID != "" || bobLeg.CounterpartAccountID != "" {
		t.Fatalf("bob leaked private source: %+v", bobLeg)
	}
	// shared -> shared: both members see both legs linked.
	tr2, _, err := w.svc.CreateTransfer(ctx, w.bob, CreateTransferInput{
		FromAccountID: shared.ID, ToAccountID: shared2.ID, AmountMinor: 500,
		TransactionDate: "2026-04-02", IdempotencyKey: "tr-ss",
	})
	if err != nil {
		t.Fatalf("shared->shared: %v", err)
	}
	aliceView, err := w.svc.GetTransaction(ctx, w.alice, tr2.FromTransaction.ID)
	if err != nil {
		t.Fatal(err)
	}
	if aliceView.TransferID == "" || aliceView.CounterpartAccountID != shared2.ID {
		t.Fatalf("shared->shared must be linked for both members: %+v", aliceView)
	}
	// Alice -> Bob private is impossible (invisible destination).
	if _, _, err := w.svc.CreateTransfer(ctx, w.alice, CreateTransferInput{
		FromAccountID: shared.ID, ToAccountID: bobPriv.ID, AmountMinor: 100,
		TransactionDate: "2026-04-03", IdempotencyKey: "tr-x",
	}); !errors.Is(err, ErrNotFound) {
		t.Fatalf("cross-member private transfer: %v", err)
	}
	// Same account.
	if _, _, err := w.svc.CreateTransfer(ctx, w.alice, CreateTransferInput{
		FromAccountID: shared.ID, ToAccountID: shared.ID, AmountMinor: 100,
		TransactionDate: "2026-04-03", IdempotencyKey: "tr-same",
	}); !errors.Is(err, ErrInvalidTransfer) {
		t.Fatalf("same-account transfer: %v", err)
	}
	// Idempotent transfer replay.
	replay, isReplay, err := w.svc.CreateTransfer(ctx, w.alice, CreateTransferInput{
		FromAccountID: alicePriv.ID, ToAccountID: shared.ID, AmountMinor: 2000,
		TransactionDate: "2026-04-01", IdempotencyKey: "tr-ps",
	})
	if err != nil || !isReplay || replay.ID != tr.ID {
		t.Fatalf("transfer replay: %v replay=%v id=%s vs %s", err, isReplay, replay.ID, tr.ID)
	}
}

func TestCategoriesPayeesAndAggregateScoping(t *testing.T) {
	w := newWorld(t)
	ctx := context.Background()
	shared := mustAccount(t, w, w.alice, CreateAccountInput{Name: "Joint", Type: AccountChecking, Visibility: VisibilityShared, OpeningBalanceMinor: 0})
	alicePriv := mustAccount(t, w, w.alice, CreateAccountInput{Name: "Alice priv", Type: AccountSavings, Visibility: VisibilityPrivate})

	// No seeded defaults: a fresh household starts with no categories.
	if cats, err := w.svc.ListCategories(ctx, w.bob); err != nil || len(cats) != 0 {
		t.Fatalf("fresh household categories: %v n=%d", err, len(cats))
	}
	food, err := w.svc.CreateCategory(ctx, w.alice, CreateCategoryInput{Name: "Food & drink", Kind: KindExpense})
	if err != nil {
		t.Fatal(err)
	}
	salary, err := w.svc.CreateCategory(ctx, w.alice, CreateCategoryInput{Name: "Salary", Kind: KindIncome})
	if err != nil {
		t.Fatal(err)
	}
	foodID, salaryID := food.ID, salary.ID
	// Kind mismatch rejected.
	if _, _, err := w.svc.CreateTransaction(ctx, w.alice, CreateTransactionInput{
		AccountID: shared.ID, Type: TxnIncome, AmountMinor: 1000, TransactionDate: "2026-05-01",
		CategoryID: foodID, IdempotencyKey: "kind-bad",
	}); !errors.Is(err, ErrValidation) {
		t.Fatalf("income into expense category: %v", err)
	}
	// Alice's private payee is invisible to Bob and unusable on shared.
	privPayee, err := w.svc.CreatePayee(ctx, w.alice, CreatePayeeInput{Name: "Secret shop", Scope: VisibilityPrivate})
	if err != nil {
		t.Fatal(err)
	}
	bobPayees, err := w.svc.ListPayees(ctx, w.bob)
	if err != nil {
		t.Fatal(err)
	}
	for _, p := range bobPayees {
		if p.ID == privPayee.ID {
			t.Fatal("bob payee list leaked alice private payee")
		}
	}
	if _, _, err := w.svc.CreateTransaction(ctx, w.alice, CreateTransactionInput{
		AccountID: shared.ID, Type: TxnExpense, AmountMinor: -100, TransactionDate: "2026-05-02",
		PayeeID: privPayee.ID, IdempotencyKey: "payee-scope-bad",
	}); !errors.Is(err, ErrValidation) {
		t.Fatalf("private payee on shared account: %v", err)
	}
	mustTxn(t, w, w.alice, CreateTransactionInput{
		AccountID: alicePriv.ID, Type: TxnExpense, AmountMinor: -77700, TransactionDate: "2026-05-03",
		CategoryID: foodID, PayeeID: privPayee.ID,
	})
	mustTxn(t, w, w.alice, CreateTransactionInput{
		AccountID: shared.ID, Type: TxnIncome, AmountMinor: 300000, TransactionDate: "2026-05-04",
		CategoryID: salaryID,
	})
	// Bob's by-category excludes Alice's private expense entirely.
	bobSum, err := w.svc.Summary(ctx, w.bob, "2026-05-01", "2026-05-31")
	if err != nil {
		t.Fatal(err)
	}
	for _, ct := range bobSum.ByCategory {
		if ct.ExpenseMinor == 77700 {
			t.Fatalf("bob by-category leaked alice private sum: %+v", ct)
		}
	}
	if bobSum.ExpenseMinor != 0 || bobSum.IncomeMinor != 300000 {
		t.Fatalf("bob flows: income=%d expense=%d", bobSum.IncomeMinor, bobSum.ExpenseMinor)
	}
	aliceSum, err := w.svc.Summary(ctx, w.alice, "2026-05-01", "2026-05-31")
	if err != nil {
		t.Fatal(err)
	}
	if aliceSum.ExpenseMinor != 77700 {
		t.Fatalf("alice expense = %d, want 77700", aliceSum.ExpenseMinor)
	}
}

func TestArchiveAndPagination(t *testing.T) {
	w := newWorld(t)
	ctx := context.Background()
	shared := mustAccount(t, w, w.alice, CreateAccountInput{Name: "Joint", Type: AccountChecking, Visibility: VisibilityShared})
	for i, d := range []string{"2026-06-01", "2026-06-02", "2026-06-03"} {
		mustTxn(t, w, w.alice, CreateTransactionInput{
			AccountID: shared.ID, Type: TxnIncome, AmountMinor: int64(100 * (i + 1)),
			TransactionDate: d, Description: "d" + d,
		})
	}
	page1, cursor, err := w.svc.ListTransactions(ctx, w.bob, TxnFilter{Limit: 2})
	if err != nil || len(page1) != 2 || cursor == "" {
		t.Fatalf("page1: %v n=%d cursor=%q", err, len(page1), cursor)
	}
	if page1[0].TransactionDate != "2026-06-03" {
		t.Fatalf("order: first = %s, want newest first", page1[0].TransactionDate)
	}
	page2, cursor2, err := w.svc.ListTransactions(ctx, w.bob, TxnFilter{Limit: 2, Cursor: cursor})
	if err != nil || len(page2) != 1 || cursor2 != "" {
		t.Fatalf("page2: %v n=%d cursor=%q", err, len(page2), cursor2)
	}
	if page2[0].ID == page1[0].ID || page2[0].ID == page1[1].ID {
		t.Fatal("cursor pages overlap")
	}
	// Filter by invisible account yields empty, not an error/oracle.
	alicePriv := mustAccount(t, w, w.alice, CreateAccountInput{Name: "Priv", Type: AccountCash, Visibility: VisibilityPrivate})
	empty, _, err := w.svc.ListTransactions(ctx, w.bob, TxnFilter{AccountID: alicePriv.ID, Limit: 10})
	if err != nil || len(empty) != 0 {
		t.Fatalf("invisible account filter: %v n=%d", err, len(empty))
	}
	// Archive blocks new transactions.
	ac, err := w.svc.ArchiveAccount(ctx, w.alice, shared.ID, 1)
	if err != nil {
		t.Fatal(err)
	}
	if ac.ArchivedAt == nil || ac.Revision != 2 {
		t.Fatalf("archived account: %+v", ac)
	}
	if _, _, err := w.svc.CreateTransaction(ctx, w.alice, CreateTransactionInput{
		AccountID: shared.ID, Type: TxnIncome, AmountMinor: 5, TransactionDate: "2026-06-04", IdempotencyKey: "after-archive",
	}); !errors.Is(err, ErrArchivedAccount) {
		t.Fatalf("txn on archived: %v", err)
	}
	if _, err := w.svc.ArchiveAccount(ctx, w.alice, shared.ID, 2); !errors.Is(err, ErrInvalidState) {
		t.Fatalf("double archive: %v", err)
	}
	// Archived accounts stay readable in history listing.
	list, err := w.svc.ListAccounts(ctx, w.bob, true)
	if err != nil {
		t.Fatal(err)
	}
	found := false
	for _, a := range list {
		if a.ID == shared.ID && a.ArchivedAt != nil {
			found = true
		}
	}
	if !found {
		t.Fatal("archived account missing from history listing")
	}
}

// --- HTTP layer ---

func httpDo(t *testing.T, h http.Handler, method, path, body, cookie, csrf, idemKey string) *httptest.ResponseRecorder {
	t.Helper()
	var rdr io.Reader
	if body != "" {
		rdr = strings.NewReader(body)
	}
	req := httptest.NewRequest(method, path, rdr)
	if cookie != "" {
		req.Header.Set("Cookie", cookie)
	}
	if csrf != "" {
		req.Header.Set("X-CSRF-Token", csrf)
	}
	if idemKey != "" {
		req.Header.Set("Idempotency-Key", idemKey)
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec
}

func loginCookies(t *testing.T, h http.Handler, login, pw string) (string, string) {
	t.Helper()
	rec := httpDo(t, h, "POST", "/api/v1/auth/login", `{"loginName":"`+login+`","password":"`+pw+`"}`, "", "", "")
	if rec.Code != http.StatusOK {
		t.Fatalf("login %s: %d %s", login, rec.Code, rec.Body)
	}
	cookies := rec.Result().Cookies()
	if len(cookies) != 1 {
		t.Fatalf("login cookies: %d", len(cookies))
	}
	var m map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &m); err != nil {
		t.Fatal(err)
	}
	csrf, _ := m["csrfToken"].(string)
	if csrf == "" {
		t.Fatal("missing csrfToken")
	}
	return cookies[0].Name + "=" + cookies[0].Value, csrf
}

func decodeMap(t *testing.T, rec *httptest.ResponseRecorder) map[string]any {
	t.Helper()
	var m map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &m); err != nil {
		t.Fatalf("decode %q: %v", rec.Body.String(), err)
	}
	return m
}

func TestFinanceHTTPAuthAndPrivacy(t *testing.T) {
	w := newWorld(t)
	aliceCookie, aliceCSRF := loginCookies(t, w.handler, aliceLogin, alicePW)
	bobCookie, _ := loginCookies(t, w.handler, bobLogin, bobPW)

	// Unauthenticated and CSRF enforcement.
	if rec := httpDo(t, w.handler, "GET", "/api/v1/finance/accounts", "", "", "", ""); rec.Code != http.StatusUnauthorized {
		t.Fatalf("unauthenticated: %d", rec.Code)
	}
	if rec := httpDo(t, w.handler, "POST", "/api/v1/finance/accounts", `{"name":"X","type":"cash","visibility":"shared"}`, aliceCookie, "", "k1"); rec.Code != http.StatusForbidden {
		t.Fatalf("missing CSRF: %d %s", rec.Code, rec.Body)
	}
	// Smuggled caller-supplied scope fields are rejected (strict decode).
	if rec := httpDo(t, w.handler, "POST", "/api/v1/finance/accounts", `{"name":"X","type":"cash","visibility":"shared","householdId":"evil"}`, aliceCookie, aliceCSRF, "k-smuggle"); rec.Code != http.StatusBadRequest {
		t.Fatalf("smuggled householdId: %d %s", rec.Code, rec.Body)
	}
	// Missing idempotency key.
	if rec := httpDo(t, w.handler, "POST", "/api/v1/finance/accounts", `{"name":"X","type":"cash","visibility":"shared"}`, aliceCookie, aliceCSRF, ""); rec.Code != http.StatusBadRequest || !strings.Contains(rec.Body.String(), "missing_idempotency_key") {
		t.Fatalf("missing idem key: %d %s", rec.Code, rec.Body)
	}

	mk := func(cookie, csrf, body, key string) map[string]any {
		rec := httpDo(t, w.handler, "POST", "/api/v1/finance/accounts", body, cookie, csrf, key)
		if rec.Code != http.StatusCreated {
			t.Fatalf("create account: %d %s", rec.Code, rec.Body)
		}
		return decodeMap(t, rec)
	}
	shared := mk(aliceCookie, aliceCSRF, `{"name":"Joint checking","type":"checking","visibility":"shared","openingBalanceMinor":100000}`, "http-shared")
	priv := mk(aliceCookie, aliceCSRF, `{"name":"Alice secret savings","type":"savings","visibility":"private","openingBalanceMinor":42000}`, "http-priv")
	sharedID, _ := shared["id"].(string)
	privID, _ := priv["id"].(string)

	// Bob cannot read Alice's private account by ID (existence hiding).
	rec := httpDo(t, w.handler, "GET", "/api/v1/finance/accounts/"+privID, "", bobCookie, "", "")
	if rec.Code != http.StatusNotFound || !strings.Contains(rec.Body.String(), `"not_found"`) {
		t.Fatalf("bob private account by id: %d %s", rec.Code, rec.Body)
	}
	// Bob's account list must not contain private id or name anywhere.
	rec = httpDo(t, w.handler, "GET", "/api/v1/finance/accounts", "", bobCookie, "", "")
	body := rec.Body.String()
	if strings.Contains(body, privID) || strings.Contains(body, "Alice secret savings") {
		t.Fatalf("bob account list leaked private account: %s", body)
	}
	// Transfer shared -> private over HTTP.
	rec = httpDo(t, w.handler, "POST", "/api/v1/finance/transfers",
		`{"fromAccountId":"`+sharedID+`","toAccountId":"`+privID+`","amountMinor":50000,"transactionDate":"2026-07-01","description":"move"}`,
		aliceCookie, aliceCSRF, "http-tr")
	if rec.Code != http.StatusCreated {
		t.Fatalf("transfer: %d %s", rec.Code, rec.Body)
	}
	tr := decodeMap(t, rec)
	transferID, _ := tr["id"].(string)
	fromLeg := tr["fromTransaction"].(map[string]any)
	toLeg := tr["toTransaction"].(map[string]any)
	privateLegID, _ := toLeg["id"].(string)

	// Bob's transaction list: shared leg present, zero private leakage.
	rec = httpDo(t, w.handler, "GET", "/api/v1/finance/transactions?limit=50", "", bobCookie, "", "")
	body = rec.Body.String()
	for _, leaked := range []string{privID, privateLegID, transferID, "Alice secret savings"} {
		if strings.Contains(body, leaked) {
			t.Fatalf("bob transaction list leaked %q: %s", leaked, body)
		}
	}
	if !strings.Contains(body, fromLeg["id"].(string)) {
		t.Fatalf("bob should see shared leg: %s", body)
	}
	// Bob cannot fetch transfer detail or the private leg directly.
	if rec := httpDo(t, w.handler, "GET", "/api/v1/finance/transfers/"+transferID, "", bobCookie, "", ""); rec.Code != http.StatusNotFound {
		t.Fatalf("bob transfer detail: %d %s", rec.Code, rec.Body)
	}
	if rec := httpDo(t, w.handler, "GET", "/api/v1/finance/transactions/"+privateLegID, "", bobCookie, "", ""); rec.Code != http.StatusNotFound {
		t.Fatalf("bob private leg: %d %s", rec.Code, rec.Body)
	}
	// Alice sees the linked transfer.
	if rec := httpDo(t, w.handler, "GET", "/api/v1/finance/transfers/"+transferID, "", aliceCookie, "", ""); rec.Code != http.StatusOK {
		t.Fatalf("alice transfer detail: %d %s", rec.Code, rec.Body)
	}
	// Revision conflict shape over HTTP.
	rec = httpDo(t, w.handler, "POST", "/api/v1/finance/transactions",
		`{"accountId":"`+sharedID+`","type":"expense","amountMinor":-1000,"transactionDate":"2026-07-02","description":"coffee"}`,
		aliceCookie, aliceCSRF, "http-txn-1")
	if rec.Code != http.StatusCreated {
		t.Fatalf("create txn: %d %s", rec.Code, rec.Body)
	}
	txnID := decodeMap(t, rec)["id"].(string)
	rec = httpDo(t, w.handler, "PATCH", "/api/v1/finance/transactions/"+txnID,
		`{"amountMinor":-2000,"expectedRevision":7}`, aliceCookie, aliceCSRF, "http-patch-stale")
	if rec.Code != http.StatusConflict || !strings.Contains(rec.Body.String(), `"record_conflict"`) || !strings.Contains(rec.Body.String(), `"currentRevision":1`) {
		t.Fatalf("stale patch: %d %s", rec.Code, rec.Body)
	}
	// Summary scoping over HTTP.
	rec = httpDo(t, w.handler, "GET", "/api/v1/finance/summary", "", bobCookie, "", "")
	sum := decodeMap(t, rec)
	if sum["privateBalanceMinor"].(float64) != 0 {
		t.Fatalf("bob summary private balance leaked: %v", sum["privateBalanceMinor"])
	}
	if sum["sharedBalanceMinor"].(float64) != 49000 { // 100000 opening -50000 transfer -1000 expense
		t.Fatalf("bob shared balance = %v, want 49000", sum["sharedBalanceMinor"])
	}
}
