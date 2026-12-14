package finance

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"strings"
	"time"

	"recuerdos/internal/identity"
)

// auditor is the identity audit seam (ADR 0009 D8-related): finance
// records audit rows atomically inside its own transactions.
type auditor interface {
	RecordFinanceAudit(ctx context.Context, tx *sql.Tx, p *identity.Principal, eventType string, details map[string]string) error
}

// Service owns finance business rules. Every method takes the
// authenticated principal; household/owner/visibility are never taken
// from caller input.
type Service struct {
	db    *sql.DB
	store *Store
	audit auditor
	now   func() time.Time
}

func NewService(db *sql.DB, audit auditor) *Service {
	return &Service{db: db, store: NewStore(db), audit: audit, now: func() time.Time { return time.Now().UTC() }}
}

func newID() string {
	b := make([]byte, 16)
	if _, err := rand.Read(b); err != nil {
		panic(err) // CSPRNG failure is unrecoverable
	}
	return hex.EncodeToString(b)
}

func fingerprintOf(payload any) string {
	b, err := json.Marshal(payload)
	if err != nil {
		panic(err)
	}
	sum := sha256.Sum256(b)
	return hex.EncodeToString(sum[:])
}

func cleanClientID(id string) (string, error) {
	id = strings.TrimSpace(id)
	if id == "" {
		return newID(), nil
	}
	if len([]rune(id)) > 128 {
		return "", validationf("id is too long")
	}
	return id, nil
}

func (s *Service) auditTx(ctx context.Context, tx *sql.Tx, p *identity.Principal, eventType, entityID, scope string) error {
	if s.audit == nil {
		return nil
	}
	return s.audit.RecordFinanceAudit(ctx, tx, p, eventType, map[string]string{
		"entityId": entityID, "scope": scope,
	})
}

// --- accounts ---

type CreateAccountInput struct {
	ID                  string `json:"id"`
	Name                string `json:"name"`
	Type                string `json:"type"`
	CurrencyCode        string `json:"currencyCode"`
	Visibility          string `json:"visibility"`
	OpeningBalanceMinor int64  `json:"openingBalanceMinor"`
	// Credit configuration (required iff Type == credit; rejected
	// for asset accounts). AutoSettle nil defaults to true for credit.
	CreditLimitMinor  *int64 `json:"creditLimitMinor"`
	PaymentAccountID  string `json:"paymentAccountId"`
	ClosingDay        *int   `json:"closingDay"`
	PaymentDelayDays  *int   `json:"paymentDelayDays"`
	AutoSettle        *bool  `json:"autoSettle"`
	IdempotencyKey    string `json:"-"`
}

func (in CreateAccountInput) hasCreditConfig() bool {
	return in.CreditLimitMinor != nil || strings.TrimSpace(in.PaymentAccountID) != "" ||
		in.ClosingDay != nil || in.PaymentDelayDays != nil || in.AutoSettle != nil
}

// annotatePaymentVisibility marks whether the principal may see a
// credit account's linked payment account. The internal ID stays on
// the struct; DTOs gate it on this flag (a shared credit account
// linked to a private payment account must not leak that account's
// identity to the other member, ADR 0010 applied to M11).
func (s *Service) annotatePaymentVisibility(ctx context.Context, ex executor, p *identity.Principal, ac *Account) error {
	if !ac.IsCredit() || strings.TrimSpace(ac.PaymentAccountID) == "" {
		ac.PaymentAccountVisible = false
		return nil
	}
	if _, err := s.store.accountByID(ctx, ex, p.HouseholdID, p.UserID, ac.PaymentAccountID); err != nil {
		if errors.Is(err, ErrNotFound) {
			ac.PaymentAccountVisible = false
			return nil
		}
		return err
	}
	ac.PaymentAccountVisible = true
	return nil
}

func (s *Service) ListAccounts(ctx context.Context, p *identity.Principal, includeArchived bool) ([]Account, error) {
	out, err := s.store.listAccounts(ctx, p.HouseholdID, p.UserID, includeArchived)
	if err != nil {
		return nil, err
	}
	for i := range out {
		if err := s.annotatePaymentVisibility(ctx, s.db, p, &out[i]); err != nil {
			return nil, err
		}
	}
	return out, nil
}

func (s *Service) GetAccount(ctx context.Context, p *identity.Principal, id string) (Account, error) {
	ac, err := s.store.accountByID(ctx, s.db, p.HouseholdID, p.UserID, id)
	if err != nil {
		return Account{}, err
	}
	if err := s.annotatePaymentVisibility(ctx, s.db, p, &ac); err != nil {
		return Account{}, err
	}
	return ac, err
}

// validateCreditConfigFields checks the intrinsic shape of a full
// credit configuration (create, or the merged update).
func validateCreditConfigFields(limit *int64, paymentID string, closingDay, delayDays *int) error {
	if limit == nil || *limit <= 0 || !validMagnitude(*limit) {
		return validationf("creditLimitMinor must be a positive amount")
	}
	if strings.TrimSpace(paymentID) == "" {
		return validationf("paymentAccountId is required for a credit account")
	}
	if closingDay == nil {
		return validationf("closingDay is required for a credit account")
	}
	if err := ValidateClosingDay(*closingDay); err != nil {
		return err
	}
	if delayDays == nil {
		return validationf("paymentDelayDays is required for a credit account")
	}
	return ValidatePaymentDelayDays(*delayDays)
}

// validatePaymentAccount checks a linked payment account inside a
// transaction: visible to the principal, an eligible asset account,
// not the credit account itself, same currency, not archived.
func (s *Service) validatePaymentAccount(ctx context.Context, ex executor, p *identity.Principal, creditID, paymentID, currency string) (Account, error) {
	paymentID = strings.TrimSpace(paymentID)
	if paymentID == "" || paymentID == creditID {
		return Account{}, validationf("paymentAccountId must be a different account")
	}
	pa, err := s.store.accountByID(ctx, ex, p.HouseholdID, p.UserID, paymentID)
	if err != nil {
		return Account{}, validationf("paymentAccountId is unknown")
	}
	if pa.Type == AccountCredit {
		return Account{}, validationf("paymentAccountId must be a cash/bank account, not a credit account")
	}
	if pa.ArchivedAt != nil {
		return Account{}, validationf("payment account is archived")
	}
	if pa.CurrencyCode != currency {
		return Account{}, validationf("payment account currency must match the credit account currency")
	}
	return pa, nil
}

