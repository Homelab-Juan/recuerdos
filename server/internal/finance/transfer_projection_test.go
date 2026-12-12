package finance

import (
	"context"
	"errors"
	"net/http"
	"strings"
	"testing"
)

// ADR 0010 D1: a single-leg viewer receives a plain inflow/outflow
// (income/expense by sign) with every association field absent; only
// a both-legs viewer sees type=transfer_leg plus counterpart fields.

func txnIDs(page []Transaction) map[string]bool {
	out := map[string]bool{}
	for _, tx := range page {
		out[tx.ID] = true
	}
	return out
}

func TestSingleLegWireTypeAllFourCombinations(t *testing.T) {
	w := newWorld(t)
	ctx := context.Background()
	shared := mustAccount(t, w, w.alice, CreateAccountInput{Name: "Joint", Type: AccountChecking, Visibility: VisibilityShared, OpeningBalanceMinor: 10000})
	shared2 := mustAccount(t, w, w.bob, CreateAccountInput{Name: "Joint savings", Type: AccountSavings, Visibility: VisibilityShared})
	alicePriv := mustAccount(t, w, w.alice, CreateAccountInput{Name: "Alice priv", Type: AccountSavings, Visibility: VisibilityPrivate, OpeningBalanceMinor: 10000})
	alicePriv2 := mustAccount(t, w, w.alice, CreateAccountInput{Name: "Alice priv2", Type: AccountCash, Visibility: VisibilityPrivate})
	bobPriv := mustAccount(t, w, w.bob, CreateAccountInput{Name: "Bob priv", Type: AccountCash, Visibility: VisibilityPrivate})

	// 1. shared -> shared: both members see both legs linked.
	ss, _, err := w.svc.CreateTransfer(ctx, w.alice, CreateTransferInput{
		FromAccountID: shared.ID, ToAccountID: shared2.ID, AmountMinor: 500,
		TransactionDate: "2026-03-01", IdempotencyKey: "wire-ss",
	})
	if err != nil {
		t.Fatal(err)
	}
	bobSS, err := w.svc.GetTransaction(ctx, w.bob, ss.FromTransaction.ID)
	if err != nil {
		t.Fatal(err)
	}
	if bobSS.Type != TxnTransferLeg || bobSS.TransferID != ss.ID || bobSS.CounterpartAccountID != shared2.ID || bobSS.CounterpartTransactionID != ss.ToTransaction.ID {
		t.Fatalf("shared->shared bob leg must be linked transfer_leg: %+v", bobSS)
	}

	// 2. shared -> private (Alice): Bob sees a plain expense.
	sp, _, err := w.svc.CreateTransfer(ctx, w.alice, CreateTransferInput{
		FromAccountID: shared.ID, ToAccountID: alicePriv.ID, AmountMinor: 700,
		TransactionDate: "2026-03-02", Description: "move", IdempotencyKey: "wire-sp",
	})
	if err != nil {
		t.Fatal(err)
	}
	bobSP, err := w.svc.GetTransaction(ctx, w.bob, sp.FromTransaction.ID)
	if err != nil {
		t.Fatal(err)
	}
	if bobSP.Type != TxnExpense || bobSP.TransferID != "" || bobSP.CounterpartAccountID != "" ||
		bobSP.CounterpartAccountName != "" || bobSP.CounterpartTransactionID != "" {
		t.Fatalf("shared->private bob leg must be plain expense, no association: %+v", bobSP)
	}
	if _, err := w.svc.GetTransaction(ctx, w.bob, sp.ToTransaction.ID); !errors.Is(err, ErrNotFound) {
		t.Fatalf("bob private leg: %v", err)
	}
	if _, err := w.svc.GetTransfer(ctx, w.bob, sp.ID); !errors.Is(err, ErrNotFound) {
		t.Fatalf("bob transfer detail: %v", err)
	}
	aliceSP, err := w.svc.GetTransaction(ctx, w.alice, sp.ToTransaction.ID)
	if err != nil {
		t.Fatal(err)
	}
	if aliceSP.Type != TxnTransferLeg || aliceSP.TransferID != sp.ID || aliceSP.CounterpartAccountID != shared.ID {
		t.Fatalf("alice private leg must be linked: %+v", aliceSP)
	}

	// 3. private -> shared (Alice): Bob sees a plain income.
	ps, _, err := w.svc.CreateTransfer(ctx, w.alice, CreateTransferInput{
		FromAccountID: alicePriv.ID, ToAccountID: shared.ID, AmountMinor: 300,
		TransactionDate: "2026-03-03", IdempotencyKey: "wire-ps",
	})
	if err != nil {
		t.Fatal(err)
	}
	bobPS, err := w.svc.GetTransaction(ctx, w.bob, ps.ToTransaction.ID)
	if err != nil {
		t.Fatal(err)
	}
	if bobPS.Type != TxnIncome || bobPS.TransferID != "" || bobPS.CounterpartAccountID != "" || bobPS.CounterpartTransactionID != "" {
		t.Fatalf("private->shared bob leg must be plain income: %+v", bobPS)
	}
	if _, err := w.svc.GetTransaction(ctx, w.bob, ps.FromTransaction.ID); !errors.Is(err, ErrNotFound) {
		t.Fatalf("bob private source leg: %v", err)
	}

	// 4. private -> private (both Alice): Bob sees nothing.
	pp, _, err := w.svc.CreateTransfer(ctx, w.alice, CreateTransferInput{
		FromAccountID: alicePriv.ID, ToAccountID: alicePriv2.ID, AmountMinor: 200,
		TransactionDate: "2026-03-04", IdempotencyKey: "wire-pp",
	})
	if err != nil {
		t.Fatal(err)
	}
	for _, legID := range []string{pp.FromTransaction.ID, pp.ToTransaction.ID} {
		if _, err := w.svc.GetTransaction(ctx, w.bob, legID); !errors.Is(err, ErrNotFound) {
			t.Fatalf("bob private->private leg: %v", err)
		}
	}
	if _, err := w.svc.GetTransfer(ctx, w.bob, pp.ID); !errors.Is(err, ErrNotFound) {
		t.Fatalf("bob private->private transfer: %v", err)
	}
	if got, err := w.svc.GetTransfer(ctx, w.alice, pp.ID); err != nil || got.FromTransaction.ID != pp.FromTransaction.ID {
		t.Fatalf("alice private->private: %v %+v", err, got)
	}

	// Cross-member private endpoints are rejected as plain 404.
	for name, in := range map[string]CreateTransferInput{
		"shared->bobPriv":    {FromAccountID: shared.ID, ToAccountID: bobPriv.ID, AmountMinor: 1, TransactionDate: "2026-03-05", IdempotencyKey: "wire-x1"},
		"alicePriv->bobPriv": {FromAccountID: alicePriv.ID, ToAccountID: bobPriv.ID, AmountMinor: 1, TransactionDate: "2026-03-05", IdempotencyKey: "wire-x2"},
		"bobPriv->alicePriv": {FromAccountID: bobPriv.ID, ToAccountID: alicePriv.ID, AmountMinor: 1, TransactionDate: "2026-03-05", IdempotencyKey: "wire-x3"},
	} {
		creator := w.alice
		if name == "bobPriv->alicePriv" {
			creator = w.bob
		}
		if _, _, err := w.svc.CreateTransfer(ctx, creator, in); !errors.Is(err, ErrNotFound) {
			t.Fatalf("%s: %v, want ErrNotFound (existence hiding)", name, err)
		}
	}

	// Single-leg edit/void attempts fail generically and write nothing.
	newAmt := int64(-701)
	if _, _, err := w.svc.UpdateTransaction(ctx, w.bob, sp.FromTransaction.ID, UpdateTransactionInput{AmountMinor: &newAmt, ExpectedRevision: 1, IdempotencyKey: "bob-edit-leg"}); !errors.Is(err, ErrInvalidState) {
		t.Fatalf("bob edit single leg: %v, want ErrInvalidState", err)
	}
	if _, _, err := w.svc.VoidTransaction(ctx, w.bob, sp.FromTransaction.ID, 1, "bob-void-leg"); !errors.Is(err, ErrInvalidState) {
		t.Fatalf("bob void single leg: %v, want ErrInvalidState", err)
	}
	ac, err := w.svc.GetAccount(ctx, w.alice, shared.ID)
	if err != nil {
		t.Fatal(err)
	}
	// 10000 opening -500 (ss) -700 (sp) +300 (ps); attempts changed nothing.
	if ac.BalanceMinor != 9100 {
		t.Fatalf("shared balance = %d, want 9100 (failed one-sided mutations must not write)", ac.BalanceMinor)
	}
}

