package finance

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"testing"
	"time"

	"recuerdos/internal/identity"
)

func setClock(w *world, date string) {
	d, err := time.Parse("2006-01-02", date)
	if err != nil {
		panic(err)
	}
	// Midday UTC so the calendar date is unambiguous.
	ts := d.Add(12 * time.Hour)
	w.svc.now = func() time.Time { return ts }
}

func int64p(v int64) *int64 { return &v }
func intp(v int) *int       { return &v }
func boolp(v bool) *bool    { return &v }
func strp(v string) *string { return &v }

func mustCredit(t *testing.T, w *world, p *identity.Principal, in CreateAccountInput) Account {
	t.Helper()
	if in.IdempotencyKey == "" {
		in.IdempotencyKey = "credit-" + in.Name + "-" + p.LoginName
	}
	ac, replayed, err := w.svc.CreateAccount(context.Background(), p, in)
	if err != nil {
		t.Fatalf("create credit account %+v: %v", in, err)
	}
	if replayed {
		t.Fatalf("unexpected replay for %s", in.Name)
	}
	return ac
}

func creditInput(name, paymentID string) CreateAccountInput {
	return CreateAccountInput{
		Name: name, Type: AccountCredit, Visibility: VisibilityShared,
		CreditLimitMinor: int64p(100000), PaymentAccountID: paymentID,
		ClosingDay: intp(26), PaymentDelayDays: intp(5), AutoSettle: boolp(true),
	}
}

func mustExpense(t *testing.T, w *world, p *identity.Principal, in CreateTransactionInput) Transaction {
	t.Helper()
	return mustTxn(t, w, p, in)
}

func TestCreditAccountCreationValidation(t *testing.T) {
	w := newWorld(t)
	ctx := context.Background()
	setClock(w, "2026-12-01")
	pay := mustAccount(t, w, w.alice, CreateAccountInput{Name: "Pay acct", Type: AccountChecking, Visibility: VisibilityShared, OpeningBalanceMinor: 200000})
	card := mustCredit(t, w, w.alice, creditInput("Card", pay.ID))
	if !card.IsCredit() || *card.CreditLimitMinor != 100000 || *card.ClosingDay != 26 || *card.PaymentDelayDays != 5 || !card.AutoSettle {
		t.Fatalf("credit config not stored: %+v", card)
	}

	bad := []struct {
		name string
		mut  func(*CreateAccountInput)
	}{
		{"missing limit", func(in *CreateAccountInput) { in.CreditLimitMinor = nil }},
		{"zero limit", func(in *CreateAccountInput) { in.CreditLimitMinor = int64p(0) }},
		{"negative limit", func(in *CreateAccountInput) { in.CreditLimitMinor = int64p(-5) }},
		{"missing payment", func(in *CreateAccountInput) { in.PaymentAccountID = "" }},
		{"unknown payment", func(in *CreateAccountInput) { in.PaymentAccountID = "nope" }},
		{"payment is itself", func(in *CreateAccountInput) { in.ID = "selfcard"; in.PaymentAccountID = "selfcard" }},
		{"closing 0", func(in *CreateAccountInput) { in.ClosingDay = intp(0) }},
		{"closing 32", func(in *CreateAccountInput) { in.ClosingDay = intp(32) }},
		{"missing closing", func(in *CreateAccountInput) { in.ClosingDay = nil }},
		{"delay -1", func(in *CreateAccountInput) { in.PaymentDelayDays = intp(-1) }},
		{"delay 61", func(in *CreateAccountInput) { in.PaymentDelayDays = intp(61) }},
		{"payment is a credit account", func(in *CreateAccountInput) { in.PaymentAccountID = card.ID }},
	}
	for i, b := range bad {
		in := creditInput("Bad", pay.ID)
		in.IdempotencyKey = "bad-credit-" + strings.ReplaceAll(b.name, " ", "-")
		b.mut(&in)
		if _, _, err := w.svc.CreateAccount(ctx, w.alice, in); !errors.Is(err, ErrValidation) {
			t.Fatalf("%s (#%d): err = %v, want validation", b.name, i, err)
		}
	}
	// Credit fields on an asset account are rejected.
	if _, _, err := w.svc.CreateAccount(ctx, w.alice, CreateAccountInput{
		Name: "Bad asset", Type: AccountChecking, Visibility: VisibilityShared,
		CreditLimitMinor: int64p(1000), IdempotencyKey: "asset-credit-fields",
	}); !errors.Is(err, ErrValidation) {
		t.Fatalf("asset with credit fields: %v", err)
	}
	// Bob cannot link Alice's private payment account (invisible).
	privPay := mustAccount(t, w, w.alice, CreateAccountInput{Name: "Alice private pay", Type: AccountChecking, Visibility: VisibilityPrivate})
	in := creditInput("Bob card", privPay.ID)
	in.IdempotencyKey = "bob-card-privpay"
	if _, _, err := w.svc.CreateAccount(ctx, w.bob, in); !errors.Is(err, ErrValidation) {
		t.Fatalf("bob linking alice private pay: %v", err)
	}
	// Update: credit fields on a checking account rejected.
	if _, err := w.svc.UpdateAccount(ctx, w.alice, pay.ID, UpdateAccountInput{
		CreditLimitMinor: int64p(5000), ExpectedRevision: pay.Revision,
	}); !errors.Is(err, ErrValidation) {
		t.Fatalf("update checking with credit fields: %v", err)
	}
	// Update: valid credit config change applies; invalid rejected.
	upd, err := w.svc.UpdateAccount(ctx, w.alice, card.ID, UpdateAccountInput{
		CreditLimitMinor: int64p(120000), ClosingDay: intp(10), ExpectedRevision: card.Revision,
	})
	if err != nil || *upd.CreditLimitMinor != 120000 || *upd.ClosingDay != 10 {
		t.Fatalf("credit update: %+v %v", upd, err)
	}
	if _, err := w.svc.UpdateAccount(ctx, w.alice, card.ID, UpdateAccountInput{
		PaymentAccountID: strp(card.ID), ExpectedRevision: upd.Revision,
	}); !errors.Is(err, ErrValidation) {
		t.Fatalf("update payment=self: %v", err)
	}
}

func TestCreditAvailableAndOverLimit(t *testing.T) {
	w := newWorld(t)
	setClock(w, "2026-12-01")
	pay := mustAccount(t, w, w.alice, CreateAccountInput{Name: "Pay", Type: AccountChecking, Visibility: VisibilityShared, OpeningBalanceMinor: 500000})
	card := mustCredit(t, w, w.alice, creditInput("Card", pay.ID))
	mustExpense(t, w, w.alice, CreateTransactionInput{AccountID: card.ID, Type: TxnExpense, AmountMinor: -120000, TransactionDate: "2026-12-10", Description: "Big purchase", IdempotencyKey: "big1"})
	ac, err := w.svc.GetAccount(context.Background(), w.alice, card.ID)
	if err != nil {
		t.Fatal(err)
	}
	if ac.OutstandingMinor() != 120000 {
		t.Fatalf("outstanding = %d", ac.OutstandingMinor())
	}
	if v, _ := ac.AvailableCreditMinor(); v != 0 {
		t.Fatalf("available = %d, want 0 over limit", v)
	}
	if v, _ := ac.OverLimitMinor(); v != 20000 {
		t.Fatalf("over limit = %d, want 20000", v)
	}
	if v, _ := ac.UsedCreditMinor(); v != 100000 {
		t.Fatalf("used = %d, want cap 100000", v)
	}
	// Refund (income) restores availability.
	mustTxn(t, w, w.alice, CreateTransactionInput{AccountID: card.ID, Type: TxnIncome, AmountMinor: 50000, TransactionDate: "2026-12-11", Description: "Refund", IdempotencyKey: "ref1"})
	ac, _ = w.svc.GetAccount(context.Background(), w.alice, card.ID)
	if v, _ := ac.AvailableCreditMinor(); v != 30000 {
		t.Fatalf("available after refund = %d, want 30000", v)
	}
}

