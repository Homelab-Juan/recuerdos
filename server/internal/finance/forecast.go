package finance

import (
	"context"
	"sort"

	"recuerdos/internal/identity"
)

// --- Unified cash-flow forecast (M12.5, ADR 0018) ---
//
// Projected available cash = current derived cash balances minus
// remaining unpaid commitments due on or before the horizon end
// (overdue obligations included: they are still unpaid). Sources:
// commitment occurrences (M12) and M11 credit-statement remainders
// (amount_due - linked payments), each counted exactly once.
// Paid/skipped/cancelled occurrences and settled statements are
// excluded; a linked transaction already moved the real balance,
// so its reservation is gone. Amounts are integer minor units per
// currency; currencies are never added together. Nothing here
// moves money: no transfers are created by forecasting.

func (s *Service) Forecast(ctx context.Context, p *identity.Principal, from, to string) (Forecast, error) {
	todayT := s.today()
	if from == "" {
		from = FormatCalendarDate(todayT)
	}
	if to == "" {
		end := todayT
		// Remainder of the current calendar month (dashboard default).
		end = todayT.AddDate(0, 1, -todayT.Day())
		to = FormatCalendarDate(end)
	}
	fromT, err := ParseCalendarDate(from)
	if err != nil {
		return Forecast{}, validationf("from must be YYYY-MM-DD")
	}
	toT, err := ParseCalendarDate(to)
	if err != nil {
		return Forecast{}, validationf("to must be YYYY-MM-DD")
	}
	if toT.Before(fromT) {
		return Forecast{}, validationf("to must not be before from")
	}
	if int(toT.Sub(fromT).Hours()/24) > 366 {
		return Forecast{}, validationf("forecast horizon must not exceed 366 days")
	}

	// Generate elapsed M11 statements first (the same deterministic
	// lazy reconciliation statement reads perform) — settlement
	// itself is never attempted by a forecast read.
	accounts, err := s.store.listAccounts(ctx, p.HouseholdID, p.UserID, false)
	if err != nil {
		return Forecast{}, err
	}
	acctByID := map[string]Account{}
	for _, ac := range accounts {
		acctByID[ac.ID] = ac
	}
	for _, ac := range accounts {
		if ac.IsCredit() {
			if err := s.generateDueStatements(ctx, p, ac.ID); err != nil {
				return Forecast{}, err
			}
		}
	}
	if err := s.ensureAllCommitments(ctx, p); err != nil {
		return Forecast{}, err
	}

	fc := Forecast{From: from, To: to, Complete: true}
	// Per-currency accumulators (v1: EUR only, but never mixed).
	type currTotals struct {
		cash, obligations int64
		complete          bool
	}
	currs := map[string]*currTotals{}
	ensureCurr := func(code string) *currTotals {
		if _, ok := currs[code]; !ok {
			currs[code] = &currTotals{complete: true}
		}
		return currs[code]
	}

	// Visible asset (cash) accounts carry the projection.
	assetAccounts := []Account{}
	for _, ac := range accounts {
		if ac.IsCredit() {
			continue
		}
		assetAccounts = append(assetAccounts, ac)
		ensureCurr(ac.CurrencyCode).cash += ac.BalanceMinor
	}

	// --- commitment occurrences ---
	commitments, err := s.store.listCommitments(ctx, p.HouseholdID, p.UserID)
	if err != nil {
		return Forecast{}, err
	}
	commitByID := map[string]Commitment{}
	activeIDs := []string{}
	for _, c := range commitments {
		commitByID[c.ID] = c
		if c.Status == CommitmentActive {
			activeIDs = append(activeIDs, c.ID)
		}
	}
	occs, err := s.store.listOccurrencesForCommitments(ctx, s.db, p.HouseholdID, activeIDs, to)
	if err != nil {
		return Forecast{}, err
	}

	// itemsByAccount collects assigned items per visible account id;
	// unassigned holds everything that cannot be deducted from a
	// visible account (missing, archived, or invisible funding).
	itemsByAccount := map[string][]ForecastItem{}
	var unassigned []ForecastItem

	todayStr := FormatCalendarDate(todayT)
	for i := range occs {
		o := occs[i]
		if o.Status != OccurrenceUpcoming {
			continue // paid (already in balances), skipped, cancelled
		}
		// Window: overdue obligations (due before today) always
		// remain owed; non-overdue items due before a future `from`
		// are outside the requested horizon (review M12.7 #8).
		if o.EffectiveDueDate >= todayStr && o.EffectiveDueDate < from {
			continue
		}
		c := commitByID[o.CommitmentID]
		if err := s.annotateOccurrence(ctx, s.db, p, &o, c); err != nil {
			return Forecast{}, err
		}
		item := ForecastItem{
			Kind:           c.Kind,
			CommitmentID:   c.ID,
			OccurrenceID:   o.ID,
			Name:           c.Name,
			NominalDate:    o.NominalDueDate,
			EffectiveDate:  o.EffectiveDueDate,
			DisplayStatus:  o.DisplayStatus,
			CurrencyCode:   o.CurrencyCode,
			PotentialMatch: o.PotentialMatch,
		}
		if exp := o.ExpectedAmount(); exp != nil {
			item.AmountMinor = exp
		}
		if o.Status == OccurrenceUpcoming {
			if sug, err := s.suggestions(ctx, p, o, c); err == nil && len(sug) > 0 {
				item.PotentialMatch = true
			}
		}
		effAcct := ""
		if o.PaymentAccountAssigned {
			effAcct = o.PaymentAccountID
			item.PaymentAccountID = o.PaymentAccountID
			item.PaymentAccountName = o.PaymentAccountName
			item.PaymentAccountVisible = true
		} else {
			item.Coverage = CoverageUnassigned
			unassigned = append(unassigned, item)
			fc.UnassignedCount++
			fc.Complete = false
			ensureCurr(o.CurrencyCode).complete = false
			if hasReason(o, "invisible_account") {
				fc.InvisibleCount++
			}
			continue
		}
		if item.AmountMinor == nil {
			item.Coverage = CoverageUnknown
			fc.UnknownCount++
			fc.Complete = false
			ensureCurr(o.CurrencyCode).complete = false
		}
		itemsByAccount[effAcct] = append(itemsByAccount[effAcct], item)
	}

	// --- M11 credit statement obligations (exactly once) ---
	unpaid, err := s.store.listUnpaidStatements(ctx, s.db, p.HouseholdID)
	if err != nil {
		return Forecast{}, err
	}
	linkedSums, err := s.store.linkedSums(ctx, s.db, p.HouseholdID)
	if err != nil {
		return Forecast{}, err
	}
	for _, st := range unpaid {
		remaining := st.AmountDueMinor - linkedSums[st.ID]
		if remaining <= 0 || st.ScheduledPaymentDate > to {
			continue
		}
		if st.ScheduledPaymentDate >= todayStr && st.ScheduledPaymentDate < from {
			continue
		}
		stAnn := st
		if err := s.annotateStatement(ctx, s.db, p, &stAnn); err != nil {
			return Forecast{}, err
		}
		st = stAnn
		creditAcct, cerr := s.visibleCreditAccount(ctx, s.db, p, st.CreditAccountID)
		if cerr != nil {
			// The credit account itself is invisible to this
			// viewer. If its captured payment account is one the
			// viewer can see, the projection knows money is
			// promised against it but must reveal nothing about
			// the statement: count it, mark incomplete, stop.
			if _, perr := s.store.accountByID(ctx, s.db, p.HouseholdID, p.UserID, st.PaymentAccountID); perr == nil {
				fc.InvisibleCount++
				fc.Complete = false
				ensureCurr(HouseholdCurrency).complete = false
			}
			continue
		}
		amt := remaining
		item := ForecastItem{
			Kind:          ForecastCreditStatement,
			StatementID:   st.ID,
			Name:          creditAcct.Name + " statement",
			NominalDate:   st.EffectiveCloseDate,
			EffectiveDate: st.ScheduledPaymentDate,
			DisplayStatus: st.DisplayStatus,
			AmountMinor:   &amt,
			CurrencyCode:  creditAcct.CurrencyCode,
		}
		pa, perr := s.store.accountByID(ctx, s.db, p.HouseholdID, p.UserID, st.PaymentAccountID)
		if perr != nil || pa.IsCredit() || pa.ArchivedAt != nil {
			item.Coverage = CoverageUnassigned
			item.DisplayStatus = st.DisplayStatus
			unassigned = append(unassigned, item)
			fc.UnassignedCount++
			fc.InvisibleCount++
			fc.Complete = false
			ensureCurr(item.CurrencyCode).complete = false
			continue
		}
		item.PaymentAccountID = pa.ID
		item.PaymentAccountName = pa.Name
		item.PaymentAccountVisible = true
		itemsByAccount[pa.ID] = append(itemsByAccount[pa.ID], item)
	}

	// --- deterministic per-account sequencing ---
	// Obligations on one account consume cash in due-date order so
	// two commitments can never independently claim the same funds.
	var allItems []ForecastItem
	processedAccts := map[string]bool{}
	for _, ac := range assetAccounts {
		processedAccts[ac.ID] = true
		items := itemsByAccount[ac.ID]
		sortForecastItems(items)
		fa := ForecastAccount{
			AccountID: ac.ID, AccountName: ac.Name, CurrencyCode: ac.CurrencyCode,
			BalanceMinor: ac.BalanceMinor, Complete: true, Items: []ForecastItem{},
		}
		running := ac.BalanceMinor
		for i := range items {
			it := items[i]
			if it.AmountMinor == nil {
				it.Coverage = CoverageUnknown
				fa.Complete = false
			} else {
				before := running
				after := running - *it.AmountMinor
				it.BalanceBeforeMinor = &before
				it.BalanceAfterMinor = &after
				switch {
				case running >= *it.AmountMinor:
					it.Coverage = CoverageCovered
				case running > 0:
					it.Coverage = CoveragePartial
				default:
					it.Coverage = CoverageUncovered
				}
				running = after
				fa.ObligationsMinor += *it.AmountMinor
				ensureCurr(ac.CurrencyCode).obligations += *it.AmountMinor
			}
			fa.Items = append(fa.Items, it)
			allItems = append(allItems, it)
		}
		fa.AvailableMinor = ac.BalanceMinor - fa.ObligationsMinor
		if fa.AvailableMinor < 0 {
			fa.ShortfallMinor = -fa.AvailableMinor
		}
		if !fa.Complete {
			fc.Complete = false
		}
		fc.Accounts = append(fc.Accounts, fa)
	}
	// Defensive sweep (review M12.7 #2): an item assigned to an
	// account that is not a visible asset account (e.g. a corrupt
	// credit-account funding reference) must surface as unassigned
	// + incomplete — never silently vanish from the projection.
	for acctID, items := range itemsByAccount {
		if processedAccts[acctID] {
			continue
		}
		for _, it := range items {
			it.Coverage = CoverageUnassigned
			it.PaymentAccountID = ""
			it.PaymentAccountName = ""
			it.PaymentAccountVisible = false
			unassigned = append(unassigned, it)
			fc.UnassignedCount++
			fc.Complete = false
			ensureCurr(it.CurrencyCode).complete = false
		}
	}

	sortForecastItems(unassigned)
	fc.Unassigned = unassigned
	if fc.Unassigned == nil {
		fc.Unassigned = []ForecastItem{}
	}
	allItems = append(allItems, unassigned...)
	sortForecastItems(allItems)
	fc.Items = allItems
	if fc.Items == nil {
		fc.Items = []ForecastItem{}
	}
	if fc.Accounts == nil {
		fc.Accounts = []ForecastAccount{}
	}

	codes := make([]string, 0, len(currs))
	for code := range currs {
		codes = append(codes, code)
	}
	sort.Strings(codes)
	for _, code := range codes {
		ct := currs[code]
		fc.CurrencyTotals = append(fc.CurrencyTotals, CurrencyForecast{
			CurrencyCode: code, CashMinor: ct.cash,
			ObligationsMinor: ct.obligations,
			AvailableMinor:   ct.cash - ct.obligations,
			Complete:         ct.complete,
		})
	}
	if len(fc.CurrencyTotals) > 0 {
		head := fc.CurrencyTotals[0]
		fc.CurrencyCode = head.CurrencyCode
		fc.CashMinor = head.CashMinor
		fc.ObligationsMinor = head.ObligationsMinor
		fc.AvailableMinor = head.AvailableMinor
	} else {
		fc.CurrencyCode = HouseholdCurrency
	}
	if len(codes) > 1 {
		// Headline totals cover one currency only; the projection
		// as a whole is not a single-currency safe-to-spend figure.
		fc.Complete = false
	}
	return fc, nil
}

func hasReason(o Occurrence, reason string) bool {
	for _, r := range o.AttentionReasons {
		if r == reason {
			return true
		}
	}
	return false
}

// sortForecastItems orders by (effective date, kind, name, ref id) —
// deterministic across sources sharing one payment account.
func sortForecastItems(items []ForecastItem) {
	sort.SliceStable(items, func(i, j int) bool {
		a, b := items[i], items[j]
		if a.EffectiveDate != b.EffectiveDate {
			return a.EffectiveDate < b.EffectiveDate
		}
		if a.Kind != b.Kind {
			return a.Kind < b.Kind
		}
		if a.Name != b.Name {
			return a.Name < b.Name
		}
		ra := a.OccurrenceID + a.StatementID
		rb := b.OccurrenceID + b.StatementID
		return ra < rb
	})
}
