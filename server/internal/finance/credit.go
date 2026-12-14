package finance

import (
	"context"
	"errors"
	"fmt"
	"sort"
	"strings"
	"time"

	"recuerdos/internal/identity"
)

// M11 credit statements: generation, adjustable cutoff, settlement.
//
// Statements are server-authoritative records. Generation and
// settlement run inside deterministic reconciliation (no timers, no
// background scheduler): the client calls Reconcile on finance
// init, on becoming visible, and after transaction mutations sync.
// Every step is idempotent — one statement per (account, cycle) and
// one settlement transfer per statement are enforced by unique
// constraints, and the single-connection SQLite store serializes
// writers, so concurrent tabs/devices cannot duplicate either.

var ErrInsufficientFunds = errors.New("insufficient funds in payment account")

// InsufficientFundsError carries the exact shortfall for display.
type InsufficientFundsError struct {
	DueMinor         int64
	AvailableMinor   int64
	ShortfallMinor   int64
}

func (e *InsufficientFundsError) Error() string {
	return fmt.Sprintf("insufficient funds: due %d, available %d, shortfall %d", e.DueMinor, e.AvailableMinor, e.ShortfallMinor)
}
func (e *InsufficientFundsError) Is(target error) bool { return target == ErrInsufficientFunds }

// visibleCreditAccount loads an account the principal may see and
// requires it to be a credit account (existence-hiding otherwise).
func (s *Service) visibleCreditAccount(ctx context.Context, ex executor, p *identity.Principal, id string) (Account, error) {
	ac, err := s.store.accountByID(ctx, ex, p.HouseholdID, p.UserID, id)
	if err != nil {
		return Account{}, err
	}
	if !ac.IsCredit() {
		return Account{}, ErrNotFound
	}
	return ac, nil
}

func statementTotals(members []Transaction) (charges, credits, due int64) {
	for _, tx := range members {
		if tx.AmountMinor < 0 {
			charges += -tx.AmountMinor
		} else {
			credits += tx.AmountMinor
		}
	}
	due = charges - credits
	if due < 0 {
		due = 0
	}
	return charges, credits, due
}

// segmentStartIdx finds the first eligible index available to a new
// statement: just after the previous statement's last member (or
// after the last assigned transaction overall).
func segmentStartIdx(eligible []Transaction, prev *CreditStatement, prevItems []StatementItem, assigned map[string]string) int {
	indexOf := func(id string) int {
		for i, tx := range eligible {
			if tx.ID == id {
				return i
			}
		}
		return -1
	}
	if prev != nil && len(prevItems) > 0 && prev.CutoffTransactionID != "" {
		if idx := indexOf(prev.CutoffTransactionID); idx >= 0 {
			return idx + 1
		}
	}
	maxAssigned := -1
	for i, tx := range eligible {
		if _, ok := assigned[tx.ID]; ok && i > maxAssigned {
			maxAssigned = i
		}
	}
	return maxAssigned + 1
}

// createNextStatement creates the next elapsed statement for an
// account, if any. Returns (created, done).
func (s *Service) createNextStatement(ctx context.Context, p *identity.Principal, accountID string, today time.Time) (bool, bool, error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return false, false, err
	}
	defer tx.Rollback() //nolint:errcheck
	acct, err := s.store.accountByIDInternal(ctx, tx, p.HouseholdID, accountID)
	if err != nil {
		return false, false, err
	}
	if acct.CreditLimitMinor == nil || acct.ClosingDay == nil || acct.PaymentDelayDays == nil {
		return false, true, nil
	}
	closingDay := *acct.ClosingDay
	prev, hasPrev, err := s.store.latestStatement(ctx, tx, p.HouseholdID, accountID)
	if err != nil {
		return false, false, err
	}
	var nominal, effective time.Time
	if !hasPrev {
		createdDate := time.Date(acct.CreatedAt.Year(), acct.CreatedAt.Month(), acct.CreatedAt.Day(), 0, 0, 0, 0, time.UTC)
		nominal, effective = NextEffectiveCloseOnOrAfter(createdDate, closingDay)
	} else {
		prevEff, err := ParseCalendarDate(prev.EffectiveCloseDate)
		if err != nil {
			return false, false, err
		}
		nominal, effective = NextEffectiveCloseAfter(prevEff, closingDay)
	}
	effStr := FormatCalendarDate(effective)
	if effStr > FormatCalendarDate(today) {
		return false, true, nil
	}
	eligible, err := s.store.creditEligibleTxns(ctx, tx, p.HouseholdID, accountID)
	if err != nil {
		return false, false, err
	}
	assigned, err := s.store.assignedMap(ctx, tx, p.HouseholdID, accountID)
	if err != nil {
		return false, false, err
	}
	var prevPtr *CreditStatement
	var prevItems []StatementItem
	if hasPrev {
		prevPtr = &prev
		prevItems, err = s.store.listStatementItems(ctx, tx, p.HouseholdID, prev.ID)
		if err != nil {
			return false, false, err
		}
	}
	start := segmentStartIdx(eligible, prevPtr, prevItems, assigned)
	members := []Transaction{}
	for i := start; i < len(eligible); i++ {
		txn := eligible[i]
		if _, isAssigned := assigned[txn.ID]; isAssigned {
			break
		}
		if txn.TransactionDate > effStr {
			break
		}
		members = append(members, txn)
	}
	// Opening balance: signed ledger sum before this cycle's first
	// member, or through the effective close when the cycle is empty.
	all, err := s.store.allAccountTxnsOrdered(ctx, tx, p.HouseholdID, accountID)
	if err != nil {
		return false, false, err
	}
	var opening int64
	if len(members) > 0 {
		first := members[0]
		for _, t := range all {
			if txnOrderLess(t, first) {
				opening += t.AmountMinor
			}
		}
	} else {
		for _, t := range all {
			if t.TransactionDate <= effStr {
				opening += t.AmountMinor
			}
		}
	}
	now := s.now()
	charges, credits, due := statementTotals(members)
	st := CreditStatement{
		ID: newID(), HouseholdID: p.HouseholdID, CreditAccountID: accountID,
		PeriodKey:            FormatCalendarDate(nominal),
		NominalCloseDate:     FormatCalendarDate(nominal),
		EffectiveCloseDate:   effStr,
		ScheduledPaymentDate: FormatCalendarDate(ScheduledPaymentDate(effective, *acct.PaymentDelayDays)),
		PaymentAccountID:     acct.PaymentAccountID, // captured snapshot
		OpeningBalanceMinor:  opening,
		ChargesMinor:         charges, CreditsMinor: credits, AmountDueMinor: due,
		Status: StatementAwaiting,
		CreatedBy: p.UserID, UpdatedBy: p.UserID, CreatedAt: now, UpdatedAt: now, Revision: 1,
	}
	if len(members) > 0 {
		st.CutoffTransactionID = members[len(members)-1].ID
	}
	if err := s.store.insertStatement(ctx, tx, st); err != nil {
		if isUniqueViolation(err) {
			return false, false, nil // concurrent creation won; loop recomputes
		}
		return false, false, err
	}
	for _, m := range members {
		if err := s.store.insertStatementItem(ctx, tx, p.HouseholdID, st.ID, m); err != nil {
			return false, false, err
		}
	}
	if err := s.auditTx(ctx, tx, p, EventStatementGenerated, st.ID, acct.Visibility); err != nil {
		return false, false, err
	}
	if err := tx.Commit(); err != nil {
		if isUniqueViolation(err) {
			return false, false, nil
		}
		return false, false, err
	}
	return true, false, nil
}

