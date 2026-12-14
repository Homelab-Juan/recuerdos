package finance

import (
	"context"
	"errors"
	"testing"
	"time"

	"recuerdos/internal/identity"
)

func mustCommitment(t *testing.T, w *world, p *identity.Principal, in CreateCommitmentInput) Commitment {
	t.Helper()
	if in.IdempotencyKey == "" {
		in.IdempotencyKey = "commit-" + in.Name + "-" + p.LoginName
	}
	c, replayed, err := w.svc.CreateCommitment(context.Background(), p, in)
	if err != nil {
		t.Fatalf("create commitment %+v: %v", in, err)
	}
	if replayed {
		t.Fatalf("unexpected replay for %s", in.Name)
	}
	return c
}

func recurringInput(name, acctID string, amount int64) CreateCommitmentInput {
	return CreateCommitmentInput{
		Kind: CommitmentRecurring, Name: name, Visibility: VisibilityShared,
		DefaultPaymentAccountID: acctID, AmountMode: AmountFixed,
		DefaultAmountMinor: int64p(amount), Frequency: FreqMonthly,
		FirstDueDate: "2026-12-05", WeekendPolicy: WeekendKeep,
	}
}

func installmentInput(name, acctID string, amount int64, total int) CreateCommitmentInput {
	return CreateCommitmentInput{
		Kind: CommitmentInstallment, Name: name, Description: "plan",
		Visibility: VisibilityShared, DefaultPaymentAccountID: acctID,
		AmountMode: AmountFixed, DefaultAmountMinor: int64p(amount),
		Frequency: FreqMonthly, FirstDueDate: "2026-12-20",
		TotalInstallments: intp(total), WeekendPolicy: WeekendKeep,
	}
}

func occOf(t *testing.T, w *world, p *identity.Principal, commitmentID string, seq int) Occurrence {
	t.Helper()
	occs, err := w.svc.ListOccurrences(context.Background(), p, commitmentID, "2020-01-01", "2035-01-01")
	if err != nil {
		t.Fatalf("list occurrences: %v", err)
	}
	for _, o := range occs {
		if o.SequenceNo == seq {
			return o
		}
	}
	t.Fatalf("occurrence seq %d not found in %d occurrences", seq, len(occs))
	return Occurrence{}
}

func expense(t *testing.T, w *world, p *identity.Principal, acctID string, amt int64, date, desc string) Transaction {
	t.Helper()
	return mustTxn(t, w, p, CreateTransactionInput{
		AccountID: acctID, Type: TxnExpense, AmountMinor: -amt,
		TransactionDate: date, Description: desc,
	})
}

func TestCommitmentCalendarAnchorsAndWeekends(t *testing.T) {
	jan31, _ := ParseCalendarDate("2026-01-31")
	cases := []struct {
		seq  int
		want string
	}{
		{1, "2026-01-31"}, {2, "2026-02-28"}, {3, "2026-03-31"},
		{4, "2026-04-30"}, {13, "2027-01-31"}, {14, "2027-02-28"},
	}
	for _, tc := range cases {
		if got := FormatCalendarDate(NominalDateForSequence(jan31, FreqMonthly, tc.seq)); got != tc.want {
			t.Fatalf("monthly anchor 31 seq %d: got %s want %s", tc.seq, got, tc.want)
		}
	}
	// Leap-year anchor: Feb 29 exists in 2024, clamps in 2025, returns 2028.
	leap, _ := ParseCalendarDate("2024-02-29")
	if got := FormatCalendarDate(NominalDateForSequence(leap, FreqAnnually, 2)); got != "2025-02-28" {
		t.Fatalf("annual leap seq2: %s", got)
	}
	if got := FormatCalendarDate(NominalDateForSequence(leap, FreqAnnually, 5)); got != "2028-02-29" {
		t.Fatalf("annual leap seq5: %s", got)
	}
	if got := FormatCalendarDate(NominalDateForSequence(leap, FreqMonthly, 2)); got != "2024-03-29" {
		t.Fatalf("monthly leap seq2: %s", got)
	}
	// Quarterly from Nov 30: Feb clamps, May returns to 31? anchor is 30.
	nov30, _ := ParseCalendarDate("2026-11-30")
	if got := FormatCalendarDate(NominalDateForSequence(nov30, FreqQuarterly, 2)); got != "2027-02-28" {
		t.Fatalf("quarterly seq2: %s", got)
	}
	if got := FormatCalendarDate(NominalDateForSequence(nov30, FreqQuarterly, 3)); got != "2027-05-30" {
		t.Fatalf("quarterly seq3: %s", got)
	}
	// Weekly across the US DST jump (2026-03-08) is exact whole days in UTC.
	mar1, _ := ParseCalendarDate("2026-03-01")
	if got := FormatCalendarDate(NominalDateForSequence(mar1, FreqWeekly, 2)); got != "2026-03-08" {
		t.Fatalf("weekly seq2: %s", got)
	}
	// Weekend policies: 2026-12-05 is a Saturday, 06 Sunday, 04 Friday.
	fri, _ := ParseCalendarDate("2026-12-04")
	sat, _ := ParseCalendarDate("2026-12-05")
	sun, _ := ParseCalendarDate("2026-12-06")
	if sat.Weekday() != time.Saturday || sun.Weekday() != time.Sunday || fri.Weekday() != time.Friday {
		t.Fatalf("test calendar drift: Fri=%v Sat=%v Sun=%v", fri.Weekday(), sat.Weekday(), sun.Weekday())
	}
	if got := FormatCalendarDate(AdjustWeekend(sat, WeekendKeep)); got != "2026-12-05" {
		t.Fatalf("keep Sat: %s", got)
	}
	if got := FormatCalendarDate(AdjustWeekend(sat, WeekendNextWorkingDay)); got != "2026-12-07" {
		t.Fatalf("nextwd Sat: %s", got)
	}
	if got := FormatCalendarDate(AdjustWeekend(sun, WeekendNextWorkingDay)); got != "2026-12-07" {
		t.Fatalf("nextwd Sun: %s", got)
	}
	if got := FormatCalendarDate(AdjustWeekend(fri, WeekendNextWorkingDay)); got != "2026-12-04" {
		t.Fatalf("nextwd Fri: %s", got)
	}
	// Weekend adjustment crossing a month boundary: Sat 2026-10-31 -> Mon Nov 2.
	oct31, _ := ParseCalendarDate("2026-10-31")
	if oct31.Weekday() != time.Saturday {
		t.Fatalf("2026-10-31 weekday %v", oct31.Weekday())
	}
	if got := FormatCalendarDate(AdjustWeekend(oct31, WeekendNextWorkingDay)); got != "2026-11-02" {
		t.Fatalf("month-crossing adjust: %s", got)
	}
	// Override precedence over policy.
	adj := AdjustWeekend(sun, WeekendNextWorkingDay)
	ov := "2026-12-08"
	if got := EffectiveDate(adj, &ov); got != "2026-12-08" {
		t.Fatalf("override precedence: %s", got)
	}
	if got := EffectiveDate(adj, nil); got != "2026-12-07" {
		t.Fatalf("policy effective: %s", got)
	}
}

