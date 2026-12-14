package finance

import (
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"strings"
	"time"

	"recuerdos/internal/identity"
)

// Handler serves the finance API over a Service, behind the M6
// principal seam (RequirePrincipal/false + CSRF + Origin). DTOs are
// explicit projections: internal rows are never serialized directly,
// and transfer counterpart fields are absent (omitempty) for
// single-leg viewers.
type Handler struct {
	Service  *Service
	Identity *identity.Service
}

func (h *Handler) Register(mux *http.ServeMux) {
	s := h.Identity
	origin := s.RequireOrigin
	auth := s.RequirePrincipal(false)
	csrf := s.RequireCSRF

	mux.Handle("GET /api/v1/finance/accounts", auth(http.HandlerFunc(h.listAccounts)))
	mux.Handle("POST /api/v1/finance/accounts", origin(auth(csrf(http.HandlerFunc(h.createAccount)))))
	mux.Handle("GET /api/v1/finance/accounts/{id}", auth(http.HandlerFunc(h.getAccount)))
	mux.Handle("PATCH /api/v1/finance/accounts/{id}", origin(auth(csrf(http.HandlerFunc(h.updateAccount)))))
	mux.Handle("POST /api/v1/finance/accounts/{id}/archive", origin(auth(csrf(http.HandlerFunc(h.archiveAccount)))))

	mux.Handle("GET /api/v1/finance/transactions", auth(http.HandlerFunc(h.listTransactions)))
	mux.Handle("POST /api/v1/finance/transactions", origin(auth(csrf(http.HandlerFunc(h.createTransaction)))))
	mux.Handle("GET /api/v1/finance/transactions/{id}", auth(http.HandlerFunc(h.getTransaction)))
	mux.Handle("PATCH /api/v1/finance/transactions/{id}", origin(auth(csrf(http.HandlerFunc(h.updateTransaction)))))
	mux.Handle("DELETE /api/v1/finance/transactions/{id}", origin(auth(csrf(http.HandlerFunc(h.voidTransaction)))))

	mux.Handle("POST /api/v1/finance/transfers", origin(auth(csrf(http.HandlerFunc(h.createTransfer)))))
	mux.Handle("GET /api/v1/finance/transfers/{id}", auth(http.HandlerFunc(h.getTransfer)))

	mux.Handle("GET /api/v1/finance/category-groups", auth(http.HandlerFunc(h.listGroups)))
	mux.Handle("POST /api/v1/finance/category-groups", origin(auth(csrf(http.HandlerFunc(h.createGroup)))))
	mux.Handle("PATCH /api/v1/finance/category-groups/{id}", origin(auth(csrf(http.HandlerFunc(h.updateGroup)))))

	mux.Handle("GET /api/v1/finance/categories", auth(http.HandlerFunc(h.listCategories)))
	mux.Handle("POST /api/v1/finance/categories", origin(auth(csrf(http.HandlerFunc(h.createCategory)))))
	mux.Handle("PATCH /api/v1/finance/categories/{id}", origin(auth(csrf(http.HandlerFunc(h.updateCategory)))))
	mux.Handle("DELETE /api/v1/finance/categories/{id}", origin(auth(csrf(http.HandlerFunc(h.deleteCategory)))))

	mux.Handle("GET /api/v1/finance/payees", auth(http.HandlerFunc(h.listPayees)))
	mux.Handle("POST /api/v1/finance/payees", origin(auth(csrf(http.HandlerFunc(h.createPayee)))))
	mux.Handle("PATCH /api/v1/finance/payees/{id}", origin(auth(csrf(http.HandlerFunc(h.updatePayee)))))

	mux.Handle("GET /api/v1/finance/summary", auth(http.HandlerFunc(h.summary)))

	// M11 credit accounts & statements. Reconciliation, cutoff and
	// settlement are explicit POST/PATCH actions (online; the
	// offline outbox covers transactions, statements reconcile on
	// sync). All are CSRF/origin-gated mutations except reads.
	mux.Handle("GET /api/v1/finance/credit-statements", auth(http.HandlerFunc(h.listAllStatements)))
	mux.Handle("GET /api/v1/finance/credit-statements/{id}", auth(http.HandlerFunc(h.getStatementDetail)))
	mux.Handle("PATCH /api/v1/finance/credit-statements/{id}/cutoff", origin(auth(csrf(http.HandlerFunc(h.adjustCutoff)))))
	mux.Handle("POST /api/v1/finance/credit-statements/{id}/settle", origin(auth(csrf(http.HandlerFunc(h.settleStatement)))))
	mux.Handle("POST /api/v1/finance/credit-statements/{id}/link-transfer", origin(auth(csrf(http.HandlerFunc(h.linkTransfer)))))
	mux.Handle("GET /api/v1/finance/credit-accounts/{id}/overview", auth(http.HandlerFunc(h.creditOverview)))
	mux.Handle("GET /api/v1/finance/credit-accounts/{id}/statements", auth(http.HandlerFunc(h.listStatements)))
	mux.Handle("POST /api/v1/finance/credit-accounts/{id}/reconcile", origin(auth(csrf(http.HandlerFunc(h.reconcileAccount)))))
	mux.Handle("POST /api/v1/finance/credit/reconcile", origin(auth(csrf(http.HandlerFunc(h.reconcileAll)))))

	// M12 commitments, occurrences, reconciliation & forecast.
	// Definitions/occurrences are server-authoritative, online-only
	// mutations (M11 admin convention); reads are read-mirrored
	// into the OPFS working set by the client.
	mux.Handle("GET /api/v1/finance/commitments", auth(http.HandlerFunc(h.listCommitments)))
	mux.Handle("POST /api/v1/finance/commitments", origin(auth(csrf(http.HandlerFunc(h.createCommitment)))))
	mux.Handle("GET /api/v1/finance/commitments/{id}", auth(http.HandlerFunc(h.getCommitment)))
	mux.Handle("PATCH /api/v1/finance/commitments/{id}", origin(auth(csrf(http.HandlerFunc(h.updateCommitment)))))
	mux.Handle("GET /api/v1/finance/commitment-occurrences", auth(http.HandlerFunc(h.listOccurrences)))
	mux.Handle("GET /api/v1/finance/commitment-occurrences/{id}", auth(http.HandlerFunc(h.getOccurrence)))
	mux.Handle("GET /api/v1/finance/commitment-occurrences/{id}/matches", auth(http.HandlerFunc(h.occurrenceMatches)))
	mux.Handle("PATCH /api/v1/finance/commitment-occurrences/{id}", origin(auth(csrf(http.HandlerFunc(h.updateOccurrence)))))
	mux.Handle("POST /api/v1/finance/commitment-occurrences/{id}/resolve", origin(auth(csrf(http.HandlerFunc(h.resolveOccurrence)))))
	mux.Handle("POST /api/v1/finance/commitment-occurrences/{id}/link-transaction", origin(auth(csrf(http.HandlerFunc(h.linkOccurrence)))))
	mux.Handle("POST /api/v1/finance/commitment-occurrences/{id}/unlink-transaction", origin(auth(csrf(http.HandlerFunc(h.unlinkOccurrence)))))
	mux.Handle("GET /api/v1/finance/forecast", auth(http.HandlerFunc(h.getForecast)))
}