func txnOrderLess(a, b Transaction) bool {
	if a.TransactionDate != b.TransactionDate {
		return a.TransactionDate < b.TransactionDate
	}
	if !a.CreatedAt.Equal(b.CreatedAt) {
		return a.CreatedAt.Before(b.CreatedAt)
	}
	return a.ID < b.ID
}

// generateDueStatements creates every elapsed statement for an
// account (multiple missed cycles included), idempotently.
func (s *Service) generateDueStatements(ctx context.Context, p *identity.Principal, accountID string) error {
	today := s.today()
	for i := 0; i < 600; i++ {
		_, done, err := s.createNextStatement(ctx, p, accountID, today)
		if err != nil {
			return err
		}
		if done {
			return nil
		}
	}
	return nil
}

// --- settlement ---

// attemptSettlement tries to pay one statement in full. It is the
// single exactly-once path: a paid statement is never re-attempted,
// an exact manual transfer is linked instead of duplicated, more
// than one candidate manual transfer freezes the statement for
// explicit linking (never a blind guess), and insufficient funds
// leaves the statement unpaid in `attention` with no transfer at
// all. `force` (explicit user settle) ignores the scheduled date
// and the auto-settle flag; it never ignores visibility or funds.
func (s *Service) attemptSettlement(ctx context.Context, p *identity.Principal, statementID string, force bool) (CreditStatement, error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return CreditStatement{}, err
	}
	defer tx.Rollback() //nolint:errcheck
	st, err := s.store.statementByID(ctx, tx, p.HouseholdID, statementID)
	if err != nil {
		return CreditStatement{}, err
	}
	if st.Status == StatementPaid {
		return st, nil
	}
	credit, err := s.store.accountByID(ctx, tx, p.HouseholdID, p.UserID, st.CreditAccountID)
	if err != nil {
		return st, nil // this principal cannot settle it; leave untouched
	}
	payment, err := s.store.accountByID(ctx, tx, p.HouseholdID, p.UserID, st.PaymentAccountID)
	if err != nil {
		return st, nil
	}
	if !force {
		if !credit.AutoSettle {
			return st, nil
		}
		if FormatCalendarDate(s.today()) < st.ScheduledPaymentDate {
			return st, nil
		}
	}
	now := s.now()
	setAttention := func() (CreditStatement, error) {
		if st.Status != StatementAttention {
			st.Status = StatementAttention
			if _, err := s.store.updateStatement(ctx, tx, p.HouseholdID, st, st.Revision, p.UserID, now); err != nil {
				return CreditStatement{}, err
			}
			if err := s.auditTx(ctx, tx, p, EventStatementAttention, st.ID, credit.Visibility); err != nil {
				return CreditStatement{}, err
			}
			if err := tx.Commit(); err != nil {
				return CreditStatement{}, err
			}
			st.Revision++
		}
		return st, nil
	}
	if credit.ArchivedAt != nil || payment.ArchivedAt != nil {
		return setAttention()
	}
	if st.AmountDueMinor == 0 {
		st.Status = StatementPaid
		st.SettledAt = &now
		if _, err := s.store.updateStatement(ctx, tx, p.HouseholdID, st, st.Revision, p.UserID, now); err != nil {
			return CreditStatement{}, err
		}
		if err := s.auditTx(ctx, tx, p, EventStatementPaid, st.ID, credit.Visibility); err != nil {
			return CreditStatement{}, err
		}
		if err := tx.Commit(); err != nil {
			return CreditStatement{}, err
		}
		st.Revision++
		st.SettlementTransferID = ""
		return st, nil
	}
	// Manual payment recognition: exactly one exact-amount transfer
	// from the captured payment account to this credit account in
	// the statement window links as the settlement.
	cands, err := s.store.manualCandidates(ctx, tx, p.HouseholdID, st.PaymentAccountID, st.CreditAccountID, st.AmountDueMinor, st.EffectiveCloseDate, FormatCalendarDate(s.today()))
	if err != nil {
		return CreditStatement{}, err
	}
	if len(cands) > 1 {
		return setAttention() // ambiguous: explicit link required, never guess
	}
	if len(cands) == 1 {
		c := cands[0]
		st.Status = StatementPaid
		st.SettlementTransferID = c.TransferID
		settled := c.CreatedAt
		st.SettledAt = &settled
		if _, err := s.store.updateStatement(ctx, tx, p.HouseholdID, st, st.Revision, p.UserID, now); err != nil {
			if isUniqueViolation(err) {
				return CreditStatement{}, ErrInvalidState
			}
			return CreditStatement{}, err
		}
		if err := s.auditTx(ctx, tx, p, EventStatementLinked, st.ID, credit.Visibility); err != nil {
			return CreditStatement{}, err
		}
		if err := tx.Commit(); err != nil {
			return CreditStatement{}, err
		}
		st.Revision++
		return st, nil
	}
	if payment.BalanceMinor < st.AmountDueMinor {
		ins := &InsufficientFundsError{
			DueMinor: st.AmountDueMinor, AvailableMinor: payment.BalanceMinor,
			ShortfallMinor: st.AmountDueMinor - payment.BalanceMinor,
		}
		if _, err := setAttention(); err != nil {
			return CreditStatement{}, err
		}
		return st, ins
	}
	// Automatic full settlement: one internal transfer through the
	// established transfer representation (never an expense). The
	// transfer is dated with the actual processing date; the
	// scheduled date stays on the statement.
	transferID := newID()
	payDate := FormatCalendarDate(s.today())
	if _, err := tx.ExecContext(ctx, `
		INSERT INTO finance_transfers (id, household_id, created_by, created_at, updated_at, voided_at)
		VALUES (?, ?, ?, ?, ?, NULL)`, transferID, p.HouseholdID, p.UserID, fmtT(now), fmtT(now)); err != nil {
		return CreditStatement{}, err
	}
	desc := "Credit statement payment (" + st.EffectiveCloseDate + ")"
	fromLeg := Transaction{
		ID: newID(), HouseholdID: p.HouseholdID, AccountID: payment.ID, TransferID: transferID,
		Type: TxnTransferLeg, AmountMinor: -st.AmountDueMinor, CurrencyCode: payment.CurrencyCode,
		TransactionDate: payDate, Description: desc,
		CreatedBy: p.UserID, UpdatedBy: p.UserID, CreatedAt: now, UpdatedAt: now, Revision: 1,
	}
	toLeg := fromLeg
	toLeg.ID = newID()
	toLeg.AccountID = credit.ID
	toLeg.AmountMinor = st.AmountDueMinor
	if err := s.store.insertTransaction(ctx, tx, fromLeg); err != nil {
		return CreditStatement{}, err
	}
	if err := s.store.insertTransaction(ctx, tx, toLeg); err != nil {
		return CreditStatement{}, err
	}
	st.Status = StatementPaid
	st.SettlementTransferID = transferID
	st.SettledAt = &now
	if _, err := s.store.updateStatement(ctx, tx, p.HouseholdID, st, st.Revision, p.UserID, now); err != nil {
		return CreditStatement{}, err
	}
	if err := s.auditTx(ctx, tx, p, EventStatementPaid, st.ID, credit.Visibility); err != nil {
		return CreditStatement{}, err
	}
	if err := tx.Commit(); err != nil {
		return CreditStatement{}, err
	}
	st.Revision++
	return st, nil
}

