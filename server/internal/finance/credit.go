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

// openingEffectMinor is the liability (positive = owed) carried by
// the account's opening leg(s): an opening balance of −500 (money
// already owed at creation) contributes +500 of billable liability,
// billed exactly once by the cumulative due formula below. Positive
// openings (credit balance) contribute negatively.
func (s *Service) openingEffectMinor(ctx context.Context, ex executor, householdID, accountID string) (int64, error) {
	all, err := s.store.allAccountTxnsOrdered(ctx, ex, householdID, accountID)
	if err != nil {
		return 0, err
	}
	var effect int64
	for _, t := range all {
		if t.Type == TxnOpening {
			effect += -t.AmountMinor
		}
	}
	return effect, nil
}

// cumulativeDue computes one statement's gross due under the
// partition rule (M11 review hardening): liability billed through
// this cycle = opening effect + Σ(charges − credits) over this and
// all earlier statements; this statement's due is that liability
// minus what earlier statements already billed, floored at zero.
// Excess credits therefore carry forward automatically, and opening
// debt is billed exactly once. Payments never enter the formula —
// they settle dues, they do not change them.
func cumulativeDue(openingEffect int64, earlierNet, earlierBilled, charges, credits int64) int64 {
	due := openingEffect + earlierNet + (charges - credits) - earlierBilled
	if due < 0 {
		return 0
	}
	return due
}

// computeOpeningBalance is the display "balance carried in": the
// signed ledger sum before the first member, or through the
// effective close date when the cycle has no members.
func computeOpeningBalance(all []Transaction, members []Transaction, effectiveClose string) int64 {
	var opening int64
	if len(members) > 0 {
		first := members[0]
		for _, t := range all {
			if txnOrderLess(t, first) {
				opening += t.AmountMinor
			}
		}
		return opening
	}
	for _, t := range all {
		if t.TransactionDate <= effectiveClose {
			opening += t.AmountMinor
		}
	}
	return opening
}