// --- helpers ---

func (h *Handler) writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

type errBody struct {
	Code    string         `json:"code"`
	Message string         `json:"message"`
	Details map[string]any `json:"details,omitempty"`
}

func (h *Handler) writeErr(w http.ResponseWriter, status int, code, msg string, details map[string]any) {
	body := errBody{Code: code, Message: msg, Details: details}
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(body)
}

func validationMessage(err error) string {
	s := err.Error()
	for i := 0; i+2 <= len(s); i++ {
		if s[i:i+2] == ": " {
			if i+2 < len(s) {
				return s[i+2:]
			}
		}
	}
	return "validation failed"
}

// mapErr translates domain errors to stable (status, code, message).
func (h *Handler) mapErr(w http.ResponseWriter, err error) {
	var conflictErr *RevisionConflictError
	switch {
	case errors.As(err, &conflictErr):
		h.writeErr(w, http.StatusConflict, "record_conflict", "this record changed since you loaded it",
			map[string]any{"currentRevision": conflictErr.CurrentRevision})
	case errors.Is(err, ErrIdempotencyKeyReq):
		h.writeErr(w, http.StatusBadRequest, "missing_idempotency_key", "Idempotency-Key header is required", nil)
	case errors.Is(err, ErrIdempotencyReuse):
		h.writeErr(w, http.StatusConflict, "idempotency_key_reuse", "idempotency key was already used with a different payload", nil)
	case errors.Is(err, ErrIDConflict):
		h.writeErr(w, http.StatusConflict, "id_conflict", "identifier already exists", nil)
	case errors.Is(err, ErrNotFound):
		h.writeErr(w, http.StatusNotFound, "not_found", "not found", nil)
	case errors.Is(err, ErrInvalidAmount):
		h.writeErr(w, http.StatusUnprocessableEntity, "invalid_amount", "invalid monetary amount", nil)
	case errors.Is(err, ErrUnsupportedCurrency):
		h.writeErr(w, http.StatusUnprocessableEntity, "unsupported_currency", "currency is not supported", nil)
	case errors.Is(err, ErrInvalidTransfer):
		h.writeErr(w, http.StatusUnprocessableEntity, "invalid_transfer", "invalid transfer", nil)
	case errors.Is(err, ErrArchivedAccount):
		h.writeErr(w, http.StatusConflict, "archived_account", "account is archived", nil)
	case errors.Is(err, ErrCategoryInUse):
		h.writeErr(w, http.StatusConflict, "category_in_use", "category is used by transactions and cannot be deleted", nil)
	case errors.Is(err, ErrInvalidState):
		h.writeErr(w, http.StatusConflict, "invalid_state", "operation is not valid for the current state", nil)
	case errors.Is(err, ErrManualPaymentReview):
		h.writeErr(w, http.StatusConflict, "manual_payment_review", "unlinked manual payment must be linked or voided before automatic settlement", nil)
	case errors.Is(err, ErrStatementInconsistent):
		h.writeErr(w, http.StatusConflict, "statement_inconsistent", "statement transactions changed since assignment; review and refresh the cutoff first", nil)
	case errors.Is(err, ErrInsufficientFunds):
		var ins *InsufficientFundsError
		details := map[string]any{}
		if errors.As(err, &ins) {
			details = map[string]any{
				"dueMinor": ins.DueMinor, "availableMinor": ins.AvailableMinor, "shortfallMinor": ins.ShortfallMinor,
			}
		}
		h.writeErr(w, http.StatusUnprocessableEntity, "insufficient_funds", "payment account cannot cover the full statement amount", details)
	case errors.Is(err, ErrValidation):
		h.writeErr(w, http.StatusUnprocessableEntity, "validation_failed", validationMessage(err), nil)
	default:
		h.writeErr(w, http.StatusInternalServerError, "internal_error", "internal error", nil)
	}
}

// decodeStrict decodes JSON rejecting unknown fields (so smuggled
// visibility/household/owner fields fail closed).
func (h *Handler) decodeStrict(w http.ResponseWriter, r *http.Request, v any) bool {
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 16384))
	dec.DisallowUnknownFields()
	if err := dec.Decode(v); err != nil {
		h.writeErr(w, http.StatusBadRequest, "invalid_body", "request body must be valid JSON with known fields", nil)
		return false
	}
	return true
}

func principal(r *http.Request) *identity.Principal {
	return identity.PrincipalFromContext(r.Context())
}

func isReplay(w http.ResponseWriter, replayed bool) int {
	if replayed {
		w.Header().Set("Idempotent-Replay", "true")
		return http.StatusOK
	}
	return http.StatusCreated
}

// --- DTOs ---