func TestSingleLegListTypeFilterIsViewerAware(t *testing.T) {
	w := newWorld(t)
	ctx := context.Background()
	shared := mustAccount(t, w, w.alice, CreateAccountInput{Name: "Joint", Type: AccountChecking, Visibility: VisibilityShared, OpeningBalanceMinor: 10000})
	alicePriv := mustAccount(t, w, w.alice, CreateAccountInput{Name: "Alice priv", Type: AccountSavings, Visibility: VisibilityPrivate, OpeningBalanceMinor: 5000})

	sp, _, err := w.svc.CreateTransfer(ctx, w.alice, CreateTransferInput{
		FromAccountID: shared.ID, ToAccountID: alicePriv.ID, AmountMinor: 400,
		TransactionDate: "2026-04-01", IdempotencyKey: "filter-sp",
	})
	if err != nil {
		t.Fatal(err)
	}
	ps, _, err := w.svc.CreateTransfer(ctx, w.alice, CreateTransferInput{
		FromAccountID: alicePriv.ID, ToAccountID: shared.ID, AmountMinor: 250,
		TransactionDate: "2026-04-02", IdempotencyKey: "filter-ps",
	})
	if err != nil {
		t.Fatal(err)
	}

	bobTransferLegs, _, err := w.svc.ListTransactions(ctx, w.bob, TxnFilter{Type: TxnTransferLeg, Limit: 50})
	if err != nil {
		t.Fatal(err)
	}
	if ids := txnIDs(bobTransferLegs); ids[sp.FromTransaction.ID] || ids[ps.ToTransaction.ID] {
		t.Fatalf("bob type=transfer_leg must not select single legs: %v", ids)
	}
	bobExpenses, _, err := w.svc.ListTransactions(ctx, w.bob, TxnFilter{Type: TxnExpense, Limit: 50})
	if err != nil {
		t.Fatal(err)
	}
	if ids := txnIDs(bobExpenses); !ids[sp.FromTransaction.ID] {
		t.Fatalf("bob type=expense must include shared->private leg: %v", ids)
	}
	bobIncome, _, err := w.svc.ListTransactions(ctx, w.bob, TxnFilter{Type: TxnIncome, Limit: 50})
	if err != nil {
		t.Fatal(err)
	}
	if ids := txnIDs(bobIncome); !ids[ps.ToTransaction.ID] {
		t.Fatalf("bob type=income must include private->shared leg: %v", ids)
	}
	// Alice (both legs) still sees transfer_leg rows.
	aliceTransferLegs, _, err := w.svc.ListTransactions(ctx, w.alice, TxnFilter{Type: TxnTransferLeg, Limit: 50})
	if err != nil {
		t.Fatal(err)
	}
	ids := txnIDs(aliceTransferLegs)
	for _, want := range []string{sp.FromTransaction.ID, sp.ToTransaction.ID, ps.FromTransaction.ID, ps.ToTransaction.ID} {
		if !ids[want] {
			t.Fatalf("alice type=transfer_leg missing %s", want)
		}
	}
}

