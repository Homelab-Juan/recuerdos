package finance

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"sort"
	"strings"
	"time"

	"recuerdos/internal/identity"
)

// --- Financial commitments (M12, ADR 0018) ---
//
// Server-authoritative definitions and occurrences, like M11
// credit administration: mutations are online-only (the OPFS
// working set read-mirrors authorized projections for offline
// visibility). Commitments are forecasts only — they never create
// finance_transactions rows and never move balances. The actual
// payment is recorded through the existing transaction workflow
// and then explicitly linked here.

const (
	opCommitmentCreate      = "finance_commitment.create"
	opOccurrenceLink        = "finance_commitment_occurrence.link"
	commitmentHorizonMonths = 12
)

func occurrenceIDFor(commitmentID string, seq int) string {
	sum := sha256.Sum256([]byte(commitmentID + ":" + itoa(seq)))
	return hex.EncodeToString(sum[:16])
}

func itoa(n int) string {
	if n == 0 {
		return "0"
	}
	neg := n < 0
	if neg {
		n = -n
	}
	var b [12]byte
	i := len(b)
	for n > 0 {
		i--
		b[i] = byte('0' + n%10)
		n /= 10
	}
	if neg {
		i--
		b[i] = '-'
	}
	return string(b[i:])
}

// visibleCommitment loads a commitment the principal may see
// (shared, or private+owned by them) — existence-hiding otherwise.
func (s *Service) visibleCommitment(ctx context.Context, ex executor, p *identity.Principal, id string) (Commitment, error) {
	return s.store.commitmentByID(ctx, ex, p.HouseholdID, p.UserID, id)
}

func (s *Service) annotateCommitment(ctx context.Context, ex executor, p *identity.Principal, c *Commitment) error {
	if c.CategoryID != "" {
		if cat, err := s.store.categoryByID(ctx, ex, p.HouseholdID, c.CategoryID); err == nil {
			c.CategoryName = cat.Name
		}
	}
	if c.DefaultPaymentAccountID == "" {
		return nil
	}
	pa, err := s.store.accountByID(ctx, ex, p.HouseholdID, p.UserID, c.DefaultPaymentAccountID)
	if err != nil {
		if errors.Is(err, ErrNotFound) {
			return nil // invisible: identity stays internal
		}
		return err
	}
	c.DefaultPaymentAccountVisible = true
	c.DefaultPaymentAccountName = pa.Name
	return nil
}

type CreateCommitmentInput struct {
	ID                      string  `json:"id"`
	Kind                    string  `json:"kind"`
	Name                    string  `json:"name"`
	Description             string  `json:"description"`
	CategoryID              string  `json:"categoryId"`
	CurrencyCode            string  `json:"currencyCode"`
	Visibility              string  `json:"visibility"`
	DefaultPaymentAccountID string  `json:"defaultPaymentAccountId"`
	AmountMode              string  `json:"amountMode"`
	DefaultAmountMinor      *int64  `json:"defaultAmountMinor"`
	Frequency               string  `json:"frequency"`
	FirstDueDate            string  `json:"firstDueDate"`
	EndDate                 *string `json:"endDate"`
	TotalInstallments       *int    `json:"totalInstallments"`
	WeekendPolicy           string  `json:"weekendPolicy"`
	IdempotencyKey          string  `json:"-"`
}

func (s *Service) validateCommitmentFields(ctx context.Context, ex executor, p *identity.Principal, c Commitment) error {
	if c.Kind != CommitmentRecurring && c.Kind != CommitmentInstallment {
		return validationf("kind must be recurring or installment")
	}
	if !validFrequency(c.Frequency) {
		return validationf("frequency is invalid")
	}
	if !validWeekendPolicy(c.WeekendPolicy) {
		return validationf("weekendPolicy must be keep or next_working_day")
	}
	if _, err := LookupCurrency(c.CurrencyCode); err != nil {
		return err
	}
	first, err := ParseCalendarDate(c.FirstDueDate)
	if err != nil {
		return validationf("firstDueDate must be YYYY-MM-DD")
	}
	_ = first
	if c.AmountMode != AmountFixed && c.AmountMode != AmountVariable {
		return validationf("amountMode must be fixed or variable")
	}
	if c.Kind == CommitmentInstallment && c.AmountMode == AmountVariable {
		return validationf("installment plans use fixed default amounts with per-installment overrides")
	}
	if c.DefaultAmountMinor != nil && (*c.DefaultAmountMinor <= 0 || !validMagnitude(*c.DefaultAmountMinor)) {
		return validationf("defaultAmountMinor must be a positive amount")
	}
	if c.Kind == CommitmentRecurring && c.AmountMode == AmountFixed && c.DefaultAmountMinor == nil {
		return validationf("defaultAmountMinor is required for a fixed recurring payment")
	}
	if c.Kind == CommitmentRecurring {
		if c.TotalInstallments != nil {
			return validationf("totalInstallments is only valid for installment plans")
		}
		if c.EndDate != nil {
			end, err := ParseCalendarDate(*c.EndDate)
			if err != nil {
				return validationf("endDate must be YYYY-MM-DD")
			}
			if FormatCalendarDate(end) < c.FirstDueDate {
				return validationf("endDate must not be before firstDueDate")
			}
		}
	}
	if c.Kind == CommitmentInstallment {
		if c.TotalInstallments == nil || *c.TotalInstallments < 1 || *c.TotalInstallments > maxOccurrenceSteps {
			return validationf("totalInstallments must be between 1 and %d", maxOccurrenceSteps)
		}
		if c.EndDate != nil {
			return validationf("endDate is only valid for recurring payments")
		}
	}
	if strings.TrimSpace(c.DefaultPaymentAccountID) != "" {
		if _, err := s.validatePaymentAccount(ctx, ex, p, c.ID, c.DefaultPaymentAccountID, c.CurrencyCode); err != nil {
			return err
		}
	}
	if strings.TrimSpace(c.CategoryID) != "" {
		cat, err := s.store.categoryByID(ctx, ex, p.HouseholdID, strings.TrimSpace(c.CategoryID))
		if err != nil {
			return validationf("categoryId is unknown")
		}
		if cat.Kind != KindExpense && cat.Kind != KindBoth {
			return validationf("categoryId must be an expense category")
		}
		if cat.ArchivedAt != nil {
			return validationf("category is archived")
		}
	}
	return nil
}