// SettleStatement is the explicit user settle (pay now / retry).
// Insufficient funds returns *InsufficientFundsError after marking
// the statement `attention`; no partial transfer is ever created.
func (s *Service) SettleStatement(ctx context.Context, p *identity.Principal, statementID, idempotencyKey string) (CreditStatement, bool, error) {
	if strings.TrimSpace(idempotencyKey) == "" {
		return CreditStatement{}, false, ErrIdempotencyKeyReq
	}
	// Existence/visibility gate before any attempt.
	if _, err := s.store.statementByID(ctx, s.db, p.HouseholdID, statementID); err != nil {
		return CreditStatement{}, false, err
	}
	st0, err := s.store.statementByID(ctx, s.db, p.HouseholdID, statementID)
	if err != nil {
		return CreditStatement{}, false, err
	}
	if _, err := s.visibleCreditAccount(ctx, s.db, p, st0.CreditAccountID); err != nil {
		return CreditStatement{}, false, err
	}
	fp := fingerprintOf(struct {
		Statement string `json:"statementId"`
	}{statementID})
	id, err := s.beginIdempotent(ctx, p, "credit_statement.settle", idempotencyKey, fp)
	if err != nil {
		return CreditStatement{}, false, err
	}
	if id != "" {
		st, err := s.statementByIDAnnotated(ctx, s.db, p, id)
		return st, err == nil, err
	}
	st, aerr := s.attemptSettlement(ctx, p, statementID, true)
	if aerr != nil && !errors.Is(aerr, ErrInsufficientFunds) {
		return CreditStatement{}, false, aerr
	}
	if st.Status == StatementPaid {
		if err := s.finishIdempotent(ctx, p, "credit_statement.settle", idempotencyKey, fp, st.ID); err != nil {
			return CreditStatement{}, false, err
		}
		ann, err := s.statementByIDAnnotated(ctx, s.db, p, st.ID)
		if err != nil {
			return CreditStatement{}, false, err
		}
		return ann, false, nil
	}
	ann, err := s.statementByIDAnnotated(ctx, s.db, p, st.ID)
	if err != nil {
		return CreditStatement{}, false, err
	}
	if aerr != nil {
		return ann, false, aerr
	}
	return ann, false, nil
}