type accountDTO struct {
	ID                  string  `json:"id"`
	Name                string  `json:"name"`
	Type                string  `json:"type"`
	CurrencyCode        string  `json:"currencyCode"`
	Visibility          string  `json:"visibility"`
	OwnerUserID         string  `json:"ownerUserId,omitempty"`
	OpeningBalanceMinor int64   `json:"openingBalanceMinor"`
	BalanceMinor        int64   `json:"balanceMinor"`
	ArchivedAt          *string `json:"archivedAt,omitempty"`
	CreatedBy           string  `json:"createdBy"`
	CreatedAt           string  `json:"createdAt"`
	UpdatedAt           string  `json:"updatedAt"`
	Revision            int64   `json:"revision"`
	Replayed            bool    `json:"replayed,omitempty"`
	// Credit configuration (M11). PaymentAccountId is present only
	// when the requesting principal can see that account.
	CreditLimitMinor      *int64 `json:"creditLimitMinor,omitempty"`
	PaymentAccountID      string `json:"paymentAccountId,omitempty"`
	PaymentAccountVisible bool   `json:"paymentAccountVisible,omitempty"`
	ClosingDay            *int   `json:"closingDay,omitempty"`
	PaymentDelayDays      *int   `json:"paymentDelayDays,omitempty"`
	AutoSettle            *bool  `json:"autoSettle,omitempty"`
	// Derived credit figures (credit accounts only).
	OutstandingMinor  *int64 `json:"outstandingMinor,omitempty"`
	AvailableCreditMinor *int64 `json:"availableCreditMinor,omitempty"`
	UsedCreditMinor   *int64 `json:"usedCreditMinor,omitempty"`
	OverLimitMinor    *int64 `json:"overLimitMinor,omitempty"`
}

func toAccountDTO(ac Account) accountDTO {
	d := accountDTO{
		ID: ac.ID, Name: ac.Name, Type: ac.Type, CurrencyCode: ac.CurrencyCode,
		Visibility: ac.Visibility, OpeningBalanceMinor: ac.OpeningBalanceMinor,
		BalanceMinor: ac.BalanceMinor, CreatedBy: ac.CreatedBy,
		CreatedAt: ac.CreatedAt.Format(time.RFC3339), UpdatedAt: ac.UpdatedAt.Format(time.RFC3339),
		Revision: ac.Revision,
	}
	if ac.IsCredit() {
		d.CreditLimitMinor = ac.CreditLimitMinor
		d.ClosingDay = ac.ClosingDay
		d.PaymentDelayDays = ac.PaymentDelayDays
		auto := ac.AutoSettle
		d.AutoSettle = &auto
		d.PaymentAccountVisible = ac.PaymentAccountVisible
		if ac.PaymentAccountVisible {
			d.PaymentAccountID = ac.PaymentAccountID
		}
		out := ac.OutstandingMinor()
		d.OutstandingMinor = &out
		if v, ok := ac.AvailableCreditMinor(); ok {
			d.AvailableCreditMinor = &v
		}
		if v, ok := ac.UsedCreditMinor(); ok {
			d.UsedCreditMinor = &v
		}
		if v, ok := ac.OverLimitMinor(); ok {
			d.OverLimitMinor = &v
		}
	}
	if ac.Visibility == VisibilityPrivate {
		d.OwnerUserID = ac.OwnerUserID
	}
	if ac.ArchivedAt != nil {
		s := ac.ArchivedAt.Format(time.RFC3339)
		d.ArchivedAt = &s
	}
	return d
}

type txnDTO struct {
	ID                       string  `json:"id"`
	AccountID                string  `json:"accountId"`
	AccountName              string  `json:"accountName"`
	AccountVisibility        string  `json:"accountVisibility"`
	Type                     string  `json:"type"`
	AmountMinor              int64   `json:"amountMinor"`
	CurrencyCode             string  `json:"currencyCode"`
	TransactionDate          string  `json:"transactionDate"`
	Description              string  `json:"description"`
	PayeeID                  string  `json:"payeeId,omitempty"`
	PayeeName                string  `json:"payeeName,omitempty"`
	CategoryID               string  `json:"categoryId,omitempty"`
	CategoryName             string  `json:"categoryName,omitempty"`
	TransferID               string  `json:"transferId,omitempty"`
	CounterpartAccountID     string  `json:"counterpartAccountId,omitempty"`
	CounterpartAccountName   string  `json:"counterpartAccountName,omitempty"`
	CounterpartTransactionID string  `json:"counterpartTransactionId,omitempty"`
	CreatedBy                string  `json:"createdBy"`
	UpdatedBy                string  `json:"updatedBy"`
	CreatedAt                string  `json:"createdAt"`
	UpdatedAt                string  `json:"updatedAt"`
	Revision                 int64   `json:"revision"`
	VoidedAt                 *string `json:"voidedAt,omitempty"`
	VoidedBy                 string  `json:"voidedBy,omitempty"`
	Replayed                 bool    `json:"replayed,omitempty"`
}

func toTxnDTO(tx Transaction) txnDTO {
	d := txnDTO{
		ID: tx.ID, AccountID: tx.AccountID, AccountName: tx.AccountName,
		AccountVisibility: tx.AccountVisibility, Type: tx.Type,
		AmountMinor: tx.AmountMinor, CurrencyCode: tx.CurrencyCode,
		TransactionDate: tx.TransactionDate, Description: tx.Description,
		PayeeID: tx.PayeeID, PayeeName: tx.PayeeName,
		CategoryID: tx.CategoryID, CategoryName: tx.CategoryName,
		TransferID:               tx.TransferID,
		CounterpartAccountID:     tx.CounterpartAccountID,
		CounterpartAccountName:   tx.CounterpartAccountName,
		CounterpartTransactionID: tx.CounterpartTransactionID,
		CreatedBy:                tx.CreatedBy, UpdatedBy: tx.UpdatedBy,
		CreatedAt: tx.CreatedAt.Format(time.RFC3339), UpdatedAt: tx.UpdatedAt.Format(time.RFC3339),
		Revision: tx.Revision, VoidedBy: tx.VoidedBy,
	}
	if tx.VoidedAt != nil {
		s := tx.VoidedAt.Format(time.RFC3339)
		d.VoidedAt = &s
	}
	return d
}

type categoryDTO struct {
	ID         string  `json:"id"`
	GroupID    string  `json:"groupId,omitempty"`
	Name       string  `json:"name"`
	Kind       string  `json:"kind"`
	SortOrder  int64   `json:"sortOrder"`
	// Not omitempty: an absent archivedAt key does not clear a stale
	// value in the client's persisted-collection merge on unarchive;
	// an explicit null does.
	ArchivedAt *string `json:"archivedAt"`
	CreatedBy  string  `json:"createdBy"`
	CreatedAt  string  `json:"createdAt"`
	UpdatedAt  string  `json:"updatedAt"`
	Revision   int64   `json:"revision"`
}

