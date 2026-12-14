package finance

import (
	"context"
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"
)

// Store is the SQLite repository. Every query is scoped by household
// and, for accounts/transactions/payees, by the visibility predicate
// (shared OR owned-by-principal) evaluated in SQL — never by loading
// broad records and redacting afterwards (ADR 0007).
type Store struct{ db *sql.DB }

func NewStore(db *sql.DB) *Store { return &Store{db: db} }

type executor interface {
	ExecContext(ctx context.Context, query string, args ...any) (sql.Result, error)
	QueryRowContext(ctx context.Context, query string, args ...any) *sql.Row
	QueryContext(ctx context.Context, query string, args ...any) (*sql.Rows, error)
}

func fmtT(t time.Time) string { return t.UTC().Format(time.RFC3339Nano) }

func parseT(s string) (time.Time, error) {
	t, err := time.Parse(time.RFC3339Nano, s)
	if err != nil {
		return time.Time{}, err
	}
	return t.UTC(), nil
}

func parseTOpt(ns sql.NullString) (*time.Time, error) {
	if !ns.Valid {
		return nil, nil
	}
	t, err := parseT(ns.String)
	if err != nil {
		return nil, err
	}
	return &t, nil
}

func nullStr(s string) any {
	if s == "" {
		return nil
	}
	return s
}

func optT(t *time.Time) any {
	if t == nil {
		return nil
	}
	return fmtT(*t)
}

var errNoRows = sql.ErrNoRows

func isUniqueViolation(err error) bool {
	return err != nil && strings.Contains(strings.ToLower(err.Error()), "unique constraint failed")
}

// --- visibility predicate (the authorization core) ---

// visibleAccountWhere is the SQL predicate for "principal may see this
// account". Params: householdID, userID. Aliased table must be `a`.
const visibleAccountWhere = `a.household_id = ? AND (a.visibility = 'shared' OR a.owner_user_id = ?)`

const accountSelectCols = `a.id, a.household_id, a.name, a.type, a.currency_code, a.visibility,
	COALESCE(a.owner_user_id, ''), a.opening_balance_minor, a.archived_at,
	a.created_by, a.updated_by, a.created_at, a.updated_at, a.revision,
	(SELECT COALESCE(SUM(t.amount_minor), 0) FROM finance_transactions t
	 WHERE t.account_id = a.id AND t.household_id = a.household_id AND t.voided_at IS NULL),
	a.credit_limit_minor, COALESCE(a.payment_account_id, ''), a.closing_day, a.payment_delay_days, a.auto_settle`

func scanAccount(row interface{ Scan(...any) error }) (Account, error) {
	var ac Account
	var archived sql.NullString
	var ca, ua string
	var limitMinor, closingDay, delayDays sql.NullInt64
	var autoSettle int64
	err := row.Scan(&ac.ID, &ac.HouseholdID, &ac.Name, &ac.Type, &ac.CurrencyCode,
		&ac.Visibility, &ac.OwnerUserID, &ac.OpeningBalanceMinor, &archived,
		&ac.CreatedBy, &ac.UpdatedBy, &ca, &ua, &ac.Revision, &ac.BalanceMinor,
		&limitMinor, &ac.PaymentAccountID, &closingDay, &delayDays, &autoSettle)
	if err != nil {
		return Account{}, err
	}
	if ac.ArchivedAt, err = parseTOpt(archived); err != nil {
		return Account{}, err
	}
	if ac.CreatedAt, err = parseT(ca); err != nil {
		return Account{}, err
	}
	if ac.UpdatedAt, err = parseT(ua); err != nil {
		return Account{}, err
	}
	if limitMinor.Valid {
		v := limitMinor.Int64
		ac.CreditLimitMinor = &v
	}
	if closingDay.Valid {
		v := int(closingDay.Int64)
		ac.ClosingDay = &v
	}
	if delayDays.Valid {
		v := int(delayDays.Int64)
		ac.PaymentDelayDays = &v
	}
	ac.AutoSettle = autoSettle != 0
	return ac, nil
}

// accountByIDInternal loads an account within the household without
// a visibility predicate. Internal only (service authorization
// boundary decides afterwards); never serialized directly.
func (s *Store) accountByIDInternal(ctx context.Context, ex executor, householdID, id string) (Account, error) {
	ac, err := scanAccount(ex.QueryRowContext(ctx,
		`SELECT `+accountSelectCols+` FROM finance_accounts a WHERE a.household_id = ? AND a.id = ?`,
		householdID, id))
	if errors.Is(err, errNoRows) {
		return Account{}, ErrNotFound
	}
	return ac, err
}