func (s *Service) CreateCommitment(ctx context.Context, p *identity.Principal, in CreateCommitmentInput) (Commitment, bool, error) {
	if strings.TrimSpace(in.IdempotencyKey) == "" {
		return Commitment{}, false, ErrIdempotencyKeyReq
	}
	name, err := cleanName(in.Name, "name", 120)
	if err != nil {
		return Commitment{}, false, err
	}
	desc, err := cleanDescription(in.Description)
	if err != nil {
		return Commitment{}, false, err
	}
	vis := strings.TrimSpace(in.Visibility)
	if vis == "" {
		vis = VisibilityShared
	}
	if vis != VisibilityShared && vis != VisibilityPrivate {
		return Commitment{}, false, validationf("visibility must be shared or private")
	}
	currency := strings.TrimSpace(in.CurrencyCode)
	if currency == "" {
		currency = HouseholdCurrency
	}
	currency = strings.ToUpper(currency)
	mode := strings.TrimSpace(in.AmountMode)
	if mode == "" {
		mode = AmountFixed
	}
	policy := strings.TrimSpace(in.WeekendPolicy)
	if policy == "" {
		policy = WeekendKeep
	}
	id, err := cleanClientID(in.ID)
	if err != nil {
		return Commitment{}, false, err
	}
	if err := s.validateCommitmentFields(ctx, s.db, p, Commitment{
		ID: id, Kind: in.Kind, CurrencyCode: currency, AmountMode: mode,
		DefaultAmountMinor: in.DefaultAmountMinor, Frequency: in.Frequency,
		FirstDueDate: in.FirstDueDate, EndDate: in.EndDate,
		TotalInstallments: in.TotalInstallments, WeekendPolicy: policy,
		DefaultPaymentAccountID: strings.TrimSpace(in.DefaultPaymentAccountID),
		CategoryID:              strings.TrimSpace(in.CategoryID),
	}); err != nil {
		return Commitment{}, false, err
	}
	fp := fingerprintOf(struct {
		ID         string  `json:"id"`
		Kind       string  `json:"kind"`
		Name       string  `json:"name"`
		Desc       string  `json:"description"`
		Category   string  `json:"categoryId"`
		Currency   string  `json:"currencyCode"`
		Visibility string  `json:"visibility"`
		Acct       string  `json:"defaultPaymentAccountId"`
		Mode       string  `json:"amountMode"`
		Amount     *int64  `json:"defaultAmountMinor"`
		Freq       string  `json:"frequency"`
		First      string  `json:"firstDueDate"`
		End        *string `json:"endDate"`
		Total      *int    `json:"totalInstallments"`
		Policy     string  `json:"weekendPolicy"`
	}{strings.TrimSpace(in.ID), in.Kind, name, desc, strings.TrimSpace(in.CategoryID), currency, vis,
		strings.TrimSpace(in.DefaultPaymentAccountID), mode, in.DefaultAmountMinor,
		in.Frequency, in.FirstDueDate, in.EndDate, in.TotalInstallments, policy})
	if prevID, err := s.beginIdempotent(ctx, p, opCommitmentCreate, in.IdempotencyKey, fp); err != nil {
		return Commitment{}, false, err
	} else if prevID != "" {
		c, err := s.visibleCommitment(ctx, s.db, p, prevID)
		if err != nil {
			return Commitment{}, false, err
		}
		if err := s.annotateCommitment(ctx, s.db, p, &c); err != nil {
			return Commitment{}, false, err
		}
		return c, true, nil
	}
	now := s.now()
	c := Commitment{
		ID: id, HouseholdID: p.HouseholdID, Kind: in.Kind, Name: name, Description: desc,
		CategoryID: strings.TrimSpace(in.CategoryID), CurrencyCode: currency,
		Visibility: vis, DefaultPaymentAccountID: strings.TrimSpace(in.DefaultPaymentAccountID),
		AmountMode: mode, DefaultAmountMinor: in.DefaultAmountMinor,
		Frequency: in.Frequency, FirstDueDate: in.FirstDueDate, EndDate: in.EndDate,
		TotalInstallments: in.TotalInstallments, WeekendPolicy: policy,
		Status: CommitmentActive, CreatedBy: p.UserID, UpdatedBy: p.UserID,
		CreatedAt: now, UpdatedAt: now, Revision: 1,
	}
	if vis == VisibilityPrivate {
		c.OwnerUserID = p.UserID
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return Commitment{}, false, err
	}
	defer tx.Rollback() //nolint:errcheck
	if err := s.validateCommitmentFields(ctx, tx, p, c); err != nil {
		return Commitment{}, false, err
	}
	if err := s.store.insertCommitment(ctx, tx, c); err != nil {
		if isUniqueViolation(err) {
			return Commitment{}, false, ErrIDConflict
		}
		return Commitment{}, false, err
	}
	if _, err := s.ensureOccurrencesTx(ctx, tx, p, c); err != nil {
		return Commitment{}, false, err
	}
	if err := s.auditTx(ctx, tx, p, EventCommitmentCreated, c.ID, c.Visibility); err != nil {
		return Commitment{}, false, err
	}
	if err := tx.Commit(); err != nil {
		return Commitment{}, false, err
	}
	if err := s.finishIdempotent(ctx, p, opCommitmentCreate, in.IdempotencyKey, fp, c.ID); err != nil {
		return Commitment{}, false, err
	}
	if err := s.annotateCommitment(ctx, s.db, p, &c); err != nil {
		return Commitment{}, false, err
	}
	return c, false, nil
}

type UpdateCommitmentInput struct {
	Name                    *string `json:"name"`
	Description             *string `json:"description"`
	CategoryID              *string `json:"categoryId"`
	DefaultPaymentAccountID *string `json:"defaultPaymentAccountId"`
	AmountMode              *string `json:"amountMode"`
	DefaultAmountMinor      *int64  `json:"defaultAmountMinor"`
	ClearDefaultAmount      bool    `json:"clearDefaultAmount"`
	Frequency               *string `json:"frequency"`
	FirstDueDate            *string `json:"firstDueDate"`
	EndDate                 *string `json:"endDate"`
	ClearEndDate            bool    `json:"clearEndDate"`
	TotalInstallments       *int    `json:"totalInstallments"`
	WeekendPolicy           *string `json:"weekendPolicy"`
	Status                  *string `json:"status"`
	ExpectedRevision        int64   `json:"expectedRevision"`
}