func toCategoryDTO(c Category) categoryDTO {
	d := categoryDTO{
		ID: c.ID, GroupID: c.GroupID, Name: c.Name, Kind: c.Kind, SortOrder: c.SortOrder,
		CreatedBy: c.CreatedBy, CreatedAt: c.CreatedAt.Format(time.RFC3339),
		UpdatedAt: c.UpdatedAt.Format(time.RFC3339), Revision: c.Revision,
	}
	if c.ArchivedAt != nil {
		s := c.ArchivedAt.Format(time.RFC3339)
		d.ArchivedAt = &s
	}
	return d
}

type groupDTO struct {
	ID         string  `json:"id"`
	Name       string  `json:"name"`
	SortOrder  int64   `json:"sortOrder"`
	ArchivedAt *string `json:"archivedAt,omitempty"`
	CreatedBy  string  `json:"createdBy"`
	CreatedAt  string  `json:"createdAt"`
	UpdatedAt  string  `json:"updatedAt"`
	Revision   int64   `json:"revision"`
}

func toGroupDTO(g CategoryGroup) groupDTO {
	d := groupDTO{
		ID: g.ID, Name: g.Name, SortOrder: g.SortOrder, CreatedBy: g.CreatedBy,
		CreatedAt: g.CreatedAt.Format(time.RFC3339), UpdatedAt: g.UpdatedAt.Format(time.RFC3339),
		Revision: g.Revision,
	}
	if g.ArchivedAt != nil {
		s := g.ArchivedAt.Format(time.RFC3339)
		d.ArchivedAt = &s
	}
	return d
}

type payeeDTO struct {
	ID          string  `json:"id"`
	Name        string  `json:"name"`
	Scope       string  `json:"scope"`
	OwnerUserID string  `json:"ownerUserId,omitempty"`
	ArchivedAt  *string `json:"archivedAt,omitempty"`
	CreatedBy   string  `json:"createdBy"`
	CreatedAt   string  `json:"createdAt"`
	UpdatedAt   string  `json:"updatedAt"`
	Revision    int64   `json:"revision"`
}

func toPayeeDTO(p Payee) payeeDTO {
	d := payeeDTO{
		ID: p.ID, Name: p.Name, Scope: p.Scope, CreatedBy: p.CreatedBy,
		CreatedAt: p.CreatedAt.Format(time.RFC3339), UpdatedAt: p.UpdatedAt.Format(time.RFC3339),
		Revision: p.Revision,
	}
	if p.Scope == VisibilityPrivate {
		d.OwnerUserID = p.OwnerUserID
	}
	if p.ArchivedAt != nil {
		s := p.ArchivedAt.Format(time.RFC3339)
		d.ArchivedAt = &s
	}
	return d
}

type transferDTO struct {
	ID              string  `json:"id"`
	FromAccountID   string  `json:"fromAccountId"`
	ToAccountID     string  `json:"toAccountId"`
	FromAccountName string  `json:"fromAccountName,omitempty"`
	ToAccountName   string  `json:"toAccountName,omitempty"`
	AmountMinor     int64   `json:"amountMinor"`
	CurrencyCode    string  `json:"currencyCode"`
	TransactionDate string  `json:"transactionDate"`
	Description     string  `json:"description"`
	FromTransaction *txnDTO `json:"fromTransaction,omitempty"`
	ToTransaction   *txnDTO `json:"toTransaction,omitempty"`
	CreatedAt       string  `json:"createdAt"`
	VoidedAt        *string `json:"voidedAt,omitempty"`
	Replayed        bool    `json:"replayed,omitempty"`
}

func toTransferDTO(tr Transfer) transferDTO {
	d := transferDTO{
		ID: tr.ID, FromAccountID: tr.FromAccountID, ToAccountID: tr.ToAccountID,
		AmountMinor: tr.AmountMinor, CurrencyCode: tr.CurrencyCode,
		TransactionDate: tr.TransactionDate, Description: tr.Description,
		CreatedAt: tr.CreatedAt.Format(time.RFC3339),
	}
	if tr.FromTransaction != nil {
		t := toTxnDTO(*tr.FromTransaction)
		d.FromTransaction = &t
		d.FromAccountName = tr.FromTransaction.AccountName
	}
	if tr.ToTransaction != nil {
		t := toTxnDTO(*tr.ToTransaction)
		d.ToTransaction = &t
		d.ToAccountName = tr.ToTransaction.AccountName
	}
	if tr.VoidedAt != nil {
		s := tr.VoidedAt.Format(time.RFC3339)
		d.VoidedAt = &s
	}
	return d
}

// --- accounts ---

func (h *Handler) listAccounts(w http.ResponseWriter, r *http.Request) {
	includeArchived := r.URL.Query().Get("archived") == "true"
	accounts, err := h.Service.ListAccounts(r.Context(), principal(r), includeArchived)
	if err != nil {
		h.mapErr(w, err)
		return
	}
	out := []accountDTO{}
	for _, ac := range accounts {
		out = append(out, toAccountDTO(ac))
	}
	h.writeJSON(w, http.StatusOK, map[string]any{"accounts": out})
}

func (h *Handler) createAccount(w http.ResponseWriter, r *http.Request) {
	var in CreateAccountInput
	if !h.decodeStrict(w, r, &in) {
		return
	}
	in.IdempotencyKey = strings.TrimSpace(r.Header.Get("Idempotency-Key"))
	ac, replayed, err := h.Service.CreateAccount(r.Context(), principal(r), in)
	if err != nil {
		h.mapErr(w, err)
		return
	}
	dto := toAccountDTO(ac)
	dto.Replayed = replayed
	h.writeJSON(w, isReplay(w, replayed), dto)
}

func (h *Handler) getAccount(w http.ResponseWriter, r *http.Request) {
	ac, err := h.Service.GetAccount(r.Context(), principal(r), r.PathValue("id"))
	if err != nil {
		h.mapErr(w, err)
		return
	}
	h.writeJSON(w, http.StatusOK, toAccountDTO(ac))
}

func (h *Handler) updateAccount(w http.ResponseWriter, r *http.Request) {
	var in UpdateAccountInput
	if !h.decodeStrict(w, r, &in) {
		return
	}
	ac, err := h.Service.UpdateAccount(r.Context(), principal(r), r.PathValue("id"), in)
	if err != nil {
		h.mapErr(w, err)
		return
	}
	h.writeJSON(w, http.StatusOK, toAccountDTO(ac))
}

