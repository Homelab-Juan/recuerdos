package finance

import (
	"errors"
	"fmt"
	"strings"
	"time"
)

// Stable domain errors, mapped to HTTP codes by the HTTP layer.
var (
	ErrNotFound            = errors.New("not found")
	ErrValidation          = errors.New("validation failed")
	ErrInvalidAmount       = errors.New("invalid monetary amount")
	ErrUnsupportedCurrency = errors.New("unsupported currency")
	ErrInvalidTransfer     = errors.New("invalid transfer")
	ErrArchivedAccount     = errors.New("account is archived")
	ErrInvalidState        = errors.New("invalid state for this operation")
	ErrCategoryInUse       = errors.New("category is used by transactions and cannot be deleted")
	ErrIdempotencyReuse    = errors.New("idempotency key reused with a different payload")
	ErrIDConflict          = errors.New("identifier already exists")
	ErrIdempotencyKeyReq   = errors.New("Idempotency-Key header is required")
	ErrManualPaymentReview = errors.New("manual payment needs explicit linking")
	ErrStatementInconsistent = errors.New("statement transactions changed since assignment")
)

// RevisionConflictError carries the current revision for the
// record_conflict details payload (never record content).
type RevisionConflictError struct{ CurrentRevision int64 }

func (e *RevisionConflictError) Error() string {
	return fmt.Sprintf("record changed since it was read (current revision %d)", e.CurrentRevision)
}
func (e *RevisionConflictError) Is(target error) bool { return target == ErrRevisionConflict }

var ErrRevisionConflict = errors.New("record conflict")

func validationf(format string, args ...any) error {
	return fmt.Errorf("%w: %s", ErrValidation, fmt.Sprintf(format, args...))
}

// Visibility values (server-derived; never trusted from callers).
const (
	VisibilityShared  = "shared"
	VisibilityPrivate = "private"
)

// Account types: asset accounts (ADR 0009 D4) plus credit (M11,
// ADR 0017): a liability account on the same signed ledger —
// purchases are expenses (negative), refunds are income (positive),
// statement repayment is a transfer leg (positive).
const (
	AccountChecking = "checking"
	AccountSavings  = "savings"
	AccountCash     = "cash"
	AccountCredit   = "credit"
)

// Transaction types.
const (
	TxnIncome      = "income"
	TxnExpense     = "expense"
	TxnTransferLeg = "transfer_leg"
	TxnOpening     = "opening"
	TxnAdjustment  = "adjustment"
)

// Category kinds.
const (
	KindIncome  = "income"
	KindExpense = "expense"
	KindBoth    = "both"
)

// Audit event types recorded for finance mutations (no payload content).
const (
	EventAccountCreated     = "finance_account_created"
	EventAccountUpdated     = "finance_account_updated"
	EventAccountArchived    = "finance_account_archived"
	EventTransactionCreated = "finance_transaction_created"
	EventTransactionUpdated = "finance_transaction_updated"
	EventTransactionVoided  = "finance_transaction_voided"
	EventTransferCreated    = "finance_transfer_created"
	EventTransferVoided     = "finance_transfer_voided"
	EventCategoryCreated    = "finance_category_created"
	EventCategoryUpdated    = "finance_category_updated"
	EventCategoryDeleted    = "finance_category_deleted"
	EventGroupCreated       = "finance_category_group_created"
	EventGroupUpdated       = "finance_category_group_updated"
	EventPayeeCreated       = "finance_payee_created"
	EventPayeeUpdated       = "finance_payee_updated"
	EventStatementGenerated = "finance_credit_statement_generated"
	EventStatementCutoff    = "finance_credit_statement_cutoff_changed"
	EventStatementPaid      = "finance_credit_statement_paid"
	EventStatementAttention = "finance_credit_statement_attention"
	EventStatementLinked    = "finance_credit_statement_transfer_linked"
	EventStatementReopened  = "finance_credit_statement_reopened"
	EventCommitmentCreated  = "finance_commitment_created"
	EventCommitmentUpdated  = "finance_commitment_updated"
	EventOccurrenceUpdated  = "finance_commitment_occurrence_updated"
	EventOccurrenceLinked   = "finance_commitment_occurrence_linked"
	EventOccurrenceUnlinked = "finance_commitment_occurrence_unlinked"
	EventOccurrenceResolved = "finance_commitment_occurrence_resolved"
)

