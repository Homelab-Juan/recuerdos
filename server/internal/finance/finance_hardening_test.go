package finance

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"sync"
	"testing"

	"recuerdos/internal/identity"
)

// --- aggregate differential -------------------------------------------

func TestAggregateDifferentialPrivateMutationsInvisibleToBob(t *testing.T) {
	w := newWorld(t)
	ctx := context.Background()
	aliceCookie, aliceCSRF := loginCookies(t, w.handler, aliceLogin, alicePW)
	bobCookie, _ := loginCookies(t, w.handler, bobLogin, bobPW)

	shared := mustAccount(t, w, w.alice, CreateAccountInput{Name: "Joint", Type: AccountChecking, Visibility: VisibilityShared, OpeningBalanceMinor: 100000})
	alicePriv := mustAccount(t, w, w.alice, CreateAccountInput{Name: "Alice priv", Type: AccountSavings, Visibility: VisibilityPrivate, OpeningBalanceMinor: 5000})
	alicePriv2 := mustAccount(t, w, w.alice, CreateAccountInput{Name: "Alice priv2", Type: AccountCash, Visibility: VisibilityPrivate})
	bobPriv := mustAccount(t, w, w.bob, CreateAccountInput{Name: "Bob priv", Type: AccountCash, Visibility: VisibilityPrivate, OpeningBalanceMinor: 3000})
	_ = bobPriv
	_, _ = aliceCookie, aliceCSRF

	// Shared vocabulary exists before the snapshot (households start
	// with no seeded categories since 2026-12-13).
	food, err := w.svc.CreateCategory(ctx, w.alice, CreateCategoryInput{Name: "Food & drink", Kind: KindExpense})
	if err != nil {
		t.Fatal(err)
	}
	foodID := food.ID

	paths := []string{
		"/api/v1/finance/accounts?archived=true",
		"/api/v1/finance/transactions?limit=200",
		"/api/v1/finance/summary",
		"/api/v1/finance/summary?from=2026-01-01&to=2026-12-31",
		"/api/v1/finance/categories",
		"/api/v1/finance/payees",
		"/api/v1/finance/category-groups",
	}
	snapshot := func() map[string]string {
		out := map[string]string{}
		for _, p := range paths {
			rec := httpDo(t, w.handler, "GET", p, "", bobCookie, "", "")
			if rec.Code != http.StatusOK {
				t.Fatalf("snapshot %s: %d %s", p, rec.Code, rec.Body)
			}
			out[p] = rec.Body.String()
		}
		// Pagination: first page + cursor follow.
		rec := httpDo(t, w.handler, "GET", "/api/v1/finance/transactions?limit=2", "", bobCookie, "", "")
		out["page1"] = rec.Body.String()
		return out
	}
	before := snapshot()

	// Phase A: private-only mutations by Alice and Bob.
	privPayee, err := w.svc.CreatePayee(ctx, w.alice, CreatePayeeInput{Name: "Alice secret shop", Scope: VisibilityPrivate})
	if err != nil {
		t.Fatal(err)
	}
	mustTxn(t, w, w.alice, CreateTransactionInput{
		AccountID: alicePriv.ID, Type: TxnExpense, AmountMinor: -77700,
		TransactionDate: "2026-05-03", CategoryID: foodID, PayeeID: privPayee.ID, Description: "secret spend",
	})
	if _, _, err := w.svc.CreateTransfer(ctx, w.alice, CreateTransferInput{
		FromAccountID: alicePriv.ID, ToAccountID: alicePriv2.ID, AmountMinor: 1234,
		TransactionDate: "2026-05-04", IdempotencyKey: "diff-pp",
	}); err != nil {
		t.Fatal(err)
	}
	afterA := snapshot()
	for _, p := range paths {
		if afterA[p] != before[p] {
			t.Fatalf("phase A: bob-visible %s changed after private-only mutations\nbefore: %s\nafter:  %s", p, before[p], afterA[p])
		}
	}
	if afterA["page1"] != before["page1"] {
		t.Fatalf("phase A: bob pagination changed after private mutations\nbefore: %s\nafter:  %s", before["page1"], afterA["page1"])
	}

	// Phase B: new shared category used only privately. The category
	// *name* is shared household vocabulary (Bob's category list may
	// change), but no amounts/rows may appear in Bob's aggregates.
	seasonal, err := w.svc.CreateCategory(ctx, w.alice, CreateCategoryInput{Name: "Seasonal treats", Kind: KindExpense})
	if err != nil {
		t.Fatal(err)
	}
	mustTxn(t, w, w.alice, CreateTransactionInput{
		AccountID: alicePriv.ID, Type: TxnExpense, AmountMinor: -4242,
		TransactionDate: "2026-05-05", CategoryID: seasonal.ID, Description: "secret seasonal",
	})
	afterB := snapshot()
	for _, p := range []string{
		"/api/v1/finance/accounts?archived=true",
		"/api/v1/finance/transactions?limit=200",
		"/api/v1/finance/summary",
		"/api/v1/finance/summary?from=2026-01-01&to=2026-12-31",
		"/api/v1/finance/payees",
		"/api/v1/finance/category-groups",
	} {
		if afterB[p] != before[p] {
			t.Fatalf("phase B: bob-visible %s changed after private use of new category", p)
		}
	}
	if !strings.Contains(afterB["/api/v1/finance/categories"], "Seasonal treats") {
		t.Fatalf("phase B: shared vocabulary category should list for bob (accepted)")
	}
	if strings.Contains(afterB["/api/v1/finance/summary?from=2026-01-01&to=2026-12-31"], seasonal.ID) ||
		strings.Contains(afterB["/api/v1/finance/summary?from=2026-01-01&to=2026-12-31"], "4242") {
		t.Fatalf("phase B: bob summary leaked private seasonal spend")
	}

	// Phase C: shared -> private transfer legitimately changes Bob's
	// shared totals, nothing else.
	tr, _, err := w.svc.CreateTransfer(ctx, w.alice, CreateTransferInput{
		FromAccountID: shared.ID, ToAccountID: alicePriv.ID, AmountMinor: 5000,
		TransactionDate: "2026-05-10", Description: "move", IdempotencyKey: "diff-sp",
	})
	if err != nil {
		t.Fatal(err)
	}
	afterC := snapshot()
	sumBody := afterC["/api/v1/finance/summary"]
	for _, leaked := range []string{alicePriv.ID, tr.ID, tr.ToTransaction.ID, "Alice priv", "Alice secret shop", privPayee.ID} {
		if strings.Contains(sumBody, leaked) || strings.Contains(afterC["/api/v1/finance/transactions?limit=200"], leaked) ||
			strings.Contains(afterC["/api/v1/finance/accounts?archived=true"], leaked) {
			t.Fatalf("phase C: bob response leaked %q", leaked)
		}
	}
	if !strings.Contains(afterC["/api/v1/finance/transactions?limit=200"], tr.FromTransaction.ID) {
		t.Fatalf("phase C: bob must see the shared leg itself")
	}
	rec := httpDo(t, w.handler, "GET", "/api/v1/finance/summary", "", bobCookie, "", "")
	sum := decodeMap(t, rec)
	// Bob's private balance stays exactly his own opening 3000 —
	// Alice's private side contributes nothing.
	if sum["privateBalanceMinor"].(float64) != 3000 || sum["sharedBalanceMinor"].(float64) != 95000 {
		t.Fatalf("phase C bob summary = %v, want shared 95000 private(own) 3000", sum)
	}
}