type expectedRevisionBody struct {
	ExpectedRevision int64 `json:"expectedRevision"`
}

func (h *Handler) archiveAccount(w http.ResponseWriter, r *http.Request) {
	var in expectedRevisionBody
	if !h.decodeStrict(w, r, &in) {
		return
	}
	ac, err := h.Service.ArchiveAccount(r.Context(), principal(r), r.PathValue("id"), in.ExpectedRevision)
	if err != nil {
		h.mapErr(w, err)
		return
	}
	h.writeJSON(w, http.StatusOK, toAccountDTO(ac))
}

// --- transactions ---

func parseLimit(raw string) (int, error) {
	if raw == "" {
		return 50, nil
	}
	n, err := strconv.Atoi(raw)
	if err != nil || n < 1 {
		return 0, validationf("limit must be a positive integer")
	}
	if n > 200 {
		n = 200
	}
	return n, nil
}

func (h *Handler) listTransactions(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	limit, err := parseLimit(q.Get("limit"))
	if err != nil {
		h.mapErr(w, err)
		return
	}
	f := TxnFilter{
		AccountID: q.Get("accountId"), From: q.Get("from"), To: q.Get("to"),
		CategoryID: q.Get("categoryId"), PayeeID: q.Get("payeeId"), Type: q.Get("type"),
		Limit: limit, Cursor: q.Get("cursor"),
	}
	if f.From != "" {
		if err := ValidateTransactionDate(f.From); err != nil {
			h.mapErr(w, err)
			return
		}
	}
	if f.To != "" {
		if err := ValidateTransactionDate(f.To); err != nil {
			h.mapErr(w, err)
			return
		}
	}
	if f.From != "" && f.To != "" && f.From > f.To {
		h.mapErr(w, validationf("from must not be after to"))
		return
	}
	switch f.Type {
	case "", TxnIncome, TxnExpense, TxnTransferLeg, TxnOpening, TxnAdjustment:
	default:
		h.mapErr(w, validationf("type is invalid"))
		return
	}
	page, next, err := h.Service.ListTransactions(r.Context(), principal(r), f)
	if err != nil {
		h.mapErr(w, err)
		return
	}
	out := []txnDTO{}
	for _, tx := range page {
		out = append(out, toTxnDTO(tx))
	}
	var nextCursor any
	if next != "" {
		nextCursor = next
	}
	h.writeJSON(w, http.StatusOK, map[string]any{"transactions": out, "nextCursor": nextCursor})
}

func (h *Handler) createTransaction(w http.ResponseWriter, r *http.Request) {
	var in CreateTransactionInput
	if !h.decodeStrict(w, r, &in) {
		return
	}
	in.IdempotencyKey = strings.TrimSpace(r.Header.Get("Idempotency-Key"))
	tx, replayed, err := h.Service.CreateTransaction(r.Context(), principal(r), in)
	if err != nil {
		h.mapErr(w, err)
		return
	}
	dto := toTxnDTO(tx)
	dto.Replayed = replayed
	h.writeJSON(w, isReplay(w, replayed), dto)
}

func (h *Handler) getTransaction(w http.ResponseWriter, r *http.Request) {
	tx, err := h.Service.GetTransaction(r.Context(), principal(r), r.PathValue("id"))
	if err != nil {
		h.mapErr(w, err)
		return
	}
	h.writeJSON(w, http.StatusOK, toTxnDTO(tx))
}

func (h *Handler) updateTransaction(w http.ResponseWriter, r *http.Request) {
	var in UpdateTransactionInput
	if !h.decodeStrict(w, r, &in) {
		return
	}
	in.IdempotencyKey = strings.TrimSpace(r.Header.Get("Idempotency-Key"))
	tx, replayed, err := h.Service.UpdateTransaction(r.Context(), principal(r), r.PathValue("id"), in)
	if err != nil {
		h.mapErr(w, err)
		return
	}
	dto := toTxnDTO(tx)
	dto.Replayed = replayed
	if replayed {
		w.Header().Set("Idempotent-Replay", "true")
	}
	h.writeJSON(w, http.StatusOK, dto)
}

func (h *Handler) voidTransaction(w http.ResponseWriter, r *http.Request) {
	var in expectedRevisionBody
	if !h.decodeStrict(w, r, &in) {
		return
	}
	tx, replayed, err := h.Service.VoidTransaction(r.Context(), principal(r), r.PathValue("id"), in.ExpectedRevision, strings.TrimSpace(r.Header.Get("Idempotency-Key")))
	if err != nil {
		h.mapErr(w, err)
		return
	}
	dto := toTxnDTO(tx)
	dto.Replayed = replayed
	if replayed {
		w.Header().Set("Idempotent-Replay", "true")
	}
	h.writeJSON(w, http.StatusOK, dto)
}

// --- transfers ---

func (h *Handler) createTransfer(w http.ResponseWriter, r *http.Request) {
	var in CreateTransferInput
	if !h.decodeStrict(w, r, &in) {
		return
	}
	in.IdempotencyKey = strings.TrimSpace(r.Header.Get("Idempotency-Key"))
	tr, replayed, err := h.Service.CreateTransfer(r.Context(), principal(r), in)
	if err != nil {
		h.mapErr(w, err)
		return
	}
	dto := toTransferDTO(tr)
	dto.Replayed = replayed
	h.writeJSON(w, isReplay(w, replayed), dto)
}

func (h *Handler) getTransfer(w http.ResponseWriter, r *http.Request) {
	tr, err := h.Service.GetTransfer(r.Context(), principal(r), r.PathValue("id"))
	if err != nil {
		h.mapErr(w, err)
		return
	}
	h.writeJSON(w, http.StatusOK, toTransferDTO(tr))
}

// --- taxonomy ---

func (h *Handler) listGroups(w http.ResponseWriter, r *http.Request) {
	groups, err := h.Service.ListCategoryGroups(r.Context(), principal(r))
	if err != nil {
		h.mapErr(w, err)
		return
	}
	out := []groupDTO{}
	for _, g := range groups {
		out = append(out, toGroupDTO(g))
	}
	h.writeJSON(w, http.StatusOK, map[string]any{"categoryGroups": out})
}