func setupCardWorld(t *testing.T, payMinor int64) (*world, Account, Account) {
	t.Helper()
	w := newWorld(t)
	setClock(w, "2026-12-01")
	pay := mustAccount(t, w, w.alice, CreateAccountInput{Name: "Pay", Type: AccountChecking, Visibility: VisibilityShared, OpeningBalanceMinor: payMinor})
	card := mustCredit(t, w, w.alice, creditInput("Card", pay.ID))
	return w, pay, card
}

func cardPurchase(t *testing.T, w *world, cardID, id, date, desc string, minor int64) Transaction {
	t.Helper()
	return mustExpense(t, w, w.alice, CreateTransactionInput{
		ID: id, AccountID: cardID, Type: TxnExpense, AmountMinor: minor,
		TransactionDate: date, Description: desc, IdempotencyKey: "purch-" + id,
	})
}

func TestStatementGenerationAndCutoff(t *testing.T) {
	w, _, card := setupCardWorld(t, 200000)
	ctx := context.Background()
	cardPurchase(t, w, card.ID, "t-dec10", "2026-12-10", "Groceries", -8000)
	cardPurchase(t, w, card.ID, "t-dec24", "2026-12-24", "Train ticket", -2000)
	late := cardPurchase(t, w, card.ID, "t-dec29", "2026-12-29", "Late posting", -3000)

	setClock(w, "2026-12-29") // after effective close Mon 28 Dec
	stmts, err := w.svc.ListStatements(ctx, w.alice, card.ID)
	if err != nil {
		t.Fatal(err)
	}
	if len(stmts) != 1 {
		t.Fatalf("statements = %+v, want 1", stmts)
	}
	st := stmts[0]
	if st.NominalCloseDate != "2026-12-26" || st.EffectiveCloseDate != "2026-12-28" || st.ScheduledPaymentDate != "2027-01-02" {
		t.Fatalf("dates = %s/%s/%s", st.NominalCloseDate, st.EffectiveCloseDate, st.ScheduledPaymentDate)
	}
	if st.AmountDueMinor != 10000 || st.ChargesMinor != 10000 || st.CreditsMinor != 0 {
		t.Fatalf("due = %d charges %d credits %d, want 10000/10000/0", st.AmountDueMinor, st.ChargesMinor, st.CreditsMinor)
	}
	if st.CutoffTransactionID != "t-dec24" {
		t.Fatalf("cutoff = %q, want t-dec24", st.CutoffTransactionID)
	}
	detail, err := w.svc.GetStatementDetail(ctx, w.alice, st.ID)
	if err != nil {
		t.Fatal(err)
	}
	if len(detail.Items) != 2 || len(detail.CarriedForward) != 1 || detail.CarriedForward[0].ID != late.ID {
		t.Fatalf("items %d carried %+v", len(detail.Items), detail.CarriedForward)
	}
	cov := detail.Coverage
	if !cov.PaymentAccountVisible || cov.PaymentAccountBalanceMinor != 200000 || cov.AmountDueMinor != 10000 || cov.ProjectedRemainingMinor != 190000 {
		t.Fatalf("coverage = %+v", cov)
	}

	// Extend cutoff to the Dec 29 transaction.
	adj, replayed, err := w.svc.AdjustCutoff(ctx, w.alice, st.ID, AdjustCutoffInput{
		LastIncludedTransactionID: strp(late.ID), ExpectedRevision: st.Revision, IdempotencyKey: "cut-1",
	})
	if err != nil || replayed {
		t.Fatalf("adjust later: %+v replayed=%v err=%v", adj, replayed, err)
	}
	if adj.AmountDueMinor != 13000 || adj.CutoffTransactionID != late.ID {
		t.Fatalf("extended due = %d cutoff %s", adj.AmountDueMinor, adj.CutoffTransactionID)
	}
	// Faithful replay with the same key returns the same statement.
	adj2, replayed, err := w.svc.AdjustCutoff(ctx, w.alice, st.ID, AdjustCutoffInput{
		LastIncludedTransactionID: strp(late.ID), ExpectedRevision: st.Revision, IdempotencyKey: "cut-1",
	})
	if err != nil || !replayed || adj2.AmountDueMinor != 13000 {
		t.Fatalf("replay: %+v replayed=%v err=%v", adj2, replayed, err)
	}
	// Shrink back to Dec 24, then to Dec 10, then to none.
	adj, _, err = w.svc.AdjustCutoff(ctx, w.alice, st.ID, AdjustCutoffInput{
		LastIncludedTransactionID: strp("t-dec24"), ExpectedRevision: adj.Revision, IdempotencyKey: "cut-2",
	})
	if err != nil || adj.AmountDueMinor != 10000 {
		t.Fatalf("shrink to dec24: %+v %v", adj, err)
	}
	adj, _, err = w.svc.AdjustCutoff(ctx, w.alice, st.ID, AdjustCutoffInput{
		LastIncludedTransactionID: strp(""), ExpectedRevision: adj.Revision, IdempotencyKey: "cut-3",
	})
	if err != nil || adj.AmountDueMinor != 0 || adj.CutoffTransactionID != "" {
		t.Fatalf("shrink to none: %+v %v", adj, err)
	}
	// A transaction outside this statement's pool is rejected.
	if _, _, err := w.svc.AdjustCutoff(ctx, w.alice, st.ID, AdjustCutoffInput{
		LastIncludedTransactionID: strp("no-such-txn"), ExpectedRevision: adj.Revision, IdempotencyKey: "cut-4",
	}); !errors.Is(err, ErrValidation) {
		t.Fatalf("unknown cutoff txn: %v", err)
	}
	// Overview: unbilled is everything unassigned again.
	ov, err := w.svc.GetCreditOverview(ctx, w.alice, card.ID)
	if err != nil {
		t.Fatal(err)
	}
	if ov.UnbilledChargesMinor != 13000 || ov.NextCloseDate != "2027-01-26" || ov.NextScheduledPaymentDate != "2027-01-31" {
		t.Fatalf("overview unbilled %d next %s/%s", ov.UnbilledChargesMinor, ov.NextCloseDate, ov.NextScheduledPaymentDate)
	}
}

func TestStatementMultipleMissedCyclesIdempotent(t *testing.T) {
	w, _, card := setupCardWorld(t, 200000)
	ctx := context.Background()
	cardPurchase(t, w, card.ID, "m1", "2026-12-10", "Dec", -1000)
	cardPurchase(t, w, card.ID, "m2", "2027-01-10", "Jan", -2000)
	cardPurchase(t, w, card.ID, "m3", "2027-02-10", "Feb", -3000)
	setClock(w, "2027-03-01") // three cycles elapsed in one jump
	stmts, err := w.svc.ReconcileCreditAccount(ctx, w.alice, card.ID)
	if err != nil {
		t.Fatal(err)
	}
	if len(stmts) != 3 {
		t.Fatalf("statements = %d, want 3 (%+v)", len(stmts), stmts)
	}
	wantDue := []int64{1000, 2000, 3000}
	for i, st := range stmts {
		if st.AmountDueMinor != wantDue[i] {
			t.Fatalf("stmt %d due %d want %d", i, st.AmountDueMinor, wantDue[i])
		}
	}
	total := int64(0)
	for _, st := range stmts {
		total += st.AmountDueMinor
	}
	if total != 6000 {
		t.Fatalf("total due %d", total)
	}
	// Reconciliation again (also under a fresh Service over the same
	// DB, simulating a restart) creates nothing new.
	if _, err := NewService(w.db, w.idSvc).ReconcileAllCredit(ctx, w.alice); err != nil {
		t.Fatal(err)
	}
	stmts2, err := w.svc.ListStatements(ctx, w.alice, card.ID)
	if err != nil || len(stmts2) != 3 {
		t.Fatalf("after re-reconcile: %d %v", len(stmts2), err)
	}
}