// Account is a stored finance account row.
type Account struct {
	ID                  string
	HouseholdID         string
	Name                string
	Type                string
	CurrencyCode        string
	Visibility          string
	OwnerUserID         string // "" when shared
	OpeningBalanceMinor int64
	BalanceMinor        int64 // derived: sum of non-voided amounts
	ArchivedAt          *time.Time
	CreatedBy           string
	UpdatedBy           string
	CreatedAt           time.Time
	UpdatedAt           time.Time
	Revision            int64
	// Credit configuration (M11; nil/zero unless Type == credit).
	// PaymentAccountID is internal: public DTOs expose it only when
	// the requesting principal can see that account (see
	// PaymentAccountVisible, set by the service's public reads).
	CreditLimitMinor     *int64
	PaymentAccountID     string
	ClosingDay           *int
	PaymentDelayDays     *int
	AutoSettle           bool
	PaymentAccountVisible bool
}

// IsCredit reports whether this is a credit (liability) account.
func (a Account) IsCredit() bool { return a.Type == AccountCredit }

// OutstandingMinor is the current net liability: purchases are
// negative ledger amounts, so liability is the negated balance,
// floored at zero (a positive balance is a credit balance, never
// negative debt).
func (a Account) OutstandingMinor() int64 {
	if a.BalanceMinor >= 0 {
		return 0
	}
	return -a.BalanceMinor
}

// AvailableCreditMinor is the remaining usable limit.
func (a Account) AvailableCreditMinor() (int64, bool) {
	if !a.IsCredit() || a.CreditLimitMinor == nil {
		return 0, false
	}
	avail := *a.CreditLimitMinor - a.OutstandingMinor()
	if avail < 0 {
		return 0, true
	}
	return avail, true
}

// UsedCreditMinor is the portion of the limit currently consumed
// (capped at the limit; the excess is OverLimitMinor).
func (a Account) UsedCreditMinor() (int64, bool) {
	if !a.IsCredit() || a.CreditLimitMinor == nil {
		return 0, false
	}
	if a.OutstandingMinor() > *a.CreditLimitMinor {
		return *a.CreditLimitMinor, true
	}
	return a.OutstandingMinor(), true
}

// OverLimitMinor is the amount outstanding carries above the limit.
func (a Account) OverLimitMinor() (int64, bool) {
	if !a.IsCredit() || a.CreditLimitMinor == nil {
		return 0, false
	}
	if a.OutstandingMinor() > *a.CreditLimitMinor {
		return a.OutstandingMinor() - *a.CreditLimitMinor, true
	}
	return 0, true
}

// CategoryGroup is household-shared vocabulary (ADR 0009 D6).
type CategoryGroup struct {
	ID          string
	HouseholdID string
	Name        string
	SortOrder   int64
	ArchivedAt  *time.Time
	CreatedBy   string
	UpdatedBy   string
	CreatedAt   time.Time
	UpdatedAt   time.Time
	Revision    int64
}

// Category is household-shared vocabulary with an income/expense kind.
type Category struct {
	ID          string
	HouseholdID string
	GroupID     string // "" when ungrouped
	Name        string
	Kind        string
	SortOrder   int64
	ArchivedAt  *time.Time
	CreatedBy   string
	UpdatedBy   string
	CreatedAt   time.Time
	UpdatedAt   time.Time
	Revision    int64
}

// Payee is scoped vocabulary: shared, or private to its owner.
type Payee struct {
	ID          string
	HouseholdID string
	Name        string
	Scope       string // shared | private
	OwnerUserID string // "" when shared
	ArchivedAt  *time.Time
	CreatedBy   string
	UpdatedBy   string
	CreatedAt   time.Time
	UpdatedAt   time.Time
	Revision    int64
}