func (h *Handler) createGroup(w http.ResponseWriter, r *http.Request) {
	var in CreateGroupInput
	if !h.decodeStrict(w, r, &in) {
		return
	}
	g, err := h.Service.CreateCategoryGroup(r.Context(), principal(r), in)
	if err != nil {
		h.mapErr(w, err)
		return
	}
	h.writeJSON(w, http.StatusCreated, toGroupDTO(g))
}

func (h *Handler) updateGroup(w http.ResponseWriter, r *http.Request) {
	var in UpdateGroupInput
	if !h.decodeStrict(w, r, &in) {
		return
	}
	g, err := h.Service.UpdateCategoryGroup(r.Context(), principal(r), r.PathValue("id"), in)
	if err != nil {
		h.mapErr(w, err)
		return
	}
	h.writeJSON(w, http.StatusOK, toGroupDTO(g))
}

func (h *Handler) listCategories(w http.ResponseWriter, r *http.Request) {
	cats, err := h.Service.ListCategories(r.Context(), principal(r))
	if err != nil {
		h.mapErr(w, err)
		return
	}
	out := []categoryDTO{}
	for _, c := range cats {
		out = append(out, toCategoryDTO(c))
	}
	h.writeJSON(w, http.StatusOK, map[string]any{"categories": out})
}

func (h *Handler) createCategory(w http.ResponseWriter, r *http.Request) {
	var in CreateCategoryInput
	if !h.decodeStrict(w, r, &in) {
		return
	}
	c, err := h.Service.CreateCategory(r.Context(), principal(r), in)
	if err != nil {
		h.mapErr(w, err)
		return
	}
	h.writeJSON(w, http.StatusCreated, toCategoryDTO(c))
}

func (h *Handler) updateCategory(w http.ResponseWriter, r *http.Request) {
	var in UpdateCategoryInput
	if !h.decodeStrict(w, r, &in) {
		return
	}
	c, err := h.Service.UpdateCategory(r.Context(), principal(r), r.PathValue("id"), in)
	if err != nil {
		h.mapErr(w, err)
		return
	}
	h.writeJSON(w, http.StatusOK, toCategoryDTO(c))
}

func (h *Handler) deleteCategory(w http.ResponseWriter, r *http.Request) {
	var in expectedRevisionBody
	if !h.decodeStrict(w, r, &in) {
		return
	}
	c, err := h.Service.DeleteCategory(r.Context(), principal(r), r.PathValue("id"), in.ExpectedRevision)
	if err != nil {
		h.mapErr(w, err)
		return
	}
	h.writeJSON(w, http.StatusOK, toCategoryDTO(c))
}

func (h *Handler) listPayees(w http.ResponseWriter, r *http.Request) {
	payees, err := h.Service.ListPayees(r.Context(), principal(r))
	if err != nil {
		h.mapErr(w, err)
		return
	}
	out := []payeeDTO{}
	for _, p := range payees {
		out = append(out, toPayeeDTO(p))
	}
	h.writeJSON(w, http.StatusOK, map[string]any{"payees": out})
}

func (h *Handler) createPayee(w http.ResponseWriter, r *http.Request) {
	var in CreatePayeeInput
	if !h.decodeStrict(w, r, &in) {
		return
	}
	p, err := h.Service.CreatePayee(r.Context(), principal(r), in)
	if err != nil {
		h.mapErr(w, err)
		return
	}
	h.writeJSON(w, http.StatusCreated, toPayeeDTO(p))
}

func (h *Handler) updatePayee(w http.ResponseWriter, r *http.Request) {
	var in UpdatePayeeInput
	if !h.decodeStrict(w, r, &in) {
		return
	}
	p, err := h.Service.UpdatePayee(r.Context(), principal(r), r.PathValue("id"), in)
	if err != nil {
		h.mapErr(w, err)
		return
	}
	h.writeJSON(w, http.StatusOK, toPayeeDTO(p))
}

// --- summary ---

type categoryTotalDTO struct {
	CategoryID   string `json:"categoryId"`
	CategoryName string `json:"categoryName"`
	Kind         string `json:"kind"`
	IncomeMinor  int64  `json:"incomeMinor"`
	ExpenseMinor int64  `json:"expenseMinor"`
}

func (h *Handler) summary(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	sum, err := h.Service.Summary(r.Context(), principal(r), q.Get("from"), q.Get("to"))
	if err != nil {
		h.mapErr(w, err)
		return
	}
	byCat := []categoryTotalDTO{}
	for _, ct := range sum.ByCategory {
		byCat = append(byCat, categoryTotalDTO{
			CategoryID: ct.CategoryID, CategoryName: ct.CategoryName, Kind: ct.Kind,
			IncomeMinor: ct.IncomeMinor, ExpenseMinor: ct.ExpenseMinor,
		})
	}
	recent := []txnDTO{}
	for _, tx := range sum.RecentTransactions {
		recent = append(recent, toTxnDTO(*tx))
	}
	resp := map[string]any{
		"currencyCode":        sum.CurrencyCode,
		"totalBalanceMinor":   sum.TotalBalanceMinor,
		"sharedBalanceMinor":  sum.SharedBalanceMinor,
		"privateBalanceMinor": sum.PrivateBalanceMinor,
		"incomeMinor":         sum.IncomeMinor,
		"expenseMinor":        sum.ExpenseMinor,
		"netMinor":            sum.NetMinor,
		"byCategory":          byCat,
		"recentTransactions":  recent,
	}
	if from := q.Get("from"); from != "" {
		resp["from"] = from
	}
	if to := q.Get("to"); to != "" {
		resp["to"] = to
	}
	h.writeJSON(w, http.StatusOK, resp)
}

// --- M11 credit statements ---