func TestSettlementFullPaymentAccounting(t *testing.T) {
	w, pay, card := setupCardWorld(t, 200000)
	ctx := context.Background()
	cat, err := w.svc.CreateCategory(ctx, w.alice, CreateCategoryInput{Name: "Groceries", Kind: KindExpense})
	if err != nil {
		t.Fatal(err)
	}
	tx, _, err := w.svc.CreateTransaction(ctx, w.alice, CreateTransactionInput{
		ID: "buy1", AccountID: card.ID, Type: TxnExpense, AmountMinor: -8000,
		TransactionDate: "2026-12-10", Description: "Groceries run", CategoryID: cat.ID, IdempotencyKey: "buy1-key",
	})
	if err != nil {
		t.Fatal(err)
	}
	_ = tx
	cardPurchase(t, w, card.ID, "buy2", "2026-12-24", "Ticket", -5000)
	setClock(w, "2027-01-05") // generation + payment both due (scheduled Jan 2, reconciled late)
	stmts, err := w.svc.ReconcileCreditAccount(ctx, w.alice, card.ID)
	if err != nil {
		t.Fatal(err)
	}
	if len(stmts) != 1 || stmts[0].Status != StatementPaid {
		t.Fatalf("stmts = %+v", stmts)
	}
	st := stmts[0]
	if st.AmountDueMinor != 13000 || st.SettlementTransferID == "" || st.SettledAt == nil {
		t.Fatalf("settled stmt = %+v", st)
	}
	if st.ScheduledPaymentDate != "2027-01-02" {
		t.Fatalf("scheduled rewritten: %s", st.ScheduledPaymentDate)
	}
	// The settlement is a transfer dated the actual processing day.
	tr, err := w.svc.GetTransfer(ctx, w.alice, st.SettlementTransferID)
	if err != nil {
		t.Fatal(err)
	}
	if tr.TransactionDate != "2027-01-05" || tr.AmountMinor != 13000 || tr.FromAccountID != pay.ID || tr.ToAccountID != card.ID {
		t.Fatalf("transfer = %+v", tr)
	}
	payAfter, _ := w.svc.GetAccount(ctx, w.alice, pay.ID)
	cardAfter, _ := w.svc.GetAccount(ctx, w.alice, card.ID)
	if payAfter.BalanceMinor != 187000 || cardAfter.BalanceMinor != 0 {
		t.Fatalf("balances pay %d card %d, want 187000/0", payAfter.BalanceMinor, cardAfter.BalanceMinor)
	}
	// Exactly one expense: settlement counted as transfer only.
	sum, err := w.svc.Summary(ctx, w.alice, "2026-12-01", "2027-01-31")
	if err != nil {
		t.Fatal(err)
	}
	if sum.ExpenseMinor != 13000 || sum.IncomeMinor != 0 {
		t.Fatalf("summary expense %d income %d, want 13000/0", sum.ExpenseMinor, sum.IncomeMinor)
	}
	foundCat := false
	for _, ct := range sum.ByCategory {
		if ct.CategoryID == cat.ID {
			foundCat = true
			if ct.ExpenseMinor != 8000 {
				t.Fatalf("category expense = %d, want 8000 (settlement must not add)", ct.ExpenseMinor)
			}
		}
	}
	if !foundCat {
		t.Fatalf("byCategory missing groceries: %+v", sum.ByCategory)
	}
	// Second reconcile (and a restart) cannot create a second transfer.
	before := countTransfers(t, w, pay.ID)
	if _, err := w.svc.ReconcileAllCredit(ctx, w.alice); err != nil {
		t.Fatal(err)
	}
	if _, err := NewService(w.db, w.idSvc).ReconcileAllCredit(ctx, w.alice); err != nil {
		t.Fatal(err)
	}
	if after := countTransfers(t, w, pay.ID); after != before || before != 1 {
		t.Fatalf("transfers before %d after %d, want 1/1", before, after)
	}
	// Paid statements are immutable through the cutoff path.
	if _, _, err := w.svc.AdjustCutoff(ctx, w.alice, st.ID, AdjustCutoffInput{
		LastIncludedTransactionID: strp(""), ExpectedRevision: st.Revision, IdempotencyKey: "cut-paid",
	}); !errors.Is(err, ErrInvalidState) {
		t.Fatalf("cutoff on paid: %v", err)
	}
}

func countTransfers(t *testing.T, w *world, accountID string) int {
	t.Helper()
	var n int
	if err := w.db.QueryRow(`SELECT COUNT(*) FROM finance_transfers tr
		JOIN finance_transactions l ON l.transfer_id = tr.id AND l.amount_minor < 0 AND l.voided_at IS NULL
		WHERE tr.voided_at IS NULL AND l.account_id = ?`, accountID).Scan(&n); err != nil {
		t.Fatal(err)
	}
	return n
}

func TestSettlementInsufficientFundsAndRetry(t *testing.T) {
	w, pay, card := setupCardWorld(t, 5000)
	ctx := context.Background()
	cardPurchase(t, w, card.ID, "s1", "2026-12-10", "Purchase", -13000)
	setClock(w, "2027-01-02") // scheduled payment date
	stmts, err := w.svc.ReconcileCreditAccount(ctx, w.alice, card.ID)
	if err != nil {
		t.Fatal(err)
	}
	st := stmts[0]
	if st.Status != StatementAttention || st.DisplayStatus != StatementAttention || st.SettlementTransferID != "" {
		t.Fatalf("insufficient stmt = %+v", st)
	}
	if countTransfers(t, w, pay.ID) != 0 {
		t.Fatal("a transfer was created despite insufficient funds")
	}
	detail, err := w.svc.GetStatementDetail(ctx, w.alice, st.ID)
	if err != nil {
		t.Fatal(err)
	}
	if detail.Coverage.ShortfallMinor != 8000 || detail.Coverage.ProjectedRemainingMinor != -8000 {
		t.Fatalf("coverage = %+v, want shortfall 8000", detail.Coverage)
	}
	// Explicit settle reports the exact shortfall.
	_, _, err = w.svc.SettleStatement(ctx, w.alice, st.ID, "settle-ins-1")
	var ins *InsufficientFundsError
	if !errors.As(err, &ins) || ins.ShortfallMinor != 8000 || ins.AvailableMinor != 5000 {
		t.Fatalf("explicit settle err = %v (%+v)", err, ins)
	}
	// Funds arrive; retry pays in full, exactly once.
	mustTxn(t, w, w.alice, CreateTransactionInput{AccountID: pay.ID, Type: TxnIncome, AmountMinor: 10000, TransactionDate: "2027-01-03", Description: "Salary topup", IdempotencyKey: "topup1"})
	setClock(w, "2027-01-03")
	stmts, err = w.svc.ReconcileCreditAccount(ctx, w.alice, card.ID)
	if err != nil {
		t.Fatal(err)
	}
	if stmts[0].Status != StatementPaid || countTransfers(t, w, pay.ID) != 1 {
		t.Fatalf("after retry: %+v transfers=%d", stmts[0], countTransfers(t, w, pay.ID))
	}
	payAfter, _ := w.svc.GetAccount(ctx, w.alice, pay.ID)
	if payAfter.BalanceMinor != 2000 {
		t.Fatalf("pay balance = %d, want 2000", payAfter.BalanceMinor)
	}
}