func TestSingleLegHTTPWireShapeRaw(t *testing.T) {
	w := newWorld(t)
	aliceCookie, aliceCSRF := loginCookies(t, w.handler, aliceLogin, alicePW)
	bobCookie, _ := loginCookies(t, w.handler, bobLogin, bobPW)

	mk := func(body, key string) map[string]any {
		rec := httpDo(t, w.handler, "POST", "/api/v1/finance/accounts", body, aliceCookie, aliceCSRF, key)
		if rec.Code != http.StatusCreated {
			t.Fatalf("create account: %d %s", rec.Code, rec.Body)
		}
		return decodeMap(t, rec)
	}
	sharedID := mk(`{"name":"Joint checking","type":"checking","visibility":"shared","openingBalanceMinor":100000}`, "wire-http-shared")["id"].(string)
	privID := mk(`{"name":"Alice secret savings","type":"savings","visibility":"private","openingBalanceMinor":42000}`, "wire-http-priv")["id"].(string)

	rec := httpDo(t, w.handler, "POST", "/api/v1/finance/transfers",
		`{"fromAccountId":"`+sharedID+`","toAccountId":"`+privID+`","amountMinor":50000,"transactionDate":"2026-05-01","description":"move"}`,
		aliceCookie, aliceCSRF, "wire-http-tr")
	if rec.Code != http.StatusCreated {
		t.Fatalf("transfer: %d %s", rec.Code, rec.Body)
	}
	tr := decodeMap(t, rec)
	transferID := tr["id"].(string)
	fromLegID := tr["fromTransaction"].(map[string]any)["id"].(string)
	toLegID := tr["toTransaction"].(map[string]any)["id"].(string)

	// Bob's raw single-leg DTO: plain expense, zero private leakage.
	rec = httpDo(t, w.handler, "GET", "/api/v1/finance/transactions/"+fromLegID, "", bobCookie, "", "")
	body := rec.Body.String()
	if rec.Code != http.StatusOK {
		t.Fatalf("bob leg: %d %s", rec.Code, body)
	}
	for _, leaked := range []string{"transfer_leg", transferID, privID, toLegID, "Alice secret savings", "counterpart"} {
		if strings.Contains(body, leaked) {
			t.Fatalf("bob leg wire leaked %q: %s", leaked, body)
		}
	}
	if !strings.Contains(body, `"type":"expense"`) || !strings.Contains(body, `"amountMinor":-50000`) {
		t.Fatalf("bob leg must be plain expense: %s", body)
	}
	// Filter selection must not re-identify the leg as a transfer.
	rec = httpDo(t, w.handler, "GET", "/api/v1/finance/transactions?type=transfer_leg", "", bobCookie, "", "")
	if strings.Contains(rec.Body.String(), fromLegID) {
		t.Fatalf("bob type filter leaked single leg: %s", rec.Body.String())
	}
	// Hidden transfer detail is byte-identical to a missing transfer.
	hidden := httpDo(t, w.handler, "GET", "/api/v1/finance/transfers/"+transferID, "", bobCookie, "", "")
	missing := httpDo(t, w.handler, "GET", "/api/v1/finance/transfers/no-such-transfer", "", bobCookie, "", "")
	if hidden.Code != missing.Code || hidden.Body.String() != missing.Body.String() {
		t.Fatalf("hidden vs missing transfer differ: %d %s vs %d %s", hidden.Code, hidden.Body, missing.Code, missing.Body)
	}
	// Hidden private leg is byte-identical to a missing transaction.
	hiddenLeg := httpDo(t, w.handler, "GET", "/api/v1/finance/transactions/"+toLegID, "", bobCookie, "", "")
	missingLeg := httpDo(t, w.handler, "GET", "/api/v1/finance/transactions/no-such-txn", "", bobCookie, "", "")
	if hiddenLeg.Code != missingLeg.Code || hiddenLeg.Body.String() != missingLeg.Body.String() {
		t.Fatalf("hidden vs missing leg differ: %d %s vs %d %s", hiddenLeg.Code, hiddenLeg.Body, missingLeg.Code, missingLeg.Body)
	}
}