type statementDTO struct {
	ID                   string  `json:"id"`
	CreditAccountID      string  `json:"creditAccountId"`
	PeriodKey            string  `json:"periodKey"`
	NominalCloseDate     string  `json:"nominalCloseDate"`
	EffectiveCloseDate   string  `json:"effectiveCloseDate"`
	ScheduledPaymentDate string  `json:"scheduledPaymentDate"`
	PaymentAccountID     string  `json:"paymentAccountId,omitempty"`
	PaymentAccountName   string  `json:"paymentAccountName,omitempty"`
	PaymentAccountVisible bool   `json:"paymentAccountVisible"`
	OpeningBalanceMinor  int64   `json:"openingBalanceMinor"`
	ChargesMinor         int64   `json:"chargesMinor"`
	CreditsMinor         int64   `json:"creditsMinor"`
	AmountDueMinor       int64   `json:"amountDueMinor"`
	Status               string  `json:"status"`
	DisplayStatus        string  `json:"displayStatus"`
	SettlementTransferID string  `json:"settlementTransferId,omitempty"`
	SettledAt            *string `json:"settledAt,omitempty"`
	CutoffTransactionID  string  `json:"cutoffTransactionId,omitempty"`
	HasInconsistency     bool    `json:"hasInconsistency"`
	CreatedAt            string  `json:"createdAt"`
	UpdatedAt            string  `json:"updatedAt"`
	Revision             int64   `json:"revision"`
	Replayed             bool    `json:"replayed,omitempty"`
}

func toStatementDTO(st CreditStatement) statementDTO {
	d := statementDTO{
		ID: st.ID, CreditAccountID: st.CreditAccountID, PeriodKey: st.PeriodKey,
		NominalCloseDate: st.NominalCloseDate, EffectiveCloseDate: st.EffectiveCloseDate,
		ScheduledPaymentDate: st.ScheduledPaymentDate,
		OpeningBalanceMinor: st.OpeningBalanceMinor, ChargesMinor: st.ChargesMinor,
		CreditsMinor: st.CreditsMinor, AmountDueMinor: st.AmountDueMinor,
		Status: st.Status, DisplayStatus: st.DisplayStatus,
		CutoffTransactionID: st.CutoffTransactionID,
		HasInconsistency: st.HasInconsistency,
		PaymentAccountVisible: st.PaymentAccountVisible,
		CreatedAt: st.CreatedAt.Format(time.RFC3339), UpdatedAt: st.UpdatedAt.Format(time.RFC3339),
		Revision: st.Revision,
	}
	if st.PaymentAccountVisible {
		d.PaymentAccountID = st.PaymentAccountID
		d.PaymentAccountName = st.PaymentAccountName
		d.SettlementTransferID = st.SettlementTransferID
	}
	if st.SettledAt != nil {
		s := st.SettledAt.Format(time.RFC3339)
		d.SettledAt = &s
	}
	return d
}

func statementsDTO(stmts []CreditStatement) []statementDTO {
	out := []statementDTO{}
	for _, st := range stmts {
		out = append(out, toStatementDTO(st))
	}
	return out
}

type coverageDTO struct {
	PaymentAccountVisible      bool   `json:"paymentAccountVisible"`
	PaymentAccountID           string `json:"paymentAccountId,omitempty"`
	PaymentAccountName         string `json:"paymentAccountName,omitempty"`
	// Pointer money fields: absent (not €0) when the payment account
	// is not visible to the requesting principal.
	PaymentAccountBalanceMinor *int64 `json:"paymentAccountBalanceMinor,omitempty"`
	AmountDueMinor             int64  `json:"amountDueMinor"`
	EarlierObligationsMinor    int64  `json:"earlierObligationsMinor"`
	ProjectedRemainingMinor    *int64 `json:"projectedRemainingMinor,omitempty"`
	ShortfallMinor             *int64 `json:"shortfallMinor,omitempty"`
}

func toCoverageDTO(c StatementCoverage) coverageDTO {
	d := coverageDTO{
		PaymentAccountVisible:   c.PaymentAccountVisible,
		AmountDueMinor:          c.AmountDueMinor,
		EarlierObligationsMinor: c.EarlierObligationsMinor,
	}
	if c.PaymentAccountVisible {
		d.PaymentAccountID = c.PaymentAccountID
		d.PaymentAccountName = c.PaymentAccountName
		bal := c.PaymentAccountBalanceMinor
		d.PaymentAccountBalanceMinor = &bal
		rem := c.ProjectedRemainingMinor
		d.ProjectedRemainingMinor = &rem
		sh := c.ShortfallMinor
		d.ShortfallMinor = &sh
	}
	return d
}

type manualCandidateDTO struct {
	TransferID      string `json:"transferId"`
	AmountMinor     int64  `json:"amountMinor"`
	TransactionDate string `json:"transactionDate"`
	Description     string `json:"description"`
}

type statementItemDTO struct {
	TransactionID   string `json:"transactionId"`
	AmountMinor     int64  `json:"amountMinor"`
	TransactionDate string `json:"transactionDate"`
	Description     string `json:"description"`
	LiveVoided      bool   `json:"liveVoided"`
	LiveMismatch    bool   `json:"liveMismatch"`
	LiveAmountMinor int64  `json:"liveAmountMinor"`
}

func (h *Handler) listAllStatements(w http.ResponseWriter, r *http.Request) {
	stmts, err := h.Service.ListAllStatements(r.Context(), principal(r))
	if err != nil {
		h.mapErr(w, err)
		return
	}
	h.writeJSON(w, http.StatusOK, map[string]any{"statements": statementsDTO(stmts)})
}

func (h *Handler) listStatements(w http.ResponseWriter, r *http.Request) {
	stmts, err := h.Service.ListStatements(r.Context(), principal(r), r.PathValue("id"))
	if err != nil {
		h.mapErr(w, err)
		return
	}
	h.writeJSON(w, http.StatusOK, map[string]any{"statements": statementsDTO(stmts)})
}

func (h *Handler) getStatementDetail(w http.ResponseWriter, r *http.Request) {
	detail, err := h.Service.GetStatementDetail(r.Context(), principal(r), r.PathValue("id"))
	if err != nil {
		h.mapErr(w, err)
		return
	}
	items := []statementItemDTO{}
	for _, it := range detail.Items {
		items = append(items, statementItemDTO{
			TransactionID: it.TransactionID, AmountMinor: it.AmountMinor,
			TransactionDate: it.TransactionDate, Description: it.Description,
			LiveVoided: it.LiveVoided, LiveMismatch: it.LiveMismatch,
			LiveAmountMinor: it.LiveAmountMinor,
		})
	}
	carried := []txnDTO{}
	for _, tx := range detail.CarriedForward {
		carried = append(carried, toTxnDTO(tx))
	}
	candidates := []txnDTO{}
	for _, tx := range detail.CutoffCandidates {
		candidates = append(candidates, toTxnDTO(tx))
	}
	manual := []manualCandidateDTO{}
	for _, c := range detail.ManualCandidates {
		manual = append(manual, manualCandidateDTO{
			TransferID: c.TransferID, AmountMinor: c.AmountMinor,
			TransactionDate: c.TransactionDate, Description: c.Description,
		})
	}
	h.writeJSON(w, http.StatusOK, map[string]any{
		"statement":            toStatementDTO(detail.Statement),
		"items":                items,
		"carriedForward":       carried,
		"cutoffCandidates":     candidates,
		"coverage":             toCoverageDTO(detail.Coverage),
		"manualCandidates":     manual,
		"linkedPaymentsMinor":  detail.LinkedPaymentsMinor,
		"remainingDueMinor":    detail.RemainingDueMinor,
	})
}