// beginIdempotent checks the idempotency ledger in its own short
// transaction; returns the prior result id when replaying.
func (s *Service) beginIdempotent(ctx context.Context, p *identity.Principal, op, key, fp string) (string, error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return "", err
	}
	defer tx.Rollback() //nolint:errcheck
	prevFP, prevID, found, err := s.store.idemLookup(ctx, tx, p.UserID, op, key)
	if err != nil {
		return "", err
	}
	if found && prevFP != fp {
		return "", ErrIdempotencyReuse
	}
	if err := tx.Commit(); err != nil {
		return "", err
	}
	if found {
		return prevID, nil
	}
	return "", nil
}

func (s *Service) finishIdempotent(ctx context.Context, p *identity.Principal, op, key, fp, resultID string) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback() //nolint:errcheck
	if err := s.store.idemInsert(ctx, tx, p.UserID, op, key, fp, resultID, s.now()); err != nil {
		if isUniqueViolation(err) {
			return nil // a concurrent twin already recorded it; statement state is authoritative
		}
		return err
	}
	return tx.Commit()
}

// LinkTransfer explicitly associates a manually recorded exact
// payment transfer with an unpaid statement (no second settlement
// is then created by reconciliation).
func (s *Service) LinkTransfer(ctx context.Context, p *identity.Principal, statementID, transferID string, expectedRevision int64) (CreditStatement, error) {
	if expectedRevision < 1 {
		return CreditStatement{}, validationf("expectedRevision is required")
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return CreditStatement{}, err
	}
	defer tx.Rollback() //nolint:errcheck
	st, err := s.store.statementByID(ctx, tx, p.HouseholdID, statementID)
	if err != nil {
		return CreditStatement{}, err
	}
	credit, err := s.visibleCreditAccount(ctx, tx, p, st.CreditAccountID)
	if err != nil {
		return CreditStatement{}, err
	}
	if st.Status == StatementPaid {
		return CreditStatement{}, ErrInvalidState
	}
	if st.Revision != expectedRevision {
		return CreditStatement{}, &RevisionConflictError{CurrentRevision: st.Revision}
	}
	if st.AmountDueMinor <= 0 {
		return CreditStatement{}, validationf("statement has no amount due to link")
	}
	tr, err := s.buildTransferProjection(ctx, tx, p, transferID)
	if err != nil {
		return CreditStatement{}, validationf("transferId is unknown")
	}
	if tr.VoidedAt != nil || tr.FromAccountID != st.PaymentAccountID || tr.ToAccountID != st.CreditAccountID || tr.AmountMinor != st.AmountDueMinor {
		return CreditStatement{}, validationf("transfer does not exactly pay this statement from its payment account")
	}
	now := s.now()
	st.Status = StatementPaid
	st.SettlementTransferID = transferID
	settled := tr.CreatedAt
	st.SettledAt = &settled
	if _, err := s.store.updateStatement(ctx, tx, p.HouseholdID, st, expectedRevision, p.UserID, now); err != nil {
		if isUniqueViolation(err) {
			return CreditStatement{}, ErrInvalidState
		}
		return CreditStatement{}, err
	}
	if err := s.auditTx(ctx, tx, p, EventStatementLinked, st.ID, credit.Visibility); err != nil {
		return CreditStatement{}, err
	}
	if err := tx.Commit(); err != nil {
		return CreditStatement{}, err
	}
	return s.statementByIDAnnotated(ctx, s.db, p, st.ID)
}

// --- cutoff adjustment ---

type AdjustCutoffInput struct {
	// LastIncludedTransactionID: transaction to make the final
	// member; "" = include no transactions.
	LastIncludedTransactionID *string `json:"lastIncludedTransactionId"`
	ExpectedRevision          int64   `json:"expectedRevision"`
	IdempotencyKey            string  `json:"-"`
}