// CreateAccount creates an account (+ opening leg when opening != 0)
// idempotently in one transaction.
func (s *Service) CreateAccount(ctx context.Context, p *identity.Principal, in CreateAccountInput) (Account, bool, error) {
	if strings.TrimSpace(in.IdempotencyKey) == "" {
		return Account{}, false, ErrIdempotencyKeyReq
	}
	name, err := cleanName(in.Name, "name", 120)
	if err != nil {
		return Account{}, false, err
	}
	if !validAccountType(in.Type) {
		return Account{}, false, validationf("type must be one of checking, savings, cash, credit")
	}
	autoSettle := true
	if in.AutoSettle != nil {
		autoSettle = *in.AutoSettle
	}
	if in.Type == AccountCredit {
		if err := validateCreditConfigFields(in.CreditLimitMinor, in.PaymentAccountID, in.ClosingDay, in.PaymentDelayDays); err != nil {
			return Account{}, false, err
		}
	} else if in.hasCreditConfig() {
		return Account{}, false, validationf("credit configuration fields require type credit")
	}
	currency := strings.ToUpper(strings.TrimSpace(in.CurrencyCode))
	if currency == "" {
		currency = HouseholdCurrency
	}
	if _, err := LookupCurrency(currency); err != nil {
		return Account{}, false, err
	}
	if in.Visibility != VisibilityShared && in.Visibility != VisibilityPrivate {
		return Account{}, false, validationf("visibility must be shared or private")
	}
	if err := ValidateOpeningBalance(in.OpeningBalanceMinor); err != nil {
		return Account{}, false, err
	}
	id, err := cleanClientID(in.ID)
	if err != nil {
		return Account{}, false, err
	}
	fpPayload := struct {
		ID       string `json:"id"`
		Name     string `json:"name"`
		Type     string `json:"type"`
		Currency string `json:"currencyCode"`
		Visib    string `json:"visibility"`
		Opening  int64  `json:"openingBalanceMinor"`
		Limit    *int64 `json:"creditLimitMinor"`
		Payment  string `json:"paymentAccountId"`
		Closing  *int   `json:"closingDay"`
		Delay    *int   `json:"paymentDelayDays"`
		Auto     *bool  `json:"autoSettle"`
	}{strings.TrimSpace(in.ID), name, in.Type, currency, in.Visibility, in.OpeningBalanceMinor,
		in.CreditLimitMinor, strings.TrimSpace(in.PaymentAccountID), in.ClosingDay, in.PaymentDelayDays, in.AutoSettle}
	fp := fingerprintOf(fpPayload)

	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return Account{}, false, err
	}
	defer tx.Rollback() //nolint:errcheck
	if prevFP, prevID, found, err := s.store.idemLookup(ctx, tx, p.UserID, "account.create", in.IdempotencyKey); err != nil {
		return Account{}, false, err
	} else if found {
		if prevFP != fp {
			return Account{}, false, ErrIdempotencyReuse
		}
		ac, err := s.store.accountByID(ctx, tx, p.HouseholdID, p.UserID, prevID)
		if err != nil {
			return Account{}, false, err
		}
		if err := s.annotatePaymentVisibility(ctx, tx, p, &ac); err != nil {
			return Account{}, false, err
		}
		return ac, true, nil
	}
	if in.Type == AccountCredit {
		if _, err := s.validatePaymentAccount(ctx, tx, p, id, in.PaymentAccountID, currency); err != nil {
			return Account{}, false, err
		}
	}
	now := s.now()
	ac := Account{
		ID: id, HouseholdID: p.HouseholdID, Name: name, Type: in.Type,
		CurrencyCode: currency, Visibility: in.Visibility,
		OpeningBalanceMinor: in.OpeningBalanceMinor,
		CreatedBy:           p.UserID, UpdatedBy: p.UserID,
		CreatedAt: now, UpdatedAt: now, Revision: 1,
	}
	if in.Visibility == VisibilityPrivate {
		ac.OwnerUserID = p.UserID
	}
	if in.Type == AccountCredit {
		ac.CreditLimitMinor = in.CreditLimitMinor
		ac.PaymentAccountID = strings.TrimSpace(in.PaymentAccountID)
		ac.ClosingDay = in.ClosingDay
		ac.PaymentDelayDays = in.PaymentDelayDays
		ac.AutoSettle = autoSettle
	}
	if err := s.store.insertAccount(ctx, tx, ac); err != nil {
		if isUniqueViolation(err) {
			return Account{}, false, ErrIDConflict
		}
		return Account{}, false, err
	}
	if in.OpeningBalanceMinor != 0 {
		opening := Transaction{
			ID: newID(), HouseholdID: p.HouseholdID, AccountID: ac.ID,
			Type: TxnOpening, AmountMinor: in.OpeningBalanceMinor, CurrencyCode: currency,
			TransactionDate: now.Format("2006-01-02"), Description: "Opening balance",
			CreatedBy: p.UserID, UpdatedBy: p.UserID, CreatedAt: now, UpdatedAt: now, Revision: 1,
		}
		if err := s.store.insertTransaction(ctx, tx, opening); err != nil {
			return Account{}, false, err
		}
	}
	if err := s.store.idemInsert(ctx, tx, p.UserID, "account.create", in.IdempotencyKey, fp, ac.ID, now); err != nil {
		return Account{}, false, err
	}
	if err := s.auditTx(ctx, tx, p, EventAccountCreated, ac.ID, ac.Visibility); err != nil {
		return Account{}, false, err
	}
	if err := tx.Commit(); err != nil {
		return Account{}, false, err
	}
	ac.BalanceMinor = in.OpeningBalanceMinor
	ac.PaymentAccountVisible = in.Type == AccountCredit // creator just validated visibility
	return ac, false, nil
}

type UpdateAccountInput struct {
	Name             *string `json:"name"`
	ExpectedRevision int64   `json:"expectedRevision"`
	// Credit configuration (credit accounts only; partial — omitted
	// fields keep their current values). Existing statements are
	// snapshots and are never rewritten by a config change.
	CreditLimitMinor *int64  `json:"creditLimitMinor"`
	PaymentAccountID *string `json:"paymentAccountId"`
	ClosingDay       *int    `json:"closingDay"`
	PaymentDelayDays *int    `json:"paymentDelayDays"`
	AutoSettle       *bool   `json:"autoSettle"`
}

func (in UpdateAccountInput) hasCreditConfig() bool {
	return in.CreditLimitMinor != nil || in.PaymentAccountID != nil || in.ClosingDay != nil ||
		in.PaymentDelayDays != nil || in.AutoSettle != nil
}

func (s *Service) UpdateAccount(ctx context.Context, p *identity.Principal, id string, in UpdateAccountInput) (Account, error) {
	if in.ExpectedRevision < 1 {
		return Account{}, validationf("expectedRevision is required")
	}
	cur, err := s.store.accountByID(ctx, s.db, p.HouseholdID, p.UserID, id)
	if err != nil {
		return Account{}, err
	}
	next := cur
	if in.Name != nil {
		name, err := cleanName(*in.Name, "name", 120)
		if err != nil {
			return Account{}, err
		}
		next.Name = name
	}
	if in.hasCreditConfig() {
		if !cur.IsCredit() {
			return Account{}, validationf("credit configuration fields require a credit account")
		}
		if in.CreditLimitMinor != nil {
			next.CreditLimitMinor = in.CreditLimitMinor
		}
		if in.PaymentAccountID != nil {
			next.PaymentAccountID = strings.TrimSpace(*in.PaymentAccountID)
		}
		if in.ClosingDay != nil {
			next.ClosingDay = in.ClosingDay
		}
		if in.PaymentDelayDays != nil {
			next.PaymentDelayDays = in.PaymentDelayDays
		}
		if in.AutoSettle != nil {
			next.AutoSettle = *in.AutoSettle
		}
		if err := validateCreditConfigFields(next.CreditLimitMinor, next.PaymentAccountID, next.ClosingDay, next.PaymentDelayDays); err != nil {
			return Account{}, err
		}
	}
	next.UpdatedBy = p.UserID
	next.UpdatedAt = s.now()
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return Account{}, err
	}
	defer tx.Rollback() //nolint:errcheck
	if in.PaymentAccountID != nil {
		if _, err := s.validatePaymentAccount(ctx, tx, p, id, next.PaymentAccountID, cur.CurrencyCode); err != nil {
			return Account{}, err
		}
	}
	n, err := s.store.updateAccount(ctx, tx, p.HouseholdID, p.UserID, next, in.ExpectedRevision)
	if err != nil {
		return Account{}, err
	}
	if n == 0 {
		return Account{}, s.conflictOrNotFoundAccount(ctx, tx, p, id)
	}
	if err := s.auditTx(ctx, tx, p, EventAccountUpdated, id, cur.Visibility); err != nil {
		return Account{}, err
	}
	if err := tx.Commit(); err != nil {
		return Account{}, err
	}
	next.Revision = cur.Revision + 1
	if err := s.annotatePaymentVisibility(ctx, s.db, p, &next); err != nil {
		return Account{}, err
	}
	return next, nil
}