// Transaction is a stored account movement. Visibility is derived from
// its account, never stored on the row.
type Transaction struct {
	ID              string
	HouseholdID     string
	AccountID       string
	TransferID      string // "" unless a transfer leg; internal for single-leg viewers
	Type            string
	AmountMinor     int64 // signed: + in, - out
	CurrencyCode    string
	TransactionDate string // YYYY-MM-DD
	Description     string
	PayeeID         string
	CategoryID      string
	CreatedBy       string
	UpdatedBy       string
	CreatedAt       time.Time
	UpdatedAt       time.Time
	Revision        int64
	VoidedAt        *time.Time
	VoidedBy        string
	// Projection-only fields, set for viewers authorized to see both
	// legs of a transfer (empty otherwise — absent, not nulled).
	AccountName              string
	AccountVisibility        string
	CounterpartAccountID     string
	CounterpartAccountName   string
	CounterpartTransactionID string
	PayeeName                string
	CategoryName             string
}

// Transfer is the internal association plus its projection for a
// both-legs viewer.
type Transfer struct {
	ID              string
	HouseholdID     string
	CreatedBy       string
	CreatedAt       time.Time
	UpdatedAt       time.Time
	VoidedAt        *time.Time
	FromAccountID   string
	ToAccountID     string
	AmountMinor     int64 // positive magnitude
	CurrencyCode    string
	TransactionDate string
	Description     string
	FromTransaction *Transaction
	ToTransaction   *Transaction
}

// CategoryTotal is one spending/income aggregate row, computed over
// the requester's visible set only.
type CategoryTotal struct {
	CategoryID   string
	CategoryName string
	Kind         string
	IncomeMinor  int64
	ExpenseMinor int64 // positive magnitude
}

// Summary is the scoped finance summary (ADR 0009, prompt §10).
// Balances are current (all-time); income/expense flows honor the
// requested period. Transfers and openings never count as flows.
type Summary struct {
	CurrencyCode        string
	TotalBalanceMinor   int64
	SharedBalanceMinor  int64
	PrivateBalanceMinor int64 // caller's own private accounts only
	IncomeMinor         int64
	ExpenseMinor        int64 // positive magnitude
	NetMinor            int64
	ByCategory          []CategoryTotal
	RecentTransactions  []*Transaction
}

// ValidateTransactionDate enforces strict YYYY-MM-DD (no timezone
// reinterpretation, DOMAIN_MODEL §1.3).
func ValidateTransactionDate(s string) error {
	t, err := time.Parse("2006-01-02", s)
	if err != nil || t.Format("2006-01-02") != s {
		return validationf("transactionDate must be YYYY-MM-DD")
	}
	return nil
}

// SignConsistentType checks type/amount coherence (ADR 0009 D2).
// opening/transfer_leg are checked by their own creation paths.
func SignConsistentType(typ string, amount int64) error {
	if err := ValidateAmount(amount); err != nil {
		return err
	}
	switch typ {
	case TxnIncome:
		if amount <= 0 {
			return validationf("income amount must be positive (money in)")
		}
	case TxnExpense:
		if amount >= 0 {
			return validationf("expense amount must be negative (money out)")
		}
	case TxnAdjustment:
		// free sign; zero already rejected above
	default:
		return validationf("unsupported transaction type")
	}
	return nil
}

// CategoryKindAllows reports whether a category kind may classify a
// signed amount (+ income side, - expense side).
func CategoryKindAllows(kind string, amount int64) bool {
	switch kind {
	case KindBoth:
		return true
	case KindIncome:
		return amount > 0
	case KindExpense:
		return amount < 0
	}
	return false
}

func cleanName(name, field string, max int) (string, error) {
	name = strings.TrimSpace(name)
	if name == "" {
		return "", validationf("%s is required", field)
	}
	if len([]rune(name)) > max {
		return "", validationf("%s is too long", field)
	}
	return name, nil
}

func cleanDescription(desc string) (string, error) {
	desc = strings.TrimSpace(desc)
	if len([]rune(desc)) > 500 {
		return "", validationf("description is too long")
	}
	return desc, nil
}

func validAccountType(t string) bool {
	switch t {
	case AccountChecking, AccountSavings, AccountCash, AccountCredit:
		return true
	}
	return false
}

// Statement statuses (stored). Display status derives payment-due /
// overdue from the scheduled date (see CreditStatement.DisplayStatus).
const (
	StatementAwaiting = "awaiting_payment"
	StatementPaid     = "paid"
	StatementAttention = "attention"
)