// UpdateCommitment merges the patch over the stored row, validates
// the merged configuration, and reconciles only mutable (unresolved,
// not-yet-past) occurrences: paid/skipped/cancelled and past-due
// occurrences are historical and never rewritten.
func (s *Service) UpdateCommitment(ctx context.Context, p *identity.Principal, id string, in UpdateCommitmentInput) (Commitment, error) {
	if in.ExpectedRevision < 1 {
		return Commitment{}, validationf("expectedRevision is required")
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return Commitment{}, err
	}
	defer tx.Rollback() //nolint:errcheck
	cur, err := s.visibleCommitment(ctx, tx, p, id)
	if err != nil {
		return Commitment{}, err
	}
	next := cur
	next.DefaultPaymentAccountVisible = false
	next.DefaultPaymentAccountName = ""
	next.CategoryName = ""
	if in.Name != nil {
		name, err := cleanName(*in.Name, "name", 120)
		if err != nil {
			return Commitment{}, err
		}
		next.Name = name
	}
	if in.Description != nil {
		desc, err := cleanDescription(*in.Description)
		if err != nil {
			return Commitment{}, err
		}
		next.Description = desc
	}
	if in.CategoryID != nil {
		next.CategoryID = strings.TrimSpace(*in.CategoryID)
	}
	if in.DefaultPaymentAccountID != nil {
		next.DefaultPaymentAccountID = strings.TrimSpace(*in.DefaultPaymentAccountID)
	}
	if in.AmountMode != nil {
		next.AmountMode = strings.TrimSpace(*in.AmountMode)
	}
	if in.ClearDefaultAmount {
		next.DefaultAmountMinor = nil
	} else if in.DefaultAmountMinor != nil {
		next.DefaultAmountMinor = in.DefaultAmountMinor
	}
	if in.Frequency != nil {
		next.Frequency = strings.TrimSpace(*in.Frequency)
	}
	if in.FirstDueDate != nil {
		next.FirstDueDate = strings.TrimSpace(*in.FirstDueDate)
	}
	if in.ClearEndDate {
		next.EndDate = nil
	} else if in.EndDate != nil {
		next.EndDate = in.EndDate
	}
	if in.TotalInstallments != nil {
		next.TotalInstallments = in.TotalInstallments
	}
	if in.WeekendPolicy != nil {
		next.WeekendPolicy = strings.TrimSpace(*in.WeekendPolicy)
	}
	if in.Status != nil {
		st := strings.TrimSpace(*in.Status)
		switch st {
		case CommitmentActive, CommitmentInactive, CommitmentCancelled:
			next.Status = st
		default:
			return Commitment{}, validationf("status must be active, inactive or cancelled")
		}
	}
	if cur.Status == CommitmentCompleted && next.Status == CommitmentActive {
		// Reopening a completed plan is allowed only by reactivating;
		// its resolved occurrences stay resolved.
		next.Status = CommitmentActive
	}
	if err := s.validateCommitmentFields(ctx, tx, p, next); err != nil {
		return Commitment{}, err
	}
	now := s.now()
	n, err := s.store.updateCommitmentRow(ctx, tx, next, in.ExpectedRevision, p.UserID, now)
	if err != nil {
		return Commitment{}, err
	}
	if n == 0 {
		reloaded, rerr := s.visibleCommitment(ctx, tx, p, id)
		if rerr != nil {
			return Commitment{}, rerr
		}
		return Commitment{}, &RevisionConflictError{CurrentRevision: reloaded.Revision}
	}
	next.Revision = cur.Revision + 1
	next.UpdatedBy = p.UserID
	next.UpdatedAt = now
	if _, err := s.ensureOccurrencesTx(ctx, tx, p, next); err != nil {
		return Commitment{}, err
	}
	if err := s.auditTx(ctx, tx, p, EventCommitmentUpdated, id, next.Visibility); err != nil {
		return Commitment{}, err
	}
	if err := tx.Commit(); err != nil {
		return Commitment{}, err
	}
	if err := s.annotateCommitment(ctx, s.db, p, &next); err != nil {
		return Commitment{}, err
	}
	return next, nil
}

func (s *Service) ListCommitments(ctx context.Context, p *identity.Principal) ([]Commitment, error) {
	if err := s.ensureAllCommitments(ctx, p); err != nil {
		return nil, err
	}
	out, err := s.store.listCommitments(ctx, p.HouseholdID, p.UserID)
	if err != nil {
		return nil, err
	}
	for i := range out {
		if err := s.annotateCommitment(ctx, s.db, p, &out[i]); err != nil {
			return nil, err
		}
	}
	return out, nil
}

func (s *Service) GetCommitment(ctx context.Context, p *identity.Principal, id string) (Commitment, error) {
	c, err := s.visibleCommitment(ctx, s.db, p, id)
	if err != nil {
		return Commitment{}, err
	}
	if c.Status == CommitmentActive {
		if err := s.ensureCommitment(ctx, p, c); err != nil {
			return Commitment{}, err
		}
		c, err = s.visibleCommitment(ctx, s.db, p, id)
		if err != nil {
			return Commitment{}, err
		}
	}
	if err := s.annotateCommitment(ctx, s.db, p, &c); err != nil {
		return Commitment{}, err
	}
	return c, nil
}

// ensureAllCommitments generates/reconciles occurrences for every
// visible active commitment (Finance initialization / visibility /
// refresh reconciliation point — no timers, no background runs).
func (s *Service) ensureAllCommitments(ctx context.Context, p *identity.Principal) error {
	cs, err := s.store.listCommitments(ctx, p.HouseholdID, p.UserID)
	if err != nil {
		return err
	}
	for _, c := range cs {
		if c.Status != CommitmentActive {
			continue
		}
		if err := s.ensureCommitment(ctx, p, c); err != nil {
			return err
		}
	}
	return nil
}

func (s *Service) ensureCommitment(ctx context.Context, p *identity.Principal, c Commitment) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback() //nolint:errcheck
	if _, err := s.ensureOccurrencesTx(ctx, tx, p, c); err != nil {
		return err
	}
	return tx.Commit()
}

// occurrenceMutable reports whether schedule reconciliation may
// rewrite this occurrence: unresolved and not in the past.
func occurrenceMutable(o Occurrence, today string) bool {
	return o.Status == OccurrenceUpcoming && o.EffectiveDueDate >= today
}

func occurrenceResolved(o Occurrence) bool {
	return o.Status == OccurrencePaid || o.Status == OccurrenceSkipped || o.Status == OccurrenceCancelled
}