func (s *Service) AdjustCutoff(ctx context.Context, p *identity.Principal, statementID string, in AdjustCutoffInput) (CreditStatement, bool, error) {
	if strings.TrimSpace(in.IdempotencyKey) == "" {
		return CreditStatement{}, false, ErrIdempotencyKeyReq
	}
	if in.ExpectedRevision < 1 {
		return CreditStatement{}, false, validationf("expectedRevision is required")
	}
	if in.LastIncludedTransactionID == nil {
		return CreditStatement{}, false, validationf("lastIncludedTransactionId is required (empty string selects no transactions)")
	}
	selected := strings.TrimSpace(*in.LastIncludedTransactionID)
	fp := fingerprintOf(struct {
		Statement string `json:"statementId"`
		Selected  string `json:"lastIncludedTransactionId"`
		Expected  int64  `json:"expectedRevision"`
	}{statementID, selected, in.ExpectedRevision})

	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return CreditStatement{}, false, err
	}
	defer tx.Rollback() //nolint:errcheck
	if prevFP, prevID, found, err := s.store.idemLookup(ctx, tx, p.UserID, "credit_statement.cutoff", in.IdempotencyKey); err != nil {
		return CreditStatement{}, false, err
	} else if found {
		if prevFP != fp {
			return CreditStatement{}, false, ErrIdempotencyReuse
		}
		st, err := s.store.statementByID(ctx, tx, p.HouseholdID, prevID)
		if err != nil {
			return CreditStatement{}, false, err
		}
		if err := tx.Commit(); err != nil {
			return CreditStatement{}, false, err
		}
		ann, err := s.statementByIDAnnotated(ctx, s.db, p, st.ID)
		return ann, err == nil, err
	}
	st, err := s.store.statementByID(ctx, tx, p.HouseholdID, statementID)
	if err != nil {
		return CreditStatement{}, false, err
	}
	credit, err := s.visibleCreditAccount(ctx, tx, p, st.CreditAccountID)
	if err != nil {
		return CreditStatement{}, false, err
	}
	if st.Status == StatementPaid {
		return CreditStatement{}, false, ErrInvalidState
	}
	eligible, err := s.store.creditEligibleTxns(ctx, tx, p.HouseholdID, st.CreditAccountID)
	if err != nil {
		return CreditStatement{}, false, err
	}
	assigned, err := s.store.assignedMap(ctx, tx, p.HouseholdID, st.CreditAccountID)
	if err != nil {
		return CreditStatement{}, false, err
	}
	allStmts, err := s.store.listStatementsForAccount(ctx, tx, p.HouseholdID, st.CreditAccountID)
	if err != nil {
		return CreditStatement{}, false, err
	}
	effOf := map[string]string{}
	for _, s2 := range allStmts {
		effOf[s2.ID] = s2.EffectiveCloseDate
	}
	lo, hi := 0, len(eligible)
	for i, txn := range eligible {
		owner, isAssigned := assigned[txn.ID]
		if !isAssigned || owner == st.ID {
			continue
		}
		if effOf[owner] < st.EffectiveCloseDate && i+1 > lo {
			lo = i + 1
		}
		if effOf[owner] > st.EffectiveCloseDate && i < hi {
			hi = i
		}
	}
	pool := eligible[lo:hi]
	var members []Transaction
	if selected != "" {
		selIdx := -1
		for i, txn := range pool {
			if txn.ID == selected {
				selIdx = i
			}
		}
		if selIdx < 0 {
			return CreditStatement{}, false, validationf("selected transaction is not available for this statement")
		}
		members = append(members, pool[:selIdx+1]...)
	}
	charges, credits, due := statementTotals(members)
	st.ChargesMinor, st.CreditsMinor, st.AmountDueMinor = charges, credits, due
	if len(members) > 0 {
		st.CutoffTransactionID = members[len(members)-1].ID
	} else {
		st.CutoffTransactionID = ""
	}
	if st.Status == StatementAttention {
		st.Status = StatementAwaiting
	}
	now := s.now()
	if err := s.store.deleteStatementItems(ctx, tx, p.HouseholdID, st.ID); err != nil {
		return CreditStatement{}, false, err
	}
	for _, m := range members {
		if err := s.store.insertStatementItem(ctx, tx, p.HouseholdID, st.ID, m); err != nil {
			return CreditStatement{}, false, err
		}
	}
	n, err := s.store.updateStatement(ctx, tx, p.HouseholdID, st, in.ExpectedRevision, p.UserID, now)
	if err != nil {
		return CreditStatement{}, false, err
	}
	if n == 0 {
		cur, err := s.store.statementByID(ctx, tx, p.HouseholdID, st.ID)
		if err != nil {
			return CreditStatement{}, false, ErrNotFound
		}
		return CreditStatement{}, false, &RevisionConflictError{CurrentRevision: cur.Revision}
	}
	if err := s.store.idemInsert(ctx, tx, p.UserID, "credit_statement.cutoff", in.IdempotencyKey, fp, st.ID, now); err != nil {
		return CreditStatement{}, false, err
	}
	if err := s.auditTx(ctx, tx, p, EventStatementCutoff, st.ID, credit.Visibility); err != nil {
		return CreditStatement{}, false, err
	}
	if err := tx.Commit(); err != nil {
		return CreditStatement{}, false, err
	}
	ann, err := s.statementByIDAnnotated(ctx, s.db, p, st.ID)
	return ann, false, err
}

// --- reads, coverage, overview ---

func (s *Service) annotateStatement(ctx context.Context, ex executor, p *identity.Principal, st *CreditStatement) error {
	st.DisplayStatus = s.displayStatus(st)
	if st.Status == StatementPaid {
		// Gate the transfer association like transfer projection:
		// only principals who can see the captured payment account
		// (and therefore both legs) learn it.
		st.PaymentAccountVisible = false
		if _, err := s.store.accountByID(ctx, ex, p.HouseholdID, p.UserID, st.PaymentAccountID); err == nil {
			pa, err := s.store.accountByID(ctx, ex, p.HouseholdID, p.UserID, st.PaymentAccountID)
			if err == nil {
				st.PaymentAccountVisible = true
				st.PaymentAccountName = pa.Name
			}
		}
		if !st.PaymentAccountVisible {
			st.SettlementTransferID = ""
		}
		return nil
	}
	if pa, err := s.store.accountByID(ctx, ex, p.HouseholdID, p.UserID, st.PaymentAccountID); err == nil {
		st.PaymentAccountVisible = true
		st.PaymentAccountName = pa.Name
	}
	return nil
}