func TestManualTransferRecognitionAndLink(t *testing.T) {
	ctx := context.Background()
	// Exactly one exact manual payment auto-links; no second transfer.
	w, pay, card := setupCardWorld(t, 200000)
	cardPurchase(t, w, card.ID, "mp1", "2026-12-10", "Purchase", -13000)
	setClock(w, "2026-12-29")
	stmts, err := w.svc.ListStatements(ctx, w.alice, card.ID)
	if err != nil {
		t.Fatal(err)
	}
	st := stmts[0]
	manual, _, err := w.svc.CreateTransfer(ctx, w.alice, CreateTransferInput{
		FromAccountID: pay.ID, ToAccountID: card.ID, AmountMinor: 13000,
		TransactionDate: "2026-12-30", Description: "Card payment", IdempotencyKey: "manual1",
	})
	if err != nil {
		t.Fatal(err)
	}
	setClock(w, "2027-01-02")
	stmts, err = w.svc.ReconcileCreditAccount(ctx, w.alice, card.ID)
	if err != nil {
		t.Fatal(err)
	}
	if stmts[0].Status != StatementPaid || stmts[0].SettlementTransferID != manual.ID {
		t.Fatalf("auto-linked stmt = %+v manual %s", stmts[0], manual.ID)
	}
	if countTransfers(t, w, pay.ID) != 1 {
		t.Fatalf("transfers = %d, want exactly the manual one", countTransfers(t, w, pay.ID))
	}
	_ = st

	// Two identical manual payments: never guess; explicit link wins.
	w2, pay2, card2 := setupCardWorld(t, 200000)
	cardPurchase(t, w2, card2.ID, "mp2", "2026-12-10", "Purchase", -13000)
	setClock(w2, "2026-12-29")
	stmts, err = w2.svc.ListStatements(ctx, w2.alice, card2.ID)
	if err != nil {
		t.Fatal(err)
	}
	st2 := stmts[0]
	for i, key := range []string{"man-a", "man-b"} {
		if _, _, err := w2.svc.CreateTransfer(ctx, w2.alice, CreateTransferInput{
			FromAccountID: pay2.ID, ToAccountID: card2.ID, AmountMinor: 13000,
			TransactionDate: "2026-12-30", Description: "Card payment", IdempotencyKey: key,
		}); err != nil {
			t.Fatalf("manual %d: %v", i, err)
		}
	}
	setClock(w2, "2027-01-02")
	stmts, err = w2.svc.ReconcileCreditAccount(ctx, w2.alice, card2.ID)
	if err != nil {
		t.Fatal(err)
	}
	if stmts[0].Status != StatementAttention {
		t.Fatalf("ambiguous stmt = %+v, want attention", stmts[0])
	}
	if countTransfers(t, w2, pay2.ID) != 2 {
		t.Fatalf("transfers = %d, want only the two manual ones", countTransfers(t, w2, pay2.ID))
	}
	// Explicit link: wrong-amount transfer rejected, right one accepted.
	wrong, _, err := w2.svc.CreateTransfer(ctx, w2.alice, CreateTransferInput{
		FromAccountID: pay2.ID, ToAccountID: card2.ID, AmountMinor: 20000,
		TransactionDate: "2026-12-30", Description: "Topup", IdempotencyKey: "man-wrong",
	})
	if err != nil {
		t.Fatal(err)
	}
	cur := stmts[0]
	if _, _, err := w2.svc.LinkTransfer(ctx, w2.alice, cur.ID, wrong.ID, "link-wrong", cur.Revision); !errors.Is(err, ErrValidation) {
		t.Fatalf("link wrong amount: %v", err)
	}
	var firstID string
	if err := w2.db.QueryRow(`SELECT id FROM finance_transfers WHERE voided_at IS NULL ORDER BY created_at, id LIMIT 1`).Scan(&firstID); err != nil {
		t.Fatal(err)
	}
	linked, _, err := w2.svc.LinkTransfer(ctx, w2.alice, st2.ID, firstID, "link-first", cur.Revision)
	if err != nil {
		t.Fatal(err)
	}
	if linked.Status != StatementPaid || linked.SettlementTransferID != firstID {
		t.Fatalf("linked = %+v", linked)
	}
	// Reconcile after linking must not create another settlement.
	if _, err := w2.svc.ReconcileCreditAccount(ctx, w2.alice, card2.ID); err != nil {
		t.Fatal(err)
	}
	if countTransfers(t, w2, pay2.ID) != 3 { // 2 manual + wrong-amount topup, no auto
		t.Fatalf("transfers after link+reconcile = %d", countTransfers(t, w2, pay2.ID))
	}
}

func TestPaymentAccountCapturedAtGeneration(t *testing.T) {
	w, pay1, card := setupCardWorld(t, 200000)
	ctx := context.Background()
	pay2 := mustAccount(t, w, w.alice, CreateAccountInput{Name: "Pay2", Type: AccountChecking, Visibility: VisibilityShared, OpeningBalanceMinor: 200000})
	cardPurchase(t, w, card.ID, "cap1", "2026-12-10", "Purchase", -13000)
	setClock(w, "2026-12-29")
	stmts, err := w.svc.ListStatements(ctx, w.alice, card.ID)
	if err != nil {
		t.Fatal(err)
	}
	st := stmts[0]
	if st.PaymentAccountID != pay1.ID {
		t.Fatalf("captured = %s want %s", st.PaymentAccountID, pay1.ID)
	}
	// Re-link the account; the closed statement must not follow.
	acct, _ := w.svc.GetAccount(ctx, w.alice, card.ID)
	if _, err := w.svc.UpdateAccount(ctx, w.alice, card.ID, UpdateAccountInput{
		PaymentAccountID: strp(pay2.ID), ExpectedRevision: acct.Revision,
	}); err != nil {
		t.Fatal(err)
	}
	setClock(w, "2027-01-02")
	stmts, err = w.svc.ReconcileCreditAccount(ctx, w.alice, card.ID)
	if err != nil {
		t.Fatal(err)
	}
	tr, err := w.svc.GetTransfer(ctx, w.alice, stmts[0].SettlementTransferID)
	if err != nil {
		t.Fatal(err)
	}
	if tr.FromAccountID != pay1.ID {
		t.Fatalf("settled from %s, want captured %s", tr.FromAccountID, pay1.ID)
	}
}

func TestMultiCardCoverageAndSettlementOrder(t *testing.T) {
	w := newWorld(t)
	ctx := context.Background()
	setClock(w, "2026-12-01")
	pay := mustAccount(t, w, w.alice, CreateAccountInput{Name: "Shared pay", Type: AccountChecking, Visibility: VisibilityShared, OpeningBalanceMinor: 15000})
	inA := creditInput("Card A", pay.ID)
	inA.ID = "card-a"
	inB := creditInput("Card B", pay.ID)
	inB.ID = "card-b"
	cardA := mustCredit(t, w, w.alice, inA)
	cardB := mustCredit(t, w, w.alice, inB)
	cardPurchase(t, w, cardA.ID, "ma1", "2026-12-10", "A buy", -10000)
	cardPurchase(t, w, cardB.ID, "mb1", "2026-12-10", "B buy", -10000)
	setClock(w, "2026-12-29")
	stmtsA, err := w.svc.ListStatements(ctx, w.alice, cardA.ID)
	if err != nil {
		t.Fatal(err)
	}
	stmtsB, err := w.svc.ListStatements(ctx, w.alice, cardB.ID)
	if err != nil {
		t.Fatal(err)
	}
	detailA, err := w.svc.GetStatementDetail(ctx, w.alice, stmtsA[0].ID)
	if err != nil {
		t.Fatal(err)
	}
	detailB, err := w.svc.GetStatementDetail(ctx, w.alice, stmtsB[0].ID)
	if err != nil {
		t.Fatal(err)
	}
	// Same due date: card-a orders first, so B sees A's obligation
	// consuming the shared cash before its own payment.
	if detailA.Coverage.EarlierObligationsMinor != 0 || detailA.Coverage.ProjectedRemainingMinor != 5000 {
		t.Fatalf("A coverage = %+v", detailA.Coverage)
	}
	if detailB.Coverage.EarlierObligationsMinor != 10000 || detailB.Coverage.ProjectedRemainingMinor != -5000 || detailB.Coverage.ShortfallMinor != 5000 {
		t.Fatalf("B coverage = %+v", detailB.Coverage)
	}
	setClock(w, "2027-01-02")
	if _, err := w.svc.ReconcileAllCredit(ctx, w.alice); err != nil {
		t.Fatal(err)
	}
	stmtsA, _ = w.svc.ListStatements(ctx, w.alice, cardA.ID)
	stmtsB, _ = w.svc.ListStatements(ctx, w.alice, cardB.ID)
	if stmtsA[0].Status != StatementPaid || stmtsB[0].Status != StatementAttention {
		t.Fatalf("A %s B %s, want paid/attention", stmtsA[0].Status, stmtsB[0].Status)
	}
	if countTransfers(t, w, pay.ID) != 1 {
		t.Fatalf("transfers = %d, want 1 (A only)", countTransfers(t, w, pay.ID))
	}
}