func insertRawTransferLeg(t *testing.T, w *world, transferID, legID, accountID string, amount int64, date string) {
	t.Helper()
	_, err := w.db.ExecContext(context.Background(), `
		INSERT INTO finance_transactions (id, household_id, account_id, transfer_id, type,
			amount_minor, currency_code, transaction_date, description,
			created_by, updated_by, created_at, updated_at, revision)
		VALUES (?, ?, ?, ?, 'transfer_leg', ?, 'EUR', ?, 'raw',
			?, ?, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z', 1)`,
		legID, w.alice.HouseholdID, accountID, transferID, amount, date, w.alice.UserID, w.alice.UserID)
	if err != nil {
		t.Fatalf("insert raw leg %s: %v", legID, err)
	}
}

func insertRawTransfer(t *testing.T, w *world, transferID string) {
	t.Helper()
	_, err := w.db.ExecContext(context.Background(), `
		INSERT INTO finance_transfers (id, household_id, created_by, created_at, updated_at, voided_at)
		VALUES (?, ?, ?, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z', NULL)`,
		transferID, w.alice.HouseholdID, w.alice.UserID)
	if err != nil {
		t.Fatalf("insert raw transfer %s: %v", transferID, err)
	}
}

func TestMalformedTransferFailsClosed(t *testing.T) {
	w := newWorld(t)
	ctx := context.Background()
	shared := mustAccount(t, w, w.alice, CreateAccountInput{Name: "Joint", Type: AccountChecking, Visibility: VisibilityShared, OpeningBalanceMinor: 10000})
	shared2 := mustAccount(t, w, w.alice, CreateAccountInput{Name: "Joint2", Type: AccountSavings, Visibility: VisibilityShared})
	alicePriv := mustAccount(t, w, w.alice, CreateAccountInput{Name: "Alice priv", Type: AccountSavings, Visibility: VisibilityPrivate})

	// One-leg transfer (corrupt).
	insertRawTransfer(t, w, "malformed-single")
	insertRawTransferLeg(t, w, "malformed-single", "leg-single-shared", shared.ID, -4000, "2026-03-01")
	// Unequal pair (corrupt).
	insertRawTransfer(t, w, "malformed-unequal")
	insertRawTransferLeg(t, w, "malformed-unequal", "leg-unequal-shared", shared.ID, -3000, "2026-03-02")
	insertRawTransferLeg(t, w, "malformed-unequal", "leg-unequal-priv", alicePriv.ID, 2999, "2026-03-02")
	// Three-leg transfer (corrupt).
	insertRawTransfer(t, w, "malformed-three")
	insertRawTransferLeg(t, w, "malformed-three", "leg-three-shared", shared.ID, -100, "2026-03-03")
	insertRawTransferLeg(t, w, "malformed-three", "leg-three-priv", alicePriv.ID, 100, "2026-03-03")
	insertRawTransferLeg(t, w, "malformed-three", "leg-three-shared2", shared2.ID, 100, "2026-03-03")

	for _, legID := range []string{"leg-single-shared", "leg-unequal-shared", "leg-three-shared"} {
		for _, p := range []struct {
			name string
			id   string
		}{{"alice", w.alice.UserID}, {"bob", w.bob.UserID}} {
			principal := w.alice
			if p.name == "bob" {
				principal = w.bob
			}
			tx, err := w.svc.GetTransaction(ctx, principal, legID)
			if err != nil {
				t.Fatalf("%s malformed leg %s: %v", p.name, legID, err)
			}
			if tx.TransferID != "" || tx.Type != TxnExpense || tx.CounterpartAccountID != "" || tx.CounterpartTransactionID != "" {
				t.Fatalf("%s malformed leg must fail closed as plain expense: %+v", p.name, tx)
			}
		}
	}
	for _, tid := range []string{"malformed-single", "malformed-unequal", "malformed-three"} {
		if _, err := w.svc.GetTransfer(ctx, w.alice, tid); !errors.Is(err, ErrNotFound) {
			t.Fatalf("alice malformed transfer %s: %v, want ErrNotFound", tid, err)
		}
	}
	// Voiding a malformed leg writes nothing.
	if _, _, err := w.svc.VoidTransaction(ctx, w.alice, "leg-unequal-shared", 1, "void-malformed"); !errors.Is(err, ErrInvalidState) {
		t.Fatalf("void malformed leg: %v, want ErrInvalidState", err)
	}
	ac, err := w.svc.GetAccount(ctx, w.alice, shared.ID)
	if err != nil {
		t.Fatal(err)
	}
	if ac.BalanceMinor != 10000-4000-3000-100 {
		t.Fatalf("malformed legs must still count in derived balance, void must not write: balance=%d", ac.BalanceMinor)
	}
	page, _, err := w.svc.ListTransactions(ctx, w.bob, TxnFilter{Type: TxnTransferLeg, Limit: 50})
	if err != nil {
		t.Fatal(err)
	}
	for _, tx := range page {
		if strings.HasPrefix(tx.ID, "leg-") {
			t.Fatalf("bob transfer_leg filter selected malformed leg: %+v", tx)
		}
	}
}