// ensureOccurrencesTx deterministically (re)generates a commitment's
// occurrences inside ex: installment plans get exactly their finite
// sequences; recurring payments get sequences up to a bounded
// rolling 12-month horizon (or their end date). Mutable occurrences
// pick up current nominal/policy/amount/account snapshots while
// preserving individual overrides; resolved and past occurrences
// are never rewritten. Returns the resulting occurrences.
func (s *Service) ensureOccurrencesTx(ctx context.Context, ex executor, p *identity.Principal, c Commitment) ([]Occurrence, error) {
	todayT := s.today()
	today := FormatCalendarDate(todayT)
	first, err := ParseCalendarDate(c.FirstDueDate)
	if err != nil {
		return nil, err
	}
	var target int
	startSeq := 1
	if c.Kind == CommitmentInstallment {
		if c.TotalInstallments != nil {
			target = *c.TotalInstallments
		}
	} else {
		limit := commitmentHorizonEnd(todayT)
		if c.EndDate != nil {
			if end, err := ParseCalendarDate(*c.EndDate); err == nil && end.Before(limit) {
				limit = end
			}
		}
		target = nominalOnOrBefore(first, c.Frequency, limit)
		// Bound materialized rows, not the sequence arithmetic: only
		// sequences from ~400 days ago enter the stored schedule, so
		// a long-lived weekly commitment anchored years ago still
		// generates its current/future occurrences (review M12.7 #6).
		startSeq = firstSequenceOnOrAfter(first, c.Frequency, todayT.AddDate(0, 0, -400))
		if startSeq > target {
			startSeq = target + 1
		}
	}
	existing, err := s.store.listOccurrencesForCommitment(ctx, ex, p.HouseholdID, c.ID)
	if err != nil {
		return nil, err
	}
	bySeq := map[int]Occurrence{}
	for _, o := range existing {
		bySeq[o.SequenceNo] = o
	}
	now := s.now()
	generate := c.Status == CommitmentActive
	for seq := startSeq; seq <= target; seq++ {
		nominalT := NominalDateForSequence(first, c.Frequency, seq)
		nominal := FormatCalendarDate(nominalT)
		adjustedT := AdjustWeekend(nominalT, c.WeekendPolicy)
		if o, ok := bySeq[seq]; ok {
			// Schedule-cancelled rows (plan shrunk / end moved in)
			// revive when the schedule grows back over them;
			// explicit owner cancellations stay permanent.
			revived := false
			if occurrenceResolved(o) {
				if !(generate && o.Status == OccurrenceCancelled && o.ScheduleCancelled) {
					continue
				}
				o.Status = OccurrenceUpcoming
				o.ScheduleCancelled = false
				revived = true
			} else if !generate || !occurrenceMutable(o, today) {
				continue
			}
			// Amount/account snapshots follow the commitment unless
			// an individual override exists (override fields win
			// in ExpectedAmount()/EffectivePaymentAccountID()).
			// Only write when a snapshot actually changed:
			// reconciliation runs on reads and must never churn
			// revisions (that would conflict with user edits).
			adjustedStr := FormatCalendarDate(adjustedT)
			effective := EffectiveDate(adjustedT, o.DateOverride)
			changed := revived ||
				o.NominalDueDate != nominal ||
				o.PolicyAdjustedDate != adjustedStr ||
				o.WeekendPolicy != c.WeekendPolicy ||
				o.EffectiveDueDate != effective ||
				!int64PtrEqual(o.ExpectedAmountMinor, c.DefaultAmountMinor) ||
				o.DefaultPaymentAccountID != c.DefaultPaymentAccountID ||
				o.CurrencyCode != c.CurrencyCode
			if !changed {
				continue
			}
			o.NominalDueDate = nominal
			o.PolicyAdjustedDate = adjustedStr
			o.WeekendPolicy = c.WeekendPolicy
			o.EffectiveDueDate = effective
			o.ExpectedAmountMinor = c.DefaultAmountMinor
			o.DefaultPaymentAccountID = c.DefaultPaymentAccountID
			o.CurrencyCode = c.CurrencyCode
			if _, err := s.updateOccurrence(ctx, ex, o, p); err != nil {
				return nil, err
			}
			bySeq[seq] = o
			continue
		}
		if !generate {
			continue
		}
		o := Occurrence{
			ID: occurrenceIDFor(c.ID, seq), HouseholdID: p.HouseholdID,
			CommitmentID: c.ID, SequenceNo: seq,
			NominalDueDate: nominal, PolicyAdjustedDate: FormatCalendarDate(adjustedT),
			EffectiveDueDate:        FormatCalendarDate(adjustedT),
			WeekendPolicy:           c.WeekendPolicy,
			ExpectedAmountMinor:     c.DefaultAmountMinor,
			CurrencyCode:            c.CurrencyCode,
			DefaultPaymentAccountID: c.DefaultPaymentAccountID,
			Status:                  OccurrenceUpcoming,
			CreatedBy:               p.UserID, UpdatedBy: p.UserID,
			CreatedAt: now, UpdatedAt: now, Revision: 1,
		}
		if err := s.store.insertOccurrence(ctx, ex, o); err != nil {
			if isUniqueViolation(err) {
				continue // a concurrent tab already generated it
			}
			return nil, err
		}
		bySeq[seq] = o
	}
	// Sequences beyond a shrunken schedule: cancel mutable ones;
	// resolved/past history is preserved verbatim.
	for seq, o := range bySeq {
		if seq <= target || seq < startSeq || occurrenceResolved(o) || !occurrenceMutable(o, today) {
			continue
		}
		o.Status = OccurrenceCancelled
		o.ScheduleCancelled = true
		if _, err := s.updateOccurrence(ctx, ex, o, p); err != nil {
			return nil, err
		}
		bySeq[seq] = o
	}
	// Installment completion / recurring end completion: derived
	// from every scheduled occurrence being resolved, stored once.
	if c.Status == CommitmentActive && target > 0 {
		// Every stored occurrence must be resolved — including
		// preserved past occurrences beyond a shrunken target,
		// which are still owed money (review M12.7 #4).
		allResolved := len(bySeq) > 0
		for _, o := range bySeq {
			if !occurrenceResolved(o) {
				allResolved = false
				break
			}
		}
		complete := false
		if allResolved {
			if c.Kind == CommitmentInstallment {
				complete = true
			} else if c.EndDate != nil {
				if end, err := ParseCalendarDate(*c.EndDate); err == nil && todayT.After(end) {
					complete = true
				}
			}
		}
		if complete {
			updated := c
			updated.Status = CommitmentCompleted
			// No revision check here: generation is internal
			// reconciliation, not a user edit. Use the row's own
			// current revision as the expected one.
			if _, err := s.store.updateCommitmentRow(ctx, ex, updated, c.Revision, p.UserID, now); err != nil {
				// A racing user edit bumped the revision; leave
				// completion to the next reconciliation pass.
				return nil, nil
			}
		}
	}
	out := make([]Occurrence, 0, len(bySeq))
	for _, o := range bySeq {
		out = append(out, o)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].SequenceNo < out[j].SequenceNo })
	return out, nil
}