func (s *Service) ArchiveAccount(ctx context.Context, p *identity.Principal, id string, expectedRevision int64) (Account, error) {
	if expectedRevision < 1 {
		return Account{}, validationf("expectedRevision is required")
	}
	cur, err := s.store.accountByID(ctx, s.db, p.HouseholdID, p.UserID, id)
	if err != nil {
		return Account{}, err
	}
	if cur.ArchivedAt != nil {
		return Account{}, ErrInvalidState
	}
	now := s.now()
	next := cur
	next.ArchivedAt = &now
	next.UpdatedBy = p.UserID
	next.UpdatedAt = now
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return Account{}, err
	}
	defer tx.Rollback() //nolint:errcheck
	n, err := s.store.updateAccount(ctx, tx, p.HouseholdID, p.UserID, next, expectedRevision)
	if err != nil {
		return Account{}, err
	}
	if n == 0 {
		return Account{}, s.conflictOrNotFoundAccount(ctx, tx, p, id)
	}
	if err := s.auditTx(ctx, tx, p, EventAccountArchived, id, cur.Visibility); err != nil {
		return Account{}, err
	}
	if err := tx.Commit(); err != nil {
		return Account{}, err
	}
	next.Revision = cur.Revision + 1
	if err := s.annotatePaymentVisibility(ctx, s.db, p, &next); err != nil {
		return Account{}, err
	}
	return next, nil
}

func (s *Service) conflictOrNotFoundAccount(ctx context.Context, ex executor, p *identity.Principal, id string) error {
	cur, err := s.store.accountByID(ctx, ex, p.HouseholdID, p.UserID, id)
	if err != nil {
		return ErrNotFound
	}
	return &RevisionConflictError{CurrentRevision: cur.Revision}
}

// --- transactions ---

type CreateTransactionInput struct {
	ID              string `json:"id"`
	AccountID       string `json:"accountId"`
	Type            string `json:"type"`
	AmountMinor     int64  `json:"amountMinor"`
	CurrencyCode    string `json:"currencyCode"`
	TransactionDate string `json:"transactionDate"`
	Description     string `json:"description"`
	PayeeID         string `json:"payeeId"`
	CategoryID      string `json:"categoryId"`
	IdempotencyKey  string `json:"-"`
}

func (s *Service) CreateTransaction(ctx context.Context, p *identity.Principal, in CreateTransactionInput) (Transaction, bool, error) {
	if strings.TrimSpace(in.IdempotencyKey) == "" {
		return Transaction{}, false, ErrIdempotencyKeyReq
	}
	if strings.TrimSpace(in.AccountID) == "" {
		return Transaction{}, false, validationf("accountId is required")
	}
	if in.Type == TxnTransferLeg || in.Type == TxnOpening {
		return Transaction{}, false, validationf("type %s cannot be created directly", in.Type)
	}
	if err := SignConsistentType(in.Type, in.AmountMinor); err != nil {
		return Transaction{}, false, err
	}
	if err := ValidateTransactionDate(in.TransactionDate); err != nil {
		return Transaction{}, false, err
	}
	desc, err := cleanDescription(in.Description)
	if err != nil {
		return Transaction{}, false, err
	}
	if in.Type == TxnAdjustment && desc == "" {
		return Transaction{}, false, validationf("adjustment requires a description")
	}
	id, err := cleanClientID(in.ID)
	if err != nil {
		return Transaction{}, false, err
	}
	fp := fingerprintOf(struct {
		ID       string `json:"id"`
		Account  string `json:"accountId"`
		Type     string `json:"type"`
		Amount   int64  `json:"amountMinor"`
		Currency string `json:"currencyCode"`
		Date     string `json:"transactionDate"`
		Desc     string `json:"description"`
		Payee    string `json:"payeeId"`
		Category string `json:"categoryId"`
	}{strings.TrimSpace(in.ID), in.AccountID, in.Type, in.AmountMinor, in.CurrencyCode, in.TransactionDate, desc, in.PayeeID, in.CategoryID})

	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return Transaction{}, false, err
	}
	defer tx.Rollback() //nolint:errcheck
	if prevFP, prevID, found, err := s.store.idemLookup(ctx, tx, p.UserID, "transaction.create", in.IdempotencyKey); err != nil {
		return Transaction{}, false, err
	} else if found {
		if prevFP != fp {
			return Transaction{}, false, ErrIdempotencyReuse
		}
		stored, err := s.store.transactionByID(ctx, tx, p.HouseholdID, p.UserID, prevID)
		if err != nil {
			return Transaction{}, false, err
		}
		if err := s.projectTransaction(ctx, tx, p, &stored); err != nil {
			return Transaction{}, false, err
		}
		return stored, true, nil
	}
	acct, err := s.store.accountByID(ctx, tx, p.HouseholdID, p.UserID, in.AccountID)
	if err != nil {
		return Transaction{}, false, err // 404: invisible or missing (existence hiding)
	}
	if acct.ArchivedAt != nil {
		return Transaction{}, false, ErrArchivedAccount
	}
	currency := strings.ToUpper(strings.TrimSpace(in.CurrencyCode))
	if currency != "" && currency != acct.CurrencyCode {
		if _, err := LookupCurrency(currency); err != nil {
			return Transaction{}, false, err
		}
		return Transaction{}, false, validationf("currencyCode must match the account currency")
	}
	if err := s.validateTaxonomy(ctx, tx, p, acct, in.PayeeID, in.CategoryID, in.AmountMinor); err != nil {
		return Transaction{}, false, err
	}
	now := s.now()
	rec := Transaction{
		ID: id, HouseholdID: p.HouseholdID, AccountID: acct.ID, Type: in.Type,
		AmountMinor: in.AmountMinor, CurrencyCode: acct.CurrencyCode,
		TransactionDate: in.TransactionDate, Description: desc,
		PayeeID: in.PayeeID, CategoryID: in.CategoryID,
		CreatedBy: p.UserID, UpdatedBy: p.UserID, CreatedAt: now, UpdatedAt: now, Revision: 1,
	}
	if err := s.store.insertTransaction(ctx, tx, rec); err != nil {
		if isUniqueViolation(err) {
			return Transaction{}, false, ErrIDConflict
		}
		return Transaction{}, false, err
	}
	if err := s.store.idemInsert(ctx, tx, p.UserID, "transaction.create", in.IdempotencyKey, fp, rec.ID, now); err != nil {
		return Transaction{}, false, err
	}
	if err := s.auditTx(ctx, tx, p, EventTransactionCreated, rec.ID, acct.Visibility); err != nil {
		return Transaction{}, false, err
	}
	if err := tx.Commit(); err != nil {
		return Transaction{}, false, err
	}
	rec.AccountName = acct.Name
	rec.AccountVisibility = acct.Visibility
	return rec, false, nil
}

// validateTaxonomy enforces payee scoping + category kind rules.
// Unknown/invisible references are validation errors (no oracle).
func (s *Service) validateTaxonomy(ctx context.Context, ex executor, p *identity.Principal, acct Account, payeeID, categoryID string, amount int64) error {
	if payeeID != "" {
		payee, err := s.store.payeeByID(ctx, ex, p.HouseholdID, p.UserID, payeeID)
		if err != nil {
			return validationf("payeeId is unknown")
		}
		if payee.ArchivedAt != nil {
			return validationf("payee is archived")
		}
		if acct.Visibility == VisibilityShared && payee.Scope == VisibilityPrivate {
			return validationf("a private payee cannot be used on a shared account")
		}
	}
	if categoryID != "" {
		cat, err := s.store.categoryByID(ctx, ex, p.HouseholdID, categoryID)
		if err != nil {
			return validationf("categoryId is unknown")
		}
		if cat.ArchivedAt != nil {
			return validationf("category is archived")
		}
		if !CategoryKindAllows(cat.Kind, amount) {
			return validationf("category kind does not match the transaction direction")
		}
	}
	return nil
}

// scrubSingleLeg presents a transfer leg as a plain inflow/outflow
// (ADR 0010 D1): no association or counterpart fields, and the wire
// type by sign. Fail-closed default for invisible counterparts and
// for malformed/incomplete transfers.
func scrubSingleLeg(tx *Transaction) {
	tx.TransferID = ""
	tx.CounterpartAccountID = ""
	tx.CounterpartAccountName = ""
	tx.CounterpartTransactionID = ""
	if tx.Type == TxnTransferLeg {
		switch {
		case tx.AmountMinor > 0:
			tx.Type = TxnIncome
		case tx.AmountMinor < 0:
			tx.Type = TxnExpense
		}
	}
}