func TestRecurringGenerationBoundedIdempotentAndBalancesUntouched(t *testing.T) {
	w := newWorld(t)
	ctx := context.Background()
	setClock(w, "2026-12-01")
	acct := mustAccount(t, w, w.alice, CreateAccountInput{Name: "Main", Type: AccountChecking, Visibility: VisibilityShared, OpeningBalanceMinor: 100000})
	in := recurringInput("Internet", acct.ID, 5000)
	in.WeekendPolicy = WeekendNextWorkingDay
	in.IdempotencyKey = "commit-internet-replay"
	c := mustCommitment(t, w, w.alice, in)

	before, err := w.svc.GetAccount(ctx, w.alice, acct.ID)
	if err != nil {
		t.Fatal(err)
	}
	if before.BalanceMinor != 100000 {
		t.Fatalf("commitment creation moved balance: %d", before.BalanceMinor)
	}
	txns, _, err := w.svc.ListTransactions(ctx, w.alice, TxnFilter{Limit: 50})
	if err != nil {
		t.Fatal(err)
	}
	for _, tx := range txns {
		if tx.Type == TxnExpense {
			t.Fatalf("commitment created a fake expense transaction: %+v", tx)
		}
	}

	o1 := occOf(t, w, w.alice, c.ID, 1)
	if o1.NominalDueDate != "2026-12-05" || o1.PolicyAdjustedDate != "2026-12-07" || o1.EffectiveDueDate != "2026-12-07" {
		t.Fatalf("occurrence 1 dates wrong: %+v", o1)
	}
	if o1.ExpectedAmount() == nil || *o1.ExpectedAmount() != 5000 {
		t.Fatalf("occurrence 1 amount: %v", o1.ExpectedAmount())
	}
	// Bounded rolling horizon (12 months) and stable on regeneration.
	occs1, err := w.svc.ListOccurrences(ctx, w.alice, c.ID, "2026-01-01", "2028-01-01")
	if err != nil {
		t.Fatal(err)
	}
	if len(occs1) != 12 { // Dec 2026 .. Nov 2027 within today+12mo (Dec 1 2027)
		t.Fatalf("expected 12 horizon occurrences, got %d", len(occs1))
	}
	occs2, err := w.svc.ListOccurrences(ctx, w.alice, c.ID, "2026-01-01", "2028-01-01")
	if err != nil {
		t.Fatal(err)
	}
	if len(occs2) != len(occs1) {
		t.Fatalf("regeneration duplicated occurrences: %d vs %d", len(occs1), len(occs2))
	}
	for i := range occs1 {
		if occs1[i].ID != occs2[i].ID {
			t.Fatalf("occurrence %d id unstable", i)
		}
	}
	// Creation replay is idempotent.
	again, replayed, err := w.svc.CreateCommitment(ctx, w.alice, CreateCommitmentInput{
		IdempotencyKey: in.IdempotencyKey, Kind: in.Kind, Name: in.Name, Visibility: in.Visibility,
		DefaultPaymentAccountID: acct.ID, AmountMode: AmountFixed, DefaultAmountMinor: int64p(5000),
		Frequency: FreqMonthly, FirstDueDate: in.FirstDueDate, WeekendPolicy: WeekendNextWorkingDay,
	})
	if err != nil || !replayed || again.ID != c.ID {
		t.Fatalf("create replay: %+v replayed=%v err=%v", again, replayed, err)
	}
}

func TestInstallmentOverridesArePerOccurrence(t *testing.T) {
	w := newWorld(t)
	ctx := context.Background()
	setClock(w, "2026-12-01")
	a := mustAccount(t, w, w.alice, CreateAccountInput{Name: "Main Bank", Type: AccountChecking, Visibility: VisibilityShared, OpeningBalanceMinor: 100000})
	b := mustAccount(t, w, w.alice, CreateAccountInput{Name: "Other Bank", Type: AccountChecking, Visibility: VisibilityShared, OpeningBalanceMinor: 50000})
	c := mustCommitment(t, w, w.alice, installmentInput("PayPal Pay in 3", a.ID, 10000, 3))

	occs, err := w.svc.ListOccurrences(ctx, w.alice, c.ID, "2026-01-01", "2027-12-31")
	if err != nil {
		t.Fatal(err)
	}
	if len(occs) != 3 {
		t.Fatalf("installment must have exactly 3 occurrences, got %d", len(occs))
	}
	// Occurrence 2: different account, amount and date.
	o2 := occOf(t, w, w.alice, c.ID, 2)
	upd, err := w.svc.UpdateOccurrence(ctx, w.alice, o2.ID, UpdateOccurrenceInput{
		ExpectedDateOverride: strp("2027-01-22"), ExpectedAmountMinor: int64p(12000),
		PaymentAccountID: strp(b.ID), ExpectedRevision: o2.Revision,
	})
	if err != nil {
		t.Fatal(err)
	}
	if upd.EffectiveDueDate != "2027-01-22" || *upd.ExpectedAmount() != 12000 || upd.PaymentAccountID != b.ID {
		t.Fatalf("override not applied: %+v", upd)
	}
	// Siblings untouched.
	o1 := occOf(t, w, w.alice, c.ID, 1)
	o3 := occOf(t, w, w.alice, c.ID, 3)
	if *o1.ExpectedAmount() != 10000 || o1.PaymentAccountID != a.ID || o1.EffectiveDueDate != "2026-12-20" {
		t.Fatalf("sibling 1 changed: %+v", o1)
	}
	if *o3.ExpectedAmount() != 10000 || o3.PaymentAccountID != a.ID {
		t.Fatalf("sibling 3 changed: %+v", o3)
	}
	// Forecast attributes each installment to its own account.
	fc, err := w.svc.Forecast(ctx, w.alice, "2026-12-01", "2027-03-31")
	if err != nil {
		t.Fatal(err)
	}
	if !fc.Complete {
		t.Fatalf("forecast should be complete: %+v", fc)
	}
	byAcct := map[string]int64{}
	for _, fa := range fc.Accounts {
		byAcct[fa.AccountID] = fa.ObligationsMinor
	}
	if byAcct[a.ID] != 20000 || byAcct[b.ID] != 12000 {
		t.Fatalf("per-account obligations wrong: %v (accounts %+v)", byAcct, fc.Accounts)
	}
	// Clearing overrides restores commitment defaults.
	upd2, err := w.svc.UpdateOccurrence(ctx, w.alice, upd.ID, UpdateOccurrenceInput{
		ClearDateOverride: true, ClearExpectedAmount: true, PaymentAccountID: strp(""),
		ExpectedRevision: upd.Revision,
	})
	if err != nil {
		t.Fatal(err)
	}
	if upd2.EffectiveDueDate != upd2.PolicyAdjustedDate || *upd2.ExpectedAmount() != 10000 || upd2.PaymentAccountID != a.ID {
		t.Fatalf("clear overrides failed: %+v", upd2)
	}
}