// --- IDOR / existence hiding over HTTP ---------------------------------

func TestIDORExistenceHidingHTTP(t *testing.T) {
	w := newWorld(t)
	ctx := context.Background()
	aliceCookie, aliceCSRF := loginCookies(t, w.handler, aliceLogin, alicePW)
	bobCookie, bobCSRF := loginCookies(t, w.handler, bobLogin, bobPW)
	_ = aliceCookie

	shared := mustAccount(t, w, w.alice, CreateAccountInput{Name: "Joint", Type: AccountChecking, Visibility: VisibilityShared, OpeningBalanceMinor: 10000})
	alicePriv := mustAccount(t, w, w.alice, CreateAccountInput{Name: "Alice priv", Type: AccountSavings, Visibility: VisibilityPrivate})
	privTxn := mustTxn(t, w, w.alice, CreateTransactionInput{
		AccountID: alicePriv.ID, Type: TxnExpense, AmountMinor: -999,
		TransactionDate: "2026-06-01", Description: "hidden",
	})
	privPayee, err := w.svc.CreatePayee(ctx, w.alice, CreatePayeeInput{Name: "Hidden shop", Scope: VisibilityPrivate})
	if err != nil {
		t.Fatal(err)
	}
	tr, _, err := w.svc.CreateTransfer(ctx, w.alice, CreateTransferInput{
		FromAccountID: shared.ID, ToAccountID: alicePriv.ID, AmountMinor: 100,
		TransactionDate: "2026-06-02", IdempotencyKey: "idor-tr",
	})
	if err != nil {
		t.Fatal(err)
	}
	// A category in another household (raw rows; household must exist).
	ts := "2026-01-01T00:00:00Z"
	if _, err := w.db.ExecContext(ctx, `INSERT INTO households (id, name, created_at, updated_at) VALUES ('hx','Other',?,?)`, ts, ts); err != nil {
		t.Fatal(err)
	}
	if _, err := w.db.ExecContext(ctx, `INSERT INTO finance_categories (id, household_id, name, kind, created_by, updated_by, created_at, updated_at) VALUES ('cx-other','hx','OtherHH','expense',?,?,?,?)`, w.alice.UserID, w.alice.UserID, ts, ts); err != nil {
		t.Fatal(err)
	}

	pairs := []struct {
		name   string
		method string
		hidden string
		miss   string
		body   string
		csrf   bool
		idem   string
	}{
		{"get account", "GET", "/api/v1/finance/accounts/" + alicePriv.ID, "/api/v1/finance/accounts/no-such-account", "", false, ""},
		{"patch account", "PATCH", "/api/v1/finance/accounts/" + alicePriv.ID, "/api/v1/finance/accounts/no-such-account", `{"name":"x","expectedRevision":1}`, true, ""},
		{"archive account", "POST", "/api/v1/finance/accounts/" + alicePriv.ID + "/archive", "/api/v1/finance/accounts/no-such-account/archive", `{"expectedRevision":1}`, true, ""},
		{"get txn", "GET", "/api/v1/finance/transactions/" + privTxn.ID, "/api/v1/finance/transactions/no-such-txn", "", false, ""},
		{"patch txn", "PATCH", "/api/v1/finance/transactions/" + privTxn.ID, "/api/v1/finance/transactions/no-such-txn", `{"amountMinor":-1,"expectedRevision":1}`, true, "idor-patch-txn"},
		{"delete txn", "DELETE", "/api/v1/finance/transactions/" + privTxn.ID, "/api/v1/finance/transactions/no-such-txn", `{"expectedRevision":1}`, true, "idor-delete-txn"},
		{"get transfer", "GET", "/api/v1/finance/transfers/" + tr.ID, "/api/v1/finance/transfers/no-such-transfer", "", false, ""},
		{"patch payee", "PATCH", "/api/v1/finance/payees/" + privPayee.ID, "/api/v1/finance/payees/no-such-payee", `{"name":"x","expectedRevision":1}`, true, ""},
	}
	for _, tc := range pairs {
		csrf := ""
		if tc.csrf {
			csrf = bobCSRF
		}
		hidden := httpDo(t, w.handler, tc.method, tc.hidden, tc.body, bobCookie, csrf, tc.idem)
		missing := httpDo(t, w.handler, tc.method, tc.miss, tc.body, bobCookie, csrf, tc.idem)
		if hidden.Code != http.StatusNotFound || missing.Code != http.StatusNotFound || hidden.Body.String() != missing.Body.String() {
			t.Fatalf("%s: hidden (%d %s) != missing (%d %s)", tc.name, hidden.Code, hidden.Body, missing.Code, missing.Body)
		}
	}

	// Validation-path oracles: hidden vs missing references are identical.
	bodyFor := func(acct, payee, cat string) string {
		return fmt.Sprintf(`{"accountId":%q,"type":"expense","amountMinor":-100,"transactionDate":"2026-06-05","payeeId":%q,"categoryId":%q}`, acct, payee, cat)
	}
	cases := []struct {
		name string
		a, b string
	}{
		{"create txn hidden account",
			bodyFor(alicePriv.ID, "", ""), bodyFor("no-such-account", "", "")},
		{"create txn hidden payee",
			bodyFor(shared.ID, privPayee.ID, ""), bodyFor(shared.ID, "no-such-payee", "")},
		{"create txn other-household category",
			bodyFor(shared.ID, "", "cx-other"), bodyFor(shared.ID, "", "no-such-category")},
	}
	for i, tc := range cases {
		ra := httpDo(t, w.handler, "POST", "/api/v1/finance/transactions", tc.a, bobCookie, bobCSRF, fmt.Sprintf("idor-a-%d", i))
		rb := httpDo(t, w.handler, "POST", "/api/v1/finance/transactions", tc.b, bobCookie, bobCSRF, fmt.Sprintf("idor-b-%d", i))
		if ra.Code != rb.Code || ra.Body.String() != rb.Body.String() {
			t.Fatalf("%s: hidden (%d %s) != missing (%d %s)", tc.name, ra.Code, ra.Body, rb.Code, rb.Body)
		}
	}
	// Transfer creation to a hidden destination == to a missing one.
	ta := httpDo(t, w.handler, "POST", "/api/v1/finance/transfers",
		`{"fromAccountId":"`+shared.ID+`","toAccountId":"`+alicePriv.ID+`","amountMinor":1,"transactionDate":"2026-06-06"}`,
		bobCookie, bobCSRF, "idor-ta")
	tb := httpDo(t, w.handler, "POST", "/api/v1/finance/transfers",
		`{"fromAccountId":"`+shared.ID+`","toAccountId":"no-such-account","amountMinor":1,"transactionDate":"2026-06-06"}`,
		bobCookie, bobCSRF, "idor-tb")
	if ta.Code != tb.Code || ta.Body.String() != tb.Body.String() {
		t.Fatalf("transfer hidden destination differs: %d %s vs %d %s", ta.Code, ta.Body, tb.Code, tb.Body)
	}
	// List filters on hidden IDs == on missing IDs (empty, 200).
	for _, q := range []string{"accountId=" + alicePriv.ID, "payeeId=" + privPayee.ID, "categoryId=cx-other"} {
		parts := strings.SplitN(q, "=", 2)
		ra := httpDo(t, w.handler, "GET", "/api/v1/finance/transactions?"+q, "", bobCookie, "", "")
		rb := httpDo(t, w.handler, "GET", "/api/v1/finance/transactions?"+parts[0]+"=no-such-"+parts[0], "", bobCookie, "", "")
		if ra.Code != http.StatusOK || rb.Code != http.StatusOK || ra.Body.String() != rb.Body.String() {
			t.Fatalf("filter %s: hidden (%d %s) != missing (%d %s)", q, ra.Code, ra.Body, rb.Code, rb.Body)
		}
	}
	_ = aliceCSRF
}