// validTransferPair reports whether two legs form a well-formed
// transfer within the household (ADR 0010 D2).
func validTransferPair(householdID string, a, b Transaction) bool {
	if a.ID == b.ID || a.AccountID == b.AccountID {
		return false
	}
	if a.HouseholdID != householdID || b.HouseholdID != householdID {
		return false
	}
	if a.Type != TxnTransferLeg || b.Type != TxnTransferLeg {
		return false
	}
	if a.AmountMinor == 0 || a.AmountMinor != -b.AmountMinor {
		return false
	}
	if a.TransactionDate != b.TransactionDate || a.CurrencyCode != b.CurrencyCode {
		return false
	}
	return true
}

// projectTransaction fills transfer counterpart fields iff the
// principal can see both legs of a well-formed transfer; otherwise
// the leg is presented as a plain inflow/outflow with every
// association field absent (never nulled-with-a-hint).
func (s *Service) projectTransaction(ctx context.Context, ex executor, p *identity.Principal, tx *Transaction) error {
	if tx.TransferID == "" {
		return nil
	}
	legs, err := s.store.transferLegsInternal(ctx, ex, p.HouseholdID, tx.TransferID)
	if err != nil {
		return err
	}
	if len(legs) != 2 {
		scrubSingleLeg(tx)
		return nil
	}
	var self, other *Transaction
	for i := range legs {
		if legs[i].ID == tx.ID {
			self = &legs[i]
		} else {
			other = &legs[i]
		}
	}
	if self == nil || other == nil || !validTransferPair(p.HouseholdID, *self, *other) {
		scrubSingleLeg(tx)
		return nil
	}
	cp, err := s.store.accountByID(ctx, ex, p.HouseholdID, p.UserID, other.AccountID)
	if err != nil {
		if errors.Is(err, ErrNotFound) {
			scrubSingleLeg(tx)
			return nil
		}
		return err
	}
	tx.CounterpartAccountID = cp.ID
	tx.CounterpartAccountName = cp.Name
	tx.CounterpartTransactionID = other.ID
	return nil
}

func (s *Service) GetTransaction(ctx context.Context, p *identity.Principal, id string) (Transaction, error) {
	tx, err := s.store.transactionByID(ctx, s.db, p.HouseholdID, p.UserID, id)
	if err != nil {
		return Transaction{}, err
	}
	if err := s.projectTransaction(ctx, s.db, p, &tx); err != nil {
		return Transaction{}, err
	}
	return tx, nil
}

func (s *Service) ListTransactions(ctx context.Context, p *identity.Principal, f TxnFilter) ([]Transaction, string, error) {
	page, next, err := s.store.listTransactions(ctx, p.HouseholdID, p.UserID, f)
	if err != nil {
		return nil, "", err
	}
	for i := range page {
		if err := s.projectTransaction(ctx, s.db, p, &page[i]); err != nil {
			return nil, "", err
		}
	}
	return page, next, nil
}

type UpdateTransactionInput struct {
	AccountID        *string `json:"accountId"`
	Type             *string `json:"type"`
	AmountMinor      *int64  `json:"amountMinor"`
	TransactionDate  *string `json:"transactionDate"`
	Description      *string `json:"description"`
	PayeeID          *string `json:"payeeId"`
	CategoryID       *string `json:"categoryId"`
	ExpectedRevision int64   `json:"expectedRevision"`
	IdempotencyKey   string  `json:"-"`
}

func (s *Service) UpdateTransaction(ctx context.Context, p *identity.Principal, id string, in UpdateTransactionInput) (Transaction, bool, error) {
	if strings.TrimSpace(in.IdempotencyKey) == "" {
		return Transaction{}, false, ErrIdempotencyKeyReq
	}
	if in.ExpectedRevision < 1 {
		return Transaction{}, false, validationf("expectedRevision is required")
	}
	// Payload-intrinsic shape validation only: none of this depends on the
	// current row, so a faithful replay passes it identically. The
	// idempotency lookup below runs before any state/revision rejection,
	// so a retry after a lost response replays instead of conflicting
	// with the revision the original operation itself bumped (ADR 0011 D3).
	if in.Type != nil && (*in.Type == TxnTransferLeg || *in.Type == TxnOpening) {
		return Transaction{}, false, validationf("type cannot be changed to %s", *in.Type)
	}
	if in.TransactionDate != nil {
		if err := ValidateTransactionDate(*in.TransactionDate); err != nil {
			return Transaction{}, false, err
		}
	}
	var cleanedDesc *string
	if in.Description != nil {
		desc, err := cleanDescription(*in.Description)
		if err != nil {
			return Transaction{}, false, err
		}
		cleanedDesc = &desc
	}
	fp := fingerprintOf(struct {
		ID       string  `json:"id"`
		Account  *string `json:"accountId"`
		Type     *string `json:"type"`
		Amount   *int64  `json:"amountMinor"`
		Date     *string `json:"transactionDate"`
		Desc     *string `json:"description"`
		Payee    *string `json:"payeeId"`
		Category *string `json:"categoryId"`
		Expected int64   `json:"expectedRevision"`
	}{id, in.AccountID, in.Type, in.AmountMinor, in.TransactionDate, cleanedDesc, in.PayeeID, in.CategoryID, in.ExpectedRevision})

	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return Transaction{}, false, err
	}
	defer tx.Rollback() //nolint:errcheck
	if prevFP, prevID, found, err := s.store.idemLookup(ctx, tx, p.UserID, "transaction.update", in.IdempotencyKey); err != nil {
		return Transaction{}, false, err
	} else if found {
		if prevFP != fp {
			return Transaction{}, false, ErrIdempotencyReuse
		}
		stored, err := s.store.transactionByID(ctx, tx, p.HouseholdID, p.UserID, prevID)
		if err != nil {
			return Transaction{}, false, err
		}
		if err := s.projectTransaction(ctx, tx, p, &stored); err != nil {
			return Transaction{}, false, err
		}
		return stored, true, nil
	}
	cur, err := s.store.transactionByID(ctx, tx, p.HouseholdID, p.UserID, id)
	if err != nil {
		return Transaction{}, false, err
	}
	if cur.TransferID != "" || cur.Type == TxnOpening {
		return Transaction{}, false, ErrInvalidState
	}
	if cur.VoidedAt != nil {
		return Transaction{}, false, ErrInvalidState
	}
	if in.AccountID != nil && *in.AccountID != cur.AccountID {
		return Transaction{}, false, validationf("a transaction cannot be moved between accounts")
	}
	next := cur
	if in.Type != nil {
		next.Type = *in.Type
	}
	if in.AmountMinor != nil {
		next.AmountMinor = *in.AmountMinor
	}
	if err := SignConsistentType(next.Type, next.AmountMinor); err != nil {
		return Transaction{}, false, err
	}
	if in.TransactionDate != nil {
		next.TransactionDate = *in.TransactionDate
	}
	if cleanedDesc != nil {
		next.Description = *cleanedDesc
	}
	if in.PayeeID != nil {
		next.PayeeID = *in.PayeeID
	}
	if in.CategoryID != nil {
		next.CategoryID = *in.CategoryID
	}
	if next.Type == TxnAdjustment && strings.TrimSpace(next.Description) == "" {
		return Transaction{}, false, validationf("adjustment requires a description")
	}
	acct, err := s.store.accountByID(ctx, tx, p.HouseholdID, p.UserID, cur.AccountID)
	if err != nil {
		return Transaction{}, false, err
	}
	if err := s.validateTaxonomy(ctx, tx, p, acct, next.PayeeID, next.CategoryID, next.AmountMinor); err != nil {
		return Transaction{}, false, err
	}
	next.UpdatedBy = p.UserID
	next.UpdatedAt = s.now()
	n, err := s.store.updateTransaction(ctx, tx, p.HouseholdID, p.UserID, next, in.ExpectedRevision)
	if err != nil {
		return Transaction{}, false, err
	}
	if n == 0 {
		reloaded, rerr := s.store.transactionByID(ctx, tx, p.HouseholdID, p.UserID, id)
		if rerr != nil {
			return Transaction{}, false, ErrNotFound
		}
		return Transaction{}, false, &RevisionConflictError{CurrentRevision: reloaded.Revision}
	}
	// M12: a linked actual payment that stops being an expense
	// can no longer evidence a paid occurrence.
	if next.Type != TxnExpense || next.AmountMinor >= 0 {
		if err := s.unlinkOccurrencesForTransactionTx(ctx, tx, p, id, next.UpdatedAt); err != nil {
			return Transaction{}, false, err
		}
	}
	if err := s.store.idemInsert(ctx, tx, p.UserID, "transaction.update", in.IdempotencyKey, fp, id, next.UpdatedAt); err != nil {
		return Transaction{}, false, err
	}
	if err := s.auditTx(ctx, tx, p, EventTransactionUpdated, id, acct.Visibility); err != nil {
		return Transaction{}, false, err
	}
	if err := tx.Commit(); err != nil {
		return Transaction{}, false, err
	}
	next.Revision = cur.Revision + 1
	return next, false, nil
}