func TestPolicyChangePreservesOverriddenAndPaidOccurrences(t *testing.T) {
	w := newWorld(t)
	ctx := context.Background()
	setClock(w, "2026-12-01")
	acct := mustAccount(t, w, w.alice, CreateAccountInput{Name: "Main", Type: AccountChecking, Visibility: VisibilityShared, OpeningBalanceMinor: 1000000})
	in := recurringInput("Electricity", acct.ID, 9000)
	in.WeekendPolicy = WeekendNextWorkingDay
	c := mustCommitment(t, w, w.alice, in)

	o1 := occOf(t, w, w.alice, c.ID, 1) // Sat Dec 5 -> Mon Dec 7
	if _, err := w.svc.UpdateOccurrence(ctx, w.alice, o1.ID, UpdateOccurrenceInput{
		ExpectedDateOverride: strp("2026-12-09"), ExpectedRevision: o1.Revision,
	}); err != nil {
		t.Fatal(err)
	}
	o2 := occOf(t, w, w.alice, c.ID, 2) // Tue Jan 5 2027
	tx := expense(t, w, w.alice, acct.ID, 9000, "2027-01-05", "Electricity")
	if _, _, err := w.svc.LinkOccurrenceTransaction(ctx, w.alice, o2.ID, tx.ID, "link-o2", o2.Revision); err != nil {
		t.Fatal(err)
	}
	// Switch policy to keep: future Saturdays stay put, override and
	// paid history are untouched.
	cur, err := w.svc.GetCommitment(ctx, w.alice, c.ID)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := w.svc.UpdateCommitment(ctx, w.alice, c.ID, UpdateCommitmentInput{
		WeekendPolicy: strp(WeekendKeep), ExpectedRevision: cur.Revision,
	}); err != nil {
		t.Fatal(err)
	}
	o1After := occOf(t, w, w.alice, c.ID, 1)
	if o1After.EffectiveDueDate != "2026-12-09" {
		t.Fatalf("overridden occurrence rewritten by policy change: %s", o1After.EffectiveDueDate)
	}
	o2After := occOf(t, w, w.alice, c.ID, 2)
	if o2After.Status != OccurrencePaid || o2After.EffectiveDueDate != "2027-01-05" || o2After.LinkedTransactionID == "" {
		t.Fatalf("paid occurrence rewritten: %+v", o2After)
	}
	// June 5 2027 is a Saturday: under keep it stays June 5.
	o7 := occOf(t, w, w.alice, c.ID, 7)
	if o7.NominalDueDate != "2027-06-05" || o7.EffectiveDueDate != "2027-06-05" {
		t.Fatalf("new policy not applied to future occurrences: %+v", o7)
	}
}

func TestVariableUnknownAmountMarksForecastIncomplete(t *testing.T) {
	w := newWorld(t)
	ctx := context.Background()
	setClock(w, "2026-12-01")
	acct := mustAccount(t, w, w.alice, CreateAccountInput{Name: "Main", Type: AccountChecking, Visibility: VisibilityShared, OpeningBalanceMinor: 100000})
	in := CreateCommitmentInput{
		Kind: CommitmentRecurring, Name: "Electricity estimate", Visibility: VisibilityShared,
		DefaultPaymentAccountID: acct.ID, AmountMode: AmountVariable,
		Frequency: FreqMonthly, FirstDueDate: "2026-12-10", WeekendPolicy: WeekendKeep,
	}
	c := mustCommitment(t, w, w.alice, in)
	o1 := occOf(t, w, w.alice, c.ID, 1)
	if o1.ExpectedAmount() != nil {
		t.Fatalf("variable occurrence must start unknown, got %d", *o1.ExpectedAmount())
	}
	if !o1.NeedsAttention || o1.DisplayStatus != "due" {
		// Dec 10 is in the future relative to Dec 1: upcoming + attention.
		if o1.DisplayStatus != "upcoming" || !o1.NeedsAttention {
			t.Fatalf("unknown occurrence annotation: %+v", o1)
		}
	}
	fc, err := w.svc.Forecast(ctx, w.alice, "2026-12-01", "2026-12-31")
	if err != nil {
		t.Fatal(err)
	}
	if fc.Complete || fc.UnknownCount != 1 {
		t.Fatalf("unknown amount must make forecast incomplete: %+v", fc)
	}
	if fc.Accounts[0].ObligationsMinor != 0 || fc.AvailableMinor != 100000 {
		t.Fatalf("unknown amount must not be treated as zero-reservation or deducted: %+v", fc.Accounts[0])
	}
	// Entering an estimate completes the projection.
	if _, err := w.svc.UpdateOccurrence(ctx, w.alice, o1.ID, UpdateOccurrenceInput{
		ExpectedAmountMinor: int64p(9000), ExpectedRevision: o1.Revision,
	}); err != nil {
		t.Fatal(err)
	}
	fc, err = w.svc.Forecast(ctx, w.alice, "2026-12-01", "2026-12-31")
	if err != nil {
		t.Fatal(err)
	}
	if !fc.Complete || fc.ObligationsMinor != 9000 || fc.AvailableMinor != 91000 {
		t.Fatalf("estimate not in forecast: %+v", fc)
	}
}