func TestCreditPrivacySharedCardPrivatePayment(t *testing.T) {
	w := newWorld(t)
	ctx := context.Background()
	setClock(w, "2026-12-01")
	privPay := mustAccount(t, w, w.alice, CreateAccountInput{Name: "Alice private pay", Type: AccountChecking, Visibility: VisibilityPrivate, OpeningBalanceMinor: 200000})
	in := creditInput("Shared card", privPay.ID)
	in.Visibility = VisibilityShared
	card := mustCredit(t, w, w.alice, in)
	cardPurchase(t, w, card.ID, "priv1", "2026-12-10", "Shared grocery", -13000)
	setClock(w, "2026-12-29")

	// Bob sees the shared card and its statement amount, but never
	// the private payment account's identity or balance.
	bobAcct, err := w.svc.GetAccount(ctx, w.bob, card.ID)
	if err != nil {
		t.Fatal(err)
	}
	if bobAcct.PaymentAccountVisible {
		t.Fatalf("bob sees payment visibility for alice private pay")
	}
	stmts, err := w.svc.ListStatements(ctx, w.bob, card.ID)
	if err != nil {
		t.Fatal(err)
	}
	if len(stmts) != 1 || stmts[0].AmountDueMinor != 13000 || stmts[0].PaymentAccountVisible {
		t.Fatalf("bob stmts = %+v", stmts)
	}
	if stmts[0].PaymentAccountName != "" {
		t.Fatalf("bob learned payment name %q", stmts[0].PaymentAccountName)
	}
	// HTTP DTO must omit paymentAccountId entirely for Bob.
	aliceCookie, _ := loginCookies(t, w.handler, aliceLogin, alicePW)
	bobCookie, _ := loginCookies(t, w.handler, bobLogin, bobPW)
	rec := httpDo(t, w.handler, "GET", "/api/v1/finance/accounts/"+card.ID, "", bobCookie, "", "")
	if rec.Code != http.StatusOK || strings.Contains(rec.Body.String(), privPay.ID) {
		t.Fatalf("bob account DTO leaked payment id: %d %s", rec.Code, rec.Body.String())
	}
	rec = httpDo(t, w.handler, "GET", "/api/v1/finance/credit-accounts/"+card.ID+"/overview", "", bobCookie, "", "")
	if rec.Code != http.StatusOK || strings.Contains(rec.Body.String(), privPay.ID) {
		t.Fatalf("bob overview leaked payment id: %d %s", rec.Code, rec.Body.String())
	}
	var ovBody map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &ovBody); err == nil {
		if cov, ok := ovBody["latestCoverage"].(map[string]any); ok && cov["paymentAccountVisible"] == true {
			t.Fatalf("bob coverage claims visible payment: %+v", cov)
		}
	}
	// Bob's reconciliation cannot settle from an account he cannot
	// see; Alice's can. No transfer exists until Alice settles.
	setClock(w, "2027-01-02")
	if _, err := w.svc.ReconcileAllCredit(ctx, w.bob); err != nil {
		t.Fatal(err)
	}
	if countTransfers(t, w, privPay.ID) != 0 {
		t.Fatal("bob's reconcile settled from alice's private account")
	}
	_ = aliceCookie
	if _, err := w.svc.ReconcileAllCredit(ctx, w.alice); err != nil {
		t.Fatal(err)
	}
	if countTransfers(t, w, privPay.ID) != 1 {
		t.Fatal("alice's reconcile did not settle exactly once")
	}
	// Bob still cannot learn the settlement transfer association.
	stmts, _ = w.svc.ListStatements(ctx, w.bob, card.ID)
	if stmts[0].Status != StatementPaid {
		t.Fatalf("bob sees paid status = %s", stmts[0].Status)
	}
	rec = httpDo(t, w.handler, "GET", "/api/v1/finance/credit-statements", "", bobCookie, "", "")
	if strings.Contains(rec.Body.String(), privPay.ID) {
		t.Fatalf("bob statement list leaked payment id: %s", rec.Body.String())
	}
	// A private credit account is wholly invisible to Bob.
	privCardIn := creditInput("Alice private card", privPay.ID)
	privCardIn.Visibility = VisibilityPrivate
	privCard := mustCredit(t, w, w.alice, privCardIn)
	if _, err := w.svc.ListStatements(ctx, w.bob, privCard.ID); !errors.Is(err, ErrNotFound) {
		t.Fatalf("bob listing alice private card statements: %v", err)
	}
	if _, err := w.svc.GetAccount(ctx, w.bob, privCard.ID); !errors.Is(err, ErrNotFound) {
		t.Fatalf("bob reading alice private card: %v", err)
	}
}

func TestAssignedTransactionEditKeepsSnapshot(t *testing.T) {
	w, _, card := setupCardWorld(t, 200000)
	ctx := context.Background()
	txn := cardPurchase(t, w, card.ID, "snap1", "2026-12-10", "Purchase", -8000)
	setClock(w, "2026-12-29")
	stmts, err := w.svc.ListStatements(ctx, w.alice, card.ID)
	if err != nil {
		t.Fatal(err)
	}
	st := stmts[0]
	// Edit the assigned transaction's amount afterwards.
	live, err := w.svc.GetTransaction(ctx, w.alice, txn.ID)
	if err != nil {
		t.Fatal(err)
	}
	if _, _, err := w.svc.UpdateTransaction(ctx, w.alice, txn.ID, UpdateTransactionInput{
		AmountMinor: int64p(-9999), ExpectedRevision: live.Revision, IdempotencyKey: "edit-assigned",
	}); err != nil {
		t.Fatal(err)
	}
	detail, err := w.svc.GetStatementDetail(ctx, w.alice, st.ID)
	if err != nil {
		t.Fatal(err)
	}
	if detail.Statement.AmountDueMinor != 8000 || len(detail.Items) != 1 || detail.Items[0].AmountMinor != -8000 {
		t.Fatalf("statement moved after edit: %+v items %+v", detail.Statement, detail.Items)
	}
	if !detail.Statement.HasInconsistency || !detail.Items[0].LiveMismatch {
		t.Fatalf("inconsistency not flagged: %+v %+v", detail.Statement, detail.Items[0])
	}
}