func (s *Service) displayStatus(st *CreditStatement) string {
	switch st.Status {
	case StatementPaid:
		return StatementPaid
	case StatementAttention:
		return StatementAttention
	}
	today := FormatCalendarDate(s.today())
	switch {
	case today > st.ScheduledPaymentDate:
		return "payment_overdue"
	case today == st.ScheduledPaymentDate:
		return "payment_due"
	default:
		return StatementAwaiting
	}
}

func (s *Service) statementByIDAnnotated(ctx context.Context, ex executor, p *identity.Principal, id string) (CreditStatement, error) {
	st, err := s.store.statementByID(ctx, ex, p.HouseholdID, id)
	if err != nil {
		return CreditStatement{}, err
	}
	if _, err := s.visibleCreditAccount(ctx, ex, p, st.CreditAccountID); err != nil {
		return CreditStatement{}, err
	}
	if err := s.annotateStatement(ctx, ex, p, &st); err != nil {
		return CreditStatement{}, err
	}
	return st, nil
}

// ListStatements generates elapsed statements first (deterministic
// lazy reconciliation), then returns this account's statements for
// a principal who may see the account.
func (s *Service) ListStatements(ctx context.Context, p *identity.Principal, accountID string) ([]CreditStatement, error) {
	acct, err := s.visibleCreditAccount(ctx, s.db, p, accountID)
	if err != nil {
		return nil, err
	}
	if acct.ArchivedAt == nil {
		if err := s.generateDueStatements(ctx, p, accountID); err != nil {
			return nil, err
		}
	}
	stmts, err := s.store.listStatementsForAccount(ctx, s.db, p.HouseholdID, accountID)
	if err != nil {
		return nil, err
	}
	for i := range stmts {
		if err := s.annotateStatement(ctx, s.db, p, &stmts[i]); err != nil {
			return nil, err
		}
	}
	return stmts, nil
}

// ListAllStatements returns statements for every credit account the
// principal may see (generating elapsed ones first).
func (s *Service) ListAllStatements(ctx context.Context, p *identity.Principal) ([]CreditStatement, error) {
	accounts, err := s.store.listAccounts(ctx, p.HouseholdID, p.UserID, false)
	if err != nil {
		return nil, err
	}
	out := []CreditStatement{}
	for _, ac := range accounts {
		if !ac.IsCredit() {
			continue
		}
		if err := s.generateDueStatements(ctx, p, ac.ID); err != nil {
			return nil, err
		}
		stmts, err := s.store.listStatementsForAccount(ctx, s.db, p.HouseholdID, ac.ID)
		if err != nil {
			return nil, err
		}
		for i := range stmts {
			if err := s.annotateStatement(ctx, s.db, p, &stmts[i]); err != nil {
				return nil, err
			}
			out = append(out, stmts[i])
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].EffectiveCloseDate < out[j].EffectiveCloseDate })
	return out, nil
}

type StatementDetail struct {
	Statement       CreditStatement
	Items           []StatementItem
	CarriedForward  []Transaction
	CutoffCandidates []Transaction
	Coverage        StatementCoverage
}

// GetStatementDetail returns the full review picture: snapshot
// membership with live inconsistency flags, transactions carried
// forward, cutoff candidates, and payment coverage.
func (s *Service) GetStatementDetail(ctx context.Context, p *identity.Principal, id string) (StatementDetail, error) {
	st, err := s.store.statementByID(ctx, s.db, p.HouseholdID, id)
	if err != nil {
		return StatementDetail{}, err
	}
	if _, err := s.visibleCreditAccount(ctx, s.db, p, st.CreditAccountID); err != nil {
		return StatementDetail{}, err
	}
	items, err := s.store.listStatementItems(ctx, s.db, p.HouseholdID, id)
	if err != nil {
		return StatementDetail{}, err
	}
	inconsistent := false
	for i := range items {
		live, err := s.store.txnByIDInternal(ctx, s.db, p.HouseholdID, items[i].TransactionID)
		if err != nil {
			items[i].LiveMismatch = true
			inconsistent = true
			continue
		}
		items[i].LiveAmountMinor = live.AmountMinor
		items[i].LiveVoided = live.VoidedAt != nil
		items[i].LiveMismatch = live.VoidedAt != nil || live.AmountMinor != items[i].AmountMinor || live.TransactionDate != items[i].TransactionDate
		if items[i].LiveMismatch {
			inconsistent = true
		}
	}
	st.HasInconsistency = inconsistent
	eligible, err := s.store.creditEligibleTxns(ctx, s.db, p.HouseholdID, st.CreditAccountID)
	if err != nil {
		return StatementDetail{}, err
	}
	assigned, err := s.store.assignedMap(ctx, s.db, p.HouseholdID, st.CreditAccountID)
	if err != nil {
		return StatementDetail{}, err
	}
	allStmts, err := s.store.listStatementsForAccount(ctx, s.db, p.HouseholdID, st.CreditAccountID)
	if err != nil {
		return StatementDetail{}, err
	}
	effOf := map[string]string{}
	for _, s2 := range allStmts {
		effOf[s2.ID] = s2.EffectiveCloseDate
	}
	lo, hi := 0, len(eligible)
	for i, txn := range eligible {
		owner, isAssigned := assigned[txn.ID]
		if !isAssigned || owner == st.ID {
			continue
		}
		if effOf[owner] < st.EffectiveCloseDate && i+1 > lo {
			lo = i + 1
		}
		if effOf[owner] > st.EffectiveCloseDate && i < hi {
			hi = i
		}
	}
	pool := eligible[lo:hi]
	carried := []Transaction{}
	candidates := append([]Transaction{}, pool...)
	memberSet := map[string]bool{}
	for _, it := range items {
		memberSet[it.TransactionID] = true
	}
	lastMemberIdx := -1
	for i, txn := range pool {
		if memberSet[txn.ID] {
			lastMemberIdx = i
		}
	}
	for i, txn := range pool {
		if i > lastMemberIdx {
			if _, isAssigned := assigned[txn.ID]; !isAssigned {
				carried = append(carried, txn)
			}
		}
	}
	coverage, err := s.computeCoverage(ctx, s.db, p, st)
	if err != nil {
		return StatementDetail{}, err
	}
	if err := s.annotateStatement(ctx, s.db, p, &st); err != nil {
		return StatementDetail{}, err
	}
	// annotateStatement does not touch HasInconsistency; keep the
	// computed flag (set before annotation above).
	return StatementDetail{
		Statement: st, Items: items, CarriedForward: carried,
		CutoffCandidates: candidates, Coverage: coverage,
	}, nil
}

