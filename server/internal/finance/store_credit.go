package finance

import (
	"context"
	"database/sql"
	"errors"
	"time"
)

// --- credit statements (M11) ---
//
// Statements are internal rows: the service authorizes the credit
// account first (visibility predicate) and only then loads them.
// Membership snapshots freeze amount/date/description at assignment.

const statementCols = `id, household_id, credit_account_id, period_key,
	nominal_close_date, effective_close_date, scheduled_payment_date,
	payment_account_id, opening_balance_minor, charges_minor, credits_minor,
	amount_due_minor, status, COALESCE(settlement_transfer_id, ''), settled_at,
	COALESCE(cutoff_transaction_id, ''),
	created_by, updated_by, created_at, updated_at, revision`

func scanStatement(row interface{ Scan(...any) error }) (CreditStatement, error) {
	var st CreditStatement
	var settled sql.NullString
	var ca, ua string
	err := row.Scan(&st.ID, &st.HouseholdID, &st.CreditAccountID, &st.PeriodKey,
		&st.NominalCloseDate, &st.EffectiveCloseDate, &st.ScheduledPaymentDate,
		&st.PaymentAccountID, &st.OpeningBalanceMinor, &st.ChargesMinor, &st.CreditsMinor,
		&st.AmountDueMinor, &st.Status, &st.SettlementTransferID, &settled,
		&st.CutoffTransactionID,
		&st.CreatedBy, &st.UpdatedBy, &ca, &ua, &st.Revision)
	if err != nil {
		return CreditStatement{}, err
	}
	if st.SettledAt, err = parseTOpt(settled); err != nil {
		return CreditStatement{}, err
	}
	if st.CreatedAt, err = parseT(ca); err != nil {
		return CreditStatement{}, err
	}
	if st.UpdatedAt, err = parseT(ua); err != nil {
		return CreditStatement{}, err
	}
	return st, nil
}

func (s *Store) statementByID(ctx context.Context, ex executor, householdID, id string) (CreditStatement, error) {
	st, err := scanStatement(ex.QueryRowContext(ctx,
		`SELECT `+statementCols+` FROM finance_credit_statements WHERE household_id = ? AND id = ?`,
		householdID, id))
	if errors.Is(err, errNoRows) {
		return CreditStatement{}, ErrNotFound
	}
	return st, err
}