// updateOccurrence writes one occurrence row inside ex (no revision
// semantics of its own beyond the row update's expected revision,
// which the caller manages for user edits).
func (s *Service) updateOccurrence(ctx context.Context, ex executor, o Occurrence, p *identity.Principal) (Occurrence, error) {
	now := s.now()
	o.UpdatedBy = p.UserID
	o.UpdatedAt = now
	n, err := s.store.updateOccurrenceRow(ctx, ex, o, o.Revision, p.UserID, now)
	if err != nil {
		return Occurrence{}, err
	}
	if n == 0 {
		reloaded, rerr := s.store.occurrenceByID(ctx, ex, p.HouseholdID, o.ID)
		if rerr != nil {
			return Occurrence{}, rerr
		}
		return Occurrence{}, &RevisionConflictError{CurrentRevision: reloaded.Revision}
	}
	o.Revision++
	return o, nil
}

// maybeCompleteCommitment marks an installment completed when all
// of its occurrences are resolved (called after link/skip/unlink).
func (s *Service) maybeCompleteCommitment(ctx context.Context, ex executor, p *identity.Principal, c Commitment) error {
	if c.Kind != CommitmentInstallment || c.Status != CommitmentActive || c.TotalInstallments == nil {
		return nil
	}
	occs, err := s.store.listOccurrencesForCommitment(ctx, ex, p.HouseholdID, c.ID)
	if err != nil {
		return err
	}
	if len(occs) < *c.TotalInstallments {
		return nil
	}
	for _, o := range occs {
		if !occurrenceResolved(o) {
			return nil // includes preserved past-due rows beyond the total
		}
	}
	updated := c
	updated.Status = CommitmentCompleted
	_, err = s.store.updateCommitmentRow(ctx, ex, updated, c.Revision, p.UserID, s.now())
	return err
}

// annotateOccurrence fills the per-viewer projection: commitment
// identity, gated funding account, display status, attention
// reasons, and the derived actual payment (visible transactions
// only — an invisible linked transaction reveals nothing but the
// paid state). Potential-match detection is left to callers that
// load candidates (forecast / occurrence detail).
func (s *Service) annotateOccurrence(ctx context.Context, ex executor, p *identity.Principal, o *Occurrence, c Commitment) error {
	o.CommitmentKind = c.Kind
	o.CommitmentName = c.Name
	o.CategoryID = c.CategoryID
	if c.CategoryID != "" {
		if cat, err := s.store.categoryByID(ctx, ex, p.HouseholdID, c.CategoryID); err == nil {
			o.CategoryName = cat.Name
		}
	}
	today := FormatCalendarDate(s.today())
	switch {
	case o.Status != OccurrenceUpcoming:
		o.DisplayStatus = o.Status
	case o.EffectiveDueDate < today:
		o.DisplayStatus = "overdue"
	case o.EffectiveDueDate == today:
		o.DisplayStatus = "due"
	default:
		o.DisplayStatus = "upcoming"
	}
	reasons := []string{}
	if o.Status == OccurrenceUpcoming {
		acctID := o.EffectivePaymentAccountID()
		if strings.TrimSpace(acctID) == "" {
			reasons = append(reasons, "unassigned_account")
		} else {
			pa, err := s.store.accountByID(ctx, ex, p.HouseholdID, p.UserID, acctID)
			switch {
			case err == nil && pa.IsCredit():
				// A credit account is never a funding account
				// (defensive: legacy/corrupt rows annotate as
				// unassigned instead of vanishing from forecasts).
				reasons = append(reasons, "unassigned_account")
			case err == nil && pa.ArchivedAt == nil:
				o.PaymentAccountAssigned = true
				o.PaymentAccountVisible = true
				o.PaymentAccountID = pa.ID
				o.PaymentAccountName = pa.Name
			case err == nil: // archived: no longer a usable funding account
				reasons = append(reasons, "unassigned_account")
			case errors.Is(err, ErrNotFound):
				if _, ierr := s.store.accountByIDInternal(ctx, ex, p.HouseholdID, acctID); ierr == nil {
					reasons = append(reasons, "invisible_account")
					o.PaymentAccountVisible = false
				} else {
					reasons = append(reasons, "unassigned_account")
				}
			default:
				return err
			}
		}
		if o.ExpectedAmount() == nil {
			reasons = append(reasons, "unknown_amount")
		}
	}
	o.NeedsAttention = o.Status == OccurrenceUpcoming && len(reasons) > 0
	o.AttentionReasons = reasons
	if o.LinkedTransactionID != "" {
		if tx, err := s.store.transactionByID(ctx, ex, p.HouseholdID, p.UserID, o.LinkedTransactionID); err == nil {
			amt := tx.AmountMinor
			if amt < 0 {
				amt = -amt
			}
			o.ActualAmountMinor = &amt
			o.ActualTransactionDate = tx.TransactionDate
			o.ActualDescription = tx.Description
		}
	}
	return nil
}

// ListOccurrences returns the viewer's occurrences in [from, to]
// (defaults: last 365 days through the generation horizon),
// generating due schedules first.
func (s *Service) ListOccurrences(ctx context.Context, p *identity.Principal, commitmentID, from, to string) ([]Occurrence, error) {
	todayT := s.today()
	if commitmentID != "" {
		c, err := s.visibleCommitment(ctx, s.db, p, commitmentID)
		if err != nil {
			return nil, err
		}
		if c.Status == CommitmentActive {
			if err := s.ensureCommitment(ctx, p, c); err != nil {
				return nil, err
			}
		}
	} else if err := s.ensureAllCommitments(ctx, p); err != nil {
		return nil, err
	}
	if from == "" {
		from = FormatCalendarDate(todayT.AddDate(0, 0, -365))
	}
	if to == "" {
		to = FormatCalendarDate(commitmentHorizonEnd(todayT))
	}
	if _, err := ParseCalendarDate(from); err != nil {
		return nil, validationf("from must be YYYY-MM-DD")
	}
	if _, err := ParseCalendarDate(to); err != nil {
		return nil, validationf("to must be YYYY-MM-DD")
	}
	if from > to {
		return nil, validationf("from must not be after to")
	}
	commitments, err := s.store.listCommitments(ctx, p.HouseholdID, p.UserID)
	if err != nil {
		return nil, err
	}
	byID := map[string]Commitment{}
	ids := []string{}
	for _, c := range commitments {
		if commitmentID != "" && c.ID != commitmentID {
			continue
		}
		byID[c.ID] = c
		ids = append(ids, c.ID)
	}
	occs, err := s.store.listOccurrencesForCommitments(ctx, s.db, p.HouseholdID, ids, to)
	if err != nil {
		return nil, err
	}
	out := []Occurrence{}
	for i := range occs {
		o := occs[i]
		if o.EffectiveDueDate < from {
			continue
		}
		if err := s.annotateOccurrence(ctx, s.db, p, &o, byID[o.CommitmentID]); err != nil {
			return nil, err
		}
		out = append(out, o)
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].EffectiveDueDate != out[j].EffectiveDueDate {
			return out[i].EffectiveDueDate < out[j].EffectiveDueDate
		}
		if out[i].CommitmentID != out[j].CommitmentID {
			return out[i].CommitmentID < out[j].CommitmentID
		}
		return out[i].SequenceNo < out[j].SequenceNo
	})
	return out, nil
}