// computeCoverage projects payment-account funding for a statement
// over the principal's visible obligations only. Earlier-or-equal
// due obligations on the same captured payment account consume the
// same cash first (deterministic (scheduled, effective, account,
// id) order); the projected remainder is after both. Nothing is
// reserved or moved by this calculation.
func (s *Service) computeCoverage(ctx context.Context, ex executor, p *identity.Principal, st CreditStatement) (StatementCoverage, error) {
	payment, err := s.store.accountByID(ctx, ex, p.HouseholdID, p.UserID, st.PaymentAccountID)
	if err != nil {
		if errors.Is(err, ErrNotFound) {
			return StatementCoverage{PaymentAccountID: "", AmountDueMinor: st.AmountDueMinor}, nil
		}
		return StatementCoverage{}, err
	}
	cov := StatementCoverage{
		PaymentAccountVisible: true,
		PaymentAccountID:      payment.ID,
		PaymentAccountName:    payment.Name,
		PaymentAccountBalanceMinor: payment.BalanceMinor,
		AmountDueMinor:        st.AmountDueMinor,
	}
	unpaid, err := s.store.listUnpaidStatements(ctx, ex, p.HouseholdID)
	if err != nil {
		return StatementCoverage{}, err
	}
	keyOf := func(x CreditStatement) (string, string, string, string) {
		return x.ScheduledPaymentDate, x.EffectiveCloseDate, x.CreditAccountID, x.ID
	}
	sSched, sEff, sAcct, sID := keyOf(st)
	var earlier int64
	for _, o := range unpaid {
		if o.ID == st.ID || o.PaymentAccountID != st.PaymentAccountID {
			continue
		}
		oSched, oEff, oAcct, oID := keyOf(o)
		le := func() bool {
			if oSched != sSched {
				return oSched < sSched
			}
			if oEff != sEff {
				return oEff < sEff
			}
			if oAcct != sAcct {
				return oAcct < sAcct
			}
			return oID < sID
		}()
		if !le {
			continue
		}
		// Only obligations on credit accounts this principal may
		// see count (privacy beats global completeness).
		if _, err := s.visibleCreditAccount(ctx, ex, p, o.CreditAccountID); err != nil {
			continue
		}
		earlier += o.AmountDueMinor
	}
	cov.EarlierObligationsMinor = earlier
	cov.ProjectedRemainingMinor = payment.BalanceMinor - earlier - st.AmountDueMinor
	if cov.ProjectedRemainingMinor < 0 {
		cov.ShortfallMinor = -cov.ProjectedRemainingMinor
	}
	return cov, nil
}

type CreditOverview struct {
	Account                      Account
	LatestStatement              *CreditStatement
	LatestCoverage               *StatementCoverage
	NextCloseDate                string
	NextScheduledPaymentDate     string
	UnbilledChargesMinor         int64
	UnbilledCreditsMinor         int64
	UnbilledNetMinor             int64 // signed sum of unassigned eligible amounts
	OutstandingMinor             int64
	AvailableCreditMinor         int64
	UsedCreditMinor              int64
	OverLimitMinor               int64
	HasCreditFigures             bool
}