// CreditStatement is one monthly billing cycle of a credit account.
// Totals are derived from the membership snapshots at generation /
// cutoff change and then frozen: this row is the statement, never a
// live view over today's transactions.
type CreditStatement struct {
	ID                    string
	HouseholdID           string
	CreditAccountID       string
	PeriodKey             string // nominal close date YYYY-MM-DD
	NominalCloseDate      string
	EffectiveCloseDate    string
	ScheduledPaymentDate  string
	PaymentAccountID      string // captured at generation (internal; DTO-gated)
	AutoSettle            bool   // captured at generation (M11 review: migration 00009)
	OpeningBalanceMinor   int64  // signed ledger balance carried into the cycle
	ChargesMinor          int64  // positive magnitude of negative member amounts
	CreditsMinor          int64  // positive member amounts (refunds/credits)
	AmountDueMinor        int64  // max(0, charges - credits)
	Status                string
	SettlementTransferID  string // "" until paid by transfer
	SettledAt             *time.Time
	CutoffTransactionID   string // last included transaction, "" = none
	CreatedBy             string
	UpdatedBy             string
	CreatedAt             time.Time
	UpdatedAt             time.Time
	Revision              int64
	// Projection-only, gated like transfers: set only when the
	// requesting principal can see the captured payment account.
	PaymentAccountName    string
	PaymentAccountVisible bool
	// DisplayStatus is derived per request: awaiting_payment,
	// payment_due, payment_overdue, paid, attention.
	DisplayStatus string
	HasInconsistency bool
}

// StatementItem is an explicit membership snapshot. Amount/date are
// frozen at assignment so statements never move retroactively.
type StatementItem struct {
	TransactionID   string
	AmountMinor     int64
	TransactionDate string
	TxnCreatedAt    time.Time
	Description     string
	// Live-state projection (detail reads): the member transaction
	// was voided or its amount/date no longer matches the snapshot.
	LiveVoided     bool
	LiveMismatch   bool
	LiveAmountMinor int64
}

// StatementPayment is money linked to a statement: the automatic
// settlement transfer and/or manually recorded transfers (exact or
// partial) the owner linked. Sum(amount) is what has been paid
// toward the statement; amount_due - that sum is the remainder an
// automatic settlement may still pay. Unlinked inbound transfers
// freeze automatic settlement instead of being paid on top of.
type StatementPayment struct {
	TransferID string
	AmountMinor int64 // snapshot magnitude
	CreatedAt   time.Time
}

// ManualCandidate is an unlinked inbound transfer from the captured
// payment account to the credit account (detail projection).
type ManualCandidate struct {
	TransferID      string
	AmountMinor     int64
	TransactionDate string
	Description     string
	CreatedAt       time.Time
}

// Coverage is the payment-account funding picture for one statement
// from the requesting principal's visible set only: the captured
// payment account's current balance, earlier-or-simultaneous other
// scheduled obligations on the same account, and the projected
// remainder / shortfall after this statement is paid in full.
type StatementCoverage struct {
	PaymentAccountVisible       bool
	PaymentAccountID            string
	PaymentAccountName          string
	PaymentAccountBalanceMinor  int64
	AmountDueMinor              int64
	EarlierObligationsMinor     int64
	ProjectedRemainingMinor     int64 // balance - earlier - due (may be negative)
	ShortfallMinor              int64 // max(0, -projected remaining)
}

// --- Financial commitments (M12, ADR 0018) ---

// Commitment kinds: an ongoing recurring payment or a finite
// installment plan. Both share one occurrence model; no loan
// principal is tracked anywhere (ADR 0018).
const (
	CommitmentRecurring   = "recurring"
	CommitmentInstallment = "installment"
)

// Amount modes (recurring): fixed every occurrence uses the
// configured default; variable each occurrence carries its own
// expected amount (possibly unknown until estimated).
const (
	AmountFixed    = "fixed"
	AmountVariable = "variable"
)