func (s *Store) listStatementsForAccount(ctx context.Context, ex executor, householdID, accountID string) ([]CreditStatement, error) {
	rows, err := ex.QueryContext(ctx,
		`SELECT `+statementCols+` FROM finance_credit_statements
		 WHERE household_id = ? AND credit_account_id = ?
		 ORDER BY effective_close_date ASC, id ASC`, householdID, accountID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []CreditStatement{}
	for rows.Next() {
		st, err := scanStatement(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, st)
	}
	return out, rows.Err()
}

func (s *Store) latestStatement(ctx context.Context, ex executor, householdID, accountID string) (CreditStatement, bool, error) {
	st, err := scanStatement(ex.QueryRowContext(ctx,
		`SELECT `+statementCols+` FROM finance_credit_statements
		 WHERE household_id = ? AND credit_account_id = ?
		 ORDER BY effective_close_date DESC, id DESC LIMIT 1`, householdID, accountID))
	if errors.Is(err, errNoRows) {
		return CreditStatement{}, false, nil
	}
	if err != nil {
		return CreditStatement{}, false, err
	}
	return st, true, nil
}

// listUnpaidStatements returns every non-paid statement in due
// order (scheduled date, then effective close, then account, then
// id) — the deterministic settlement/coverage ordering.
func (s *Store) listUnpaidStatements(ctx context.Context, ex executor, householdID string) ([]CreditStatement, error) {
	rows, err := ex.QueryContext(ctx,
		`SELECT `+statementCols+` FROM finance_credit_statements
		 WHERE household_id = ? AND status <> 'paid' AND amount_due_minor > 0
		 ORDER BY scheduled_payment_date ASC, effective_close_date ASC, credit_account_id ASC, id ASC`, householdID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []CreditStatement{}
	for rows.Next() {
		st, err := scanStatement(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, st)
	}
	return out, rows.Err()
}

func (s *Store) insertStatement(ctx context.Context, ex executor, st CreditStatement) error {
	_, err := ex.ExecContext(ctx, `
		INSERT INTO finance_credit_statements (id, household_id, credit_account_id, period_key,
			nominal_close_date, effective_close_date, scheduled_payment_date, payment_account_id,
			opening_balance_minor, charges_minor, credits_minor, amount_due_minor, status,
			settlement_transfer_id, settled_at, cutoff_transaction_id,
			created_by, updated_by, created_at, updated_at, revision)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		st.ID, st.HouseholdID, st.CreditAccountID, st.PeriodKey,
		st.NominalCloseDate, st.EffectiveCloseDate, st.ScheduledPaymentDate, st.PaymentAccountID,
		st.OpeningBalanceMinor, st.ChargesMinor, st.CreditsMinor, st.AmountDueMinor, st.Status,
		nullStr(st.SettlementTransferID), optT(st.SettledAt), nullStr(st.CutoffTransactionID),
		st.CreatedBy, st.UpdatedBy, fmtT(st.CreatedAt), fmtT(st.UpdatedAt), st.Revision)
	return err
}

// updateStatement is revision-checked; returns rows affected.
func (s *Store) updateStatement(ctx context.Context, ex executor, householdID string, st CreditStatement, expectedRevision int64, userID string, now time.Time) (int64, error) {
	res, err := ex.ExecContext(ctx, `
		UPDATE finance_credit_statements SET
			opening_balance_minor = ?, charges_minor = ?, credits_minor = ?, amount_due_minor = ?,
			status = ?, settlement_transfer_id = ?, settled_at = ?, cutoff_transaction_id = ?,
			updated_by = ?, updated_at = ?, revision = revision + 1
		WHERE id = ? AND household_id = ? AND revision = ?`,
		st.OpeningBalanceMinor, st.ChargesMinor, st.CreditsMinor, st.AmountDueMinor,
		st.Status, nullStr(st.SettlementTransferID), optT(st.SettledAt), nullStr(st.CutoffTransactionID),
		userID, fmtT(now),
		st.ID, householdID, expectedRevision)
	if err != nil {
		return 0, err
	}
	return res.RowsAffected()
}

func (s *Store) insertStatementItem(ctx context.Context, ex executor, householdID, statementID string, tx Transaction) error {
	_, err := ex.ExecContext(ctx, `
		INSERT INTO finance_credit_statement_items
			(household_id, statement_id, transaction_id, amount_minor, transaction_date, txn_created_at, description)
		VALUES (?, ?, ?, ?, ?, ?, ?)`,
		householdID, statementID, tx.ID, tx.AmountMinor, tx.TransactionDate, fmtT(tx.CreatedAt), tx.Description)
	return err
}

func (s *Store) deleteStatementItems(ctx context.Context, ex executor, householdID, statementID string) error {
	_, err := ex.ExecContext(ctx,
		`DELETE FROM finance_credit_statement_items WHERE household_id = ? AND statement_id = ?`,
		householdID, statementID)
	return err
}

func (s *Store) listStatementItems(ctx context.Context, ex executor, householdID, statementID string) ([]StatementItem, error) {
	rows, err := ex.QueryContext(ctx, `
		SELECT transaction_id, amount_minor, transaction_date, txn_created_at, description
		FROM finance_credit_statement_items
		WHERE household_id = ? AND statement_id = ?
		ORDER BY transaction_date ASC, txn_created_at ASC, transaction_id ASC`, householdID, statementID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []StatementItem{}
	for rows.Next() {
		var it StatementItem
		var ca string
		if err := rows.Scan(&it.TransactionID, &it.AmountMinor, &it.TransactionDate, &ca, &it.Description); err != nil {
			return nil, err
		}
		if it.TxnCreatedAt, err = parseT(ca); err != nil {
			return nil, err
		}
		out = append(out, it)
	}
	return out, rows.Err()
}

// assignedMap returns transaction_id -> statement_id for every
// membership row of one credit account.
func (s *Store) assignedMap(ctx context.Context, ex executor, householdID, accountID string) (map[string]string, error) {
	rows, err := ex.QueryContext(ctx, `
		SELECT i.transaction_id, i.statement_id
		FROM finance_credit_statement_items i
		JOIN finance_credit_statements st ON st.id = i.statement_id AND st.household_id = i.household_id
		WHERE i.household_id = ? AND st.credit_account_id = ?`, householdID, accountID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]string{}
	for rows.Next() {
		var txnID, stmtID string
		if err := rows.Scan(&txnID, &stmtID); err != nil {
			return nil, err
		}
		out[txnID] = stmtID
	}
	return out, rows.Err()
}

// txnByIDInternal loads any transaction in the household (including
// voided) without a visibility predicate. Internal only.
func (s *Store) txnByIDInternal(ctx context.Context, ex executor, householdID, id string) (Transaction, error) {
	tx, err := scanTransaction(ex.QueryRowContext(ctx,
		`SELECT `+txnSelectCols+` `+txnLegJoin+` WHERE t.household_id = ? AND t.id = ?`,
		householdID, id))
	if errors.Is(err, errNoRows) {
		return Transaction{}, ErrNotFound
	}
	return tx, err
}

// creditEligibleTxns returns the account's non-voided
// income/expense/adjustment transactions in statement order.
func (s *Store) creditEligibleTxns(ctx context.Context, ex executor, householdID, accountID string) ([]Transaction, error) {
	rows, err := ex.QueryContext(ctx,
		`SELECT `+txnSelectCols+` `+txnLegJoin+`
		 WHERE t.household_id = ? AND t.account_id = ?
		   AND t.voided_at IS NULL AND t.type IN ('income', 'expense', 'adjustment')
		 ORDER BY t.transaction_date ASC, t.created_at ASC, t.id ASC`, householdID, accountID)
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

// allAccountTxnsOrdered returns every non-voided transaction on the
// account (any type) in statement order, for opening balances.
func (s *Store) allAccountTxnsOrdered(ctx context.Context, ex executor, householdID, accountID string) ([]Transaction, error) {
	rows, err := ex.QueryContext(ctx,
		`SELECT `+txnSelectCols+` `+txnLegJoin+`
		 WHERE t.household_id = ? AND t.account_id = ? AND t.voided_at IS NULL
		 ORDER BY t.transaction_date ASC, t.created_at ASC, t.id ASC`, householdID, accountID)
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

type manualCandidate struct {
	TransferID string
	CreatedAt  time.Time
}

// manualCandidates finds non-voided transfers from->to of exactly
// amountMinor (minor magnitude) dated within [fromDate, toDate]
// that are not already linked as any statement's settlement.
func (s *Store) manualCandidates(ctx context.Context, ex executor, householdID, fromAccountID, toAccountID string, amountMinor int64, fromDate, toDate string) ([]manualCandidate, error) {
	rows, err := ex.QueryContext(ctx, `
		SELECT tr.id, tr.created_at
		FROM finance_transfers tr
		JOIN finance_transactions fl ON fl.transfer_id = tr.id AND fl.household_id = tr.household_id
			AND fl.account_id = ? AND fl.amount_minor = ? AND fl.type = 'transfer_leg' AND fl.voided_at IS NULL
		JOIN finance_transactions tl ON tl.transfer_id = tr.id AND tl.household_id = tr.household_id
			AND tl.account_id = ? AND tl.amount_minor = ? AND tl.type = 'transfer_leg' AND tl.voided_at IS NULL
		WHERE tr.household_id = ? AND tr.voided_at IS NULL
		  AND fl.transaction_date >= ? AND fl.transaction_date <= ?
		  AND tl.transaction_date = fl.transaction_date
		  AND NOT EXISTS (SELECT 1 FROM finance_credit_statements cs
		                  WHERE cs.household_id = tr.household_id AND cs.settlement_transfer_id = tr.id)
		ORDER BY tr.created_at ASC, tr.id ASC`,
		fromAccountID, -amountMinor, toAccountID, amountMinor, householdID, fromDate, toDate)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []manualCandidate{}
	for rows.Next() {
		var c manualCandidate
		var ca string
		if err := rows.Scan(&c.TransferID, &ca); err != nil {
			return nil, err
		}
		if c.CreatedAt, err = parseT(ca); err != nil {
			return nil, err
		}
		out = append(out, c)
	}
	return out, rows.Err()
}

// reopenBySettlement reverts statements settled by a transfer that
// is being voided (the explicit correction path for a paid
// statement: void its settlement transfer, then re-settle).
func (s *Store) reopenBySettlement(ctx context.Context, ex executor, householdID, transferID, userID string, now time.Time) error {
	_, err := ex.ExecContext(ctx, `
		UPDATE finance_credit_statements
		SET status = 'awaiting_payment', settlement_transfer_id = NULL, settled_at = NULL,
			updated_by = ?, updated_at = ?, revision = revision + 1
		WHERE household_id = ? AND settlement_transfer_id = ?`, userID, fmtT(now), householdID, transferID)
	return err
}