// GetCreditOverview generates elapsed statements, then summarizes:
// limit figures, latest statement + coverage, next cycle preview,
// and current unbilled (unassigned) activity.
func (s *Service) GetCreditOverview(ctx context.Context, p *identity.Principal, accountID string) (CreditOverview, error) {
	acct, err := s.visibleCreditAccount(ctx, s.db, p, accountID)
	if err != nil {
		return CreditOverview{}, err
	}
	if acct.ArchivedAt == nil {
		if err := s.generateDueStatements(ctx, p, accountID); err != nil {
			return CreditOverview{}, err
		}
	}
	acct, err = s.GetAccount(ctx, p, accountID)
	if err != nil {
		return CreditOverview{}, err
	}
	ov := CreditOverview{Account: acct, OutstandingMinor: acct.OutstandingMinor()}
	if v, ok := acct.AvailableCreditMinor(); ok {
		ov.AvailableCreditMinor, ov.HasCreditFigures = v, true
	}
	if v, ok := acct.UsedCreditMinor(); ok {
		ov.UsedCreditMinor = v
	}
	if v, ok := acct.OverLimitMinor(); ok {
		ov.OverLimitMinor = v
	}
	latest, has, err := s.store.latestStatement(ctx, s.db, p.HouseholdID, accountID)
	if err != nil {
		return CreditOverview{}, err
	}
	closingDay, delay := 1, 0
	if acct.ClosingDay != nil {
		closingDay = *acct.ClosingDay
	}
	if acct.PaymentDelayDays != nil {
		delay = *acct.PaymentDelayDays
	}
	var nextNominal, nextEff time.Time
	if has {
		ann := latest
		if err := s.annotateStatement(ctx, s.db, p, &ann); err != nil {
			return CreditOverview{}, err
		}
		ov.LatestStatement = &ann
		cov, err := s.computeCoverage(ctx, s.db, p, latest)
		if err != nil {
			return CreditOverview{}, err
		}
		ov.LatestCoverage = &cov
		prevEff, err := ParseCalendarDate(latest.EffectiveCloseDate)
		if err != nil {
			return CreditOverview{}, err
		}
		nextNominal, nextEff = NextEffectiveCloseAfter(prevEff, closingDay)
		_ = nextNominal
	} else {
		createdDate := time.Date(acct.CreatedAt.Year(), acct.CreatedAt.Month(), acct.CreatedAt.Day(), 0, 0, 0, 0, time.UTC)
		nextNominal, nextEff = NextEffectiveCloseOnOrAfter(createdDate, closingDay)
		_ = nextNominal
	}
	ov.NextCloseDate = FormatCalendarDate(nextEff)
	ov.NextScheduledPaymentDate = FormatCalendarDate(ScheduledPaymentDate(nextEff, delay))
	eligible, err := s.store.creditEligibleTxns(ctx, s.db, p.HouseholdID, accountID)
	if err != nil {
		return CreditOverview{}, err
	}
	assigned, err := s.store.assignedMap(ctx, s.db, p.HouseholdID, accountID)
	if err != nil {
		return CreditOverview{}, err
	}
	for _, txn := range eligible {
		if _, ok := assigned[txn.ID]; ok {
			continue
		}
		ov.UnbilledNetMinor += txn.AmountMinor
		if txn.AmountMinor < 0 {
			ov.UnbilledChargesMinor += -txn.AmountMinor
		} else {
			ov.UnbilledCreditsMinor += txn.AmountMinor
		}
	}
	return ov, nil
}

// ReconcileCreditAccount generates elapsed statements for one
// account and attempts settlement of its due statements in order.
func (s *Service) ReconcileCreditAccount(ctx context.Context, p *identity.Principal, accountID string) ([]CreditStatement, error) {
	if _, err := s.visibleCreditAccount(ctx, s.db, p, accountID); err != nil {
		return nil, err
	}
	return s.reconcileAccounts(ctx, p, []string{accountID})
}

// ReconcileAllCredit reconciles every credit account visible to
// the principal: generate elapsed statements, then attempt due
// settlements across accounts in deterministic due order (so
// multiple cards sharing one payment account are paid in order
// against the live balance, never each promised the full cash).
func (s *Service) ReconcileAllCredit(ctx context.Context, p *identity.Principal) ([]CreditStatement, error) {
	accounts, err := s.store.listAccounts(ctx, p.HouseholdID, p.UserID, false)
	if err != nil {
		return nil, err
	}
	ids := []string{}
	for _, ac := range accounts {
		if ac.IsCredit() {
			ids = append(ids, ac.ID)
		}
	}
	return s.reconcileAccounts(ctx, p, ids)
}

func (s *Service) reconcileAccounts(ctx context.Context, p *identity.Principal, accountIDs []string) ([]CreditStatement, error) {
	for _, id := range accountIDs {
		if err := s.generateDueStatements(ctx, p, id); err != nil {
			return nil, err
		}
	}
	// Collect due candidates across the reconciled accounts.
	txn := func() ([]CreditStatement, error) {
		all, err := s.store.listUnpaidStatements(ctx, s.db, p.HouseholdID)
		if err != nil {
			return nil, err
		}
		inScope := map[string]bool{}
		for _, id := range accountIDs {
			inScope[id] = true
		}
		today := FormatCalendarDate(s.today())
		out := []CreditStatement{}
		for _, st := range all {
			if !inScope[st.CreditAccountID] {
				continue
			}
			if st.ScheduledPaymentDate > today {
				continue
			}
			out = append(out, st)
		}
		return out, nil
	}
	due, err := txn()
	if err != nil {
		return nil, err
	}
	for _, st := range due {
		if _, err := s.attemptSettlement(ctx, p, st.ID, false); err != nil && !errors.Is(err, ErrInsufficientFunds) {
			return nil, err
		}
	}
	// Return the reconciled accounts' statements, annotated.
	out := []CreditStatement{}
	for _, id := range accountIDs {
		stmts, err := s.store.listStatementsForAccount(ctx, s.db, p.HouseholdID, id)
		if err != nil {
			return nil, err
		}
		for i := range stmts {
			if err := s.annotateStatement(ctx, s.db, p, &stmts[i]); err != nil {
				return nil, err
			}
			out = append(out, stmts[i])
		}
	}
	return out, nil
}
