package finance

import (
	"net/http"
	"strings"
	"time"
)

// --- M12 commitments, occurrences & forecast HTTP ---
//
// DTOs are explicit projections: funding-account identity fields
// are present only when the requesting principal can see that
// account (M11 gating), unknown amounts are absent (never €0), and
// actual-payment fields appear only for visible linked transactions.

type commitmentDTO struct {
	ID                           string  `json:"id"`
	Kind                         string  `json:"kind"`
	Name                         string  `json:"name"`
	Description                  string  `json:"description"`
	CategoryID                   string  `json:"categoryId,omitempty"`
	CategoryName                 string  `json:"categoryName,omitempty"`
	CurrencyCode                 string  `json:"currencyCode"`
	Visibility                   string  `json:"visibility"`
	DefaultPaymentAccountID      string  `json:"defaultPaymentAccountId,omitempty"`
	DefaultPaymentAccountName    string  `json:"defaultPaymentAccountName,omitempty"`
	DefaultPaymentAccountVisible bool    `json:"defaultPaymentAccountVisible"`
	AmountMode                   string  `json:"amountMode"`
	DefaultAmountMinor           *int64  `json:"defaultAmountMinor,omitempty"`
	Frequency                    string  `json:"frequency"`
	FirstDueDate                 string  `json:"firstDueDate"`
	EndDate                      *string `json:"endDate,omitempty"`
	TotalInstallments            *int    `json:"totalInstallments,omitempty"`
	WeekendPolicy                string  `json:"weekendPolicy"`
	Status                       string  `json:"status"`
	CreatedBy                    string  `json:"createdBy"`
	CreatedAt                    string  `json:"createdAt"`
	UpdatedAt                    string  `json:"updatedAt"`
	Revision                     int64   `json:"revision"`
	Replayed                     bool    `json:"replayed,omitempty"`
}

func toCommitmentDTO(c Commitment) commitmentDTO {
	d := commitmentDTO{
		ID: c.ID, Kind: c.Kind, Name: c.Name, Description: c.Description,
		CategoryID: c.CategoryID, CategoryName: c.CategoryName,
		CurrencyCode: c.CurrencyCode, Visibility: c.Visibility,
		DefaultPaymentAccountVisible: c.DefaultPaymentAccountVisible,
		AmountMode:                   c.AmountMode, DefaultAmountMinor: c.DefaultAmountMinor,
		Frequency: c.Frequency, FirstDueDate: c.FirstDueDate,
		EndDate: c.EndDate, TotalInstallments: c.TotalInstallments,
		WeekendPolicy: c.WeekendPolicy, Status: c.Status,
		CreatedBy: c.CreatedBy,
		CreatedAt: c.CreatedAt.Format(time.RFC3339),
		UpdatedAt: c.UpdatedAt.Format(time.RFC3339),
		Revision:  c.Revision,
	}
	if c.DefaultPaymentAccountVisible {
		d.DefaultPaymentAccountID = c.DefaultPaymentAccountID
		d.DefaultPaymentAccountName = c.DefaultPaymentAccountName
	}
	return d
}

func commitmentsDTO(cs []Commitment) []commitmentDTO {
	out := []commitmentDTO{}
	for _, c := range cs {
		out = append(out, toCommitmentDTO(c))
	}
	return out
}

type occurrenceDTO struct {
	ID                     string   `json:"id"`
	CommitmentID           string   `json:"commitmentId"`
	CommitmentKind         string   `json:"commitmentKind"`
	CommitmentName         string   `json:"commitmentName"`
	CategoryID             string   `json:"categoryId,omitempty"`
	CategoryName           string   `json:"categoryName,omitempty"`
	SequenceNo             int      `json:"sequenceNo"`
	NominalDueDate         string   `json:"nominalDueDate"`
	PolicyAdjustedDate     string   `json:"policyAdjustedDate"`
	DateOverride           *string  `json:"dateOverride,omitempty"`
	EffectiveDueDate       string   `json:"effectiveDueDate"`
	WeekendPolicy          string   `json:"weekendPolicy"`
	ExpectedAmountMinor    *int64   `json:"expectedAmountMinor,omitempty"`
	HasAmountOverride      bool     `json:"hasAmountOverride"`
	CurrencyCode           string   `json:"currencyCode"`
	PaymentAccountID       string   `json:"paymentAccountId,omitempty"`
	PaymentAccountName     string   `json:"paymentAccountName,omitempty"`
	PaymentAccountVisible  bool     `json:"paymentAccountVisible"`
	PaymentAccountAssigned bool     `json:"paymentAccountAssigned"`
	Status                 string   `json:"status"`
	DisplayStatus          string   `json:"displayStatus"`
	NeedsAttention         bool     `json:"needsAttention"`
	AttentionReasons       []string `json:"attentionReasons"`
	LinkedTransactionID    string   `json:"linkedTransactionId,omitempty"`
	ActualAmountMinor      *int64   `json:"actualAmountMinor,omitempty"`
	ActualTransactionDate  string   `json:"actualTransactionDate,omitempty"`
	ActualDescription      string   `json:"actualDescription,omitempty"`
	PotentialMatch         bool     `json:"potentialMatch"`
	ReconciledAt           *string  `json:"reconciledAt,omitempty"`
	CreatedAt              string   `json:"createdAt"`
	UpdatedAt              string   `json:"updatedAt"`
	Revision               int64    `json:"revision"`
	Replayed               bool     `json:"replayed,omitempty"`
}