// Recurrence frequencies. Month-based frequencies preserve the
// anchor day-of-month of FirstDueDate (clamped per month).
const (
	FreqWeekly     = "weekly"
	FreqBiweekly   = "biweekly"
	FreqMonthly    = "monthly"
	FreqBimonthly  = "bimonthly"
	FreqQuarterly  = "quarterly"
	FreqSemiannual = "semiannual"
	FreqAnnually   = "annually"
)

// Weekend policies, configured per commitment. "keep" preserves the
// nominal calendar date; "next_working_day" moves Sat/Sun to Monday
// (the same deterministic rule as M11 statement closes). No holiday
// calendar in v1.
const (
	WeekendKeep            = "keep"
	WeekendNextWorkingDay  = "next_working_day"
)

// Commitment statuses (stored). Installment completion is derived
// from its occurrences being all resolved and then stored.
const (
	CommitmentActive    = "active"
	CommitmentInactive  = "inactive"
	CommitmentCompleted = "completed"
	CommitmentCancelled = "cancelled"
)

// Occurrence stored statuses. Display status additionally derives
// due/overdue/needs_attention from the effective date, unknown
// amounts and missing funding accounts (see occurrenceDisplayStatus).
const (
	OccurrenceUpcoming  = "upcoming"
	OccurrencePaid      = "paid"
	OccurrenceSkipped   = "skipped"
	OccurrenceCancelled = "cancelled"
)

// Commitment is a recurring payment or installment-plan definition.
// DefaultPaymentAccountID is internal: DTOs expose it only when the
// requesting principal can see that account (M11 gating pattern).
type Commitment struct {
	ID                       string
	HouseholdID              string
	Kind                     string // recurring | installment
	Name                     string
	Description              string
	CategoryID               string // "" when none
	CurrencyCode             string
	Visibility               string
	OwnerUserID              string // "" when shared
	DefaultPaymentAccountID  string // "" when unassigned (internal; DTO-gated)
	AmountMode               string // fixed | variable
	DefaultAmountMinor       *int64 // nil = unknown (variable mode / installment without estimate)
	Frequency                string
	FirstDueDate             string // nominal anchor, YYYY-MM-DD
	EndDate                  *string
	TotalInstallments        *int
	WeekendPolicy            string // keep | next_working_day
	Status                   string // active | inactive | completed | cancelled
	CreatedBy                string
	UpdatedBy                string
	CreatedAt                time.Time
	UpdatedAt                time.Time
	Revision                 int64
	// Projection-only (gated like the internal account id).
	DefaultPaymentAccountName    string
	DefaultPaymentAccountVisible bool
	CategoryName                 string
}

// Occurrence is one scheduled payment of a commitment. Nominal,
// policy-adjusted, overridden and effective dates are kept distinct;
// the forecast always uses EffectiveDueDate. ExpectedAmountMinor is
// the generation snapshot; ExpectedAmountOverride (when set) wins —
// the effective expected amount is ExpectedAmount() and may be nil
// (unknown, never zero).
type Occurrence struct {
	ID                      string
	HouseholdID             string
	CommitmentID            string
	SequenceNo              int
	NominalDueDate          string
	PolicyAdjustedDate      string
	DateOverride            *string
	EffectiveDueDate        string
	WeekendPolicy           string
	ExpectedAmountMinor     *int64
	ExpectedAmountOverride  *int64
	CurrencyCode            string
	DefaultPaymentAccountID string // snapshot at generation (internal)
	PaymentAccountOverrideID string // "" when none (internal)
	Status                  string // upcoming | paid | skipped | cancelled
	ScheduleCancelled       bool   // cancelled by schedule reconciliation (revivable); explicit owner cancels are permanent
	LinkedTransactionID     string // "" until reconciled
	ReconciledAt            *time.Time
	CreatedBy               string
	UpdatedBy               string
	CreatedAt               time.Time
	UpdatedAt               time.Time
	Revision                int64
	// Projection-only fields, set by the service per viewer:
	CommitmentKind             string
	CommitmentName             string
	CategoryID                 string
	CategoryName               string
	PaymentAccountID           string // effective, only when visible
	PaymentAccountName         string
	PaymentAccountVisible      bool
	PaymentAccountAssigned     bool // effective account resolves for this viewer
	DisplayStatus              string // upcoming|due|overdue|paid|skipped|cancelled|needs_attention
	NeedsAttention             bool
	AttentionReasons           []string // unknown_amount | unassigned_account | invisible_account
	ActualAmountMinor          *int64 // magnitude derived from the linked transaction
	ActualTransactionDate      string
	ActualDescription          string
	PotentialMatch             bool
}