func (s *Service) visibleOccurrence(ctx context.Context, ex executor, p *identity.Principal, id string) (Occurrence, Commitment, error) {
	o, err := s.store.occurrenceByID(ctx, ex, p.HouseholdID, id)
	if err != nil {
		return Occurrence{}, Commitment{}, err
	}
	c, err := s.visibleCommitment(ctx, ex, p, o.CommitmentID)
	if err != nil {
		return Occurrence{}, Commitment{}, err
	}
	return o, c, nil
}

func (s *Service) GetOccurrence(ctx context.Context, p *identity.Principal, id string) (Occurrence, error) {
	o, c, err := s.visibleOccurrence(ctx, s.db, p, id)
	if err != nil {
		return Occurrence{}, err
	}
	if err := s.annotateOccurrence(ctx, s.db, p, &o, c); err != nil {
		return Occurrence{}, err
	}
	if o.Status == OccurrenceUpcoming {
		if sug, err := s.suggestions(ctx, p, o, c); err == nil && len(sug) > 0 {
			o.PotentialMatch = true
		}
	}
	return o, nil
}

type UpdateOccurrenceInput struct {
	ExpectedDateOverride *string `json:"expectedDateOverride"`
	ClearDateOverride    bool    `json:"clearDateOverride"`
	ExpectedAmountMinor  *int64  `json:"expectedAmountMinor"`
	ClearExpectedAmount  bool    `json:"clearExpectedAmount"`
	PaymentAccountID     *string `json:"paymentAccountId"`
	ExpectedRevision     int64   `json:"expectedRevision"`
}

// UpdateOccurrence edits one unresolved occurrence independently:
// date override, expected-amount override, funding-account
// override. Siblings are never touched.
func (s *Service) UpdateOccurrence(ctx context.Context, p *identity.Principal, id string, in UpdateOccurrenceInput) (Occurrence, error) {
	if in.ExpectedRevision < 1 {
		return Occurrence{}, validationf("expectedRevision is required")
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return Occurrence{}, err
	}
	defer tx.Rollback() //nolint:errcheck
	o, c, err := s.visibleOccurrence(ctx, tx, p, id)
	if err != nil {
		return Occurrence{}, err
	}
	if o.Status != OccurrenceUpcoming {
		return Occurrence{}, ErrInvalidState
	}
	if in.ClearDateOverride {
		o.DateOverride = nil
	} else if in.ExpectedDateOverride != nil {
		d := strings.TrimSpace(*in.ExpectedDateOverride)
		if _, err := ParseCalendarDate(d); err != nil {
			return Occurrence{}, validationf("expectedDateOverride must be YYYY-MM-DD")
		}
		o.DateOverride = &d
	}
	if in.ClearExpectedAmount {
		o.ExpectedAmountOverride = nil
	} else if in.ExpectedAmountMinor != nil {
		if *in.ExpectedAmountMinor <= 0 || !validMagnitude(*in.ExpectedAmountMinor) {
			return Occurrence{}, validationf("expectedAmountMinor must be a positive amount")
		}
		v := *in.ExpectedAmountMinor
		o.ExpectedAmountOverride = &v
	}
	if in.PaymentAccountID != nil {
		acct := strings.TrimSpace(*in.PaymentAccountID)
		if acct == "" {
			o.PaymentAccountOverrideID = ""
		} else {
			if _, err := s.validatePaymentAccount(ctx, tx, p, c.ID, acct, o.CurrencyCode); err != nil {
				return Occurrence{}, err
			}
			o.PaymentAccountOverrideID = acct
		}
	}
	adjusted, err := ParseCalendarDate(o.PolicyAdjustedDate)
	if err != nil {
		return Occurrence{}, err
	}
	o.EffectiveDueDate = EffectiveDate(adjusted, o.DateOverride)
	updated, err := s.updateOccurrenceRevisionChecked(ctx, tx, o, in.ExpectedRevision, p)
	if err != nil {
		return Occurrence{}, err
	}
	if err := s.auditTx(ctx, tx, p, EventOccurrenceUpdated, id, c.Visibility); err != nil {
		return Occurrence{}, err
	}
	if err := tx.Commit(); err != nil {
		return Occurrence{}, err
	}
	if err := s.annotateOccurrence(ctx, s.db, p, &updated, c); err != nil {
		return Occurrence{}, err
	}
	return updated, nil
}

func (s *Service) updateOccurrenceRevisionChecked(ctx context.Context, ex executor, o Occurrence, expected int64, p *identity.Principal) (Occurrence, error) {
	now := s.now()
	n, err := s.store.updateOccurrenceRow(ctx, ex, o, expected, p.UserID, now)
	if err != nil {
		return Occurrence{}, err
	}
	if n == 0 {
		reloaded, rerr := s.store.occurrenceByID(ctx, ex, p.HouseholdID, o.ID)
		if rerr != nil {
			return Occurrence{}, rerr
		}
		return Occurrence{}, &RevisionConflictError{CurrentRevision: reloaded.Revision}
	}
	o.Revision = expected + 1
	o.UpdatedBy = p.UserID
	o.UpdatedAt = now
	return o, nil
}

// ResolveOccurrence marks an unresolved occurrence skipped or
// cancelled (both excluded from the forecast; history retained).
func (s *Service) ResolveOccurrence(ctx context.Context, p *identity.Principal, id, action string, expectedRevision int64) (Occurrence, error) {
	if expectedRevision < 1 {
		return Occurrence{}, validationf("expectedRevision is required")
	}
	var status string
	switch action {
	case "skip":
		status = OccurrenceSkipped
	case "cancel":
		status = OccurrenceCancelled
	default:
		return Occurrence{}, validationf("action must be skip or cancel")
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return Occurrence{}, err
	}
	defer tx.Rollback() //nolint:errcheck
	o, c, err := s.visibleOccurrence(ctx, tx, p, id)
	if err != nil {
		return Occurrence{}, err
	}
	if o.Status != OccurrenceUpcoming {
		return Occurrence{}, ErrInvalidState
	}
	o.Status = status
	updated, err := s.updateOccurrenceRevisionChecked(ctx, tx, o, expectedRevision, p)
	if err != nil {
		return Occurrence{}, err
	}
	if err := s.maybeCompleteCommitment(ctx, tx, p, c); err != nil {
		return Occurrence{}, err
	}
	if err := s.auditTx(ctx, tx, p, EventOccurrenceResolved, id, c.Visibility); err != nil {
		return Occurrence{}, err
	}
	if err := tx.Commit(); err != nil {
		return Occurrence{}, err
	}
	if err := s.annotateOccurrence(ctx, s.db, p, &updated, c); err != nil {
		return Occurrence{}, err
	}
	return updated, nil
}