func TestLinkActualTransactionVarianceAndNoDoubleCount(t *testing.T) {
	w := newWorld(t)
	ctx := context.Background()
	setClock(w, "2026-12-01")
	acct := mustAccount(t, w, w.alice, CreateAccountInput{Name: "Main", Type: AccountChecking, Visibility: VisibilityShared, OpeningBalanceMinor: 100000})
	in := recurringInput("Electricity", acct.ID, 9000)
	in.FirstDueDate = "2026-12-10"
	c := mustCommitment(t, w, w.alice, in)
	// Estimate ahead: €90 expected.
	o1 := occOf(t, w, w.alice, c.ID, 1)

	// Actual bill €103.42 recorded through the normal workflow, not yet linked.
	tx := expense(t, w, w.alice, acct.ID, 10342, "2026-12-10", "Electricity bill")
	bal, _ := w.svc.GetAccount(ctx, w.alice, acct.ID)
	if bal.BalanceMinor != 89658 {
		t.Fatalf("actual expense should move balance once: %d", bal.BalanceMinor)
	}
	// Before linking, the forecast still shows the obligation (plus a
	// potential-match alert) — confirmed payment only drops it.
	fc, _ := w.svc.Forecast(ctx, w.alice, "2026-12-01", "2026-12-31")
	foundMatch := false
	for _, it := range fc.Items {
		if it.OccurrenceID == o1.ID && it.PotentialMatch {
			foundMatch = true
		}
	}
	if !foundMatch {
		t.Fatalf("expected potential-match flag before linking: %+v", fc.Items)
	}
	// Suggestions propose the transaction; linking is explicit.
	sug, err := w.svc.OccurrenceMatches(ctx, w.alice, o1.ID)
	if err != nil || len(sug) == 0 || sug[0].Transaction.ID != tx.ID {
		t.Fatalf("suggestions: %v %+v", err, sug)
	}
	linked, replayed, err := w.svc.LinkOccurrenceTransaction(ctx, w.alice, o1.ID, tx.ID, "link-bill", o1.Revision)
	if err != nil || replayed {
		t.Fatalf("link: %v replayed=%v", err, replayed)
	}
	if linked.Status != OccurrencePaid || linked.ActualAmountMinor == nil || *linked.ActualAmountMinor != 10342 {
		t.Fatalf("linked occurrence: %+v", linked)
	}
	if exp := linked.ExpectedAmount(); exp == nil || *exp != 9000 {
		t.Fatalf("expected amount must be preserved after linking: %v", exp)
	}
	if linked.ActualTransactionDate != "2026-12-10" {
		t.Fatalf("actual date: %s", linked.ActualTransactionDate)
	}
	// Forecast reservation removed; balance counted the expense once.
	fc, _ = w.svc.Forecast(ctx, w.alice, "2026-12-01", "2026-12-31")
	if fc.ObligationsMinor != 0 || fc.AvailableMinor != 89658 {
		t.Fatalf("double count after link: %+v", fc)
	}
	// Replay with the same key returns the paid occurrence, no error.
	_, replayed, err = w.svc.LinkOccurrenceTransaction(ctx, w.alice, o1.ID, tx.ID, "link-bill", o1.Revision)
	if err != nil || !replayed {
		t.Fatalf("link replay: err=%v replayed=%v", err, replayed)
	}
	// Voiding the actual payment un-reconciles the occurrence.
	cur, _ := w.svc.GetTransaction(ctx, w.alice, tx.ID)
	if _, _, err := w.svc.VoidTransaction(ctx, w.alice, tx.ID, cur.Revision, "void-bill"); err != nil {
		t.Fatal(err)
	}
	o1After := occOf(t, w, w.alice, c.ID, 1)
	if o1After.Status != OccurrenceUpcoming || o1After.LinkedTransactionID != "" {
		t.Fatalf("void did not un-reconcile: %+v", o1After)
	}
	fc, _ = w.svc.Forecast(ctx, w.alice, "2026-12-01", "2026-12-31")
	if fc.ObligationsMinor != 9000 {
		t.Fatalf("reservation should return after void: %+v", fc)
	}
}

func TestLinkValidationWrongAccountAndDoubleLink(t *testing.T) {
	w := newWorld(t)
	ctx := context.Background()
	setClock(w, "2026-12-01")
	a := mustAccount(t, w, w.alice, CreateAccountInput{Name: "A", Type: AccountChecking, Visibility: VisibilityShared, OpeningBalanceMinor: 100000})
	b := mustAccount(t, w, w.alice, CreateAccountInput{Name: "B", Type: AccountChecking, Visibility: VisibilityShared, OpeningBalanceMinor: 100000})
	c := mustCommitment(t, w, w.alice, recurringInput("Internet", a.ID, 5000))
	o1 := occOf(t, w, w.alice, c.ID, 1)
	wrong := expense(t, w, w.alice, b.ID, 5000, "2026-12-05", "Internet")
	if _, _, err := w.svc.LinkOccurrenceTransaction(ctx, w.alice, o1.ID, wrong.ID, "link-wrong", o1.Revision); err == nil {
		t.Fatal("linking a transaction from another account must be rejected")
	}
	right := expense(t, w, w.alice, a.ID, 5000, "2026-12-05", "Internet")
	linked, _, err := w.svc.LinkOccurrenceTransaction(ctx, w.alice, o1.ID, right.ID, "link-right", o1.Revision)
	if err != nil {
		t.Fatal(err)
	}
	// The same transaction cannot evidence a second occurrence.
	o2 := occOf(t, w, w.alice, c.ID, 2)
	if _, _, err := w.svc.LinkOccurrenceTransaction(ctx, w.alice, o2.ID, right.ID, "link-twice", o2.Revision); err == nil {
		t.Fatal("double-linking one transaction must be rejected")
	}
	// Unlink returns it to upcoming.
	if _, err := w.svc.UnlinkOccurrenceTransaction(ctx, w.alice, linked.ID, linked.Revision); err != nil {
		t.Fatal(err)
	}
	o1After := occOf(t, w, w.alice, c.ID, 1)
	if o1After.Status != OccurrenceUpcoming || o1After.LinkedTransactionID != "" {
		t.Fatalf("unlink failed: %+v", o1After)
	}
}

func TestForecastSequentialCoverageSharedAccount(t *testing.T) {
	w := newWorld(t)
	ctx := context.Background()
	setClock(w, "2026-12-01")
	acct := mustAccount(t, w, w.alice, CreateAccountInput{Name: "Main", Type: AccountChecking, Visibility: VisibilityShared, OpeningBalanceMinor: 50000})
	// Three €200 commitments on one €500 account: covered, partial, uncovered.
	for i, name := range []string{"Bill A", "Bill B", "Bill C"} {
		in := recurringInput(name, acct.ID, 20000)
		in.FirstDueDate = []string{"2026-12-05", "2026-12-10", "2026-12-15"}[i]
		mustCommitment(t, w, w.alice, in)
	}
	fc, err := w.svc.Forecast(ctx, w.alice, "2026-12-01", "2026-12-31")
	if err != nil {
		t.Fatal(err)
	}
	if len(fc.Accounts) != 1 {
		t.Fatalf("accounts: %+v", fc.Accounts)
	}
	fa := fc.Accounts[0]
	if fa.ObligationsMinor != 60000 || fa.AvailableMinor != -10000 || fa.ShortfallMinor != 10000 {
		t.Fatalf("shared-account totals wrong: %+v", fa)
	}
	// €500 - €200 - €200 = €100 left for the third: covered, covered
	// (sequential semantics), then partial with a €100 shortfall.
	wantCov := []string{CoverageCovered, CoverageCovered, CoveragePartial}
	wantAfter := []int64{30000, 10000, -10000}
	items := fa.Items
	// January occurrences exist but are outside the horizon.
	if len(items) != 3 {
		t.Fatalf("expected 3 in-horizon items, got %d (%+v)", len(items), items)
	}
	for i := range items {
		if items[i].Coverage != wantCov[i] || items[i].BalanceAfterMinor == nil || *items[i].BalanceAfterMinor != wantAfter[i] {
			t.Fatalf("item %d coverage/balance wrong: %+v want %s/%d", i, items[i], wantCov[i], wantAfter[i])
		}
	}
	// Widening the horizon pulls in January's three €200 bills.
	fc, err = w.svc.Forecast(ctx, w.alice, "2026-12-01", "2027-01-31")
	if err != nil {
		t.Fatal(err)
	}
	if fc.Accounts[0].ObligationsMinor != 120000 {
		t.Fatalf("horizon widening failed: %+v", fc.Accounts[0])
	}
}