// (Generation membership is computed from the unassigned pool in
// createNextStatement; see the orphan-proofing note there.)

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
	// Membership = the unassigned pool in statement order through
	// the effective close, SKIPPING assigned transactions instead
	// of stopping at them. A backdated/late-posted transaction
	// that sorts between two already-billed members, or one freed
	// by a cutoff shrink above an existing neighbour statement,
	// is therefore billed by the next generated statement instead
	// of being orphaned forever.
	members := []Transaction{}
	for _, txn := range eligible {
		if _, isAssigned := assigned[txn.ID]; isAssigned {
			continue
		}
		if txn.TransactionDate > effStr {
			break
		}
		members = append(members, txn)
	}
	all, err := s.store.allAccountTxnsOrdered(ctx, tx, p.HouseholdID, accountID)
	if err != nil {
		return false, false, err
	}
	opening := computeOpeningBalance(all, members, effStr)
	now := s.now()
	charges, credits, _ := statementTotals(members)
	// Cumulative partition due (see cumulativeDue).
	var earlierNet, earlierBilled int64
	if hasPrev {
		earlier, err := s.store.listStatementsForAccount(ctx, tx, p.HouseholdID, accountID)
		if err != nil {
			return false, false, err
		}
		for _, e := range earlier {
			earlierNet += e.ChargesMinor - e.CreditsMinor
			earlierBilled += e.AmountDueMinor
		}
	}
	openingEffect, err := s.openingEffectMinor(ctx, tx, p.HouseholdID, accountID)
	if err != nil {
		return false, false, err
	}
	due := cumulativeDue(openingEffect, earlierNet, earlierBilled, charges, credits)
	st := CreditStatement{
		ID: newID(), HouseholdID: p.HouseholdID, CreditAccountID: accountID,
		PeriodKey:            FormatCalendarDate(nominal),
		NominalCloseDate:     FormatCalendarDate(nominal),
		EffectiveCloseDate:   effStr,
		ScheduledPaymentDate: FormatCalendarDate(ScheduledPaymentDate(effective, *acct.PaymentDelayDays)),
		PaymentAccountID:     acct.PaymentAccountID, // captured snapshot
		AutoSettle:           acct.AutoSettle,       // captured snapshot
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

// attemptSettlement is the single exactly-once settlement path.
// Order of guards: paid statements are never re-attempted; the
// principal must see both accounts (reconciliation silently skips
// statements it cannot settle); a statement whose member
// transactions changed since assignment never settles on stale
// snapshots; archived accounts freeze it. The amount attempted is
// the REMAINING due (gross due minus linked payments). Money
// already sent to the card but not yet linked (any inbound transfer
// from the captured payment account) freezes automatic settlement:
// exactly one candidate matching the remaining amount links
// automatically, anything else requires explicit linking — the
// engine never pays on top of unlinked money. Non-force attempts
// also respect due order among the principal's visible obligations
// on the same payment account. Insufficient funds creates no
// transfer at all. `force` (explicit pay-now) ignores the
// scheduled date, the auto-settle flag and due order; it never
// ignores visibility, consistency, unlinked money, or funds.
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
		if !st.AutoSettle {
			return st, nil
		}
		if FormatCalendarDate(s.today()) < st.ScheduledPaymentDate {
			return st, nil
		}
	}
	now := s.now()
	// upd applies a statement mutation revision-checked; a lost race
	// aborts the whole attempt (no transfer may commit on a stale row).
	upd := func() (CreditStatement, error) {
		n, err := s.store.updateStatement(ctx, tx, p.HouseholdID, st, st.Revision, p.UserID, now)
		if err != nil {
			if isUniqueViolation(err) {
				return CreditStatement{}, ErrInvalidState
			}
			return CreditStatement{}, err
		}
		if n == 0 {
			return CreditStatement{}, ErrInvalidState
		}
		st.Revision++
		return st, nil
	}
	setAttention := func() (CreditStatement, error) {
		if st.Status == StatementAttention {
			return st, nil
		}
		st.Status = StatementAttention
		if _, err := upd(); err != nil {
			return CreditStatement{}, err
		}
		if err := s.auditTx(ctx, tx, p, EventStatementAttention, st.ID, credit.Visibility); err != nil {
			return CreditStatement{}, err
		}
		if err := tx.Commit(); err != nil {
			return CreditStatement{}, err
		}
		return st, nil
	}
	if credit.ArchivedAt != nil || payment.ArchivedAt != nil {
		if _, err := setAttention(); err != nil {
			return CreditStatement{}, err
		}
		return st, ErrArchivedAccount
	}
	// Consistency gate: never settle a stale snapshot total.
	items, err := s.store.listStatementItems(ctx, tx, p.HouseholdID, st.ID)
	if err != nil {
		return CreditStatement{}, err
	}
	for _, it := range items {
		live, err := s.store.txnByIDInternal(ctx, tx, p.HouseholdID, it.TransactionID)
		if err != nil || live.VoidedAt != nil || live.AmountMinor != it.AmountMinor ||
			live.TransactionDate != it.TransactionDate || live.Description != it.Description {
			if _, err := setAttention(); err != nil {
				return CreditStatement{}, err
			}
			return st, ErrStatementInconsistent
		}
	}
	linked, err := s.store.linkedSum(ctx, tx, p.HouseholdID, st.ID)
	if err != nil {
		return CreditStatement{}, err
	}
	remaining := st.AmountDueMinor - linked
	if remaining <= 0 {
		// Zero remainder settles with no transfer (zero-due cycle, or
		// linked payments already cover the gross due).
		st.Status = StatementPaid
		if st.SettledAt == nil {
			st.SettledAt = &now
		}
		if _, err := upd(); err != nil {
			return CreditStatement{}, err
		}
		if err := s.auditTx(ctx, tx, p, EventStatementPaid, st.ID, credit.Visibility); err != nil {
			return CreditStatement{}, err
		}
		if err := tx.Commit(); err != nil {
			return CreditStatement{}, err
		}
		return st, nil
	}
	// Unlinked inbound money freezes automatic payment.
	cands, err := s.store.manualCandidates(ctx, tx, p.HouseholdID, st.PaymentAccountID, st.CreditAccountID)
	if err != nil {
		return CreditStatement{}, err
	}
	if len(cands) > 0 {
		var exact []ManualCandidate
		for _, c := range cands {
			if c.AmountMinor == remaining {
				exact = append(exact, c)
			}
		}
		if len(exact) == 1 {
			c := exact[0]
			if err := s.store.insertStatementPayment(ctx, tx, p.HouseholdID, st.ID, c.TransferID, c.AmountMinor, now); err != nil {
				if isUniqueViolation(err) {
					return CreditStatement{}, ErrInvalidState
				}
				return CreditStatement{}, err
			}
			st.Status = StatementPaid
			st.SettlementTransferID = c.TransferID
			settled := c.CreatedAt
			st.SettledAt = &settled
			if _, err := upd(); err != nil {
				return CreditStatement{}, err
			}
			if err := s.auditTx(ctx, tx, p, EventStatementLinked, st.ID, credit.Visibility); err != nil {
				return CreditStatement{}, err
			}
			if err := tx.Commit(); err != nil {
				return CreditStatement{}, err
			}
			return st, nil
		}
		// Partial, excess, or ambiguous inbound money: never guess,
		// never pay on top. The owner links or voids it explicitly.
		if _, err := setAttention(); err != nil {
			return CreditStatement{}, err
		}
		return st, ErrManualPaymentReview
	}
	// Due-order gate for automatic attempts: an earlier visible
	// obligation on the same payment account that is due and still
	// unpaid goes first (reconcile-all processes in this order; the
	// gate protects per-account reconciliation from queue-jumping).
	if !force {
		if blocked, err := s.earlierObligationBlocks(ctx, tx, p, st); err != nil {
			return CreditStatement{}, err
		} else if blocked {
			return st, nil
		}
	}
	if payment.BalanceMinor < remaining {
		ins := &InsufficientFundsError{
			DueMinor: remaining, AvailableMinor: payment.BalanceMinor,
			ShortfallMinor: remaining - payment.BalanceMinor,
		}
		if _, err := setAttention(); err != nil {
			return CreditStatement{}, err
		}
		return st, ins
	}
	// Automatic settlement of the remainder: one internal transfer
	// through the established transfer representation (never an
	// expense), dated with the actual processing date. The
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
		Type: TxnTransferLeg, AmountMinor: -remaining, CurrencyCode: payment.CurrencyCode,
		TransactionDate: payDate, Description: desc,
		CreatedBy: p.UserID, UpdatedBy: p.UserID, CreatedAt: now, UpdatedAt: now, Revision: 1,
	}
	toLeg := fromLeg
	toLeg.ID = newID()
	toLeg.AccountID = credit.ID
	toLeg.AmountMinor = remaining
	if err := s.store.insertTransaction(ctx, tx, fromLeg); err != nil {
		return CreditStatement{}, err
	}
	if err := s.store.insertTransaction(ctx, tx, toLeg); err != nil {
		return CreditStatement{}, err
	}
	if err := s.store.insertStatementPayment(ctx, tx, p.HouseholdID, st.ID, transferID, remaining, now); err != nil {
		return CreditStatement{}, err
	}
	st.Status = StatementPaid
	st.SettlementTransferID = transferID
	st.SettledAt = &now
	if _, err := upd(); err != nil {
		return CreditStatement{}, err
	}
	if err := s.auditTx(ctx, tx, p, EventStatementPaid, st.ID, credit.Visibility); err != nil {
		return CreditStatement{}, err
	}
	if err := tx.Commit(); err != nil {
		return CreditStatement{}, err
	}
	return st, nil
}