func toOccurrenceDTO(o Occurrence) occurrenceDTO {
	d := occurrenceDTO{
		ID: o.ID, CommitmentID: o.CommitmentID, CommitmentKind: o.CommitmentKind,
		CommitmentName: o.CommitmentName, CategoryID: o.CategoryID, CategoryName: o.CategoryName,
		SequenceNo: o.SequenceNo, NominalDueDate: o.NominalDueDate,
		PolicyAdjustedDate: o.PolicyAdjustedDate, DateOverride: o.DateOverride,
		EffectiveDueDate: o.EffectiveDueDate, WeekendPolicy: o.WeekendPolicy,
		ExpectedAmountMinor:    o.ExpectedAmount(),
		HasAmountOverride:      o.ExpectedAmountOverride != nil,
		CurrencyCode:           o.CurrencyCode,
		PaymentAccountVisible:  o.PaymentAccountVisible,
		PaymentAccountAssigned: o.PaymentAccountAssigned,
		Status:                 o.Status, DisplayStatus: o.DisplayStatus,
		NeedsAttention:        o.NeedsAttention,
		AttentionReasons:      o.AttentionReasons,
		LinkedTransactionID:   o.LinkedTransactionID,
		ActualAmountMinor:     o.ActualAmountMinor,
		ActualTransactionDate: o.ActualTransactionDate,
		ActualDescription:     o.ActualDescription,
		PotentialMatch:        o.PotentialMatch,
		CreatedAt:             o.CreatedAt.Format(time.RFC3339),
		UpdatedAt:             o.UpdatedAt.Format(time.RFC3339),
		Revision:              o.Revision,
	}
	if d.AttentionReasons == nil {
		d.AttentionReasons = []string{}
	}
	if o.PaymentAccountVisible {
		d.PaymentAccountID = o.PaymentAccountID
		d.PaymentAccountName = o.PaymentAccountName
	}
	if o.ReconciledAt != nil {
		s := o.ReconciledAt.Format(time.RFC3339)
		d.ReconciledAt = &s
	}
	// Linked transaction id is itself gated: only reveal it when the
	// actual payment details were visible to this viewer.
	if o.ActualAmountMinor == nil {
		d.LinkedTransactionID = ""
	}
	return d
}

func occurrencesDTO(os []Occurrence) []occurrenceDTO {
	out := []occurrenceDTO{}
	for _, o := range os {
		out = append(out, toOccurrenceDTO(o))
	}
	return out
}

type forecastItemDTO struct {
	Kind                  string `json:"kind"`
	CommitmentID          string `json:"commitmentId,omitempty"`
	OccurrenceID          string `json:"occurrenceId,omitempty"`
	StatementID           string `json:"statementId,omitempty"`
	Name                  string `json:"name"`
	NominalDate           string `json:"nominalDate"`
	EffectiveDate         string `json:"effectiveDate"`
	DisplayStatus         string `json:"displayStatus"`
	AmountMinor           *int64 `json:"amountMinor,omitempty"`
	CurrencyCode          string `json:"currencyCode"`
	PaymentAccountID      string `json:"paymentAccountId,omitempty"`
	PaymentAccountName    string `json:"paymentAccountName,omitempty"`
	PaymentAccountVisible bool   `json:"paymentAccountVisible"`
	Coverage              string `json:"coverage"`
	BalanceBeforeMinor    *int64 `json:"balanceBeforeMinor,omitempty"`
	BalanceAfterMinor     *int64 `json:"balanceAfterMinor,omitempty"`
	PotentialMatch        bool   `json:"potentialMatch"`
}