// LinkOccurrenceTransaction explicitly reconciles an actual expense
// transaction against an occurrence. The transaction must already
// exist through the normal Finance workflow (possibly synced from
// the offline outbox); linking never creates money movement. The
// expected amount stays frozen for variance display; the forecast
// drops the reservation because the occurrence leaves "upcoming".
func (s *Service) LinkOccurrenceTransaction(ctx context.Context, p *identity.Principal, id, transactionID, idempotencyKey string, expectedRevision int64) (Occurrence, bool, error) {
	if strings.TrimSpace(idempotencyKey) == "" {
		return Occurrence{}, false, ErrIdempotencyKeyReq
	}
	if expectedRevision < 1 {
		return Occurrence{}, false, validationf("expectedRevision is required")
	}
	transactionID = strings.TrimSpace(transactionID)
	if transactionID == "" {
		return Occurrence{}, false, validationf("transactionId is required")
	}
	fp := fingerprintOf(struct {
		Occurrence  string `json:"occurrenceId"`
		Transaction string `json:"transactionId"`
		Expected    int64  `json:"expectedRevision"`
	}{id, transactionID, expectedRevision})
	if prevID, err := s.beginIdempotent(ctx, p, opOccurrenceLink, idempotencyKey, fp); err != nil {
		return Occurrence{}, false, err
	} else if prevID != "" {
		o, err := s.GetOccurrence(ctx, p, prevID)
		return o, err == nil, err
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return Occurrence{}, false, err
	}
	defer tx.Rollback() //nolint:errcheck
	o, c, err := s.visibleOccurrence(ctx, tx, p, id)
	if err != nil {
		return Occurrence{}, false, err
	}
	if o.Status != OccurrenceUpcoming {
		return Occurrence{}, false, ErrInvalidState
	}
	ttx, err := s.store.transactionByID(ctx, tx, p.HouseholdID, p.UserID, transactionID)
	if err != nil {
		return Occurrence{}, false, validationf("transactionId is unknown")
	}
	// The actual payment is normally an expense; a negative
	// transfer leg is also accepted so a commitment that models a
	// card payment can reconcile against its settlement transfer
	// (the forecast still counts the M11 statement itself — do not
	// model statement payments as commitments, ADR 0018).
	if ttx.VoidedAt != nil || (ttx.Type != TxnExpense && ttx.Type != TxnTransferLeg) || ttx.AmountMinor >= 0 {
		return Occurrence{}, false, validationf("transactionId must be a non-voided expense (money out)")
	}
	if ttx.CurrencyCode != o.CurrencyCode {
		return Occurrence{}, false, validationf("transaction currency must match the commitment currency")
	}
	effAcct := o.EffectivePaymentAccountID()
	if effAcct != "" {
		if _, serr := s.store.accountByIDInternal(ctx, tx, p.HouseholdID, effAcct); serr == nil && ttx.AccountID != effAcct {
			return Occurrence{}, false, validationf("transaction account must match the occurrence funding account")
		}
	}
	if _, linked, err := s.store.occurrenceForTransaction(ctx, tx, p.HouseholdID, transactionID); err != nil {
		return Occurrence{}, false, err
	} else if linked {
		return Occurrence{}, false, validationf("transaction is already linked to another occurrence")
	}
	now := s.now()
	o.Status = OccurrencePaid
	o.LinkedTransactionID = transactionID
	o.ReconciledAt = &now
	if effAcct == "" {
		// Adopt the actual payment's account as this occurrence's
		// funding override so history records where it was paid
		// from. It must be an eligible asset funding account —
		// never a credit account (review M12.7 #2).
		pa, err := s.store.accountByID(ctx, tx, p.HouseholdID, p.UserID, ttx.AccountID)
		if err != nil || pa.IsCredit() || pa.ArchivedAt != nil {
			return Occurrence{}, false, validationf("transaction account is not an eligible funding account")
		}
		o.PaymentAccountOverrideID = ttx.AccountID
	}
	updated, err := s.updateOccurrenceRevisionChecked(ctx, tx, o, expectedRevision, p)
	if err != nil {
		return Occurrence{}, false, err
	}
	if err := s.maybeCompleteCommitment(ctx, tx, p, c); err != nil {
		return Occurrence{}, false, err
	}
	if err := s.auditTx(ctx, tx, p, EventOccurrenceLinked, id, c.Visibility); err != nil {
		return Occurrence{}, false, err
	}
	if err := tx.Commit(); err != nil {
		return Occurrence{}, false, err
	}
	if err := s.finishIdempotent(ctx, p, opOccurrenceLink, idempotencyKey, fp, o.ID); err != nil {
		return Occurrence{}, false, err
	}
	if err := s.annotateOccurrence(ctx, s.db, p, &updated, c); err != nil {
		return Occurrence{}, false, err
	}
	return updated, false, nil
}

// UnlinkOccurrenceTransaction reverses a reconciliation (explicit
// correction path): the occurrence returns to upcoming and its
// reservation re-enters the forecast.
func (s *Service) UnlinkOccurrenceTransaction(ctx context.Context, p *identity.Principal, id string, expectedRevision int64) (Occurrence, error) {
	if expectedRevision < 1 {
		return Occurrence{}, validationf("expectedRevision is required")
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return Occurrence{}, err
	}
	defer tx.Rollback() //nolint:errcheck
	o, c, err := s.visibleOccurrence(ctx, tx, p, id)
	if err != nil {
		return Occurrence{}, err
	}
	if o.Status != OccurrencePaid || o.LinkedTransactionID == "" {
		return Occurrence{}, ErrInvalidState
	}
	o.Status = OccurrenceUpcoming
	o.LinkedTransactionID = ""
	o.ReconciledAt = nil
	updated, err := s.updateOccurrenceRevisionChecked(ctx, tx, o, expectedRevision, p)
	if err != nil {
		return Occurrence{}, err
	}
	// Reopening may un-complete an installment.
	if c.Status == CommitmentCompleted {
		reopened := c
		reopened.Status = CommitmentActive
		if _, err := s.store.updateCommitmentRow(ctx, tx, reopened, c.Revision, p.UserID, s.now()); err != nil {
			cur, cerr := s.store.commitmentByIDAny(ctx, tx, p.HouseholdID, c.ID)
			if cerr != nil {
				return Occurrence{}, cerr
			}
			reopened.Revision = cur.Revision
			if _, err := s.store.updateCommitmentRow(ctx, tx, reopened, cur.Revision, p.UserID, s.now()); err != nil {
				return Occurrence{}, err
			}
		}
	}
	if err := s.auditTx(ctx, tx, p, EventOccurrenceUnlinked, id, c.Visibility); err != nil {
		return Occurrence{}, err
	}
	if err := tx.Commit(); err != nil {
		return Occurrence{}, err
	}
	if err := s.annotateOccurrence(ctx, s.db, p, &updated, c); err != nil {
		return Occurrence{}, err
	}
	return updated, nil
}

