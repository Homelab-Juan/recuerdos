package finance

import (
	"context"
	"database/sql"
	"errors"
	"strings"
	"time"
)

// --- commitments & occurrences (M12) ---
//
// Internal rows: the service applies the visibility predicate to
// commitments first (shared | private+owner, exactly like accounts)
// and only then loads occurrences. The effective funding account
// identity is gated per viewer by the service's annotation, never
// by SQL alone beyond the commitment scope.

const commitmentVisibleWhere = `c.household_id = ? AND (c.visibility = 'shared' OR (c.visibility = 'private' AND c.owner_user_id = ?))`

const commitmentCols = `c.id, c.household_id, c.kind, c.name, c.description,
	COALESCE(c.category_id, ''), c.currency_code, c.visibility, COALESCE(c.owner_user_id, ''),
	COALESCE(c.default_payment_account_id, ''), c.amount_mode, c.default_amount_minor,
	c.frequency, c.first_due_date, c.end_date, c.total_installments, c.weekend_policy,
	c.status, c.created_by, c.updated_by, c.created_at, c.updated_at, c.revision`

func scanCommitment(row interface{ Scan(...any) error }) (Commitment, error) {
	var c Commitment
	var amount sql.NullInt64
	var endDate sql.NullString
	var total sql.NullInt64
	var ca, ua string
	err := row.Scan(&c.ID, &c.HouseholdID, &c.Kind, &c.Name, &c.Description,
		&c.CategoryID, &c.CurrencyCode, &c.Visibility, &c.OwnerUserID,
		&c.DefaultPaymentAccountID, &c.AmountMode, &amount,
		&c.Frequency, &c.FirstDueDate, &endDate, &total, &c.WeekendPolicy,
		&c.Status, &c.CreatedBy, &c.UpdatedBy, &ca, &ua, &c.Revision)
	if err != nil {
		return Commitment{}, err
	}
	if amount.Valid {
		v := amount.Int64
		c.DefaultAmountMinor = &v
	}
	if endDate.Valid {
		v := endDate.String
		c.EndDate = &v
	}
	if total.Valid {
		v := int(total.Int64)
		c.TotalInstallments = &v
	}
	if c.CreatedAt, err = parseT(ca); err != nil {
		return Commitment{}, err
	}
	if c.UpdatedAt, err = parseT(ua); err != nil {
		return Commitment{}, err
	}
	return c, nil
}

func (s *Store) commitmentByID(ctx context.Context, ex executor, householdID, userID, id string) (Commitment, error) {
	c, err := scanCommitment(ex.QueryRowContext(ctx,
		`SELECT `+commitmentCols+` FROM finance_commitments c WHERE `+commitmentVisibleWhere+` AND c.id = ?`,
		householdID, userID, id))
	if errors.Is(err, errNoRows) {
		return Commitment{}, ErrNotFound
	}
	return c, err
}

// commitmentByIDAny loads a commitment without the viewer predicate
// (internal use after authorization: e.g. resolving the parent of an
// occurrence the service has already authorized via its parent).
func (s *Store) commitmentByIDAny(ctx context.Context, ex executor, householdID, id string) (Commitment, error) {
	c, err := scanCommitment(ex.QueryRowContext(ctx,
		`SELECT `+commitmentCols+` FROM finance_commitments c WHERE c.household_id = ? AND c.id = ?`,
		householdID, id))
	if errors.Is(err, errNoRows) {
		return Commitment{}, ErrNotFound
	}
	return c, err
}

