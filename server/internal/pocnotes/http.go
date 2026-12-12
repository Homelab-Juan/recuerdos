package pocnotes

import (
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"time"
)

// Handler serves the demonstrator endpoints. It is only registered when the
// server runs with POC_DEV_MODE=1 (see cmd/recuerdos). The X-Poc-Principal
// header is a demonstrator harness, NOT authentication: it exists so the PoC
// can prove per-principal browser namespaces. Real sessions replace it.
type Handler struct {
	Store Store
}

const (
	headerPrincipal = "X-Poc-Principal"
	headerIdemKey   = "Idempotency-Key"
	maxTextLen      = 500
	maxIDLen        = 128
	maxKeyLen       = 200
)

func (h *Handler) Register(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/v1/poc/notes", h.list)
	mux.HandleFunc("POST /api/v1/poc/notes", h.create)
}

func writeErr(w http.ResponseWriter, status int, code, message string) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(map[string]string{"code": code, "message": message})
}

func principal(r *http.Request) (string, bool) {
	p := strings.TrimSpace(r.Header.Get(headerPrincipal))
	return p, p != ""
}

func (h *Handler) list(w http.ResponseWriter, r *http.Request) {
	p, ok := principal(r)
	if !ok {
		writeErr(w, http.StatusBadRequest, "missing_principal", "X-Poc-Principal header is required in PoC dev mode")
		return
	}
	notes, err := h.Store.List(r.Context(), p)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "store_error", "could not list notes")
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]any{"notes": notes})
}

type createRequest struct {
	ID   string `json:"id"`
	Text string `json:"text"`
}

type noteResponse struct {
	ID        string    `json:"id"`
	Text      string    `json:"text"`
	CreatedAt time.Time `json:"createdAt"`
	Replayed  bool      `json:"replayed"`
}

func (h *Handler) create(w http.ResponseWriter, r *http.Request) {
	p, ok := principal(r)
	if !ok {
		writeErr(w, http.StatusBadRequest, "missing_principal", "X-Poc-Principal header is required in PoC dev mode")
		return
	}
	key := strings.TrimSpace(r.Header.Get(headerIdemKey))
	if key == "" || len(key) > maxKeyLen {
		writeErr(w, http.StatusBadRequest, "missing_idempotency_key", "Idempotency-Key header is required")
		return
	}
	var req createRequest
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096))
	if err := dec.Decode(&req); err != nil {
		writeErr(w, http.StatusBadRequest, "invalid_body", "request body must be JSON {id, text}")
		return
	}
	req.ID = strings.TrimSpace(req.ID)
	req.Text = strings.TrimSpace(req.Text)
	if req.ID == "" || len(req.ID) > maxIDLen || req.Text == "" || len(req.Text) > maxTextLen {
		writeErr(w, http.StatusUnprocessableEntity, "validation_failed", "id (1-128 chars) and text (1-500 chars) are required")
		return
	}
	note := Note{ID: req.ID, Text: req.Text}
	stored, replay, err := h.Store.CreateIdempotent(r.Context(), p, key, Fingerprint(note), note)
	if errors.Is(err, ErrKeyReuse) {
		writeErr(w, http.StatusConflict, "idempotency_key_reuse", "this idempotency key was already used with a different payload")
		return
	}
	if errors.Is(err, ErrIDConflict) {
		writeErr(w, http.StatusConflict, "note_id_conflict", "a note with this id already exists for this principal")
		return
	}
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "store_error", "could not store note")
		return
	}
	status := http.StatusCreated
	if replay {
		status = http.StatusOK
	}
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(noteResponse{
		ID: stored.ID, Text: stored.Text, CreatedAt: stored.CreatedAt, Replayed: replay,
	})
}