// VoidTransaction voids a transaction. Transfer legs void the whole
// transfer atomically and require write rights over both legs
// (ADR 0009 D5).
func (s *Service) VoidTransaction(ctx context.Context, p *identity.Principal, id string, expectedRevision int64, idempotencyKey string) (Transaction, bool, error) {
	if strings.TrimSpace(idempotencyKey) == "" {
		return Transaction{}, false, ErrIdempotencyKeyReq
	}
	if expectedRevision < 1 {
		return Transaction{}, false, validationf("expectedRevision is required")
	}
	fp := fingerprintOf(struct {
		ID       string `json:"id"`
		Expected int64  `json:"expectedRevision"`
	}{id, expectedRevision})
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return Transaction{}, false, err
	}
	defer tx.Rollback() //nolint:errcheck
	// Replay precedes the voided-state and revision checks: retrying a
	// void whose response was lost after commit must succeed, not fail
	// with invalid_state/record_conflict (ADR 0011 D3).
	if prevFP, prevID, found, err := s.store.idemLookup(ctx, tx, p.UserID, "transaction.void", idempotencyKey); err != nil {
		return Transaction{}, false, err
	} else if found {
		if prevFP != fp {
			return Transaction{}, false, ErrIdempotencyReuse
		}
		stored, err := s.store.transactionByID(ctx, tx, p.HouseholdID, p.UserID, prevID)
		if err != nil {
			return Transaction{}, false, err
		}
		if err := s.projectTransaction(ctx, tx, p, &stored); err != nil {
			return Transaction{}, false, err
		}
		return stored, true, nil
	}
	cur, err := s.store.transactionByID(ctx, tx, p.HouseholdID, p.UserID, id)
	if err != nil {
		return Transaction{}, false, err
	}
	if cur.VoidedAt != nil {
		return Transaction{}, false, ErrInvalidState
	}
	if cur.Type == TxnOpening {
		return Transaction{}, false, ErrInvalidState
	}
	now := s.now()
	if cur.TransferID != "" {
		legs, err := s.store.transferLegsInternal(ctx, tx, p.HouseholdID, cur.TransferID)
		if err != nil {
			return Transaction{}, false, err
		}
		var thisLeg, otherLeg *Transaction
		for i := range legs {
			if legs[i].ID == id {
				thisLeg = &legs[i]
			} else if otherLeg == nil {
				otherLeg = &legs[i]
			} else {
				otherLeg = nil // more than two legs: malformed
				break
			}
		}
		if thisLeg == nil || otherLeg == nil || len(legs) != 2 || !validTransferPair(p.HouseholdID, *thisLeg, *otherLeg) {
			return Transaction{}, false, ErrInvalidState
		}
		// Both-legs rights are required; a single-leg void attempt
		// fails with the generic invalid-state error (ADR 0010 D1) —
		// no transfer/private counterpart detail in the response.
		if _, err := s.store.accountByID(ctx, tx, p.HouseholdID, p.UserID, otherLeg.AccountID); err != nil {
			return Transaction{}, false, ErrInvalidState
		}
		if thisLeg.Revision != expectedRevision {
			return Transaction{}, false, &RevisionConflictError{CurrentRevision: thisLeg.Revision}
		}
		if err := s.store.voidTransfer(ctx, tx, p.HouseholdID, cur.TransferID, p.UserID, now); err != nil {
			return Transaction{}, false, err
		}
		// M11 correction path: voiding a transfer linked to a
		// statement (its settlement or a linked manual payment)
		// reopens affected statements (membership and totals are
		// untouched) so reconciliation can settle them again. A
		// paid statement is never rewritten any other way.
		affected, err := s.store.statementsForTransfer(ctx, tx, p.HouseholdID, cur.TransferID)
		if err != nil {
			return Transaction{}, false, err
		}
		if len(affected) > 0 {
			for _, ast := range affected {
				if ast.Status != StatementPaid {
					continue
				}
				if _, err := tx.ExecContext(ctx, `
					UPDATE finance_credit_statements
					SET status = 'awaiting_payment', settlement_transfer_id = NULL, settled_at = NULL,
						updated_by = ?, updated_at = ?, revision = revision + 1
					WHERE household_id = ? AND id = ?`, p.UserID, fmtT(now), p.HouseholdID, ast.ID); err != nil {
					return Transaction{}, false, err
				}
				if err := s.auditTx(ctx, tx, p, EventStatementReopened, ast.ID, cur.AccountVisibility); err != nil {
					return Transaction{}, false, err
				}
			}
			if err := s.store.deletePaymentsForTransfer(ctx, tx, p.HouseholdID, cur.TransferID); err != nil {
				return Transaction{}, false, err
			}
		}
		// M12: a commitment occurrence may be reconciled against
		// either leg; voiding the transfer un-reconciles it.
		for _, legID := range []string{thisLeg.ID, otherLeg.ID} {
			if err := s.unlinkOccurrencesForTransactionTx(ctx, tx, p, legID, now); err != nil {
				return Transaction{}, false, err
			}
		}
		if err := s.store.idemInsert(ctx, tx, p.UserID, "transaction.void", idempotencyKey, fp, id, now); err != nil {
			return Transaction{}, false, err
		}
		if err := s.auditTx(ctx, tx, p, EventTransferVoided, cur.TransferID, cur.AccountVisibility); err != nil {
			return Transaction{}, false, err
		}
		if err := tx.Commit(); err != nil {
			return Transaction{}, false, err
		}
		cur.VoidedAt = &now
		cur.VoidedBy = p.UserID
		cur.Revision++
		cur.TransferID = ""
		return cur, false, nil
	}
	cur.UpdatedBy = p.UserID
	n, err := s.store.voidTransactionRow(ctx, tx, p.HouseholdID, p.UserID, cur, expectedRevision, now)
	if err != nil {
		return Transaction{}, false, err
	}
	if n == 0 {
		reloaded, rerr := s.store.transactionByID(ctx, tx, p.HouseholdID, p.UserID, id)
		if rerr != nil {
			return Transaction{}, false, ErrNotFound
		}
		return Transaction{}, false, &RevisionConflictError{CurrentRevision: reloaded.Revision}
	}
	// M12: voiding the actual payment un-reconciles its occurrence
	// (a paid occurrence must always have a valid linked transaction).
	if err := s.unlinkOccurrencesForTransactionTx(ctx, tx, p, id, now); err != nil {
		return Transaction{}, false, err
	}
	if err := s.store.idemInsert(ctx, tx, p.UserID, "transaction.void", idempotencyKey, fp, id, now); err != nil {
		return Transaction{}, false, err
	}
	if err := s.auditTx(ctx, tx, p, EventTransactionVoided, id, cur.AccountVisibility); err != nil {
		return Transaction{}, false, err
	}
	if err := tx.Commit(); err != nil {
		return Transaction{}, false, err
	}
	cur.VoidedAt = &now
	cur.VoidedBy = p.UserID
	cur.Revision++
	return cur, false, nil
}