// ExpectedAmount returns the effective expected amount: the
// per-occurrence override when set, else the generation snapshot.
// Nil means unknown — never zero.
func (o Occurrence) ExpectedAmount() *int64 {
	if o.ExpectedAmountOverride != nil {
		return o.ExpectedAmountOverride
	}
	return o.ExpectedAmountMinor
}

// EffectivePaymentAccountID returns the funding account: the
// per-occurrence override when set, else the generation snapshot.
func (o Occurrence) EffectivePaymentAccountID() string {
	if strings.TrimSpace(o.PaymentAccountOverrideID) != "" {
		return o.PaymentAccountOverrideID
	}
	return o.DefaultPaymentAccountID
}

// TxnSuggestion is one ranked actual-transaction candidate for an
// occurrence. Suggestions only ever propose; linking is always an
// explicit confirmed action.
type TxnSuggestion struct {
	Transaction   Transaction
	Score         int
	Reasons       []string
	AmountMinor   int64 // positive magnitude (spending)
}

// ForecastItem kinds.
const (
	ForecastRecurring       = "recurring"
	ForecastInstallment     = "installment"
	ForecastCreditStatement = "credit_statement"
)

// ForecastCoverage values per item.
const (
	CoverageCovered     = "covered"
	CoveragePartial     = "partial"
	CoverageUncovered   = "uncovered"
	CoverageUnknown     = "unknown"    // amount unknown; balance not consumed
	CoverageUnassigned  = "unassigned" // no visible funding account
)

// ForecastItem is one projected obligation in the unified cash-flow
// forecast. AmountMinor is nil when unknown. BalanceBefore/After are
// set only when the funding account is visible to the viewer and the
// amount is known.
type ForecastItem struct {
	Kind                  string
	CommitmentID          string
	OccurrenceID          string
	StatementID           string
	Name                  string
	NominalDate           string
	EffectiveDate         string
	DisplayStatus         string
	AmountMinor           *int64
	CurrencyCode          string
	PaymentAccountID      string
	PaymentAccountName    string
	PaymentAccountVisible bool
	Coverage              string
	BalanceBeforeMinor    *int64
	BalanceAfterMinor     *int64
	PotentialMatch        bool
}

// ForecastAccount is the per-account projection: current derived
// cash minus known obligations assigned to it within the horizon.
type ForecastAccount struct {
	AccountID          string
	AccountName        string
	CurrencyCode       string
	BalanceMinor       int64
	ObligationsMinor   int64 // known amounts assigned within horizon
	AvailableMinor     int64 // balance - obligations (may be negative)
	ShortfallMinor     int64 // max(0, -available)
	Complete           bool  // false when an unknown-amount item sits on this account
	Items                []ForecastItem
}

// Forecast is the unified available-to-spend projection. Complete
// is false whenever any in-scope obligation has an unknown amount,
// no visible funding account, or an invisible funding account —
// the headline figure is then explicitly partial, never fabricated.
type Forecast struct {
	From             string
	To               string
	CurrencyCode     string
	Complete         bool
	Accounts         []ForecastAccount
	Unassigned       []ForecastItem
	Items            []ForecastItem // chronological, all sources
	CashMinor        int64          // visible asset cash (this currency)
	ObligationsMinor int64          // known assigned obligations
	AvailableMinor   int64          // cash - obligations
	UnknownCount     int
	UnassignedCount  int
	InvisibleCount   int
	CurrencyTotals   []CurrencyForecast
}

// CurrencyForecast is one currency's headline figure. Amounts in
// different currencies are never added together.
type CurrencyForecast struct {
	CurrencyCode     string
	CashMinor        int64
	ObligationsMinor int64
	AvailableMinor   int64
	Complete         bool
}

func validKind(k string) bool {
	switch k {
	case KindIncome, KindExpense, KindBoth:
		return true
	}
	return false
}