// earlierObligationBlocks reports whether a due, unpaid, visible
// obligation on the same captured payment account precedes st in
// deterministic due order.
func (s *Service) earlierObligationBlocks(ctx context.Context, ex executor, p *identity.Principal, st CreditStatement) (bool, error) {
	unpaid, err := s.store.listUnpaidStatements(ctx, ex, p.HouseholdID)
	if err != nil {
		return false, err
	}
	linked, err := s.store.linkedSums(ctx, ex, p.HouseholdID)
	if err != nil {
		return false, err
	}
	today := FormatCalendarDate(s.today())
	for _, o := range unpaid {
		if o.ID == st.ID || o.PaymentAccountID != st.PaymentAccountID {
			continue
		}
		if o.ScheduledPaymentDate > today {
			continue
		}
		if o.AmountDueMinor-linked[o.ID] <= 0 {
			continue
		}
		if !dueOrderBefore(o, st) {
			continue
		}
		if _, err := s.visibleCreditAccount(ctx, ex, p, o.CreditAccountID); err != nil {
			continue
		}
		return true, nil
	}
	return false, nil
}

// dueOrderBefore is the deterministic (scheduled, effective,
// account, id) statement ordering.
func dueOrderBefore(a, b CreditStatement) bool {
	if a.ScheduledPaymentDate != b.ScheduledPaymentDate {
		return a.ScheduledPaymentDate < b.ScheduledPaymentDate
	}
	if a.EffectiveCloseDate != b.EffectiveCloseDate {
		return a.EffectiveCloseDate < b.EffectiveCloseDate
	}
	if a.CreditAccountID != b.CreditAccountID {
		return a.CreditAccountID < b.CreditAccountID
	}
	return a.ID < b.ID
}