func TestCrossHouseholdPrincipalServiceIsolation(t *testing.T) {
	w := newWorld(t)
	ctx := context.Background()
	shared := mustAccount(t, w, w.alice, CreateAccountInput{Name: "Joint", Type: AccountChecking, Visibility: VisibilityShared, OpeningBalanceMinor: 5000})
	priv := mustAccount(t, w, w.alice, CreateAccountInput{Name: "Priv", Type: AccountCash, Visibility: VisibilityPrivate})
	tx := mustTxn(t, w, w.alice, CreateTransactionInput{AccountID: shared.ID, Type: TxnIncome, AmountMinor: 100, TransactionDate: "2026-06-01"})

	other := &identity.Principal{UserID: "ux", LoginName: "other", HouseholdID: "hx-other", Role: "owner"}
	if accts, err := w.svc.ListAccounts(ctx, other, true); err != nil || len(accts) != 0 {
		t.Fatalf("other household accounts = %v %v", accts, err)
	}
	if _, err := w.svc.GetAccount(ctx, other, shared.ID); !errors.Is(err, ErrNotFound) {
		t.Fatalf("other get shared account: %v", err)
	}
	if _, err := w.svc.GetAccount(ctx, other, "no-such"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("other get missing account: %v", err)
	}
	if _, err := w.svc.GetTransaction(ctx, other, tx.ID); !errors.Is(err, ErrNotFound) {
		t.Fatalf("other get txn: %v", err)
	}
	page, _, err := w.svc.ListTransactions(ctx, other, TxnFilter{Limit: 50})
	if err != nil || len(page) != 0 {
		t.Fatalf("other list = %v (n=%d)", err, len(page))
	}
	sum, err := w.svc.Summary(ctx, other, "", "")
	if err != nil || sum.TotalBalanceMinor != 0 || sum.SharedBalanceMinor != 0 || sum.PrivateBalanceMinor != 0 {
		t.Fatalf("other summary = %+v %v", sum, err)
	}
	if _, _, err := w.svc.CreateTransaction(ctx, other, CreateTransactionInput{
		AccountID: shared.ID, Type: TxnExpense, AmountMinor: -1,
		TransactionDate: "2026-06-02", IdempotencyKey: "xhh-1",
	}); !errors.Is(err, ErrNotFound) {
		t.Fatalf("other create txn on h1 account: %v", err)
	}
	if _, err := w.svc.GetAccount(ctx, other, priv.ID); !errors.Is(err, ErrNotFound) {
		t.Fatalf("other get private account: %v", err)
	}
}