func (s *Store) listCommitments(ctx context.Context, householdID, userID string) ([]Commitment, error) {
	rows, err := s.db.QueryContext(ctx,
		`SELECT `+commitmentCols+` FROM finance_commitments c WHERE `+commitmentVisibleWhere+`
		 ORDER BY c.name ASC, c.id ASC`, householdID, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Commitment{}
	for rows.Next() {
		c, err := scanCommitment(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, c)
	}
	return out, rows.Err()
}

func (s *Store) insertCommitment(ctx context.Context, ex executor, c Commitment) error {
	var endDate, total any
	if c.EndDate != nil {
		endDate = *c.EndDate
	}
	if c.TotalInstallments != nil {
		total = *c.TotalInstallments
	}
	_, err := ex.ExecContext(ctx, `
		INSERT INTO finance_commitments (id, household_id, kind, name, description, category_id,
			currency_code, visibility, owner_user_id, default_payment_account_id, amount_mode,
			default_amount_minor, frequency, first_due_date, end_date, total_installments,
			weekend_policy, status, created_by, updated_by, created_at, updated_at, revision)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		c.ID, c.HouseholdID, c.Kind, c.Name, c.Description, nullStr(c.CategoryID),
		c.CurrencyCode, c.Visibility, nullStr(c.OwnerUserID), nullStr(c.DefaultPaymentAccountID),
		c.AmountMode, nullInt64(c.DefaultAmountMinor),
		c.Frequency, c.FirstDueDate, endDate, total,
		c.WeekendPolicy, c.Status, c.CreatedBy, c.UpdatedBy, fmtT(c.CreatedAt), fmtT(c.UpdatedAt), c.Revision)
	return err
}

// updateCommitmentRow is revision-checked; returns rows affected.
func (s *Store) updateCommitmentRow(ctx context.Context, ex executor, c Commitment, expectedRevision int64, userID string, now time.Time) (int64, error) {
	var endDate, total any
	if c.EndDate != nil {
		endDate = *c.EndDate
	}
	if c.TotalInstallments != nil {
		total = *c.TotalInstallments
	}
	res, err := ex.ExecContext(ctx, `
		UPDATE finance_commitments SET
			name = ?, description = ?, category_id = ?, default_payment_account_id = ?,
			amount_mode = ?, default_amount_minor = ?, frequency = ?, first_due_date = ?,
			end_date = ?, total_installments = ?, weekend_policy = ?, status = ?,
			updated_by = ?, updated_at = ?, revision = revision + 1
		WHERE id = ? AND household_id = ? AND revision = ?`,
		c.Name, c.Description, nullStr(c.CategoryID), nullStr(c.DefaultPaymentAccountID),
		c.AmountMode, nullInt64(c.DefaultAmountMinor),
		c.Frequency, c.FirstDueDate, endDate, total,
		c.WeekendPolicy, c.Status,
		userID, fmtT(now),
		c.ID, c.HouseholdID, expectedRevision)
	if err != nil {
		return 0, err
	}
	return res.RowsAffected()
}

const occurrenceCols = `o.id, o.household_id, o.commitment_id, o.sequence_no,
	o.nominal_due_date, o.policy_adjusted_date, o.date_override, o.effective_due_date,
	o.weekend_policy, o.expected_amount_minor, o.expected_amount_override, o.currency_code,
	COALESCE(o.default_payment_account_id, ''), COALESCE(o.payment_account_override_id, ''),
	o.status, o.schedule_cancelled, COALESCE(o.linked_transaction_id, ''), o.reconciled_at,
	o.created_by, o.updated_by, o.created_at, o.updated_at, o.revision`

func scanOccurrence(row interface{ Scan(...any) error }) (Occurrence, error) {
	var o Occurrence
	var dateOverride sql.NullString
	var expected, expectedOverride sql.NullInt64
	var reconciled sql.NullString
	var ca, ua string
	var schedCancelled int64
	err := row.Scan(&o.ID, &o.HouseholdID, &o.CommitmentID, &o.SequenceNo,
		&o.NominalDueDate, &o.PolicyAdjustedDate, &dateOverride, &o.EffectiveDueDate,
		&o.WeekendPolicy, &expected, &expectedOverride, &o.CurrencyCode,
		&o.DefaultPaymentAccountID, &o.PaymentAccountOverrideID,
		&o.Status, &schedCancelled, &o.LinkedTransactionID, &reconciled,
		&o.CreatedBy, &o.UpdatedBy, &ca, &ua, &o.Revision)
	o.ScheduleCancelled = schedCancelled != 0
	if err != nil {
		return Occurrence{}, err
	}
	if dateOverride.Valid {
		v := dateOverride.String
		o.DateOverride = &v
	}
	if expected.Valid {
		v := expected.Int64
		o.ExpectedAmountMinor = &v
	}
	if expectedOverride.Valid {
		v := expectedOverride.Int64
		o.ExpectedAmountOverride = &v
	}
	if o.ReconciledAt, err = parseTOpt(reconciled); err != nil {
		return Occurrence{}, err
	}
	if o.CreatedAt, err = parseT(ca); err != nil {
		return Occurrence{}, err
	}
	if o.UpdatedAt, err = parseT(ua); err != nil {
		return Occurrence{}, err
	}
	return o, nil
}

func (s *Store) occurrenceByID(ctx context.Context, ex executor, householdID, id string) (Occurrence, error) {
	o, err := scanOccurrence(ex.QueryRowContext(ctx,
		`SELECT `+occurrenceCols+` FROM finance_commitment_occurrences o WHERE o.household_id = ? AND o.id = ?`,
		householdID, id))
	if errors.Is(err, errNoRows) {
		return Occurrence{}, ErrNotFound
	}
	return o, err
}

func (s *Store) listOccurrencesForCommitment(ctx context.Context, ex executor, householdID, commitmentID string) ([]Occurrence, error) {
	rows, err := ex.QueryContext(ctx,
		`SELECT `+occurrenceCols+` FROM finance_commitment_occurrences o
		 WHERE o.household_id = ? AND o.commitment_id = ?
		 ORDER BY o.sequence_no ASC`, householdID, commitmentID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Occurrence{}
	for rows.Next() {
		o, err := scanOccurrence(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, o)
	}
	return out, rows.Err()
}

// listOccurrencesInWindow returns occurrences of the given
// commitments (already visibility-filtered by the service) with an
// effective date on or before `to`, in due order.
func (s *Store) listOccurrencesForCommitments(ctx context.Context, ex executor, householdID string, commitmentIDs []string, to string) ([]Occurrence, error) {
	if len(commitmentIDs) == 0 {
		return []Occurrence{}, nil
	}
	placeholders := strings.Repeat("?,", len(commitmentIDs))
	placeholders = placeholders[:len(placeholders)-1]
	args := []any{householdID}
	for _, id := range commitmentIDs {
		args = append(args, id)
	}
	args = append(args, to)
	rows, err := ex.QueryContext(ctx,
		`SELECT `+occurrenceCols+` FROM finance_commitment_occurrences o
		 WHERE o.household_id = ? AND o.commitment_id IN (`+placeholders+`) AND o.effective_due_date <= ?
		 ORDER BY o.effective_due_date ASC, o.commitment_id ASC, o.sequence_no ASC`, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Occurrence{}
	for rows.Next() {
		o, err := scanOccurrence(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, o)
	}
	return out, rows.Err()
}

func (s *Store) insertOccurrence(ctx context.Context, ex executor, o Occurrence) error {
	_, err := ex.ExecContext(ctx, `
		INSERT INTO finance_commitment_occurrences (id, household_id, commitment_id, sequence_no,
			nominal_due_date, policy_adjusted_date, date_override, effective_due_date, weekend_policy,
			expected_amount_minor, expected_amount_override, currency_code,
			default_payment_account_id, payment_account_override_id, status, schedule_cancelled, linked_transaction_id,
			reconciled_at, created_by, updated_by, created_at, updated_at, revision)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		o.ID, o.HouseholdID, o.CommitmentID, o.SequenceNo,
		o.NominalDueDate, o.PolicyAdjustedDate, ptrStr(o.DateOverride), o.EffectiveDueDate, o.WeekendPolicy,
		nullInt64(o.ExpectedAmountMinor), nullInt64(o.ExpectedAmountOverride), o.CurrencyCode,
		nullStr(o.DefaultPaymentAccountID), nullStr(o.PaymentAccountOverrideID), o.Status, boolInt(o.ScheduleCancelled), nullStr(o.LinkedTransactionID),
		optT(o.ReconciledAt), o.CreatedBy, o.UpdatedBy, fmtT(o.CreatedAt), fmtT(o.UpdatedAt), o.Revision)
	return err
}

// updateOccurrenceRow is revision-checked; returns rows affected.
func (s *Store) updateOccurrenceRow(ctx context.Context, ex executor, o Occurrence, expectedRevision int64, userID string, now time.Time) (int64, error) {
	res, err := ex.ExecContext(ctx, `
		UPDATE finance_commitment_occurrences SET
			nominal_due_date = ?, policy_adjusted_date = ?, date_override = ?, effective_due_date = ?,
			weekend_policy = ?, expected_amount_minor = ?, expected_amount_override = ?,
			default_payment_account_id = ?, payment_account_override_id = ?, status = ?,
			schedule_cancelled = ?, linked_transaction_id = ?, reconciled_at = ?,
			updated_by = ?, updated_at = ?, revision = revision + 1
		WHERE id = ? AND household_id = ? AND revision = ?`,
		o.NominalDueDate, o.PolicyAdjustedDate, ptrStr(o.DateOverride), o.EffectiveDueDate, o.WeekendPolicy,
		nullInt64(o.ExpectedAmountMinor), nullInt64(o.ExpectedAmountOverride),
		nullStr(o.DefaultPaymentAccountID), nullStr(o.PaymentAccountOverrideID), o.Status, boolInt(o.ScheduleCancelled),
		nullStr(o.LinkedTransactionID), optT(o.ReconciledAt),
		userID, fmtT(now),
		o.ID, o.HouseholdID, expectedRevision)
	if err != nil {
		return 0, err
	}
	return res.RowsAffected()
}

func ptrStr(p *string) any {
	if p == nil {
		return nil
	}
	return *p
}

// unlinkOccurrencesForTransaction reverts any occurrence reconciled
// against a transaction that was just voided/changed (paid requires
// a valid actual transaction, ADR 0018). Returns affected parents.
func (s *Store) unlinkOccurrencesForTransaction(ctx context.Context, ex executor, householdID, transactionID, userID string, now time.Time) (int64, error) {
	res, err := ex.ExecContext(ctx, `
		UPDATE finance_commitment_occurrences
		SET status = 'upcoming', linked_transaction_id = NULL, reconciled_at = NULL,
			updated_by = ?, updated_at = ?, revision = revision + 1
		WHERE household_id = ? AND linked_transaction_id = ?`, userID, fmtT(now), householdID, transactionID)
	if err != nil {
		return 0, err
	}
	return res.RowsAffected()
}

// occurrenceForTransaction finds the occurrence (if any) linked to a transaction.
func (s *Store) occurrenceForTransaction(ctx context.Context, ex executor, householdID, transactionID string) (Occurrence, bool, error) {
	o, err := scanOccurrence(ex.QueryRowContext(ctx,
		`SELECT `+occurrenceCols+` FROM finance_commitment_occurrences o
		 WHERE o.household_id = ? AND o.linked_transaction_id = ?`, householdID, transactionID))
	if errors.Is(err, errNoRows) {
		return Occurrence{}, false, nil
	}
	if err != nil {
		return Occurrence{}, false, err
	}
	return o, true, nil
}