func (h *Handler) adjustCutoff(w http.ResponseWriter, r *http.Request) {
	var in AdjustCutoffInput
	if !h.decodeStrict(w, r, &in) {
		return
	}
	in.IdempotencyKey = strings.TrimSpace(r.Header.Get("Idempotency-Key"))
	st, replayed, err := h.Service.AdjustCutoff(r.Context(), principal(r), r.PathValue("id"), in)
	if err != nil {
		h.mapErr(w, err)
		return
	}
	dto := toStatementDTO(st)
	dto.Replayed = replayed
	// The full detail is what the editor re-reads after a change.
	detail, err := h.Service.GetStatementDetail(r.Context(), principal(r), st.ID)
	if err != nil {
		h.mapErr(w, err)
		return
	}
	items := []statementItemDTO{}
	for _, it := range detail.Items {
		items = append(items, statementItemDTO{
			TransactionID: it.TransactionID, AmountMinor: it.AmountMinor,
			TransactionDate: it.TransactionDate, Description: it.Description,
			LiveVoided: it.LiveVoided, LiveMismatch: it.LiveMismatch, LiveAmountMinor: it.LiveAmountMinor,
		})
	}
	carried := []txnDTO{}
	for _, tx := range detail.CarriedForward {
		carried = append(carried, toTxnDTO(tx))
	}
	candidates := []txnDTO{}
	for _, tx := range detail.CutoffCandidates {
		candidates = append(candidates, toTxnDTO(tx))
	}
	dto.Replayed = replayed
	manual := []manualCandidateDTO{}
	for _, c := range detail.ManualCandidates {
		manual = append(manual, manualCandidateDTO{
			TransferID: c.TransferID, AmountMinor: c.AmountMinor,
			TransactionDate: c.TransactionDate, Description: c.Description,
		})
	}
	h.writeJSON(w, http.StatusOK, map[string]any{
		"statement": dto, "items": items, "carriedForward": carried,
		"cutoffCandidates": candidates, "coverage": toCoverageDTO(detail.Coverage),
		"manualCandidates": manual, "linkedPaymentsMinor": detail.LinkedPaymentsMinor,
		"remainingDueMinor": detail.RemainingDueMinor,
	})
}

func (h *Handler) settleStatement(w http.ResponseWriter, r *http.Request) {
	// Optional empty body; no fields are accepted.
	st, replayed, err := h.Service.SettleStatement(r.Context(), principal(r), r.PathValue("id"), strings.TrimSpace(r.Header.Get("Idempotency-Key")))
	if err != nil {
		h.mapErr(w, err)
		return
	}
	dto := toStatementDTO(st)
	dto.Replayed = replayed
	if replayed {
		w.Header().Set("Idempotent-Replay", "true")
	}
	h.writeJSON(w, http.StatusOK, dto)
}

type linkTransferBody struct {
	TransferID       string `json:"transferId"`
	ExpectedRevision int64  `json:"expectedRevision"`
}

func (h *Handler) linkTransfer(w http.ResponseWriter, r *http.Request) {
	var in linkTransferBody
	if !h.decodeStrict(w, r, &in) {
		return
	}
	st, replayed, err := h.Service.LinkTransfer(r.Context(), principal(r), r.PathValue("id"), strings.TrimSpace(in.TransferID), strings.TrimSpace(r.Header.Get("Idempotency-Key")), in.ExpectedRevision)
	if err != nil {
		h.mapErr(w, err)
		return
	}
	dto := toStatementDTO(st)
	dto.Replayed = replayed
	if replayed {
		w.Header().Set("Idempotent-Replay", "true")
	}
	h.writeJSON(w, http.StatusOK, dto)
}

func (h *Handler) creditOverview(w http.ResponseWriter, r *http.Request) {
	ov, err := h.Service.GetCreditOverview(r.Context(), principal(r), r.PathValue("id"))
	if err != nil {
		h.mapErr(w, err)
		return
	}
	resp := map[string]any{
		"account":                    toAccountDTO(ov.Account),
		"outstandingMinor":           ov.OutstandingMinor,
		"availableCreditMinor":       ov.AvailableCreditMinor,
		"usedCreditMinor":            ov.UsedCreditMinor,
		"overLimitMinor":             ov.OverLimitMinor,
		"nextCloseDate":              ov.NextCloseDate,
		"nextScheduledPaymentDate":   ov.NextScheduledPaymentDate,
		"unbilledChargesMinor":       ov.UnbilledChargesMinor,
		"unbilledCreditsMinor":       ov.UnbilledCreditsMinor,
		"unbilledNetMinor":           ov.UnbilledNetMinor,
	}
	if ov.LatestStatement != nil {
		resp["latestStatement"] = toStatementDTO(*ov.LatestStatement)
	}
	if ov.LatestCoverage != nil {
		resp["latestCoverage"] = toCoverageDTO(*ov.LatestCoverage)
	}
	h.writeJSON(w, http.StatusOK, resp)
}

func (h *Handler) reconcileAccount(w http.ResponseWriter, r *http.Request) {
	stmts, err := h.Service.ReconcileCreditAccount(r.Context(), principal(r), r.PathValue("id"))
	if err != nil {
		h.mapErr(w, err)
		return
	}
	h.writeJSON(w, http.StatusOK, map[string]any{"statements": statementsDTO(stmts)})
}

func (h *Handler) reconcileAll(w http.ResponseWriter, r *http.Request) {
	stmts, err := h.Service.ReconcileAllCredit(r.Context(), principal(r))
	if err != nil {
		h.mapErr(w, err)
		return
	}
	h.writeJSON(w, http.StatusOK, map[string]any{"statements": statementsDTO(stmts)})
}