func TestVoidSettlementReopensStatement(t *testing.T) {
	w, pay, card := setupCardWorld(t, 200000)
	ctx := context.Background()
	cardPurchase(t, w, card.ID, "void1", "2026-12-10", "Purchase", -13000)
	setClock(w, "2027-01-02")
	stmts, err := w.svc.ReconcileCreditAccount(ctx, w.alice, card.ID)
	if err != nil {
		t.Fatal(err)
	}
	st := stmts[0]
	if st.Status != StatementPaid {
		t.Fatalf("not paid: %+v", st)
	}
	tr, err := w.svc.GetTransfer(ctx, w.alice, st.SettlementTransferID)
	if err != nil {
		t.Fatal(err)
	}
	// Void the credit-side leg (voids the whole transfer atomically).
	if _, _, err := w.svc.VoidTransaction(ctx, w.alice, tr.ToTransaction.ID, tr.ToTransaction.Revision, "void-settle-1"); err != nil {
		t.Fatal(err)
	}
	detail, err := w.svc.GetStatementDetail(ctx, w.alice, st.ID)
	if err != nil {
		t.Fatal(err)
	}
	if detail.Statement.Status != StatementAwaiting || detail.Statement.SettlementTransferID != "" {
		t.Fatalf("after void: %+v", detail.Statement)
	}
	payAfter, _ := w.svc.GetAccount(ctx, w.alice, pay.ID)
	if payAfter.BalanceMinor != 200000 {
		t.Fatalf("pay balance after void = %d, want restored 200000", payAfter.BalanceMinor)
	}
	// Reconciliation settles again, exactly one active transfer.
	stmts, err = w.svc.ReconcileCreditAccount(ctx, w.alice, card.ID)
	if err != nil {
		t.Fatal(err)
	}
	if stmts[0].Status != StatementPaid || stmts[0].SettlementTransferID == st.SettlementTransferID {
		t.Fatalf("re-settled = %+v", stmts[0])
	}
	if countTransfers(t, w, pay.ID) != 1 {
		t.Fatalf("active transfers = %d", countTransfers(t, w, pay.ID))
	}
}

func TestRefundAfterCloseBelongsToNextStatement(t *testing.T) {
	w, _, card := setupCardWorld(t, 200000)
	ctx := context.Background()
	cardPurchase(t, w, card.ID, "ref-buy", "2026-12-10", "Purchase", -8000)
	setClock(w, "2026-12-29")
	stmts, err := w.svc.ListStatements(ctx, w.alice, card.ID)
	if err != nil {
		t.Fatal(err)
	}
	if stmts[0].AmountDueMinor != 8000 {
		t.Fatalf("stmt1 due %d", stmts[0].AmountDueMinor)
	}
	// Refund arrives after close: it must not rewrite stmt1.
	mustTxn(t, w, w.alice, CreateTransactionInput{AccountID: card.ID, Type: TxnIncome, AmountMinor: 2000, TransactionDate: "2026-12-30", Description: "Refund", IdempotencyKey: "refund1"})
	setClock(w, "2027-01-27") // next effective close Jan 26; payment date Jan 2 also passed -> stmt1 settles in this reconcile
	stmts, err = w.svc.ReconcileCreditAccount(ctx, w.alice, card.ID)
	if err != nil {
		t.Fatal(err)
	}
	if len(stmts) != 2 {
		t.Fatalf("stmts = %d %+v", len(stmts), stmts)
	}
	if stmts[0].AmountDueMinor != 8000 || stmts[0].Status != StatementPaid {
		t.Fatalf("stmt1 = %+v", stmts[0])
	}
	if stmts[1].CreditsMinor != 2000 || stmts[1].ChargesMinor != 0 || stmts[1].AmountDueMinor != 0 {
		t.Fatalf("stmt2 = %+v, want refund-only zero-due", stmts[1])
	}
	// Credit balance reflects purchase + refund + settlement(-8000 paid into card = +8000): -8000+2000+8000=+2000.
	ac, _ := w.svc.GetAccount(ctx, w.alice, card.ID)
	if ac.BalanceMinor != 2000 || ac.OutstandingMinor() != 0 {
		t.Fatalf("card balance = %d outstanding %d", ac.BalanceMinor, ac.OutstandingMinor())
	}
}

// --- M11 review-hardening regression tests ---

func TestOpeningDebtBilledInFirstStatement(t *testing.T) {
	w := newWorld(t)
	ctx := context.Background()
	setClock(w, "2026-12-01")
	pay := mustAccount(t, w, w.alice, CreateAccountInput{Name: "Pay", Type: AccountChecking, Visibility: VisibilityShared, OpeningBalanceMinor: 200000})
	in := creditInput("Card", pay.ID)
	in.OpeningBalanceMinor = -50000 // already owed €500 at creation
	card := mustCredit(t, w, w.alice, in)
	cardPurchase(t, w, card.ID, "open-buy", "2026-12-10", "Purchase", -8000)
	setClock(w, "2026-12-29")
	stmts, err := w.svc.ListStatements(ctx, w.alice, card.ID)
	if err != nil {
		t.Fatal(err)
	}
	if stmts[0].AmountDueMinor != 58000 {
		t.Fatalf("due = %d, want 58000 (opening 500 + purchase 80)", stmts[0].AmountDueMinor)
	}
	setClock(w, "2027-01-02")
	stmts, err = w.svc.ReconcileCreditAccount(ctx, w.alice, card.ID)
	if err != nil {
		t.Fatal(err)
	}
	if stmts[0].Status != StatementPaid {
		t.Fatalf("stmt = %+v", stmts[0])
	}
	ac, _ := w.svc.GetAccount(ctx, w.alice, card.ID)
	if ac.BalanceMinor != 0 {
		t.Fatalf("card balance = %d, want 0 after paying opening+purchase", ac.BalanceMinor)
	}
}

func TestExcessCreditCarriesForward(t *testing.T) {
	w, pay, card := setupCardWorld(t, 200000)
	ctx := context.Background()
	cardPurchase(t, w, card.ID, "exc-buy", "2026-12-10", "Purchase", -8000)
	mustTxn(t, w, w.alice, CreateTransactionInput{AccountID: card.ID, Type: TxnIncome, AmountMinor: 10000, TransactionDate: "2026-12-11", Description: "Refund", IdempotencyKey: "exc-refund"})
	setClock(w, "2026-12-29")
	stmts, err := w.svc.ListStatements(ctx, w.alice, card.ID)
	if err != nil {
		t.Fatal(err)
	}
	if stmts[0].AmountDueMinor != 0 || stmts[0].ChargesMinor != 8000 || stmts[0].CreditsMinor != 10000 {
		t.Fatalf("stmt1 = %+v", stmts[0])
	}
	setClock(w, "2027-01-10")
	cardPurchase(t, w, card.ID, "exc-buy2", "2027-01-10", "Next purchase", -5000)
	setClock(w, "2027-01-27")
	stmts, err = w.svc.ListStatements(ctx, w.alice, card.ID)
	if err != nil {
		t.Fatal(err)
	}
	if len(stmts) != 2 || stmts[1].AmountDueMinor != 3000 {
		t.Fatalf("stmt2 = %+v, want due 3000 (5000 purchase − 2000 carried credit)", stmts)
	}
	if countTransfers(t, w, pay.ID) != 0 {
		t.Fatal("zero-due stmt1 must not create a transfer")
	}
}