// SettleStatement is the explicit user settle (pay now / retry).
// Insufficient funds returns *InsufficientFundsError after marking
// the statement `attention`; no partial transfer is ever created.
func (s *Service) SettleStatement(ctx context.Context, p *identity.Principal, statementID, idempotencyKey string) (CreditStatement, bool, error) {
	if strings.TrimSpace(idempotencyKey) == "" {
		return CreditStatement{}, false, ErrIdempotencyKeyReq
	}
	// Existence/visibility gate before any attempt: an explicit
	// settle by a principal who cannot see the captured payment
	// account is an honest error, never a silent no-op success.
	st0, err := s.store.statementByID(ctx, s.db, p.HouseholdID, statementID)
	if err != nil {
		return CreditStatement{}, false, err
	}
	if _, err := s.visibleCreditAccount(ctx, s.db, p, st0.CreditAccountID); err != nil {
		return CreditStatement{}, false, err
	}
	if st0.Status != StatementPaid {
		if _, err := s.store.accountByID(ctx, s.db, p.HouseholdID, p.UserID, st0.PaymentAccountID); err != nil {
			return CreditStatement{}, false, ErrInvalidState
		}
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

// LinkTransfer explicitly links a manually recorded transfer from
// the captured payment account to this credit account against the
// statement's remaining due (exact or partial; never more than the
// remainder). Linking the final amount marks the statement paid;
// a partial link reduces what automatic settlement may still pay.
// Idempotent under its key: a lost response replays the statement
// instead of failing on the revision the first call bumped.
func (s *Service) LinkTransfer(ctx context.Context, p *identity.Principal, statementID, transferID, idempotencyKey string, expectedRevision int64) (CreditStatement, bool, error) {
	if strings.TrimSpace(idempotencyKey) == "" {
		return CreditStatement{}, false, ErrIdempotencyKeyReq
	}
	if expectedRevision < 1 {
		return CreditStatement{}, false, validationf("expectedRevision is required")
	}
	transferID = strings.TrimSpace(transferID)
	if transferID == "" {
		return CreditStatement{}, false, validationf("transferId is required")
	}
	fp := fingerprintOf(struct {
		Statement  string `json:"statementId"`
		Transfer   string `json:"transferId"`
		Expected   int64  `json:"expectedRevision"`
	}{statementID, transferID, expectedRevision})
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return CreditStatement{}, false, err
	}
	defer tx.Rollback() //nolint:errcheck
	if prevFP, prevID, found, err := s.store.idemLookup(ctx, tx, p.UserID, "credit_statement.link", idempotencyKey); err != nil {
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
	if _, err := s.store.accountByID(ctx, tx, p.HouseholdID, p.UserID, st.PaymentAccountID); err != nil {
		return CreditStatement{}, false, ErrInvalidState
	}
	if st.Status == StatementPaid {
		return CreditStatement{}, false, ErrInvalidState
	}
	if st.Revision != expectedRevision {
		return CreditStatement{}, false, &RevisionConflictError{CurrentRevision: st.Revision}
	}
	linked, err := s.store.linkedSum(ctx, tx, p.HouseholdID, st.ID)
	if err != nil {
		return CreditStatement{}, false, err
	}
	remaining := st.AmountDueMinor - linked
	if remaining <= 0 {
		return CreditStatement{}, false, validationf("statement has no remaining amount due to link")
	}
	tr, err := s.buildTransferProjection(ctx, tx, p, transferID)
	if err != nil {
		return CreditStatement{}, false, validationf("transferId is unknown")
	}
	if tr.VoidedAt != nil || tr.FromAccountID != st.PaymentAccountID || tr.ToAccountID != st.CreditAccountID {
		return CreditStatement{}, false, validationf("transfer must pay this credit account from its captured payment account")
	}
	if tr.AmountMinor <= 0 || tr.AmountMinor > remaining {
		return CreditStatement{}, false, validationf("transfer amount exceeds the remaining amount due")
	}
	now := s.now()
	if err := s.store.insertStatementPayment(ctx, tx, p.HouseholdID, st.ID, transferID, tr.AmountMinor, now); err != nil {
		if isUniqueViolation(err) {
			return CreditStatement{}, false, ErrInvalidState
		}
		return CreditStatement{}, false, err
	}
	if tr.AmountMinor == remaining {
		st.Status = StatementPaid
		st.SettlementTransferID = transferID
		settled := tr.CreatedAt
		st.SettledAt = &settled
	} else if st.Status == StatementAttention {
		st.Status = StatementAwaiting
	}
	n, err := s.store.updateStatement(ctx, tx, p.HouseholdID, st, expectedRevision, p.UserID, now)
	if err != nil {
		if isUniqueViolation(err) {
			return CreditStatement{}, false, ErrInvalidState
		}
		return CreditStatement{}, false, err
	}
	if n == 0 {
		return CreditStatement{}, false, &RevisionConflictError{CurrentRevision: st.Revision}
	}
	if err := s.store.idemInsert(ctx, tx, p.UserID, "credit_statement.link", idempotencyKey, fp, st.ID, now); err != nil {
		return CreditStatement{}, false, err
	}
	if err := s.auditTx(ctx, tx, p, EventStatementLinked, st.ID, credit.Visibility); err != nil {
		return CreditStatement{}, false, err
	}
	if err := tx.Commit(); err != nil {
		return CreditStatement{}, false, err
	}
	ann, err := s.statementByIDAnnotated(ctx, s.db, p, st.ID)
	return ann, false, err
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
	// Linked payments pin the amount: resolve them first (void the
	// manual transfer) before changing membership.
	hasPayments, err := s.store.hasStatementPayments(ctx, tx, p.HouseholdID, st.ID)
	if err != nil {
		return CreditStatement{}, false, err
	}
	if hasPayments {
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
	// A later PAID statement's due is frozen history; changing this
	// statement would cascade into it. Block instead.
	for _, s2 := range allStmts {
		if s2.EffectiveCloseDate > st.EffectiveCloseDate && s2.Status == StatementPaid {
			return CreditStatement{}, false, ErrInvalidState
		}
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
	// Rebuilding snapshots from the live pool is also the repair
	// path for a statement flagged inconsistent after a member edit.
	charges, credits, _ := statementTotals(members)
	st.ChargesMinor, st.CreditsMinor = charges, credits
	if len(members) > 0 {
		st.CutoffTransactionID = members[len(members)-1].ID
	} else {
		st.CutoffTransactionID = ""
	}
	if st.Status == StatementAttention {
		st.Status = StatementAwaiting
	}
	// Recompute the displayed opening balance for the new membership.
	allTxns, err := s.store.allAccountTxnsOrdered(ctx, tx, p.HouseholdID, st.CreditAccountID)
	if err != nil {
		return CreditStatement{}, false, err
	}
	st.OpeningBalanceMinor = computeOpeningBalance(allTxns, members, st.EffectiveCloseDate)
	// Cumulative dues (see cumulativeDue): recompute this statement
	// and cascade through later UNPAID statements in the same tx.
	openingEffect, err := s.openingEffectMinor(ctx, tx, p.HouseholdID, st.CreditAccountID)
	if err != nil {
		return CreditStatement{}, false, err
	}
	type dueUpdate struct {
		stmt CreditStatement
		due  int64
	}
	var chain []dueUpdate
	var earlierNet, earlierBilled int64
	for _, s2 := range allStmts {
		ch, cr := s2.ChargesMinor, s2.CreditsMinor
		if s2.ID == st.ID {
			ch, cr = charges, credits
		}
		if s2.Status == StatementPaid && s2.ID != st.ID {
			earlierNet += ch - cr
			earlierBilled += s2.AmountDueMinor
			continue
		}
		due := cumulativeDue(openingEffect, earlierNet, earlierBilled, ch, cr)
		earlierNet += ch - cr
		earlierBilled += due
		if s2.ID == st.ID {
			st.AmountDueMinor = due
			chain = append(chain, dueUpdate{stmt: st, due: due})
		} else if due != s2.AmountDueMinor {
			u := s2
			u.AmountDueMinor = due
			chain = append(chain, dueUpdate{stmt: u, due: due})
		}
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
	for _, u := range chain {
		expected := u.stmt.Revision
		if u.stmt.ID == st.ID {
			expected = in.ExpectedRevision
		}
		n, err := s.store.updateStatement(ctx, tx, p.HouseholdID, u.stmt, expected, p.UserID, now)
		if err != nil {
			return CreditStatement{}, false, err
		}
		if n == 0 {
			cur, err := s.store.statementByID(ctx, tx, p.HouseholdID, u.stmt.ID)
			if err != nil {
				return CreditStatement{}, false, ErrNotFound
			}
			return CreditStatement{}, false, &RevisionConflictError{CurrentRevision: cur.Revision}
		}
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
	pa, err := s.store.accountByID(ctx, ex, p.HouseholdID, p.UserID, st.PaymentAccountID)
	if err == nil {
		st.PaymentAccountVisible = true
		st.PaymentAccountName = pa.Name
		return nil
	}
	// Payment-invisible viewers learn neither the account nor the
	// settlement association (transfer id, settled timestamp).
	st.SettlementTransferID = ""
	st.SettledAt = nil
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
	Statement            CreditStatement
	Items                []StatementItem
	CarriedForward       []Transaction
	CutoffCandidates     []Transaction
	Coverage             StatementCoverage
	ManualCandidates     []ManualCandidate
	LinkedPaymentsMinor  int64
	RemainingDueMinor    int64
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
		items[i].LiveMismatch = live.VoidedAt != nil || live.AmountMinor != items[i].AmountMinor || live.TransactionDate != items[i].TransactionDate || live.Description != items[i].Description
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
	// Unlinked inbound money (visible only when the payment account
	// is visible) and the linked/remaining split, for the review UI.
	var manual []ManualCandidate
	if _, err := s.store.accountByID(ctx, s.db, p.HouseholdID, p.UserID, st.PaymentAccountID); err == nil {
		manual, err = s.store.manualCandidates(ctx, s.db, p.HouseholdID, st.PaymentAccountID, st.CreditAccountID)
		if err != nil {
			return StatementDetail{}, err
		}
	}
	linkedSum, err := s.store.linkedSum(ctx, s.db, p.HouseholdID, st.ID)
	if err != nil {
		return StatementDetail{}, err
	}
	if err := s.annotateStatement(ctx, s.db, p, &st); err != nil {
		return StatementDetail{}, err
	}
	// annotateStatement does not touch HasInconsistency; keep the
	// computed flag (set before annotation above).
	remaining := st.AmountDueMinor - linkedSum
	if remaining < 0 {
		remaining = 0
	}
	return StatementDetail{
		Statement: st, Items: items, CarriedForward: carried,
		CutoffCandidates: candidates, Coverage: coverage,
		ManualCandidates: manual, LinkedPaymentsMinor: linkedSum,
		RemainingDueMinor: remaining,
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
	linkedSums, err := s.store.linkedSums(ctx, ex, p.HouseholdID)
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
		if rem := o.AmountDueMinor - linkedSums[o.ID]; rem > 0 {
			earlier += rem
		}
	}
	cov.EarlierObligationsMinor = earlier
	cov.AmountDueMinor = st.AmountDueMinor - linkedSums[st.ID]
	if cov.AmountDueMinor < 0 {
		cov.AmountDueMinor = 0
	}
	cov.ProjectedRemainingMinor = payment.BalanceMinor - earlier - cov.AmountDueMinor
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
	// Generate elapsed statements for every visible credit account
	// first, so due-order decisions see the full visible obligation
	// set even when only one account is being settled.
	visible, err := s.store.listAccounts(ctx, p.HouseholdID, p.UserID, false)
	if err != nil {
		return nil, err
	}
	for _, acct := range visible {
		if !acct.IsCredit() {
			continue
		}
		if err := s.generateDueStatements(ctx, p, acct.ID); err != nil {
			return nil, err
		}
	}
	// Collect due candidates across the reconciled accounts.
	txn := func() ([]CreditStatement, error) {
		all, err := s.store.listDueStatements(ctx, s.db, p.HouseholdID)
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
	// Due order is enforced per payment account: once a statement
	// for an account could not be paid in this run (insufficient
	// funds, frozen manual money, inconsistency), later statements
	// on the same account are not queue-jumped in this run.
	failedPayment := map[string]bool{}
	for _, st := range due {
		if failedPayment[st.PaymentAccountID] {
			continue
		}
		if _, err := s.attemptSettlement(ctx, p, st.ID, false); err != nil {
			if errors.Is(err, ErrInsufficientFunds) || errors.Is(err, ErrManualPaymentReview) ||
				errors.Is(err, ErrStatementInconsistent) || errors.Is(err, ErrArchivedAccount) ||
				errors.Is(err, ErrInvalidState) {
				failedPayment[st.PaymentAccountID] = true
				continue
			}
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