func TestForecastUnassignedObligationIncomplete(t *testing.T) {
	w := newWorld(t)
	ctx := context.Background()
	setClock(w, "2026-12-01")
	acct := mustAccount(t, w, w.alice, CreateAccountInput{Name: "Main", Type: AccountChecking, Visibility: VisibilityShared, OpeningBalanceMinor: 100000})
	in := recurringInput("No account bill", "", 7000)
	c := mustCommitment(t, w, w.alice, in)
	o1 := occOf(t, w, w.alice, c.ID, 1)
	if !o1.NeedsAttention || len(o1.AttentionReasons) != 1 || o1.AttentionReasons[0] != "unassigned_account" {
		t.Fatalf("unassigned annotation: %+v", o1)
	}
	fc, err := w.svc.Forecast(ctx, w.alice, "2026-12-01", "2026-12-31")
	if err != nil {
		t.Fatal(err)
	}
	if fc.Complete || fc.UnassignedCount != 1 || len(fc.Unassigned) != 1 {
		t.Fatalf("unassigned forecast: %+v", fc)
	}
	if fc.AvailableMinor != 100000 {
		t.Fatalf("unassigned obligation must not be deducted from an unrelated account: %+v", fc)
	}
	_ = acct
}

func TestInstallmentCompletionAndSkipExclusion(t *testing.T) {
	w := newWorld(t)
	ctx := context.Background()
	setClock(w, "2026-12-01")
	acct := mustAccount(t, w, w.alice, CreateAccountInput{Name: "Main", Type: AccountChecking, Visibility: VisibilityShared, OpeningBalanceMinor: 100000})
	c := mustCommitment(t, w, w.alice, installmentInput("Loan", acct.ID, 10000, 2))
	o1 := occOf(t, w, w.alice, c.ID, 1)
	o2 := occOf(t, w, w.alice, c.ID, 2)
	if _, err := w.svc.ResolveOccurrence(ctx, w.alice, o1.ID, "skip", o1.Revision); err != nil {
		t.Fatal(err)
	}
	fc, _ := w.svc.Forecast(ctx, w.alice, "2026-12-01", "2027-06-30")
	if fc.ObligationsMinor != 10000 {
		t.Fatalf("skipped installment must not reserve: %+v", fc)
	}
	tx := expense(t, w, w.alice, acct.ID, 10000, "2027-01-20", "Loan")
	if _, _, err := w.svc.LinkOccurrenceTransaction(ctx, w.alice, o2.ID, tx.ID, "link-loan2", o2.Revision); err != nil {
		t.Fatal(err)
	}
	got, err := w.svc.GetCommitment(ctx, w.alice, c.ID)
	if err != nil {
		t.Fatal(err)
	}
	if got.Status != CommitmentCompleted {
		t.Fatalf("plan with all occurrences resolved must complete, got %s", got.Status)
	}
	// History survives: both occurrences still listed with statuses.
	o1After := occOf(t, w, w.alice, c.ID, 1)
	if o1After.Status != OccurrenceSkipped {
		t.Fatalf("skipped history lost: %+v", o1After)
	}
}

func TestForecastIncludesCreditStatementExactlyOnce(t *testing.T) {
	w := newWorld(t)
	ctx := context.Background()
	// The credit account's first billing cycle starts at creation:
	// create it before the November purchase, then advance time.
	setClock(w, "2026-11-01")
	pay := mustAccount(t, w, w.alice, CreateAccountInput{Name: "Pay acct", Type: AccountChecking, Visibility: VisibilityShared, OpeningBalanceMinor: 300000})
	cardIn := creditInput("Card", pay.ID)
	cardIn.AutoSettle = boolp(false)
	card := mustCredit(t, w, w.alice, cardIn)
	// €100 purchase on Nov 10 -> Nov 26 close (Thu), payment Dec 1.
	expense(t, w, w.alice, card.ID, 10000, "2026-11-10", "Groceries card")
	setClock(w, "2026-12-20")
	// A recurring bill on the same payment account due Dec 25.
	bill := recurringInput("Internet", pay.ID, 5000)
	bill.FirstDueDate = "2026-12-25"
	mustCommitment(t, w, w.alice, bill)

	fc, err := w.svc.Forecast(ctx, w.alice, "2026-12-01", "2026-12-31")
	if err != nil {
		t.Fatal(err)
	}
	stmtCount := 0
	var stmtItem, billItem *ForecastItem
	for i := range fc.Items {
		it := &fc.Items[i]
		if it.Kind == ForecastCreditStatement {
			stmtCount++
			stmtItem = it
		}
		if it.Kind == CommitmentRecurring {
			billItem = it
		}
	}
	if stmtCount != 1 || stmtItem == nil {
		t.Fatalf("statement must appear exactly once: %+v", fc.Items)
	}
	if stmtItem.EffectiveDate != "2026-12-01" || stmtItem.AmountMinor == nil || *stmtItem.AmountMinor != 10000 {
		t.Fatalf("statement item wrong: %+v", stmtItem)
	}
	if billItem == nil || billItem.BalanceBeforeMinor == nil || *billItem.BalanceBeforeMinor != 290000 {
		t.Fatalf("sequential order wrong (statement first): stmt=%+v bill=%+v", stmtItem, billItem)
	}
	if fc.ObligationsMinor != 15000 || fc.AvailableMinor != 285000 {
		t.Fatalf("unified totals wrong: %+v", fc)
	}
	// M11 settlement is untouched by forecasting: still awaiting, no transfer.
	stmts, err := w.svc.ListStatements(ctx, w.alice, card.ID)
	if err != nil {
		t.Fatal(err)
	}
	for _, st := range stmts {
		if st.Status == StatementPaid {
			t.Fatalf("forecast must not settle statements: %+v", st)
		}
	}
	// Settled statements drop out of the forecast.
	if _, _, err := w.svc.SettleStatement(ctx, w.alice, stmts[len(stmts)-1].ID, "settle-it"); err != nil {
		t.Fatal(err)
	}
	fc, err = w.svc.Forecast(ctx, w.alice, "2026-12-01", "2026-12-31")
	if err != nil {
		t.Fatal(err)
	}
	for _, it := range fc.Items {
		if it.Kind == ForecastCreditStatement {
			t.Fatalf("settled statement still in forecast: %+v", it)
		}
	}
	if fc.ObligationsMinor != 5000 {
		t.Fatalf("after settlement only the bill remains: %+v", fc)
	}
}