func TestPartialManualPaymentFreezesThenLinksAndRemainderSettles(t *testing.T) {
	w, pay, card := setupCardWorld(t, 200000)
	ctx := context.Background()
	cardPurchase(t, w, card.ID, "part-buy", "2026-12-10", "Purchase", -13000)
	setClock(w, "2026-12-29")
	stmts, err := w.svc.ListStatements(ctx, w.alice, card.ID)
	if err != nil {
		t.Fatal(err)
	}
	st := stmts[0]
	manual, _, err := w.svc.CreateTransfer(ctx, w.alice, CreateTransferInput{
		FromAccountID: pay.ID, ToAccountID: card.ID, AmountMinor: 5000,
		TransactionDate: "2026-12-30", Description: "Partial payment", IdempotencyKey: "partial-manual",
	})
	if err != nil {
		t.Fatal(err)
	}
	setClock(w, "2027-01-02")
	stmts, err = w.svc.ReconcileCreditAccount(ctx, w.alice, card.ID)
	if err != nil {
		t.Fatal(err)
	}
	if stmts[0].Status != StatementAttention {
		t.Fatalf("partial must freeze, got %+v", stmts[0])
	}
	if countTransfers(t, w, pay.ID) != 1 {
		t.Fatalf("transfers = %d, want only the manual partial (no double-pay)", countTransfers(t, w, pay.ID))
	}
	detail, err := w.svc.GetStatementDetail(ctx, w.alice, st.ID)
	if err != nil {
		t.Fatal(err)
	}
	if len(detail.ManualCandidates) != 1 || detail.ManualCandidates[0].TransferID != manual.ID {
		t.Fatalf("candidates = %+v", detail.ManualCandidates)
	}
	// Explicit partial link (idempotent replay included).
	linked, replayed, err := w.svc.LinkTransfer(ctx, w.alice, st.ID, manual.ID, "link-partial-1", detail.Statement.Revision)
	if err != nil || replayed {
		t.Fatalf("link partial: replayed=%v err=%v", replayed, err)
	}
	_ = linked
	_, replayed, err = w.svc.LinkTransfer(ctx, w.alice, st.ID, manual.ID, "link-partial-1", detail.Statement.Revision)
	if err != nil || !replayed {
		t.Fatalf("link replay: replayed=%v err=%v", replayed, err)
	}
	detail, err = w.svc.GetStatementDetail(ctx, w.alice, st.ID)
	if err != nil {
		t.Fatal(err)
	}
	if detail.LinkedPaymentsMinor != 5000 || detail.RemainingDueMinor != 8000 {
		t.Fatalf("linked %d remaining %d, want 5000/8000", detail.LinkedPaymentsMinor, detail.RemainingDueMinor)
	}
	// Reconciliation now pays only the remainder.
	stmts, err = w.svc.ReconcileCreditAccount(ctx, w.alice, card.ID)
	if err != nil {
		t.Fatal(err)
	}
	if stmts[0].Status != StatementPaid || countTransfers(t, w, pay.ID) != 2 {
		t.Fatalf("after remainder settle: %+v transfers=%d", stmts[0], countTransfers(t, w, pay.ID))
	}
	payAfter, _ := w.svc.GetAccount(ctx, w.alice, pay.ID)
	cardAfter, _ := w.svc.GetAccount(ctx, w.alice, card.ID)
	if payAfter.BalanceMinor != 187000 || cardAfter.BalanceMinor != 0 {
		t.Fatalf("balances pay %d card %d, want 187000/0", payAfter.BalanceMinor, cardAfter.BalanceMinor)
	}
}

func TestExactManualBeforeCloseAutoLinks(t *testing.T) {
	w, pay, card := setupCardWorld(t, 200000)
	ctx := context.Background()
	cardPurchase(t, w, card.ID, "pre-buy", "2026-12-10", "Purchase", -13000)
	manual, _, err := w.svc.CreateTransfer(ctx, w.alice, CreateTransferInput{
		FromAccountID: pay.ID, ToAccountID: card.ID, AmountMinor: 13000,
		TransactionDate: "2026-12-20", Description: "Early payment", IdempotencyKey: "pre-manual",
	})
	if err != nil {
		t.Fatal(err)
	}
	setClock(w, "2027-01-02")
	stmts, err := w.svc.ReconcileCreditAccount(ctx, w.alice, card.ID)
	if err != nil {
		t.Fatal(err)
	}
	if stmts[0].Status != StatementPaid || stmts[0].SettlementTransferID != manual.ID {
		t.Fatalf("pre-close exact must auto-link: %+v", stmts[0])
	}
	if countTransfers(t, w, pay.ID) != 1 {
		t.Fatalf("transfers = %d, want exactly the manual one", countTransfers(t, w, pay.ID))
	}
}

func TestBackdatedOrphanBilledNextStatement(t *testing.T) {
	w, _, card := setupCardWorld(t, 200000)
	ctx := context.Background()
	cardPurchase(t, w, card.ID, "orph-a", "2026-12-10", "A", -8000)
	cardPurchase(t, w, card.ID, "orph-b", "2026-12-24", "B", -2000)
	setClock(w, "2027-01-02")
	stmts, err := w.svc.ReconcileCreditAccount(ctx, w.alice, card.ID)
	if err != nil || stmts[0].Status != StatementPaid || stmts[0].AmountDueMinor != 10000 {
		t.Fatalf("stmt1 = %+v %v", stmts, err)
	}
	// Backdated purchase sorting between stmt1's members, recorded late.
	cardPurchase(t, w, card.ID, "orph-late", "2026-12-20", "Late posted", -3000)
	cardPurchase(t, w, card.ID, "orph-jan", "2027-01-10", "January", -4000)
	setClock(w, "2027-01-27")
	stmts, err = w.svc.ListStatements(ctx, w.alice, card.ID)
	if err != nil {
		t.Fatal(err)
	}
	if len(stmts) != 2 || stmts[1].AmountDueMinor != 7000 {
		t.Fatalf("stmt2 = %+v, want due 7000 (orphan 3000 + Jan 4000)", stmts)
	}
	detail, err := w.svc.GetStatementDetail(ctx, w.alice, stmts[1].ID)
	if err != nil {
		t.Fatal(err)
	}
	found := false
	for _, it := range detail.Items {
		if it.TransactionID == "orph-late" {
			found = true
		}
	}
	if !found {
		t.Fatalf("orphan not a stmt2 member: %+v", detail.Items)
	}
}

func TestCutoffShrinkOrphanBilledInLaterStatement(t *testing.T) {
	w, _, card := setupCardWorld(t, 200000)
	ctx := context.Background()
	cardPurchase(t, w, card.ID, "shr-a", "2026-12-10", "A", -1000)
	cardPurchase(t, w, card.ID, "shr-b", "2026-12-20", "B", -2000)
	cardPurchase(t, w, card.ID, "shr-c", "2027-01-10", "C", -4000)
	setClock(w, "2027-01-27")
	stmts, err := w.svc.ListStatements(ctx, w.alice, card.ID)
	if err != nil || len(stmts) != 2 {
		t.Fatalf("generated = %+v %v", stmts, err)
	}
	// Shrink stmt1 to A only (stmt2 already exists with C).
	if _, _, err := w.svc.AdjustCutoff(ctx, w.alice, stmts[0].ID, AdjustCutoffInput{
		LastIncludedTransactionID: strp("shr-a"), ExpectedRevision: stmts[0].Revision, IdempotencyKey: "shr-cut1",
	}); err != nil {
		t.Fatal(err)
	}
	setClock(w, "2027-02-27")
	stmts, err = w.svc.ListStatements(ctx, w.alice, card.ID)
	if err != nil || len(stmts) != 3 {
		t.Fatalf("stmts = %+v %v", stmts, err)
	}
	if stmts[2].AmountDueMinor != 2000 {
		t.Fatalf("stmt3 due = %d, want 2000 (freed B)", stmts[2].AmountDueMinor)
	}
	detail, err := w.svc.GetStatementDetail(ctx, w.alice, stmts[2].ID)
	if err != nil {
		t.Fatal(err)
	}
	if len(detail.Items) != 1 || detail.Items[0].TransactionID != "shr-b" {
		t.Fatalf("stmt3 items = %+v, want freed B", detail.Items)
	}
	// Dues partition: 1000 + 4000 + 2000 = 7000 total purchases.
	total := stmts[0].AmountDueMinor + stmts[1].AmountDueMinor + stmts[2].AmountDueMinor
	if total != 7000 {
		t.Fatalf("partition total = %d, want 7000", total)
	}
}