func toForecastItemDTO(it ForecastItem) forecastItemDTO {
	d := forecastItemDTO{
		Kind: it.Kind, CommitmentID: it.CommitmentID, OccurrenceID: it.OccurrenceID,
		StatementID: it.StatementID, Name: it.Name, NominalDate: it.NominalDate,
		EffectiveDate: it.EffectiveDate, DisplayStatus: it.DisplayStatus,
		AmountMinor: it.AmountMinor, CurrencyCode: it.CurrencyCode,
		PaymentAccountVisible: it.PaymentAccountVisible, Coverage: it.Coverage,
		BalanceBeforeMinor: it.BalanceBeforeMinor, BalanceAfterMinor: it.BalanceAfterMinor,
		PotentialMatch: it.PotentialMatch,
	}
	if it.PaymentAccountVisible {
		d.PaymentAccountID = it.PaymentAccountID
		d.PaymentAccountName = it.PaymentAccountName
	}
	return d
}

func forecastItemsDTO(items []ForecastItem) []forecastItemDTO {
	out := []forecastItemDTO{}
	for _, it := range items {
		out = append(out, toForecastItemDTO(it))
	}
	return out
}

type suggestionDTO struct {
	TransactionID   string   `json:"transactionId"`
	AccountID       string   `json:"accountId"`
	AmountMinor     int64    `json:"amountMinor"`
	TransactionDate string   `json:"transactionDate"`
	Description     string   `json:"description"`
	Score           int      `json:"score"`
	Reasons         []string `json:"reasons"`
}

// --- handlers ---

func (h *Handler) listCommitments(w http.ResponseWriter, r *http.Request) {
	cs, err := h.Service.ListCommitments(r.Context(), principal(r))
	if err != nil {
		h.mapErr(w, err)
		return
	}
	h.writeJSON(w, http.StatusOK, map[string]any{"commitments": commitmentsDTO(cs)})
}

func (h *Handler) createCommitment(w http.ResponseWriter, r *http.Request) {
	var in CreateCommitmentInput
	if !h.decodeStrict(w, r, &in) {
		return
	}
	in.IdempotencyKey = strings.TrimSpace(r.Header.Get("Idempotency-Key"))
	c, replayed, err := h.Service.CreateCommitment(r.Context(), principal(r), in)
	if err != nil {
		h.mapErr(w, err)
		return
	}
	dto := toCommitmentDTO(c)
	dto.Replayed = replayed
	h.writeJSON(w, isReplay(w, replayed), dto)
}

func (h *Handler) getCommitment(w http.ResponseWriter, r *http.Request) {
	c, err := h.Service.GetCommitment(r.Context(), principal(r), r.PathValue("id"))
	if err != nil {
		h.mapErr(w, err)
		return
	}
	h.writeJSON(w, http.StatusOK, toCommitmentDTO(c))
}

func (h *Handler) updateCommitment(w http.ResponseWriter, r *http.Request) {
	var in UpdateCommitmentInput
	if !h.decodeStrict(w, r, &in) {
		return
	}
	c, err := h.Service.UpdateCommitment(r.Context(), principal(r), r.PathValue("id"), in)
	if err != nil {
		h.mapErr(w, err)
		return
	}
	h.writeJSON(w, http.StatusOK, toCommitmentDTO(c))
}

func (h *Handler) listOccurrences(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	os, err := h.Service.ListOccurrences(r.Context(), principal(r), q.Get("commitmentId"), q.Get("from"), q.Get("to"))
	if err != nil {
		h.mapErr(w, err)
		return
	}
	h.writeJSON(w, http.StatusOK, map[string]any{"occurrences": occurrencesDTO(os)})
}

func (h *Handler) getOccurrence(w http.ResponseWriter, r *http.Request) {
	o, err := h.Service.GetOccurrence(r.Context(), principal(r), r.PathValue("id"))
	if err != nil {
		h.mapErr(w, err)
		return
	}
	h.writeJSON(w, http.StatusOK, toOccurrenceDTO(o))
}

func (h *Handler) updateOccurrence(w http.ResponseWriter, r *http.Request) {
	var in UpdateOccurrenceInput
	if !h.decodeStrict(w, r, &in) {
		return
	}
	o, err := h.Service.UpdateOccurrence(r.Context(), principal(r), r.PathValue("id"), in)
	if err != nil {
		h.mapErr(w, err)
		return
	}
	h.writeJSON(w, http.StatusOK, toOccurrenceDTO(o))
}

type resolveOccurrenceBody struct {
	Action           string `json:"action"`
	ExpectedRevision int64  `json:"expectedRevision"`
}