// --- transfers ---

type CreateTransferInput struct {
	ID              string `json:"id"`
	FromAccountID   string `json:"fromAccountId"`
	ToAccountID     string `json:"toAccountId"`
	AmountMinor     int64  `json:"amountMinor"`
	CurrencyCode    string `json:"currencyCode"`
	TransactionDate string `json:"transactionDate"`
	Description     string `json:"description"`
	IdempotencyKey  string `json:"-"`
}

func (s *Service) CreateTransfer(ctx context.Context, p *identity.Principal, in CreateTransferInput) (Transfer, bool, error) {
	if strings.TrimSpace(in.IdempotencyKey) == "" {
		return Transfer{}, false, ErrIdempotencyKeyReq
	}
	if strings.TrimSpace(in.FromAccountID) == "" || strings.TrimSpace(in.ToAccountID) == "" {
		return Transfer{}, false, validationf("fromAccountId and toAccountId are required")
	}
	if in.FromAccountID == in.ToAccountID {
		return Transfer{}, false, ErrInvalidTransfer
	}
	if err := ValidateTransferAmount(in.AmountMinor); err != nil {
		return Transfer{}, false, err
	}
	if err := ValidateTransactionDate(in.TransactionDate); err != nil {
		return Transfer{}, false, err
	}
	desc, err := cleanDescription(in.Description)
	if err != nil {
		return Transfer{}, false, err
	}
	transferID, err := cleanClientID(in.ID)
	if err != nil {
		return Transfer{}, false, err
	}
	fp := fingerprintOf(struct {
		ID       string `json:"id"`
		From     string `json:"fromAccountId"`
		To       string `json:"toAccountId"`
		Amount   int64  `json:"amountMinor"`
		Currency string `json:"currencyCode"`
		Date     string `json:"transactionDate"`
		Desc     string `json:"description"`
	}{strings.TrimSpace(in.ID), in.FromAccountID, in.ToAccountID, in.AmountMinor, in.CurrencyCode, in.TransactionDate, desc})

	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return Transfer{}, false, err
	}
	defer tx.Rollback() //nolint:errcheck
	if prevFP, prevID, found, err := s.store.idemLookup(ctx, tx, p.UserID, "transfer.create", in.IdempotencyKey); err != nil {
		return Transfer{}, false, err
	} else if found {
		if prevFP != fp {
			return Transfer{}, false, ErrIdempotencyReuse
		}
		tr, err := s.buildTransferProjection(ctx, tx, p, prevID)
		if err != nil {
			return Transfer{}, false, err
		}
		return tr, true, nil
	}
	fromAcct, err := s.store.accountByID(ctx, tx, p.HouseholdID, p.UserID, in.FromAccountID)
	if err != nil {
		return Transfer{}, false, ErrNotFound
	}
	toAcct, err := s.store.accountByID(ctx, tx, p.HouseholdID, p.UserID, in.ToAccountID)
	if err != nil {
		return Transfer{}, false, ErrNotFound
	}
	if fromAcct.ArchivedAt != nil || toAcct.ArchivedAt != nil {
		return Transfer{}, false, ErrArchivedAccount
	}
	if fromAcct.CurrencyCode != toAcct.CurrencyCode {
		return Transfer{}, false, ErrInvalidTransfer
	}
	currency := strings.ToUpper(strings.TrimSpace(in.CurrencyCode))
	if currency != "" && currency != fromAcct.CurrencyCode {
		if _, err := LookupCurrency(currency); err != nil {
			return Transfer{}, false, err
		}
		return Transfer{}, false, ErrInvalidTransfer
	}
	now := s.now()
	if _, err := tx.ExecContext(ctx, `
		INSERT INTO finance_transfers (id, household_id, created_by, created_at, updated_at, voided_at)
		VALUES (?, ?, ?, ?, ?, NULL)`, transferID, p.HouseholdID, p.UserID, fmtT(now), fmtT(now)); err != nil {
		if isUniqueViolation(err) {
			return Transfer{}, false, ErrIDConflict
		}
		return Transfer{}, false, err
	}
	fromLeg := Transaction{
		ID: newID(), HouseholdID: p.HouseholdID, AccountID: fromAcct.ID, TransferID: transferID,
		Type: TxnTransferLeg, AmountMinor: -in.AmountMinor, CurrencyCode: fromAcct.CurrencyCode,
		TransactionDate: in.TransactionDate, Description: desc,
		CreatedBy: p.UserID, UpdatedBy: p.UserID, CreatedAt: now, UpdatedAt: now, Revision: 1,
	}
	toLeg := fromLeg
	toLeg.ID = newID()
	toLeg.AccountID = toAcct.ID
	toLeg.AmountMinor = in.AmountMinor
	if err := s.store.insertTransaction(ctx, tx, fromLeg); err != nil {
		return Transfer{}, false, err
	}
	if err := s.store.insertTransaction(ctx, tx, toLeg); err != nil {
		return Transfer{}, false, err
	}
	if err := s.store.idemInsert(ctx, tx, p.UserID, "transfer.create", in.IdempotencyKey, fp, transferID, now); err != nil {
		return Transfer{}, false, err
	}
	if err := s.auditTx(ctx, tx, p, EventTransferCreated, transferID, fromAcct.Visibility); err != nil {
		return Transfer{}, false, err
	}
	if err := tx.Commit(); err != nil {
		return Transfer{}, false, err
	}
	fromLeg.AccountName, fromLeg.AccountVisibility = fromAcct.Name, fromAcct.Visibility
	toLeg.AccountName, toLeg.AccountVisibility = toAcct.Name, toAcct.Visibility
	return Transfer{
		ID: transferID, HouseholdID: p.HouseholdID, CreatedBy: p.UserID,
		CreatedAt: now, UpdatedAt: now,
		FromAccountID: fromAcct.ID, ToAccountID: toAcct.ID,
		AmountMinor: in.AmountMinor, CurrencyCode: fromAcct.CurrencyCode,
		TransactionDate: in.TransactionDate, Description: desc,
		FromTransaction: &fromLeg, ToTransaction: &toLeg,
	}, false, nil
}

// buildTransferProjection loads a transfer for a principal who must
// see both legs; single-leg viewers get ErrNotFound (existence hiding).
func (s *Service) buildTransferProjection(ctx context.Context, ex executor, p *identity.Principal, transferID string) (Transfer, error) {
	trRow, err := s.store.transferByID(ctx, ex, p.HouseholdID, transferID)
	if err != nil {
		if errors.Is(err, errNoRows) {
			return Transfer{}, ErrNotFound
		}
		return Transfer{}, err
	}
	legs, err := s.store.transferLegsInternal(ctx, ex, p.HouseholdID, transferID)
	if err != nil {
		return Transfer{}, err
	}
	if len(legs) != 2 || !validTransferPair(p.HouseholdID, legs[0], legs[1]) {
		return Transfer{}, ErrNotFound
	}
	var fromLeg, toLeg Transaction
	switch {
	case legs[0].AmountMinor < 0 && legs[1].AmountMinor > 0:
		fromLeg, toLeg = legs[0], legs[1]
	case legs[1].AmountMinor < 0 && legs[0].AmountMinor > 0:
		fromLeg, toLeg = legs[1], legs[0]
	default:
		return Transfer{}, ErrNotFound
	}
	for _, leg := range []Transaction{fromLeg, toLeg} {
		if _, err := s.store.accountByID(ctx, ex, p.HouseholdID, p.UserID, leg.AccountID); err != nil {
			return Transfer{}, ErrNotFound
		}
	}
	return Transfer{
		ID: trRow.ID, HouseholdID: trRow.HouseholdID, CreatedBy: trRow.CreatedBy,
		CreatedAt: trRow.CreatedAt, UpdatedAt: trRow.UpdatedAt, VoidedAt: trRow.VoidedAt,
		FromAccountID: fromLeg.AccountID, ToAccountID: toLeg.AccountID,
		AmountMinor: -fromLeg.AmountMinor, CurrencyCode: fromLeg.CurrencyCode,
		TransactionDate: fromLeg.TransactionDate, Description: fromLeg.Description,
		FromTransaction: &fromLeg, ToTransaction: &toLeg,
	}, nil
}