func TestCommitmentPrivacyTwoPrincipals(t *testing.T) {
	w := newWorld(t)
	ctx := context.Background()
	setClock(w, "2026-12-01")
	shared := mustAccount(t, w, w.alice, CreateAccountInput{Name: "Shared acct", Type: AccountChecking, Visibility: VisibilityShared, OpeningBalanceMinor: 100000})
	privAcct := mustAccount(t, w, w.alice, CreateAccountInput{Name: "Alice private acct", Type: AccountChecking, Visibility: VisibilityPrivate, OpeningBalanceMinor: 777000})

	// Alice's private commitment is invisible to Bob everywhere.
	pin := recurringInput("Alice secret bill", shared.ID, 3000)
	pin.Visibility = VisibilityPrivate
	pc := mustCommitment(t, w, w.alice, pin)
	if _, err := w.svc.GetCommitment(ctx, w.bob, pc.ID); !errors.Is(err, ErrNotFound) {
		t.Fatalf("bob must not see alice's private commitment: %v", err)
	}
	for _, c := range mustList(t, w, w.bob) {
		if c.ID == pc.ID {
			t.Fatal("private commitment leaked into bob's list")
		}
	}
	fcBob, err := w.svc.Forecast(ctx, w.bob, "2026-12-01", "2026-12-31")
	if err != nil {
		t.Fatal(err)
	}
	if fcBob.ObligationsMinor != 0 {
		t.Fatalf("bob's forecast must exclude alice's private bill: %+v", fcBob)
	}
	if aliceOK(t, w, pc.ID) != true {
		t.Fatal("alice should see her own private commitment")
	}

	// Shared commitment funded by Alice's private account: Bob sees
	// the commitment but never the account identity/balance, and his
	// projection is explicitly incomplete.
	sin := recurringInput("Shared bill from private acct", privAcct.ID, 4000)
	sc := mustCommitment(t, w, w.alice, sin)
	bobView, err := w.svc.GetCommitment(ctx, w.bob, sc.ID)
	if err != nil {
		t.Fatal(err)
	}
	// The internal ID stays on the service struct (as with M11
	// accounts); the DTO gates it on Visible. Name must never leak.
	if bobView.DefaultPaymentAccountVisible || bobView.DefaultPaymentAccountName != "" {
		t.Fatalf("private funding account leaked to bob: %+v", bobView)
	}
	aliceView, err := w.svc.GetCommitment(ctx, w.alice, sc.ID)
	if err != nil {
		t.Fatal(err)
	}
	if !aliceView.DefaultPaymentAccountVisible || aliceView.DefaultPaymentAccountName != "Alice private acct" {
		t.Fatalf("alice should see her funding account: %+v", aliceView)
	}
	fcBob, err = w.svc.Forecast(ctx, w.bob, "2026-12-01", "2026-12-31")
	if err != nil {
		t.Fatal(err)
	}
	if fcBob.Complete {
		t.Fatalf("bob's projection must be incomplete (invisible funding): %+v", fcBob)
	}
	for _, it := range fcBob.Items {
		if it.PaymentAccountName == "Alice private acct" {
			t.Fatalf("private account name leaked into bob's forecast: %+v", it)
		}
	}
}

func mustList(t *testing.T, w *world, p *identity.Principal) []Commitment {
	t.Helper()
	cs, err := w.svc.ListCommitments(context.Background(), p)
	if err != nil {
		t.Fatal(err)
	}
	return cs
}

func aliceOK(t *testing.T, w *world, id string) bool {
	t.Helper()
	_, err := w.svc.GetCommitment(context.Background(), w.alice, id)
	return err == nil
}

func TestCommitmentScheduleShrinkCancelsFutureOnly(t *testing.T) {
	w := newWorld(t)
	ctx := context.Background()
	setClock(w, "2026-12-01")
	acct := mustAccount(t, w, w.alice, CreateAccountInput{Name: "Main", Type: AccountChecking, Visibility: VisibilityShared, OpeningBalanceMinor: 100000})
	c := mustCommitment(t, w, w.alice, installmentInput("Plan", acct.ID, 10000, 3))
	// Pay installment 1, then shrink the plan to... total can only
	// grow/shrink via update; shrinking to 2 cancels mutable #3 only.
	o1 := occOf(t, w, w.alice, c.ID, 1)
	tx := expense(t, w, w.alice, acct.ID, 10000, "2026-12-20", "Plan")
	if _, _, err := w.svc.LinkOccurrenceTransaction(ctx, w.alice, o1.ID, tx.ID, "shrink-link", o1.Revision); err != nil {
		t.Fatal(err)
	}
	cur, err := w.svc.GetCommitment(ctx, w.alice, c.ID)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := w.svc.UpdateCommitment(ctx, w.alice, c.ID, UpdateCommitmentInput{
		TotalInstallments: intp(2), ExpectedRevision: cur.Revision,
	}); err != nil {
		t.Fatal(err)
	}
	o3 := occOf(t, w, w.alice, c.ID, 3)
	if o3.Status != OccurrenceCancelled {
		t.Fatalf("shrunk-away future installment must cancel: %+v", o3)
	}
	o1After := occOf(t, w, w.alice, c.ID, 1)
	if o1After.Status != OccurrencePaid {
		t.Fatalf("paid history rewritten by shrink: %+v", o1After)
	}
	fc, _ := w.svc.Forecast(ctx, w.alice, "2026-12-01", "2027-06-30")
	if fc.ObligationsMinor != 10000 {
		t.Fatalf("only installment 2 should reserve: %+v", fc)
	}
}