// --- revocation / principal context over HTTP --------------------------

func TestFinanceRevocationAndPrincipalContext(t *testing.T) {
	w := newWorld(t)
	ctx := context.Background()
	aliceCookie, aliceCSRF := loginCookies(t, w.handler, aliceLogin, alicePW)
	bobCookie, bobCSRF := loginCookies(t, w.handler, bobLogin, bobPW)
	shared := mustAccount(t, w, w.alice, CreateAccountInput{Name: "Joint", Type: AccountChecking, Visibility: VisibilityShared})
	_ = shared

	getAccounts := func(cookie string) int {
		return httpDo(t, w.handler, "GET", "/api/v1/finance/accounts", "", cookie, "", "").Code
	}
	if getAccounts(bobCookie) != http.StatusOK {
		t.Fatalf("bob initial finance access must work")
	}
	// Logout kills the session for finance immediately.
	if rec := httpDo(t, w.handler, "POST", "/api/v1/auth/logout", "", bobCookie, bobCSRF, ""); rec.Code != http.StatusOK {
		t.Fatalf("logout: %d %s", rec.Code, rec.Body)
	}
	if getAccounts(bobCookie) != http.StatusUnauthorized {
		t.Fatalf("finance after logout must be 401")
	}
	// Fresh login works; membership revocation kills it at once.
	bobCookie2, _ := loginCookies(t, w.handler, bobLogin, bobPW)
	if getAccounts(bobCookie2) != http.StatusOK {
		t.Fatalf("bob re-login finance must work")
	}
	if rec := httpDo(t, w.handler, "DELETE", "/api/v1/household/members/"+w.bob.MembershipID, "", aliceCookie, aliceCSRF, ""); rec.Code != http.StatusOK {
		t.Fatalf("revoke bob: %d %s", rec.Code, rec.Body)
	}
	if getAccounts(bobCookie2) != http.StatusUnauthorized {
		t.Fatalf("finance after membership revocation must be 401")
	}
	if rec := httpDo(t, w.handler, "GET", "/api/v1/finance/summary", "", bobCookie2, "", ""); rec.Code != http.StatusUnauthorized {
		t.Fatalf("summary after revocation must be 401, got %d", rec.Code)
	}
	if getAccounts(aliceCookie) != http.StatusOK {
		t.Fatalf("alice finance must be unaffected")
	}

	// Password change revokes other sessions (finance included).
	aliceCookie2, _ := loginCookies(t, w.handler, aliceLogin, alicePW)
	if getAccounts(aliceCookie2) != http.StatusOK {
		t.Fatalf("alice second session must work")
	}
	rec := httpDo(t, w.handler, "POST", "/api/v1/auth/password",
		`{"currentPassword":"`+alicePW+`","newPassword":"alice-new-password-123"}`, aliceCookie, aliceCSRF, "")
	if rec.Code != http.StatusOK {
		t.Fatalf("password change: %d %s", rec.Code, rec.Body)
	}
	if getAccounts(aliceCookie2) != http.StatusUnauthorized {
		t.Fatalf("other session must be revoked after password change")
	}
	// Disabled user: existing session loses finance access immediately.
	aliceCookie3, _ := loginCookies(t, w.handler, aliceLogin, "alice-new-password-123")
	if getAccounts(aliceCookie3) != http.StatusOK {
		t.Fatalf("alice relogin must work")
	}
	if _, err := w.db.ExecContext(ctx, `UPDATE users SET state='disabled' WHERE id=?`, w.alice.UserID); err != nil {
		t.Fatal(err)
	}
	if getAccounts(aliceCookie3) != http.StatusUnauthorized {
		t.Fatalf("finance for disabled user must be 401")
	}
}