func (s *Service) GetTransfer(ctx context.Context, p *identity.Principal, id string) (Transfer, error) {
	return s.buildTransferProjection(ctx, s.db, p, id)
}

// --- categories / groups ---

// ListCategories returns the household's categories as-is. There is
// no seeding: a new household starts with none, and deleting the
// last one leaves the list empty (owner decision 2026-12-13).
func (s *Service) ListCategories(ctx context.Context, p *identity.Principal) ([]Category, error) {
	return s.store.listCategories(ctx, p.HouseholdID)
}

type CreateCategoryInput struct {
	Name      string `json:"name"`
	Kind      string `json:"kind"`
	GroupID   string `json:"groupId"`
	SortOrder int64  `json:"sortOrder"`
}

func (s *Service) CreateCategory(ctx context.Context, p *identity.Principal, in CreateCategoryInput) (Category, error) {
	name, err := cleanName(in.Name, "name", 120)
	if err != nil {
		return Category{}, err
	}
	if !validKind(in.Kind) {
		return Category{}, validationf("kind must be income, expense or both")
	}
	if in.GroupID != "" {
		if _, err := s.store.groupByID(ctx, s.db, p.HouseholdID, in.GroupID); err != nil {
			return Category{}, validationf("groupId is unknown")
		}
	}
	now := s.now()
	c := Category{
		ID: newID(), HouseholdID: p.HouseholdID, GroupID: in.GroupID, Name: name,
		Kind: in.Kind, SortOrder: in.SortOrder, CreatedBy: p.UserID, UpdatedBy: p.UserID,
		CreatedAt: now, UpdatedAt: now, Revision: 1,
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return Category{}, err
	}
	defer tx.Rollback() //nolint:errcheck
	if err := s.store.insertCategory(ctx, tx, c); err != nil {
		return Category{}, err
	}
	if err := s.auditTx(ctx, tx, p, EventCategoryCreated, c.ID, VisibilityShared); err != nil {
		return Category{}, err
	}
	if err := tx.Commit(); err != nil {
		return Category{}, err
	}
	return c, nil
}

type UpdateCategoryInput struct {
	Name             *string `json:"name"`
	Kind             *string `json:"kind"`
	GroupID          *string `json:"groupId"`
	SortOrder        *int64  `json:"sortOrder"`
	Archive          *bool   `json:"archive"`
	ExpectedRevision int64   `json:"expectedRevision"`
}

func (s *Service) UpdateCategory(ctx context.Context, p *identity.Principal, id string, in UpdateCategoryInput) (Category, error) {
	if in.ExpectedRevision < 1 {
		return Category{}, validationf("expectedRevision is required")
	}
	cur, err := s.store.categoryByID(ctx, s.db, p.HouseholdID, id)
	if err != nil {
		return Category{}, err
	}
	next := cur
	if in.Name != nil {
		name, err := cleanName(*in.Name, "name", 120)
		if err != nil {
			return Category{}, err
		}
		next.Name = name
	}
	if in.Kind != nil {
		if !validKind(*in.Kind) {
			return Category{}, validationf("kind must be income, expense or both")
		}
		next.Kind = *in.Kind
	}
	if in.GroupID != nil {
		if *in.GroupID != "" {
			if _, err := s.store.groupByID(ctx, s.db, p.HouseholdID, *in.GroupID); err != nil {
				return Category{}, validationf("groupId is unknown")
			}
		}
		next.GroupID = *in.GroupID
	}
	if in.SortOrder != nil {
		next.SortOrder = *in.SortOrder
	}
	now := s.now()
	// archive is tri-state: omitted leaves the archived state untouched,
	// true archives, false unarchives.
	if in.Archive != nil {
		if *in.Archive {
			if cur.ArchivedAt != nil {
				return Category{}, ErrInvalidState
			}
			next.ArchivedAt = &now
		} else {
			if cur.ArchivedAt == nil {
				return Category{}, ErrInvalidState
			}
			next.ArchivedAt = nil
		}
	}
	next.UpdatedBy = p.UserID
	next.UpdatedAt = now
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return Category{}, err
	}
	defer tx.Rollback() //nolint:errcheck
	n, err := s.store.updateCategory(ctx, tx, p.HouseholdID, next, in.ExpectedRevision)
	if err != nil {
		return Category{}, err
	}
	if n == 0 {
		reloaded, rerr := s.store.categoryByID(ctx, tx, p.HouseholdID, id)
		if rerr != nil {
			return Category{}, ErrNotFound
		}
		return Category{}, &RevisionConflictError{CurrentRevision: reloaded.Revision}
	}
	if err := s.auditTx(ctx, tx, p, EventCategoryUpdated, id, VisibilityShared); err != nil {
		return Category{}, err
	}
	if err := tx.Commit(); err != nil {
		return Category{}, err
	}
	next.Revision = cur.Revision + 1
	return next, nil
}

// DeleteCategory hard-deletes an archived category that no transaction
// references (archive preferred over delete when referenced —
// API_CONTRACT §3.4). Revision-checked; returns the deleted row.
func (s *Service) DeleteCategory(ctx context.Context, p *identity.Principal, id string, expectedRevision int64) (Category, error) {
	if expectedRevision < 1 {
		return Category{}, validationf("expectedRevision is required")
	}
	cur, err := s.store.categoryByID(ctx, s.db, p.HouseholdID, id)
	if err != nil {
		return Category{}, err
	}
	if cur.ArchivedAt == nil {
		return Category{}, ErrInvalidState
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return Category{}, err
	}
	defer tx.Rollback() //nolint:errcheck
	refs, err := s.store.countTransactionsForCategory(ctx, tx, p.HouseholdID, id)
	if err != nil {
		return Category{}, err
	}
	if refs > 0 {
		return Category{}, ErrCategoryInUse
	}
	n, err := s.store.deleteCategory(ctx, tx, p.HouseholdID, id, expectedRevision)
	if err != nil {
		return Category{}, err
	}
	if n == 0 {
		// Reload via tx, never s.db: the transaction holds the single
		// SQLite connection (MaxOpenConns(1)).
		reloaded, rerr := s.store.categoryByID(ctx, tx, p.HouseholdID, id)
		if rerr != nil {
			return Category{}, ErrNotFound
		}
		return Category{}, &RevisionConflictError{CurrentRevision: reloaded.Revision}
	}
	if err := s.auditTx(ctx, tx, p, EventCategoryDeleted, id, VisibilityShared); err != nil {
		return Category{}, err
	}
	if err := tx.Commit(); err != nil {
		return Category{}, err
	}
	return cur, nil
}

func (s *Service) ListCategoryGroups(ctx context.Context, p *identity.Principal) ([]CategoryGroup, error) {
	return s.store.listGroups(ctx, p.HouseholdID)
}

type CreateGroupInput struct {
	Name      string `json:"name"`
	SortOrder int64  `json:"sortOrder"`
}

func (s *Service) CreateCategoryGroup(ctx context.Context, p *identity.Principal, in CreateGroupInput) (CategoryGroup, error) {
	name, err := cleanName(in.Name, "name", 120)
	if err != nil {
		return CategoryGroup{}, err
	}
	now := s.now()
	g := CategoryGroup{
		ID: newID(), HouseholdID: p.HouseholdID, Name: name, SortOrder: in.SortOrder,
		CreatedBy: p.UserID, UpdatedBy: p.UserID, CreatedAt: now, UpdatedAt: now, Revision: 1,
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return CategoryGroup{}, err
	}
	defer tx.Rollback() //nolint:errcheck
	if err := s.store.insertGroup(ctx, tx, g); err != nil {
		return CategoryGroup{}, err
	}
	if err := s.auditTx(ctx, tx, p, EventGroupCreated, g.ID, VisibilityShared); err != nil {
		return CategoryGroup{}, err
	}
	if err := tx.Commit(); err != nil {
		return CategoryGroup{}, err
	}
	return g, nil
}