func (h *Handler) resolveOccurrence(w http.ResponseWriter, r *http.Request) {
	var in resolveOccurrenceBody
	if !h.decodeStrict(w, r, &in) {
		return
	}
	o, err := h.Service.ResolveOccurrence(r.Context(), principal(r), r.PathValue("id"), in.Action, in.ExpectedRevision)
	if err != nil {
		h.mapErr(w, err)
		return
	}
	h.writeJSON(w, http.StatusOK, toOccurrenceDTO(o))
}

type linkOccurrenceBody struct {
	TransactionID    string `json:"transactionId"`
	ExpectedRevision int64  `json:"expectedRevision"`
}

func (h *Handler) linkOccurrence(w http.ResponseWriter, r *http.Request) {
	var in linkOccurrenceBody
	if !h.decodeStrict(w, r, &in) {
		return
	}
	o, replayed, err := h.Service.LinkOccurrenceTransaction(r.Context(), principal(r), r.PathValue("id"), in.TransactionID, strings.TrimSpace(r.Header.Get("Idempotency-Key")), in.ExpectedRevision)
	if err != nil {
		h.mapErr(w, err)
		return
	}
	dto := toOccurrenceDTO(o)
	dto.Replayed = replayed
	if replayed {
		w.Header().Set("Idempotent-Replay", "true")
	}
	h.writeJSON(w, http.StatusOK, dto)
}

func (h *Handler) unlinkOccurrence(w http.ResponseWriter, r *http.Request) {
	var in linkOccurrenceBody
	if !h.decodeStrict(w, r, &in) {
		return
	}
	o, err := h.Service.UnlinkOccurrenceTransaction(r.Context(), principal(r), r.PathValue("id"), in.ExpectedRevision)
	if err != nil {
		h.mapErr(w, err)
		return
	}
	h.writeJSON(w, http.StatusOK, toOccurrenceDTO(o))
}

func (h *Handler) occurrenceMatches(w http.ResponseWriter, r *http.Request) {
	sug, err := h.Service.OccurrenceMatches(r.Context(), principal(r), r.PathValue("id"))
	if err != nil {
		h.mapErr(w, err)
		return
	}
	out := []suggestionDTO{}
	for _, sg := range sug {
		out = append(out, suggestionDTO{
			TransactionID:   sg.Transaction.ID,
			AccountID:       sg.Transaction.AccountID,
			AmountMinor:     sg.AmountMinor,
			TransactionDate: sg.Transaction.TransactionDate,
			Description:     sg.Transaction.Description,
			Score:           sg.Score,
			Reasons:         sg.Reasons,
		})
	}
	h.writeJSON(w, http.StatusOK, map[string]any{"suggestions": out})
}

func (h *Handler) getForecast(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	fc, err := h.Service.Forecast(r.Context(), principal(r), q.Get("from"), q.Get("to"))
	if err != nil {
		h.mapErr(w, err)
		return
	}
	accts := []map[string]any{}
	for _, a := range fc.Accounts {
		accts = append(accts, map[string]any{
			"accountId": a.AccountID, "accountName": a.AccountName,
			"currencyCode": a.CurrencyCode, "balanceMinor": a.BalanceMinor,
			"obligationsMinor": a.ObligationsMinor, "availableMinor": a.AvailableMinor,
			"shortfallMinor": a.ShortfallMinor, "complete": a.Complete,
			"items": forecastItemsDTO(a.Items),
		})
	}
	totals := []map[string]any{}
	for _, ct := range fc.CurrencyTotals {
		totals = append(totals, map[string]any{
			"currencyCode": ct.CurrencyCode, "cashMinor": ct.CashMinor,
			"obligationsMinor": ct.ObligationsMinor, "availableMinor": ct.AvailableMinor,
			"complete": ct.Complete,
		})
	}
	h.writeJSON(w, http.StatusOK, map[string]any{
		"from": fc.From, "to": fc.To, "currencyCode": fc.CurrencyCode,
		"complete":  fc.Complete,
		"cashMinor": fc.CashMinor, "obligationsMinor": fc.ObligationsMinor,
		"availableMinor": fc.AvailableMinor,
		"unknownCount":   fc.UnknownCount, "unassignedCount": fc.UnassignedCount,
		"invisibleCount": fc.InvisibleCount,
		"currencyTotals": totals,
		"accounts":       accts,
		"unassigned":     forecastItemsDTO(fc.Unassigned),
		"items":          forecastItemsDTO(fc.Items),
	})
}