// --- concurrent transfer races ------------------------------------------

func TestConcurrentTransferIdempotencyAndVoidRace(t *testing.T) {
	w := newWorld(t)
	ctx := context.Background()
	shared := mustAccount(t, w, w.alice, CreateAccountInput{Name: "Joint", Type: AccountChecking, Visibility: VisibilityShared, OpeningBalanceMinor: 10000})
	priv := mustAccount(t, w, w.alice, CreateAccountInput{Name: "Priv", Type: AccountSavings, Visibility: VisibilityPrivate})

	var wg sync.WaitGroup
	results := make([]string, 8)
	errs := make(chan error, 8)
	for i := range 8 {
		wg.Add(1)
		go func(slot int) {
			defer wg.Done()
			tr, _, err := w.svc.CreateTransfer(ctx, w.alice, CreateTransferInput{
				FromAccountID: shared.ID, ToAccountID: priv.ID, AmountMinor: 4000,
				TransactionDate: "2026-07-01", IdempotencyKey: "race-transfer",
			})
			if err == nil {
				results[slot] = tr.ID
			}
			errs <- err
		}(i)
	}
	wg.Wait()
	close(errs)
	for err := range errs {
		if err != nil {
			t.Fatalf("concurrent transfer create: %v", err)
		}
	}
	for _, id := range results {
		if id == "" || id != results[0] {
			t.Fatalf("concurrent transfers diverged: %v", results)
		}
	}
	ac, _ := w.svc.GetAccount(ctx, w.alice, shared.ID)
	if ac.BalanceMinor != 6000 {
		t.Fatalf("shared balance after race = %d, want 6000 (exactly once)", ac.BalanceMinor)
	}

	// Concurrent independent voids (distinct keys — a shared key would
	// replay, ADR 0011 D3): exactly one wins; transfer ends voided once.
	fromLeg := ""
	if tr, err := w.svc.GetTransfer(ctx, w.alice, results[0]); err == nil {
		fromLeg = tr.FromTransaction.ID
	}
	if fromLeg == "" {
		t.Fatal("transfer legs not loadable")
	}
	var wg2 sync.WaitGroup
	successes := make(chan bool, 8)
	for i := range 8 {
		wg2.Add(1)
		go func(i int) {
			defer wg2.Done()
			_, _, err := w.svc.VoidTransaction(ctx, w.alice, fromLeg, 1, fmt.Sprintf("race-void-%d", i))
			successes <- err == nil
		}(i)
	}
	wg2.Wait()
	close(successes)
	wins := 0
	for s := range successes {
		if s {
			wins++
		}
	}
	if wins != 1 {
		t.Fatalf("concurrent voids: %d winners, want exactly 1", wins)
	}
	ac, _ = w.svc.GetAccount(ctx, w.alice, shared.ID)
	privAc, _ := w.svc.GetAccount(ctx, w.alice, priv.ID)
	if ac.BalanceMinor != 10000 || privAc.BalanceMinor != 0 {
		t.Fatalf("after void race balances shared=%d priv=%d", ac.BalanceMinor, privAc.BalanceMinor)
	}
}