type UpdateGroupInput struct {
	Name             *string `json:"name"`
	SortOrder        *int64  `json:"sortOrder"`
	Archive          bool    `json:"archive"`
	ExpectedRevision int64   `json:"expectedRevision"`
}

func (s *Service) UpdateCategoryGroup(ctx context.Context, p *identity.Principal, id string, in UpdateGroupInput) (CategoryGroup, error) {
	if in.ExpectedRevision < 1 {
		return CategoryGroup{}, validationf("expectedRevision is required")
	}
	cur, err := s.store.groupByID(ctx, s.db, p.HouseholdID, id)
	if err != nil {
		return CategoryGroup{}, err
	}
	next := cur
	if in.Name != nil {
		name, err := cleanName(*in.Name, "name", 120)
		if err != nil {
			return CategoryGroup{}, err
		}
		next.Name = name
	}
	if in.SortOrder != nil {
		next.SortOrder = *in.SortOrder
	}
	now := s.now()
	if in.Archive {
		if cur.ArchivedAt != nil {
			return CategoryGroup{}, ErrInvalidState
		}
		next.ArchivedAt = &now
	}
	next.UpdatedBy = p.UserID
	next.UpdatedAt = now
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return CategoryGroup{}, err
	}
	defer tx.Rollback() //nolint:errcheck
	n, err := s.store.updateGroup(ctx, tx, p.HouseholdID, next, in.ExpectedRevision)
	if err != nil {
		return CategoryGroup{}, err
	}
	if n == 0 {
		reloaded, rerr := s.store.groupByID(ctx, tx, p.HouseholdID, id)
		if rerr != nil {
			return CategoryGroup{}, ErrNotFound
		}
		return CategoryGroup{}, &RevisionConflictError{CurrentRevision: reloaded.Revision}
	}
	if err := s.auditTx(ctx, tx, p, EventGroupUpdated, id, VisibilityShared); err != nil {
		return CategoryGroup{}, err
	}
	if err := tx.Commit(); err != nil {
		return CategoryGroup{}, err
	}
	next.Revision = cur.Revision + 1
	return next, nil
}

// --- payees ---

func (s *Service) ListPayees(ctx context.Context, p *identity.Principal) ([]Payee, error) {
	return s.store.listPayees(ctx, p.HouseholdID, p.UserID)
}

type CreatePayeeInput struct {
	Name  string `json:"name"`
	Scope string `json:"scope"`
}

func (s *Service) CreatePayee(ctx context.Context, p *identity.Principal, in CreatePayeeInput) (Payee, error) {
	name, err := cleanName(in.Name, "name", 120)
	if err != nil {
		return Payee{}, err
	}
	scope := in.Scope
	if scope == "" {
		scope = VisibilityShared
	}
	if scope != VisibilityShared && scope != VisibilityPrivate {
		return Payee{}, validationf("scope must be shared or private")
	}
	now := s.now()
	payee := Payee{
		ID: newID(), HouseholdID: p.HouseholdID, Name: name, Scope: scope,
		CreatedBy: p.UserID, UpdatedBy: p.UserID, CreatedAt: now, UpdatedAt: now, Revision: 1,
	}
	if scope == VisibilityPrivate {
		payee.OwnerUserID = p.UserID
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return Payee{}, err
	}
	defer tx.Rollback() //nolint:errcheck
	if err := s.store.insertPayee(ctx, tx, payee); err != nil {
		return Payee{}, err
	}
	if err := s.auditTx(ctx, tx, p, EventPayeeCreated, payee.ID, scope); err != nil {
		return Payee{}, err
	}
	if err := tx.Commit(); err != nil {
		return Payee{}, err
	}
	return payee, nil
}

type UpdatePayeeInput struct {
	Name             *string `json:"name"`
	Archive          bool    `json:"archive"`
	ExpectedRevision int64   `json:"expectedRevision"`
}

func (s *Service) UpdatePayee(ctx context.Context, p *identity.Principal, id string, in UpdatePayeeInput) (Payee, error) {
	if in.ExpectedRevision < 1 {
		return Payee{}, validationf("expectedRevision is required")
	}
	cur, err := s.store.payeeByID(ctx, s.db, p.HouseholdID, p.UserID, id)
	if err != nil {
		return Payee{}, err
	}
	next := cur
	if in.Name != nil {
		name, err := cleanName(*in.Name, "name", 120)
		if err != nil {
			return Payee{}, err
		}
		next.Name = name
	}
	now := s.now()
	if in.Archive {
		if cur.ArchivedAt != nil {
			return Payee{}, ErrInvalidState
		}
		next.ArchivedAt = &now
	}
	next.UpdatedBy = p.UserID
	next.UpdatedAt = now
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return Payee{}, err
	}
	defer tx.Rollback() //nolint:errcheck
	n, err := s.store.updatePayee(ctx, tx, p.HouseholdID, p.UserID, next, in.ExpectedRevision)
	if err != nil {
		return Payee{}, err
	}
	if n == 0 {
		reloaded, rerr := s.store.payeeByID(ctx, tx, p.HouseholdID, p.UserID, id)
		if rerr != nil {
			return Payee{}, ErrNotFound
		}
		return Payee{}, &RevisionConflictError{CurrentRevision: reloaded.Revision}
	}
	if err := s.auditTx(ctx, tx, p, EventPayeeUpdated, id, cur.Scope); err != nil {
		return Payee{}, err
	}
	if err := tx.Commit(); err != nil {
		return Payee{}, err
	}
	next.Revision = cur.Revision + 1
	return next, nil
}

// --- summary ---

func (s *Service) Summary(ctx context.Context, p *identity.Principal, from, to string) (Summary, error) {
	if from != "" {
		if err := ValidateTransactionDate(from); err != nil {
			return Summary{}, err
		}
	}
	if to != "" {
		if err := ValidateTransactionDate(to); err != nil {
			return Summary{}, err
		}
	}
	if from != "" && to != "" && from > to {
		return Summary{}, validationf("from must not be after to")
	}
	total, shared, privateBal, err := s.store.balanceTotals(ctx, p.HouseholdID, p.UserID)
	if err != nil {
		return Summary{}, err
	}
	income, expense, err := s.store.flowTotals(ctx, p.HouseholdID, p.UserID, from, to)
	if err != nil {
		return Summary{}, err
	}
	byCat, err := s.store.byCategory(ctx, p.HouseholdID, p.UserID, from, to)
	if err != nil {
		return Summary{}, err
	}
	recent, _, err := s.store.listTransactions(ctx, p.HouseholdID, p.UserID, TxnFilter{Limit: 5})
	if err != nil {
		return Summary{}, err
	}
	for i := range recent {
		if err := s.projectTransaction(ctx, s.db, p, &recent[i]); err != nil {
			return Summary{}, err
		}
	}
	if byCat == nil {
		byCat = []CategoryTotal{}
	}
	net, err := CheckedAdd(income, -expense)
	if err != nil {
		return Summary{}, err
	}
	return Summary{
		CurrencyCode:      HouseholdCurrency,
		TotalBalanceMinor: total, SharedBalanceMinor: shared, PrivateBalanceMinor: privateBal,
		IncomeMinor: income, ExpenseMinor: expense, NetMinor: net,
		ByCategory: byCat, RecentTransactions: ptrSlice(recent),
	}, nil
}

func ptrSlice(in []Transaction) []*Transaction {
	out := make([]*Transaction, len(in))
	for i := range in {
		t := in[i]
		out[i] = &t
	}
	return out
}