func TestCommitmentValidationRejectsBadConfigs(t *testing.T) {
	w := newWorld(t)
	setClock(w, "2026-12-01")
	acct := mustAccount(t, w, w.alice, CreateAccountInput{Name: "Main", Type: AccountChecking, Visibility: VisibilityShared, OpeningBalanceMinor: 1000})
	card := mustCredit(t, w, w.alice, creditInput("Card2", acct.ID))

	bads := []CreateCommitmentInput{}
	b := recurringInput("Bad freq", acct.ID, 100)
	b.Frequency = "daily"
	bads = append(bads, b)
	b = recurringInput("Bad policy", acct.ID, 100)
	b.WeekendPolicy = "previous_working_day"
	bads = append(bads, b)
	b = recurringInput("Bad date", acct.ID, 100)
	b.FirstDueDate = "2026-13-01"
	bads = append(bads, b)
	b = recurringInput("Credit funding", card.ID, 100)
	bads = append(bads, b)
	b = recurringInput("Unknown funding", "no-such-acct", 100)
	bads = append(bads, b)
	b = recurringInput("Zero amount", acct.ID, 0)
	b.DefaultAmountMinor = int64p(0)
	bads = append(bads, b)
	b = installmentInput("No total", acct.ID, 100, 0)
	b.TotalInstallments = nil
	bads = append(bads, b)
	b = recurringInput("End before first", acct.ID, 100)
	b.EndDate = strp("2026-01-01")
	bads = append(bads, b)

	for i, in := range bads {
		in.IdempotencyKey = "bad-" + itoa(i)
		if _, _, err := w.svc.CreateCommitment(context.Background(), w.alice, in); err == nil {
			t.Fatalf("bad config %d (%s) accepted", i, in.Name)
		}
	}
}

// --- Independent-review regression tests (M12.7) ---

func TestVoidLinkedPaymentReopensCompletedInstallment(t *testing.T) {
	w := newWorld(t)
	ctx := context.Background()
	setClock(w, "2026-12-01")
	acct := mustAccount(t, w, w.alice, CreateAccountInput{Name: "Main", Type: AccountChecking, Visibility: VisibilityShared, OpeningBalanceMinor: 100000})
	c := mustCommitment(t, w, w.alice, installmentInput("One-shot plan", acct.ID, 10000, 1))
	o1 := occOf(t, w, w.alice, c.ID, 1)
	tx := expense(t, w, w.alice, acct.ID, 10000, "2026-12-20", "One-shot plan")
	if _, _, err := w.svc.LinkOccurrenceTransaction(ctx, w.alice, o1.ID, tx.ID, "reopen-link", o1.Revision); err != nil {
		t.Fatal(err)
	}
	got, err := w.svc.GetCommitment(ctx, w.alice, c.ID)
	if err != nil {
		t.Fatal(err)
	}
	if got.Status != CommitmentCompleted {
		t.Fatalf("expected completed, got %s", got.Status)
	}
	// Void the only payment evidence: the obligation must come back
	// everywhere, not vanish from the forecast.
	cur, err := w.svc.GetTransaction(ctx, w.alice, tx.ID)
	if err != nil {
		t.Fatal(err)
	}
	if _, _, err := w.svc.VoidTransaction(ctx, w.alice, tx.ID, cur.Revision, "reopen-void"); err != nil {
		t.Fatal(err)
	}
	o1After := occOf(t, w, w.alice, c.ID, 1)
	if o1After.Status != OccurrenceUpcoming {
		t.Fatalf("voided linked occurrence must reopen: %+v", o1After)
	}
	got, err = w.svc.GetCommitment(ctx, w.alice, c.ID)
	if err != nil {
		t.Fatal(err)
	}
	if got.Status != CommitmentActive {
		t.Fatalf("completed plan must reopen when its payment is voided, got %s", got.Status)
	}
	fc, err := w.svc.Forecast(ctx, w.alice, "2026-12-01", "2026-12-31")
	if err != nil {
		t.Fatal(err)
	}
	if fc.ObligationsMinor != 10000 {
		t.Fatalf("reopened obligation missing from forecast: %+v", fc)
	}
}

func TestScheduleShrinkRevivesButExplicitCancelIsPermanent(t *testing.T) {
	w := newWorld(t)
	ctx := context.Background()
	setClock(w, "2026-12-01")
	acct := mustAccount(t, w, w.alice, CreateAccountInput{Name: "Main", Type: AccountChecking, Visibility: VisibilityShared, OpeningBalanceMinor: 100000})
	c := mustCommitment(t, w, w.alice, installmentInput("Revive plan", acct.ID, 10000, 3))

	setTotal := func(total int) {
		t.Helper()
		cur, err := w.svc.GetCommitment(ctx, w.alice, c.ID)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := w.svc.UpdateCommitment(ctx, w.alice, c.ID, UpdateCommitmentInput{
			TotalInstallments: intp(total), ExpectedRevision: cur.Revision,
		}); err != nil {
			t.Fatal(err)
		}
	}
	setTotal(2)
	if o3 := occOf(t, w, w.alice, c.ID, 3); o3.Status != OccurrenceCancelled || !o3.ScheduleCancelled {
		t.Fatalf("shrunk occurrence must be schedule-cancelled: %+v", o3)
	}
	setTotal(3)
	o3 := occOf(t, w, w.alice, c.ID, 3)
	if o3.Status != OccurrenceUpcoming || o3.ScheduleCancelled {
		t.Fatalf("regrown schedule must revive schedule-cancelled occurrence: %+v", o3)
	}
	// Explicit owner cancel is permanent history.
	if _, err := w.svc.ResolveOccurrence(ctx, w.alice, o3.ID, "cancel", o3.Revision); err != nil {
		t.Fatal(err)
	}
	setTotal(2)
	setTotal(3)
	o3 = occOf(t, w, w.alice, c.ID, 3)
	if o3.Status != OccurrenceCancelled || o3.ScheduleCancelled {
		t.Fatalf("explicit cancel must survive shrink/regrow: %+v", o3)
	}
}