func TestEditedMemberBlocksSettlementUntilCutoffRefresh(t *testing.T) {
	w, pay, card := setupCardWorld(t, 200000)
	ctx := context.Background()
	txn := cardPurchase(t, w, card.ID, "edit-buy", "2026-12-10", "Purchase", -8000)
	setClock(w, "2026-12-29")
	stmts, err := w.svc.ListStatements(ctx, w.alice, card.ID)
	if err != nil {
		t.Fatal(err)
	}
	st := stmts[0]
	live, err := w.svc.GetTransaction(ctx, w.alice, txn.ID)
	if err != nil {
		t.Fatal(err)
	}
	if _, _, err := w.svc.UpdateTransaction(ctx, w.alice, txn.ID, UpdateTransactionInput{
		AmountMinor: int64p(-9999), ExpectedRevision: live.Revision, IdempotencyKey: "edit-member",
	}); err != nil {
		t.Fatal(err)
	}
	setClock(w, "2027-01-02")
	if _, _, err := w.svc.SettleStatement(ctx, w.alice, st.ID, "settle-stale"); !errors.Is(err, ErrStatementInconsistent) {
		t.Fatalf("settle stale err = %v, want ErrStatementInconsistent", err)
	}
	if countTransfers(t, w, pay.ID) != 0 {
		t.Fatal("settled on a stale snapshot!")
	}
	detail, err := w.svc.GetStatementDetail(ctx, w.alice, st.ID)
	if err != nil {
		t.Fatal(err)
	}
	// Repair path: re-apply the same cutoff refreshes snapshots.
	refreshed, _, err := w.svc.AdjustCutoff(ctx, w.alice, st.ID, AdjustCutoffInput{
		LastIncludedTransactionID: strp(txn.ID), ExpectedRevision: detail.Statement.Revision, IdempotencyKey: "refresh-snap",
	})
	if err != nil {
		t.Fatal(err)
	}
	if refreshed.AmountDueMinor != 9999 {
		t.Fatalf("refreshed due = %d, want 9999", refreshed.AmountDueMinor)
	}
	stmts, err = w.svc.ReconcileCreditAccount(ctx, w.alice, card.ID)
	if err != nil || stmts[0].Status != StatementPaid {
		t.Fatalf("after refresh+reconcile: %+v %v", stmts, err)
	}
}

func TestDueOrderPreventsQueueJump(t *testing.T) {
	w := newWorld(t)
	ctx := context.Background()
	setClock(w, "2026-12-01")
	pay := mustAccount(t, w, w.alice, CreateAccountInput{Name: "Pay", Type: AccountChecking, Visibility: VisibilityShared, OpeningBalanceMinor: 5000})
	inA := creditInput("Card A", pay.ID)
	inA.ID = "card-a"
	inB := creditInput("Card B", pay.ID)
	inB.ID = "card-b"
	cardA := mustCredit(t, w, w.alice, inA)
	cardB := mustCredit(t, w, w.alice, inB)
	cardPurchase(t, w, cardA.ID, "qa", "2026-12-10", "A", -10000)
	cardPurchase(t, w, cardB.ID, "qb", "2026-12-10", "B", -3000)
	setClock(w, "2027-01-02")
	// Per-account reconcile of B must not queue-jump A's earlier due.
	if _, err := w.svc.ReconcileCreditAccount(ctx, w.alice, cardB.ID); err != nil {
		t.Fatal(err)
	}
	stmtsB, _ := w.svc.ListStatements(ctx, w.alice, cardB.ID)
	if stmtsB[0].Status == StatementPaid || countTransfers(t, w, pay.ID) != 0 {
		t.Fatalf("B queue-jumped: %+v transfers=%d", stmtsB[0], countTransfers(t, w, pay.ID))
	}
	// Reconcile-all: A cannot be covered (€50 < €100) and B must not jump.
	if _, err := w.svc.ReconcileAllCredit(ctx, w.alice); err != nil {
		t.Fatal(err)
	}
	stmtsA, _ := w.svc.ListStatements(ctx, w.alice, cardA.ID)
	stmtsB, _ = w.svc.ListStatements(ctx, w.alice, cardB.ID)
	if stmtsA[0].Status != StatementAttention || stmtsB[0].Status == StatementPaid || countTransfers(t, w, pay.ID) != 0 {
		t.Fatalf("A %s B %s transfers=%d", stmtsA[0].Status, stmtsB[0].Status, countTransfers(t, w, pay.ID))
	}
	// Funds arrive: both settle in order.
	mustTxn(t, w, w.alice, CreateTransactionInput{AccountID: pay.ID, Type: TxnIncome, AmountMinor: 10000, TransactionDate: "2027-01-03", Description: "Topup", IdempotencyKey: "q-topup"})
	setClock(w, "2027-01-03")
	if _, err := w.svc.ReconcileAllCredit(ctx, w.alice); err != nil {
		t.Fatal(err)
	}
	stmtsA, _ = w.svc.ListStatements(ctx, w.alice, cardA.ID)
	stmtsB, _ = w.svc.ListStatements(ctx, w.alice, cardB.ID)
	if stmtsA[0].Status != StatementPaid || stmtsB[0].Status != StatementPaid || countTransfers(t, w, pay.ID) != 2 {
		t.Fatalf("after topup A %s B %s transfers=%d", stmtsA[0].Status, stmtsB[0].Status, countTransfers(t, w, pay.ID))
	}
}

func TestZeroDueStatementSettlesViaReconcile(t *testing.T) {
	w, pay, card := setupCardWorld(t, 200000)
	ctx := context.Background()
	mustTxn(t, w, w.alice, CreateTransactionInput{AccountID: card.ID, Type: TxnIncome, AmountMinor: 2000, TransactionDate: "2026-12-10", Description: "Refund only", IdempotencyKey: "zero-refund"})
	setClock(w, "2027-01-02")
	stmts, err := w.svc.ReconcileCreditAccount(ctx, w.alice, card.ID)
	if err != nil {
		t.Fatal(err)
	}
	if stmts[0].Status != StatementPaid || stmts[0].DisplayStatus != StatementPaid {
		t.Fatalf("zero-due stmt = %+v, want paid via reconcile", stmts[0])
	}
	if countTransfers(t, w, pay.ID) != 0 {
		t.Fatal("zero-due created a transfer")
	}
}

func TestWrongPrincipalSettleIsHonestError(t *testing.T) {
	w := newWorld(t)
	ctx := context.Background()
	setClock(w, "2026-12-01")
	privPay := mustAccount(t, w, w.alice, CreateAccountInput{Name: "Alice pay", Type: AccountChecking, Visibility: VisibilityPrivate, OpeningBalanceMinor: 200000})
	in := creditInput("Shared card", privPay.ID)
	card := mustCredit(t, w, w.alice, in)
	cardPurchase(t, w, card.ID, "wp1", "2026-12-10", "Purchase", -13000)
	setClock(w, "2026-12-29")
	stmts, err := w.svc.ListStatements(ctx, w.alice, card.ID)
	if err != nil {
		t.Fatal(err)
	}
	if _, _, err := w.svc.SettleStatement(ctx, w.bob, stmts[0].ID, "bob-settle"); !errors.Is(err, ErrInvalidState) {
		t.Fatalf("bob settle err = %v, want ErrInvalidState (not silent success)", err)
	}
	if countTransfers(t, w, privPay.ID) != 0 {
		t.Fatal("bob settled from alice's private account!")
	}
}

func TestOpeningRecomputedOnCutoffShrinkToNone(t *testing.T) {
	w, _, card := setupCardWorld(t, 200000)
	ctx := context.Background()
	cardPurchase(t, w, card.ID, "opn1", "2026-12-10", "Purchase", -8000)
	setClock(w, "2026-12-29")
	stmts, err := w.svc.ListStatements(ctx, w.alice, card.ID)
	if err != nil {
		t.Fatal(err)
	}
	st := stmts[0]
	if st.OpeningBalanceMinor != 0 {
		t.Fatalf("opening at generation = %d, want 0", st.OpeningBalanceMinor)
	}
	if _, _, err := w.svc.AdjustCutoff(ctx, w.alice, st.ID, AdjustCutoffInput{
		LastIncludedTransactionID: strp(""), ExpectedRevision: st.Revision, IdempotencyKey: "opn-cut",
	}); err != nil {
		t.Fatal(err)
	}
	detail, err := w.svc.GetStatementDetail(ctx, w.alice, st.ID)
	if err != nil {
		t.Fatal(err)
	}
	if detail.Statement.OpeningBalanceMinor != -8000 {
		t.Fatalf("opening after shrink-to-none = %d, want -8000 (balance through close)", detail.Statement.OpeningBalanceMinor)
	}
}