// unlinkOccurrencesForTransactionTx un-reconciles any occurrence
// linked to a transaction that is being voided or changed out of
// expense shape, and reopens a completed commitment whose paid
// evidence disappeared — otherwise the obligation would silently
// leave the forecast (review M12.7 #1). Runs inside the caller's tx.
func (s *Service) unlinkOccurrencesForTransactionTx(ctx context.Context, ex executor, p *identity.Principal, transactionID string, now time.Time) error {
	o, found, err := s.store.occurrenceForTransaction(ctx, ex, p.HouseholdID, transactionID)
	if err != nil {
		return err
	}
	if _, err := s.store.unlinkOccurrencesForTransaction(ctx, ex, p.HouseholdID, transactionID, p.UserID, now); err != nil {
		return err
	}
	if !found {
		return nil
	}
	c, err := s.store.commitmentByIDAny(ctx, ex, p.HouseholdID, o.CommitmentID)
	if err != nil {
		return err
	}
	if c.Status != CommitmentCompleted {
		return nil
	}
	c.Status = CommitmentActive
	if _, err := s.store.updateCommitmentRow(ctx, ex, c, c.Revision, p.UserID, now); err != nil {
		// A racing edit bumped the revision; retry once against the
		// freshly read row, then leave reopening to the next pass if
		// it still conflicts (never fail the void over it).
		cur, rerr := s.store.commitmentByIDAny(ctx, ex, p.HouseholdID, c.ID)
		if rerr != nil || cur.Status != CommitmentCompleted {
			return nil
		}
		cur.Status = CommitmentActive
		_, _ = s.store.updateCommitmentRow(ctx, ex, cur, cur.Revision, p.UserID, now)
	}
	return nil
}

// suggestions ranks visible, unlinked expense transactions against
// an occurrence: funding-account match, amount closeness, date
// proximity, description/category affinity. It only ever proposes.
func (s *Service) suggestions(ctx context.Context, p *identity.Principal, o Occurrence, c Commitment) ([]TxnSuggestion, error) {
	eff, _ := ParseCalendarDate(o.EffectiveDueDate)
	from := FormatCalendarDate(eff.AddDate(0, 0, -45))
	to := FormatCalendarDate(eff.AddDate(0, 0, 45))
	page, _, err := s.store.listTransactions(ctx, p.HouseholdID, p.UserID, TxnFilter{
		From: from, To: to, Type: TxnExpense, Limit: 200,
	})
	if err != nil {
		return nil, err
	}
	effAcct := o.EffectivePaymentAccountID()
	expected := o.ExpectedAmount()
	nameLower := strings.ToLower(c.Name)
	out := []TxnSuggestion{}
	for _, ttx := range page {
		isMoneyOut := ttx.Type == TxnExpense || (ttx.Type == TxnTransferLeg && ttx.AmountMinor < 0)
		if ttx.VoidedAt != nil || !isMoneyOut || ttx.AmountMinor >= 0 || ttx.CurrencyCode != o.CurrencyCode {
			continue
		}
		if _, linked, err := s.store.occurrenceForTransaction(ctx, s.db, p.HouseholdID, ttx.ID); err != nil {
			return nil, err
		} else if linked {
			continue
		}
		if effAcct != "" && ttx.AccountID != effAcct {
			continue
		}
		score := 0
		reasons := []string{}
		if effAcct != "" {
			score += 40
			reasons = append(reasons, "same_account")
		}
		mag := -ttx.AmountMinor
		if expected != nil {
			switch {
			case mag == *expected:
				score += 30
				reasons = append(reasons, "exact_amount")
			case *expected > 0 && abs64(mag-*expected)*10 <= *expected:
				score += 15
				reasons = append(reasons, "amount_close")
			}
		}
		tt, _ := ParseCalendarDate(ttx.TransactionDate)
		delta := int(eff.Sub(tt).Hours() / 24)
		if delta < 0 {
			delta = -delta
		}
		switch {
		case delta <= 7:
			score += 10
			reasons = append(reasons, "date_close")
		case delta <= 31:
			score += 5
			reasons = append(reasons, "date_nearby")
		}
		if nameLower != "" && strings.Contains(strings.ToLower(ttx.Description), nameLower) {
			score += 10
			reasons = append(reasons, "description_match")
		}
		if c.CategoryID != "" && ttx.CategoryID == c.CategoryID {
			score += 5
			reasons = append(reasons, "category_match")
		}
		if score == 0 {
			continue
		}
		out = append(out, TxnSuggestion{Transaction: ttx, Score: score, Reasons: reasons, AmountMinor: mag})
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].Score != out[j].Score {
			return out[i].Score > out[j].Score
		}
		if out[i].Transaction.TransactionDate != out[j].Transaction.TransactionDate {
			return out[i].Transaction.TransactionDate < out[j].Transaction.TransactionDate
		}
		return out[i].Transaction.ID < out[j].Transaction.ID
	})
	if len(out) > 10 {
		out = out[:10]
	}
	return out, nil
}

func int64PtrEqual(a, b *int64) bool {
	if a == nil || b == nil {
		return a == b
	}
	return *a == *b
}

func abs64(v int64) int64 {
	if v < 0 {
		return -v
	}
	return v
}

// OccurrenceMatches returns ranked transaction suggestions for one
// occurrence (explicit confirmation required to link — never auto).
func (s *Service) OccurrenceMatches(ctx context.Context, p *identity.Principal, id string) ([]TxnSuggestion, error) {
	o, c, err := s.visibleOccurrence(ctx, s.db, p, id)
	if err != nil {
		return nil, err
	}
	if o.Status != OccurrenceUpcoming {
		return []TxnSuggestion{}, nil
	}
	return s.suggestions(ctx, p, o, c)
}