func TestLinkRejectsCreditAccountAdoptionAndAllowsTransferLeg(t *testing.T) {
	w := newWorld(t)
	ctx := context.Background()
	setClock(w, "2026-12-01")
	pay := mustAccount(t, w, w.alice, CreateAccountInput{Name: "Pay", Type: AccountChecking, Visibility: VisibilityShared, OpeningBalanceMinor: 100000})
	card := mustCredit(t, w, w.alice, creditInput("CardX", pay.ID))

	// Unassigned occurrence + expense recorded on the credit card:
	// adopting the card as funding account must be rejected.
	noAcct := recurringInput("No account bill", "", 5000)
	nc := mustCommitment(t, w, w.alice, noAcct)
	no1 := occOf(t, w, w.alice, nc.ID, 1)
	cardExpense := expense(t, w, w.alice, card.ID, 5000, "2026-12-05", "Card purchase")
	if _, _, err := w.svc.LinkOccurrenceTransaction(ctx, w.alice, no1.ID, cardExpense.ID, "link-card-adopt", no1.Revision); err == nil {
		t.Fatal("adopting a credit account as funding account must be rejected")
	}

	// A commitment modeling a card payment reconciles against the
	// settlement transfer's from-leg (money out of the funding acct).
	cc := mustCommitment(t, w, w.alice, recurringInput("Card payment", pay.ID, 5000))
	co1 := occOf(t, w, w.alice, cc.ID, 1)
	tr, _, err := w.svc.CreateTransfer(ctx, w.alice, CreateTransferInput{
		FromAccountID: pay.ID, ToAccountID: card.ID, AmountMinor: 5000,
		TransactionDate: "2026-12-05", Description: "card payment",
		IdempotencyKey: "xfer-cardpay",
	})
	if err != nil {
		t.Fatal(err)
	}
	if tr.FromTransaction == nil {
		t.Fatal("transfer projection missing from-leg")
	}
	linked, _, err := w.svc.LinkOccurrenceTransaction(ctx, w.alice, co1.ID, tr.FromTransaction.ID, "link-xfer", co1.Revision)
	if err != nil {
		t.Fatalf("transfer-leg link: %v", err)
	}
	if linked.Status != OccurrencePaid || linked.ActualAmountMinor == nil || *linked.ActualAmountMinor != 5000 {
		t.Fatalf("transfer-linked occurrence: %+v", linked)
	}
	// Voiding the transfer un-reconciles and reopens it.
	cur, err := w.svc.GetTransaction(ctx, w.alice, tr.FromTransaction.ID)
	if err != nil {
		t.Fatal(err)
	}
	if _, _, err := w.svc.VoidTransaction(ctx, w.alice, tr.FromTransaction.ID, cur.Revision, "void-xfer"); err != nil {
		t.Fatal(err)
	}
	co1After := occOf(t, w, w.alice, cc.ID, 1)
	if co1After.Status != OccurrenceUpcoming {
		t.Fatalf("voided transfer must un-reconcile occurrence: %+v", co1After)
	}
}

func TestCompletionBlockedByPreservedPastOccurrenceBeyondTarget(t *testing.T) {
	w := newWorld(t)
	ctx := context.Background()
	setClock(w, "2026-10-01")
	acct := mustAccount(t, w, w.alice, CreateAccountInput{Name: "Main", Type: AccountChecking, Visibility: VisibilityShared, OpeningBalanceMinor: 100000})
	in := installmentInput("Past preservation plan", acct.ID, 10000, 3)
	in.FirstDueDate = "2026-10-10"
	c := mustCommitment(t, w, w.alice, in)
	o1 := occOf(t, w, w.alice, c.ID, 1)
	o2 := occOf(t, w, w.alice, c.ID, 2)
	tx1 := expense(t, w, w.alice, acct.ID, 10000, "2026-10-10", "plan 1")
	if _, _, err := w.svc.LinkOccurrenceTransaction(ctx, w.alice, o1.ID, tx1.ID, "past-link1", o1.Revision); err != nil {
		t.Fatal(err)
	}
	tx2 := expense(t, w, w.alice, acct.ID, 10000, "2026-11-10", "plan 2")
	if _, _, err := w.svc.LinkOccurrenceTransaction(ctx, w.alice, o2.ID, tx2.ID, "past-link2", o2.Revision); err != nil {
		t.Fatal(err)
	}
	// Occurrence 3 (Jan 10) is now past-due and unpaid; shrinking the
	// total to 2 preserves it (past rows are historical) — the plan
	// must NOT complete and the €100 must stay in the forecast.
	setClock(w, "2027-02-01")
	cur, err := w.svc.GetCommitment(ctx, w.alice, c.ID)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := w.svc.UpdateCommitment(ctx, w.alice, c.ID, UpdateCommitmentInput{
		TotalInstallments: intp(2), ExpectedRevision: cur.Revision,
	}); err != nil {
		t.Fatal(err)
	}
	got, err := w.svc.GetCommitment(ctx, w.alice, c.ID)
	if err != nil {
		t.Fatal(err)
	}
	if got.Status == CommitmentCompleted {
		t.Fatal("plan completed while a preserved past occurrence is still owed")
	}
	fc, err := w.svc.Forecast(ctx, w.alice, "2027-02-01", "2027-02-28")
	if err != nil {
		t.Fatal(err)
	}
	if fc.ObligationsMinor != 10000 {
		t.Fatalf("preserved past occurrence must reserve: %+v", fc)
	}
}

func TestWeeklyBackdatedCommitmentStillGeneratesCurrentOccurrences(t *testing.T) {
	w := newWorld(t)
	ctx := context.Background()
	setClock(w, "2026-12-01")
	acct := mustAccount(t, w, w.alice, CreateAccountInput{Name: "Main", Type: AccountChecking, Visibility: VisibilityShared, OpeningBalanceMinor: 100000})
	in := recurringInput("Ancient weekly", acct.ID, 1000)
	in.Frequency = FreqWeekly
	in.FirstDueDate = "2015-01-05"
	c := mustCommitment(t, w, w.alice, in)
	occs, err := w.svc.ListOccurrences(ctx, w.alice, c.ID, "2026-11-01", "2027-01-15")
	if err != nil {
		t.Fatal(err)
	}
	found := false
	for _, o := range occs {
		if o.NominalDueDate >= "2026-11-30" && o.Status == OccurrenceUpcoming {
			found = true
		}
	}
	if !found {
		t.Fatalf("backdated weekly commitment produced no current occurrences: %d rows", len(occs))
	}
	if len(occs) > 200 {
		t.Fatalf("generation not row-bounded: %d rows", len(occs))
	}
}

func TestCommitmentOverdueDisplayAndHorizonBoundaries(t *testing.T) {
	w := newWorld(t)
	ctx := context.Background()
	setClock(w, "2026-12-01")
	acct := mustAccount(t, w, w.alice, CreateAccountInput{Name: "Main", Type: AccountChecking, Visibility: VisibilityShared, OpeningBalanceMinor: 100000})
	in := recurringInput("Rent-ish", acct.ID, 8000)
	in.FirstDueDate = "2026-11-10"
	c := mustCommitment(t, w, w.alice, in)
	o1 := occOf(t, w, w.alice, c.ID, 1)
	if o1.DisplayStatus != "overdue" {
		t.Fatalf("past unpaid occurrence must display overdue: %+v", o1)
	}
	// Overdue amounts still reserve in a December forecast.
	fc, err := w.svc.Forecast(ctx, w.alice, "2026-12-01", "2026-12-31")
	if err != nil {
		t.Fatal(err)
	}
	if fc.ObligationsMinor < 8000 {
		t.Fatalf("overdue obligation must be included: %+v", fc)
	}
	// Invalid horizon rejected.
	if _, err := w.svc.Forecast(ctx, w.alice, "2026-12-31", "2026-12-01"); err == nil {
		t.Fatal("inverted horizon must be rejected")
	}
}