func (s *Store) accountByID(ctx context.Context, ex executor, householdID, userID, id string) (Account, error) {
	ac, err := scanAccount(ex.QueryRowContext(ctx,
		`SELECT `+accountSelectCols+` FROM finance_accounts a WHERE `+visibleAccountWhere+` AND a.id = ?`,
		householdID, userID, id))
	if errors.Is(err, errNoRows) {
		return Account{}, ErrNotFound
	}
	return ac, err
}

func (s *Store) listAccounts(ctx context.Context, householdID, userID string, includeArchived bool) ([]Account, error) {
	q := `SELECT ` + accountSelectCols + ` FROM finance_accounts a WHERE ` + visibleAccountWhere
	if !includeArchived {
		q += ` AND a.archived_at IS NULL`
	}
	q += ` ORDER BY a.visibility, a.name, a.id`
	rows, err := s.db.QueryContext(ctx, q, householdID, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Account{}
	for rows.Next() {
		ac, err := scanAccount(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, ac)
	}
	return out, rows.Err()
}

func nullInt64(p *int64) any {
	if p == nil {
		return nil
	}
	return *p
}

func nullInt(p *int) any {
	if p == nil {
		return nil
	}
	return *p
}

func boolInt(b bool) int64 {
	if b {
		return 1
	}
	return 0
}

func (s *Store) insertAccount(ctx context.Context, ex executor, ac Account) error {
	_, err := ex.ExecContext(ctx, `
		INSERT INTO finance_accounts (id, household_id, name, type, currency_code, visibility,
			owner_user_id, opening_balance_minor, archived_at, created_by, updated_by,
			created_at, updated_at, revision,
			credit_limit_minor, payment_account_id, closing_day, payment_delay_days, auto_settle)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
			?, ?, ?, ?, ?)`,
		ac.ID, ac.HouseholdID, ac.Name, ac.Type, ac.CurrencyCode, ac.Visibility,
		nullStr(ac.OwnerUserID), ac.OpeningBalanceMinor, optT(ac.ArchivedAt),
		ac.CreatedBy, ac.UpdatedBy, fmtT(ac.CreatedAt), fmtT(ac.UpdatedAt), ac.Revision,
		nullInt64(ac.CreditLimitMinor), nullStr(ac.PaymentAccountID),
		nullInt(ac.ClosingDay), nullInt(ac.PaymentDelayDays), boolInt(ac.AutoSettle))
	return err
}

// revision-checked account update; returns rows affected (0 = conflict
// or invisible).
func (s *Store) updateAccount(ctx context.Context, ex executor, householdID, userID string, ac Account, expectedRevision int64) (int64, error) {
	res, err := ex.ExecContext(ctx, `
		UPDATE finance_accounts SET name = ?, archived_at = ?, updated_by = ?, updated_at = ?, revision = revision + 1,
			credit_limit_minor = ?, payment_account_id = ?, closing_day = ?, payment_delay_days = ?, auto_settle = ?
		WHERE id = ? AND household_id = ?
		  AND (visibility = 'shared' OR owner_user_id = ?)
		  AND revision = ?`,
		ac.Name, optT(ac.ArchivedAt), ac.UpdatedBy, fmtT(ac.UpdatedAt),
		nullInt64(ac.CreditLimitMinor), nullStr(ac.PaymentAccountID),
		nullInt(ac.ClosingDay), nullInt(ac.PaymentDelayDays), boolInt(ac.AutoSettle),
		ac.ID, householdID, userID, expectedRevision)
	if err != nil {
		return 0, err
	}
	return res.RowsAffected()
}

// --- transactions ---

// Payee/category IDs are projected from the authorized join match
// (p.id/c.id), never raw from the transaction row: a corrupted or
// cross-household reference yields absent metadata, not a leaked
// private payee ID/name (ADR 0010 D3).
const txnSelectCols = `t.id, t.household_id, t.account_id, t.type, t.amount_minor, t.currency_code,
	t.transaction_date, t.description, COALESCE(p.id, ''), COALESCE(c.id, ''),
	t.created_by, t.updated_by, t.created_at, t.updated_at, t.revision, t.voided_at,
	COALESCE(t.transfer_id, ''), COALESCE(t.voided_by, ''),
	a.name, a.visibility, COALESCE(p.name, ''), COALESCE(c.name, '')`

func scanTransaction(row interface{ Scan(...any) error }) (Transaction, error) {
	var tx Transaction
	var ca, ua string
	var voided sql.NullString
	err := row.Scan(&tx.ID, &tx.HouseholdID, &tx.AccountID, &tx.Type, &tx.AmountMinor,
		&tx.CurrencyCode, &tx.TransactionDate, &tx.Description, &tx.PayeeID, &tx.CategoryID,
		&tx.CreatedBy, &tx.UpdatedBy, &ca, &ua, &tx.Revision, &voided, &tx.TransferID,
		&tx.VoidedBy, &tx.AccountName, &tx.AccountVisibility, &tx.PayeeName, &tx.CategoryName)
	if err != nil {
		return Transaction{}, err
	}
	if tx.CreatedAt, err = parseT(ca); err != nil {
		return Transaction{}, err
	}
	if tx.UpdatedAt, err = parseT(ua); err != nil {
		return Transaction{}, err
	}
	if tx.VoidedAt, err = parseTOpt(voided); err != nil {
		return Transaction{}, err
	}
	return tx, nil
}

// txnVisibleJoin scopes transactions through their account's
// visibility. The account join ties household_id to the transaction's
// household; payee/category joins additionally require household
// agreement, and a payee is matched only when it is shared or is the
// private payee of the transaction account's owner — so even a
// corrupted reference cannot surface private/other-household
// metadata through this query path.
const txnVisibleJoin = `FROM finance_transactions t
	JOIN finance_accounts a ON a.id = t.account_id AND a.household_id = t.household_id
	LEFT JOIN finance_payees p ON p.id = t.payee_id AND p.household_id = t.household_id
		AND (p.scope = 'shared' OR (p.scope = 'private' AND a.visibility = 'private' AND p.owner_user_id = a.owner_user_id))
	LEFT JOIN finance_categories c ON c.id = t.category_id AND c.household_id = t.household_id
	WHERE ` + visibleAccountWhere

// txnLegJoin is txnVisibleJoin without the visibility predicate, for
// the internal household-scoped transfer-leg load (the service
// projection boundary authorizes afterwards and fails closed).
const txnLegJoin = `FROM finance_transactions t
	JOIN finance_accounts a ON a.id = t.account_id AND a.household_id = t.household_id
	LEFT JOIN finance_payees p ON p.id = t.payee_id AND p.household_id = t.household_id
		AND (p.scope = 'shared' OR (p.scope = 'private' AND a.visibility = 'private' AND p.owner_user_id = a.owner_user_id))
	LEFT JOIN finance_categories c ON c.id = t.category_id AND c.household_id = t.household_id`

func (s *Store) transactionByID(ctx context.Context, ex executor, householdID, userID, id string) (Transaction, error) {
	tx, err := scanTransaction(ex.QueryRowContext(ctx,
		`SELECT `+txnSelectCols+` `+txnVisibleJoin+` AND t.id = ?`,
		householdID, userID, id))
	if errors.Is(err, errNoRows) {
		return Transaction{}, ErrNotFound
	}
	return tx, err
}

// transferByID loads a transfer row scoped to a household. Internal
// only: the service projection boundary decides visibility afterwards
// and never exposes the raw row through a handler.
func (s *Store) transferByID(ctx context.Context, ex executor, householdID, id string) (transferRow, error) {
	var tr transferRow
	var ca, ua string
	var voided sql.NullString
	err := ex.QueryRowContext(ctx,
		`SELECT id, household_id, created_by, created_at, updated_at, voided_at
		 FROM finance_transfers WHERE id = ? AND household_id = ?`, id, householdID).Scan(
		&tr.ID, &tr.HouseholdID, &tr.CreatedBy, &ca, &ua, &voided)
	if err != nil {
		return transferRow{}, err
	}
	if tr.CreatedAt, err = parseT(ca); err != nil {
		return transferRow{}, err
	}
	if tr.UpdatedAt, err = parseT(ua); err != nil {
		return transferRow{}, err
	}
	if tr.VoidedAt, err = parseTOpt(voided); err != nil {
		return transferRow{}, err
	}
	return tr, nil
}

type transferRow struct {
	ID          string
	HouseholdID string
	CreatedBy   string
	CreatedAt   time.Time
	UpdatedAt   time.Time
	VoidedAt    *time.Time
}

// transferLegsInternal loads both legs of a transfer within one
// household (ordered from,to by sign) without per-account visibility
// filtering. Internal only: callers must be the service
// authorization/projection boundary (projectTransaction,
// buildTransferProjection, VoidTransaction) and must fail closed on
// malformed pairs before anything reaches a DTO.
func (s *Store) transferLegsInternal(ctx context.Context, ex executor, householdID, transferID string) ([]Transaction, error) {
	rows, err := ex.QueryContext(ctx,
		`SELECT `+txnSelectCols+` `+txnLegJoin+`
		 WHERE t.transfer_id = ? AND t.household_id = ?
		 ORDER BY t.amount_minor ASC`, transferID, householdID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Transaction{}
	for rows.Next() {
		tx, err := scanTransaction(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, tx)
	}
	return out, rows.Err()
}

func (s *Store) insertTransaction(ctx context.Context, ex executor, tx Transaction) error {
	_, err := ex.ExecContext(ctx, `
		INSERT INTO finance_transactions (id, household_id, account_id, transfer_id, type,
			amount_minor, currency_code, transaction_date, description, payee_id, category_id,
			created_by, updated_by, created_at, updated_at, revision, voided_at, voided_by)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		tx.ID, tx.HouseholdID, tx.AccountID, nullStr(tx.TransferID), tx.Type,
		tx.AmountMinor, tx.CurrencyCode, tx.TransactionDate, tx.Description,
		nullStr(tx.PayeeID), nullStr(tx.CategoryID), tx.CreatedBy, tx.UpdatedBy,
		fmtT(tx.CreatedAt), fmtT(tx.UpdatedAt), tx.Revision, optT(tx.VoidedAt), nullStr(tx.VoidedBy))
	return err
}

// TxnFilter selects a visible transaction page.
type TxnFilter struct {
	AccountID  string
	From, To   string
	CategoryID string
	PayeeID    string
	Type       string
	Limit      int
	Cursor     string
}

type txnCursor struct {
	Date      string `json:"d"`
	CreatedAt string `json:"c"`
	ID        string `json:"i"`
}

func encodeCursor(c txnCursor) string {
	b, _ := json.Marshal(c)
	return base64.RawURLEncoding.EncodeToString(b)
}

func decodeCursor(s string) (txnCursor, error) {
	b, err := base64.RawURLEncoding.DecodeString(s)
	if err != nil {
		return txnCursor{}, validationf("cursor is invalid")
	}
	var c txnCursor
	if err := json.Unmarshal(b, &c); err != nil || c.Date == "" || c.ID == "" {
		return txnCursor{}, validationf("cursor is invalid")
	}
	return c, nil
}

func (s *Store) listTransactions(ctx context.Context, householdID, userID string, f TxnFilter) ([]Transaction, string, error) {
	q := `SELECT ` + txnSelectCols + ` ` + txnVisibleJoin
	args := []any{householdID, userID}
	add := func(cond string, vals ...any) {
		q += ` AND ` + cond
		args = append(args, vals...)
	}
	if f.AccountID != "" {
		add(`t.account_id = ?`, f.AccountID)
	}
	if f.From != "" {
		add(`t.transaction_date >= ?`, f.From)
	}
	if f.To != "" {
		add(`t.transaction_date <= ?`, f.To)
	}
	if f.CategoryID != "" {
		add(`t.category_id = ?`, f.CategoryID)
	}
	if f.PayeeID != "" {
		add(`t.payee_id = ?`, f.PayeeID)
	}
	if f.Type != "" {
		// Viewer-aware transfer typing (ADR 0010 D1): a single-leg
		// transfer is presented as income/expense by sign, so the
		// type filter must select it there — never under
		// transfer_leg, which would leak cross-visibility through
		// filter selection. A well-formed, visible counterpart leg
		// makes the pair a both-legs transfer for this principal.
		counterpartVisible := `EXISTS (SELECT 1 FROM finance_transactions cp
			JOIN finance_accounts ca ON ca.id = cp.account_id
			WHERE cp.transfer_id = t.transfer_id AND cp.id <> t.id
			  AND cp.type = 'transfer_leg' AND cp.amount_minor = -t.amount_minor
			  AND cp.transaction_date = t.transaction_date
			  AND cp.currency_code = t.currency_code AND cp.account_id <> t.account_id
			  AND (SELECT COUNT(*) FROM finance_transactions allcp WHERE allcp.transfer_id = t.transfer_id) = 2
			  AND ca.household_id = ? AND (ca.visibility = 'shared' OR ca.owner_user_id = ?))`
		switch f.Type {
		case TxnTransferLeg:
			add(`t.type = 'transfer_leg' AND `+counterpartVisible, householdID, userID)
		case TxnIncome:
			add(`(t.type = 'income' OR (t.type = 'transfer_leg' AND t.amount_minor > 0 AND NOT `+counterpartVisible+`))`, householdID, userID)
		case TxnExpense:
			add(`(t.type = 'expense' OR (t.type = 'transfer_leg' AND t.amount_minor < 0 AND NOT `+counterpartVisible+`))`, householdID, userID)
		default:
			add(`t.type = ?`, f.Type)
		}
	}
	if f.Cursor != "" {
		c, err := decodeCursor(f.Cursor)
		if err != nil {
			return nil, "", err
		}
		add(`(t.transaction_date < ? OR (t.transaction_date = ? AND t.created_at < ?)
		     OR (t.transaction_date = ? AND t.created_at = ? AND t.id < ?))`,
			c.Date, c.Date, c.CreatedAt, c.Date, c.CreatedAt, c.ID)
	}
	q += ` ORDER BY t.transaction_date DESC, t.created_at DESC, t.id DESC LIMIT ?`
	args = append(args, f.Limit+1)
	rows, err := s.db.QueryContext(ctx, q, args...)
	if err != nil {
		return nil, "", err
	}
	defer rows.Close()
	page := []Transaction{}
	for rows.Next() {
		tx, err := scanTransaction(rows)
		if err != nil {
			return nil, "", err
		}
		page = append(page, tx)
	}
	if err := rows.Err(); err != nil {
		return nil, "", err
	}
	next := ""
	if len(page) > f.Limit {
		page = page[:f.Limit]
		last := page[len(page)-1]
		next = encodeCursor(txnCursor{Date: last.TransactionDate, CreatedAt: fmtT(last.CreatedAt), ID: last.ID})
	}
	return page, next, nil
}

// revisionCheckedTxnUpdate applies an edit atomically. Visibility is
// re-checked through the account join predicate.
func (s *Store) updateTransaction(ctx context.Context, ex executor, householdID, userID string, tx Transaction, expectedRevision int64) (int64, error) {
	res, err := ex.ExecContext(ctx, `
		UPDATE finance_transactions
		SET type = ?, amount_minor = ?, transaction_date = ?, description = ?,
			payee_id = ?, category_id = ?, updated_by = ?, updated_at = ?, revision = revision + 1
		WHERE id = ? AND household_id = ? AND voided_at IS NULL AND revision = ?
		  AND EXISTS (SELECT 1 FROM finance_accounts a WHERE a.id = finance_transactions.account_id
		              AND a.household_id = finance_transactions.household_id
		              AND a.household_id = ? AND (a.visibility = 'shared' OR a.owner_user_id = ?))`,
		tx.Type, tx.AmountMinor, tx.TransactionDate, tx.Description,
		nullStr(tx.PayeeID), nullStr(tx.CategoryID), tx.UpdatedBy, fmtT(tx.UpdatedAt),
		tx.ID, householdID, expectedRevision, householdID, userID)
	if err != nil {
		return 0, err
	}
	return res.RowsAffected()
}

func (s *Store) voidTransactionRow(ctx context.Context, ex executor, householdID, userID string, tx Transaction, expectedRevision int64, now time.Time) (int64, error) {
	res, err := ex.ExecContext(ctx, `
		UPDATE finance_transactions
		SET voided_at = ?, voided_by = ?, updated_by = ?, updated_at = ?, revision = revision + 1
		WHERE id = ? AND household_id = ? AND revision = ? AND voided_at IS NULL
		  AND EXISTS (SELECT 1 FROM finance_accounts a WHERE a.id = finance_transactions.account_id
		              AND a.household_id = finance_transactions.household_id
		              AND a.household_id = ? AND (a.visibility = 'shared' OR a.owner_user_id = ?))`,
		fmtT(now), tx.UpdatedBy, tx.UpdatedBy, fmtT(now), tx.ID, householdID, expectedRevision, householdID, userID)
	if err != nil {
		return 0, err
	}
	return res.RowsAffected()
}

func (s *Store) voidTransfer(ctx context.Context, ex executor, householdID, transferID, userID string, now time.Time) error {
	if _, err := ex.ExecContext(ctx,
		`UPDATE finance_transactions SET voided_at = ?, voided_by = ?, updated_by = ?, updated_at = ?, revision = revision + 1
		 WHERE transfer_id = ? AND household_id = ? AND voided_at IS NULL`, fmtT(now), userID, userID, fmtT(now), transferID, householdID); err != nil {
		return err
	}
	_, err := ex.ExecContext(ctx,
		`UPDATE finance_transfers SET voided_at = ?, updated_at = ? WHERE id = ? AND household_id = ? AND voided_at IS NULL`,
		fmtT(now), fmtT(now), transferID, householdID)
	return err
}

// --- categories / groups / payees ---

func scanGroup(row interface{ Scan(...any) error }) (CategoryGroup, error) {
	var g CategoryGroup
	var archived sql.NullString
	var ca, ua string
	err := row.Scan(&g.ID, &g.HouseholdID, &g.Name, &g.SortOrder, &archived,
		&g.CreatedBy, &g.UpdatedBy, &ca, &ua, &g.Revision)
	if err != nil {
		return CategoryGroup{}, err
	}
	if g.ArchivedAt, err = parseTOpt(archived); err != nil {
		return CategoryGroup{}, err
	}
	if g.CreatedAt, err = parseT(ca); err != nil {
		return CategoryGroup{}, err
	}
	if g.UpdatedAt, err = parseT(ua); err != nil {
		return CategoryGroup{}, err
	}
	return g, nil
}

const groupCols = `id, household_id, name, sort_order, archived_at, created_by, updated_by, created_at, updated_at, revision`

func (s *Store) listGroups(ctx context.Context, householdID string) ([]CategoryGroup, error) {
	rows, err := s.db.QueryContext(ctx,
		`SELECT `+groupCols+` FROM finance_category_groups WHERE household_id = ? ORDER BY sort_order, name, id`, householdID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []CategoryGroup{}
	for rows.Next() {
		g, err := scanGroup(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, g)
	}
	return out, rows.Err()
}

func (s *Store) groupByID(ctx context.Context, ex executor, householdID, id string) (CategoryGroup, error) {
	g, err := scanGroup(ex.QueryRowContext(ctx,
		`SELECT `+groupCols+` FROM finance_category_groups WHERE household_id = ? AND id = ?`, householdID, id))
	if errors.Is(err, errNoRows) {
		return CategoryGroup{}, ErrNotFound
	}
	return g, err
}

func (s *Store) insertGroup(ctx context.Context, ex executor, g CategoryGroup) error {
	_, err := ex.ExecContext(ctx, `
		INSERT INTO finance_category_groups (id, household_id, name, sort_order, archived_at,
			created_by, updated_by, created_at, updated_at, revision)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		g.ID, g.HouseholdID, g.Name, g.SortOrder, optT(g.ArchivedAt), g.CreatedBy, g.UpdatedBy,
		fmtT(g.CreatedAt), fmtT(g.UpdatedAt), g.Revision)
	return err
}

func (s *Store) updateGroup(ctx context.Context, ex executor, householdID string, g CategoryGroup, expectedRevision int64) (int64, error) {
	res, err := ex.ExecContext(ctx, `
		UPDATE finance_category_groups SET name = ?, sort_order = ?, archived_at = ?,
			updated_by = ?, updated_at = ?, revision = revision + 1
		WHERE id = ? AND household_id = ? AND revision = ?`,
		g.Name, g.SortOrder, optT(g.ArchivedAt), g.UpdatedBy, fmtT(g.UpdatedAt), g.ID, householdID, expectedRevision)
	if err != nil {
		return 0, err
	}
	return res.RowsAffected()
}

func scanCategory(row interface{ Scan(...any) error }) (Category, error) {
	var c Category
	var archived sql.NullString
	var ca, ua string
	err := row.Scan(&c.ID, &c.HouseholdID, &c.GroupID, &c.Name, &c.Kind, &c.SortOrder,
		&archived, &c.CreatedBy, &c.UpdatedBy, &ca, &ua, &c.Revision)
	if err != nil {
		return Category{}, err
	}
	if c.ArchivedAt, err = parseTOpt(archived); err != nil {
		return Category{}, err
	}
	if c.CreatedAt, err = parseT(ca); err != nil {
		return Category{}, err
	}
	if c.UpdatedAt, err = parseT(ua); err != nil {
		return Category{}, err
	}
	return c, nil
}

// Group ID is projected only when the group belongs to the same
// household (a corrupted cross-household group reference yields absent).
const categoryCols = `id, household_id,
	COALESCE((SELECT g.id FROM finance_category_groups g WHERE g.id = finance_categories.group_id AND g.household_id = finance_categories.household_id), ''),
	name, kind, sort_order, archived_at,
	created_by, updated_by, created_at, updated_at, revision`

func (s *Store) listCategories(ctx context.Context, householdID string) ([]Category, error) {
	rows, err := s.db.QueryContext(ctx,
		`SELECT `+categoryCols+` FROM finance_categories WHERE household_id = ? ORDER BY sort_order, name, id`, householdID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Category{}
	for rows.Next() {
		c, err := scanCategory(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, c)
	}
	return out, rows.Err()
}

func (s *Store) categoryByID(ctx context.Context, ex executor, householdID, id string) (Category, error) {
	c, err := scanCategory(ex.QueryRowContext(ctx,
		`SELECT `+categoryCols+` FROM finance_categories WHERE household_id = ? AND id = ?`, householdID, id))
	if errors.Is(err, errNoRows) {
		return Category{}, ErrNotFound
	}
	return c, err
}

func (s *Store) insertCategory(ctx context.Context, ex executor, c Category) error {
	_, err := ex.ExecContext(ctx, `
		INSERT INTO finance_categories (id, household_id, group_id, name, kind, sort_order,
			archived_at, created_by, updated_by, created_at, updated_at, revision)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		c.ID, c.HouseholdID, nullStr(c.GroupID), c.Name, c.Kind, c.SortOrder,
		optT(c.ArchivedAt), c.CreatedBy, c.UpdatedBy, fmtT(c.CreatedAt), fmtT(c.UpdatedAt), c.Revision)
	return err
}

// countTransactionsForCategory counts every transaction row (including
// voided legs) referencing the category in this household.
func (s *Store) countTransactionsForCategory(ctx context.Context, ex executor, householdID, categoryID string) (int64, error) {
	var n int64
	err := ex.QueryRowContext(ctx,
		`SELECT COUNT(*) FROM finance_transactions WHERE household_id = ? AND category_id = ?`,
		householdID, categoryID).Scan(&n)
	return n, err
}

// deleteCategory hard-deletes a category row, revision-checked.
func (s *Store) deleteCategory(ctx context.Context, ex executor, householdID, id string, expectedRevision int64) (int64, error) {
	res, err := ex.ExecContext(ctx, `
		DELETE FROM finance_categories
		WHERE id = ? AND household_id = ? AND revision = ?`,
		id, householdID, expectedRevision)
	if err != nil {
		return 0, err
	}
	return res.RowsAffected()
}

func (s *Store) updateCategory(ctx context.Context, ex executor, householdID string, c Category, expectedRevision int64) (int64, error) {
	res, err := ex.ExecContext(ctx, `
		UPDATE finance_categories SET group_id = ?, name = ?, kind = ?, sort_order = ?, archived_at = ?,
			updated_by = ?, updated_at = ?, revision = revision + 1
		WHERE id = ? AND household_id = ? AND revision = ?`,
		nullStr(c.GroupID), c.Name, c.Kind, c.SortOrder, optT(c.ArchivedAt),
		c.UpdatedBy, fmtT(c.UpdatedAt), c.ID, householdID, expectedRevision)
	if err != nil {
		return 0, err
	}
	return res.RowsAffected()
}

func scanPayee(row interface{ Scan(...any) error }) (Payee, error) {
	var p Payee
	var archived sql.NullString
	var ca, ua string
	err := row.Scan(&p.ID, &p.HouseholdID, &p.Name, &p.Scope, &p.OwnerUserID,
		&archived, &p.CreatedBy, &p.UpdatedBy, &ca, &ua, &p.Revision)
	if err != nil {
		return Payee{}, err
	}
	if p.ArchivedAt, err = parseTOpt(archived); err != nil {
		return Payee{}, err
	}
	if p.CreatedAt, err = parseT(ca); err != nil {
		return Payee{}, err
	}
	if p.UpdatedAt, err = parseT(ua); err != nil {
		return Payee{}, err
	}
	return p, nil
}

const payeeCols = `id, household_id, name, scope, COALESCE(owner_user_id, ''), archived_at,
	created_by, updated_by, created_at, updated_at, revision`

// visiblePayeeWhere: shared payees plus the principal's own private ones.
const visiblePayeeWhere = `household_id = ? AND (scope = 'shared' OR owner_user_id = ?)`

func (s *Store) listPayees(ctx context.Context, householdID, userID string) ([]Payee, error) {
	rows, err := s.db.QueryContext(ctx,
		`SELECT `+payeeCols+` FROM finance_payees WHERE `+visiblePayeeWhere+` ORDER BY scope, name, id`,
		householdID, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Payee{}
	for rows.Next() {
		p, err := scanPayee(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, p)
	}
	return out, rows.Err()
}

func (s *Store) payeeByID(ctx context.Context, ex executor, householdID, userID, id string) (Payee, error) {
	p, err := scanPayee(ex.QueryRowContext(ctx,
		`SELECT `+payeeCols+` FROM finance_payees WHERE `+visiblePayeeWhere+` AND id = ?`,
		householdID, userID, id))
	if errors.Is(err, errNoRows) {
		return Payee{}, ErrNotFound
	}
	return p, err
}

func (s *Store) insertPayee(ctx context.Context, ex executor, p Payee) error {
	_, err := ex.ExecContext(ctx, `
		INSERT INTO finance_payees (id, household_id, name, scope, owner_user_id, archived_at,
			created_by, updated_by, created_at, updated_at, revision)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		p.ID, p.HouseholdID, p.Name, p.Scope, nullStr(p.OwnerUserID), optT(p.ArchivedAt),
		p.CreatedBy, p.UpdatedBy, fmtT(p.CreatedAt), fmtT(p.UpdatedAt), p.Revision)
	return err
}

func (s *Store) updatePayee(ctx context.Context, ex executor, householdID, userID string, p Payee, expectedRevision int64) (int64, error) {
	res, err := ex.ExecContext(ctx, `
		UPDATE finance_payees SET name = ?, archived_at = ?, updated_by = ?, updated_at = ?, revision = revision + 1
		WHERE id = ? AND household_id = ? AND (scope = 'shared' OR owner_user_id = ?) AND revision = ?`,
		p.Name, optT(p.ArchivedAt), p.UpdatedBy, fmtT(p.UpdatedAt), p.ID, householdID, userID, expectedRevision)
	if err != nil {
		return 0, err
	}
	return res.RowsAffected()
}

// --- idempotency ---

func (s *Store) idemLookup(ctx context.Context, ex executor, userID, operation, key string) (fingerprint, resultID string, found bool, err error) {
	err = ex.QueryRowContext(ctx,
		`SELECT fingerprint, result_id FROM finance_idempotency
		 WHERE principal_user_id = ? AND operation = ? AND idem_key = ?`,
		userID, operation, key).Scan(&fingerprint, &resultID)
	switch {
	case err == nil:
		return fingerprint, resultID, true, nil
	case errors.Is(err, errNoRows):
		return "", "", false, nil
	default:
		return "", "", false, err
	}
}

func (s *Store) idemInsert(ctx context.Context, ex executor, userID, operation, key, fingerprint, resultID string, now time.Time) error {
	_, err := ex.ExecContext(ctx, `
		INSERT INTO finance_idempotency (principal_user_id, operation, idem_key, fingerprint, result_id, created_at)
		VALUES (?, ?, ?, ?, ?, ?)`, userID, operation, key, fingerprint, resultID, fmtT(now))
	return err
}

// --- summary aggregates (visible set only) ---

func (s *Store) balanceTotals(ctx context.Context, householdID, userID string) (total, shared, private int64, err error) {
	var t, sh, pr sql.NullInt64
	err = s.db.QueryRowContext(ctx, `
		SELECT
		  COALESCE(SUM(bal), 0),
		  COALESCE(SUM(CASE WHEN visibility = 'shared' THEN bal END), 0),
		  COALESCE(SUM(CASE WHEN visibility = 'private' THEN bal END), 0)
		FROM (
		  SELECT a.visibility AS visibility,
		         COALESCE(SUM(t.amount_minor), 0) AS bal
		  FROM finance_accounts a
		  LEFT JOIN finance_transactions t ON t.account_id = a.id AND t.household_id = a.household_id AND t.voided_at IS NULL
		  WHERE `+visibleAccountWhere+`
		  GROUP BY a.id, a.visibility
		)`, householdID, userID).Scan(&t, &sh, &pr)
	if err != nil {
		return 0, 0, 0, fmt.Errorf("balance totals: %w", err)
	}
	return t.Int64, sh.Int64, pr.Int64, nil
}

func (s *Store) flowTotals(ctx context.Context, householdID, userID, from, to string) (income, expense int64, err error) {
	q := `SELECT
		COALESCE(SUM(CASE WHEN t.type = 'income' THEN t.amount_minor END), 0),
		COALESCE(SUM(CASE WHEN t.type = 'expense' THEN -t.amount_minor END), 0)
	` + txnVisibleJoin + ` AND t.voided_at IS NULL AND t.type IN ('income', 'expense')`
	args := []any{householdID, userID}
	if from != "" {
		q += ` AND t.transaction_date >= ?`
		args = append(args, from)
	}
	if to != "" {
		q += ` AND t.transaction_date <= ?`
		args = append(args, to)
	}
	var inc, exp sql.NullInt64
	err = s.db.QueryRowContext(ctx, q, args...).Scan(&inc, &exp)
	if err != nil {
		return 0, 0, fmt.Errorf("flow totals: %w", err)
	}
	return inc.Int64, exp.Int64, nil
}

func (s *Store) byCategory(ctx context.Context, householdID, userID, from, to string) ([]CategoryTotal, error) {
	q := `SELECT COALESCE(c.id, ''), COALESCE(c.name, ''),
		COALESCE(c.kind, ''),
		COALESCE(SUM(CASE WHEN t.type = 'income' THEN t.amount_minor END), 0),
		COALESCE(SUM(CASE WHEN t.type = 'expense' THEN -t.amount_minor END), 0)
	` + txnVisibleJoin + ` AND t.voided_at IS NULL AND t.type IN ('income', 'expense')`
	args := []any{householdID, userID}
	if from != "" {
		q += ` AND t.transaction_date >= ?`
		args = append(args, from)
	}
	if to != "" {
		q += ` AND t.transaction_date <= ?`
		args = append(args, to)
	}
	q += ` GROUP BY c.id, c.name, c.kind ORDER BY c.name, c.id`
	rows, err := s.db.QueryContext(ctx, q, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []CategoryTotal{}
	for rows.Next() {
		var ct CategoryTotal
		var inc, exp sql.NullInt64
		if err := rows.Scan(&ct.CategoryID, &ct.CategoryName, &ct.Kind, &inc, &exp); err != nil {
			return nil, err
		}
		ct.IncomeMinor, ct.ExpenseMinor = inc.Int64, exp.Int64
		out = append(out, ct)
	}
	return out, rows.Err()
}
