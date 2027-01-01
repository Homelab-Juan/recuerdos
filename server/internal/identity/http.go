package identity

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strconv"
	"time"
)

// Handler serves the M6 auth/household endpoints over a Service.
// PocDevMode is reported (only when true) so the demonstrator shell can
// show the PoC panel in POC_DEV_MODE; it grants nothing.
type Handler struct {
	Service    *Service
	PocDevMode bool
}

type userDTO struct {
	ID        string `json:"id"`
	LoginName string `json:"loginName"`
}

type householdDTO struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	Role string `json:"role"`
}

type sessionDTO struct {
	Authenticated bool          `json:"authenticated"`
	User          *userDTO      `json:"user,omitempty"`
	Household     *householdDTO `json:"household,omitempty"`
	CSRFToken     string        `json:"csrfToken,omitempty"`
	SessionToken  string        `json:"sessionToken,omitempty"`
	ExpiresAt     string        `json:"expiresAt,omitempty"`
	PocDevMode    bool          `json:"pocDevMode,omitempty"`
}

type managedSessionDTO struct {
	ID                string `json:"id"`
	UserAgent         string `json:"userAgent"`
	IPAddress         string `json:"ipAddress"`
	CreatedAt         string `json:"createdAt"`
	LastSeenAt        string `json:"lastSeenAt"`
	IdleExpiresAt     string `json:"idleExpiresAt"`
	AbsoluteExpiresAt string `json:"absoluteExpiresAt"`
	Current           bool   `json:"current"`
}

func (h *Handler) writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

// mapErr translates service errors to stable (status, code, message).
func (h *Handler) mapErr(w http.ResponseWriter, err error) {
	var status int
	var code, msg string
	switch {
	case errors.Is(err, ErrRateLimited):
		status, code, msg = http.StatusTooManyRequests, "rate_limited", "too many failed attempts; try again later"
	case errors.Is(err, ErrInvalidCredentials):
		status, code, msg = http.StatusUnauthorized, "invalid_credentials", "invalid login identifier or password"
	case errors.Is(err, ErrUnauthenticated):
		status, code, msg = http.StatusUnauthorized, "unauthenticated", "authentication required"
	case errors.Is(err, ErrForbidden):
		status, code, msg = http.StatusForbidden, "forbidden", "not permitted"
	case errors.Is(err, ErrNotFound):
		status, code, msg = http.StatusNotFound, "not_found", "not found"
	case errors.Is(err, ErrInvalidInvitation):
		status, code, msg = http.StatusBadRequest, "invalid_invitation", "invitation is invalid or expired"
	case errors.Is(err, ErrInvalidToken):
		status, code, msg = http.StatusBadRequest, "invalid_token", "recovery token is invalid or expired"
	case errors.Is(err, ErrLoginTaken):
		status, code, msg = http.StatusConflict, "login_taken", "that login identifier is already in use"
	case errors.Is(err, ErrAlreadyMember):
		status, code, msg = http.StatusConflict, "already_member", "already a member of this household"
	case errors.Is(err, ErrSelfRevoke), errors.Is(err, ErrLastOwner):
		status, code, msg = http.StatusConflict, "invalid_state", err.Error()
	case errors.Is(err, ErrInvalidState), errors.Is(err, ErrInvalidTarget):
		status, code, msg = http.StatusConflict, "invalid_state", "operation is not valid for the current state"
	case errors.Is(err, ErrValidation):
		status, code, msg = http.StatusUnprocessableEntity, "validation_failed", validationMessage(err)
	default:
		status, code, msg = http.StatusInternalServerError, "internal_error", "internal error"
	}
	writeAPIErr(w, status, code, msg)
}

func validationMessage(err error) string {
	// ErrValidation wraps the specific reason after ": ".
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

func (h *Handler) decodeBody(w http.ResponseWriter, r *http.Request, v any) bool {
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 8192))
	if err := dec.Decode(v); err != nil {
		writeAPIErr(w, http.StatusBadRequest, "invalid_body", "request body must be valid JSON")
		return false
	}
	return true
}

func (h *Handler) sessionResponse(a Authenticated) sessionDTO {
	return sessionDTO{
		Authenticated: true,
		User:          &userDTO{ID: a.UserID, LoginName: a.LoginName},
		Household: &householdDTO{
			ID: a.HouseholdID, Name: a.HouseholdName, Role: a.Role,
		},
		CSRFToken: a.CSRFraw,
	}
}

func (h *Handler) bearerSessionResponse(a Authenticated) sessionDTO {
	resp := h.sessionResponse(a)
	resp.CSRFToken = ""
	resp.SessionToken = a.SessionRaw
	resp.ExpiresAt = a.ExpiresAt.Format(time.RFC3339)
	return resp
}

func (h *Handler) principalResponse(p *Principal) sessionDTO {
	return sessionDTO{
		Authenticated: true,
		User:          &userDTO{ID: p.UserID, LoginName: p.LoginName},
		Household: &householdDTO{
			ID: p.HouseholdID, Name: p.HouseholdName, Role: p.Role,
		},
	}
}

// Register wires routes. Order of middleware: Origin (unsafe) →
// Principal (protected) → CSRF (protected unsafe).
func (h *Handler) Register(mux *http.ServeMux) {
	s := h.Service
	origin := s.RequireOrigin
	auth := s.RequirePrincipal(false)
	owner := s.RequirePrincipal(true)
	csrf := s.RequireCSRF

	mux.Handle("POST /api/v1/auth/login", origin(http.HandlerFunc(h.login)))
	mux.Handle("POST /api/v1/auth/logout", origin(auth(csrf(http.HandlerFunc(h.logout)))))
	mux.Handle("GET /api/v1/auth/session", http.HandlerFunc(h.session))
	mux.Handle("GET /api/v1/auth/csrf", auth(http.HandlerFunc(h.csrf)))
	mux.Handle("POST /api/v1/auth/password", origin(auth(csrf(http.HandlerFunc(h.changePassword)))))
	mux.Handle("POST /api/v1/auth/recovery/redeem", origin(http.HandlerFunc(h.redeemRecovery)))
	mux.Handle("GET /api/v1/me", auth(http.HandlerFunc(h.session)))
	mux.Handle("GET /api/v1/me/sessions", auth(http.HandlerFunc(h.listSessions)))
	mux.Handle("DELETE /api/v1/me/sessions/{id}", origin(auth(csrf(http.HandlerFunc(h.revokeSession)))))
	mux.Handle("GET /api/v1/household", auth(http.HandlerFunc(h.household)))
	mux.Handle("GET /api/v1/household/members", auth(http.HandlerFunc(h.listMembers)))
	mux.Handle("POST /api/v1/household/invitations", origin(owner(csrf(http.HandlerFunc(h.createInvitation)))))
	mux.Handle("GET /api/v1/household/invitations", owner(http.HandlerFunc(h.listInvitations)))
	mux.Handle("DELETE /api/v1/household/invitations/{id}", origin(owner(csrf(http.HandlerFunc(h.revokeInvitation)))))
	mux.Handle("DELETE /api/v1/household/members/{id}", origin(owner(csrf(http.HandlerFunc(h.revokeMember)))))
	mux.Handle("POST /api/v1/household/members/{id}/recovery", origin(owner(csrf(http.HandlerFunc(h.issueRecovery)))))
	mux.Handle("POST /api/v1/invitations/accept", origin(http.HandlerFunc(h.acceptInvitation)))
}

type loginRequest struct {
	LoginName string `json:"loginName"`
	Password  string `json:"password"`
	Transport string `json:"transport,omitempty"`
}

func (h *Handler) login(w http.ResponseWriter, r *http.Request) {
	var req loginRequest
	if !h.decodeBody(w, r, &req) {
		return
	}
	if req.Transport != "" && req.Transport != AuthMethodCookie && req.Transport != AuthMethodBearer {
		writeAPIErr(w, http.StatusUnprocessableEntity, "validation_failed", "transport must be cookie or bearer")
		return
	}
	if req.LoginName == "" || req.Password == "" {
		writeAPIErr(w, http.StatusBadRequest, "invalid_body", "loginName and password are required")
		return
	}
	auth, err := h.Service.Login(r.Context(), LoginRequest{
		LoginName: req.LoginName, Password: req.Password,
		UserAgent: r.UserAgent(), IP: h.Service.ClientIP(r),
	})
	if err != nil {
		var rlErr *RateLimitError
		if errors.As(err, &rlErr) && rlErr.RetryAfter > 0 {
			w.Header().Set("Retry-After", strconv.Itoa(int(rlErr.RetryAfter.Seconds())+1))
		}
		h.mapErr(w, err)
		return
	}
	if req.Transport == AuthMethodBearer {
		h.writeJSON(w, http.StatusOK, h.bearerSessionResponse(auth))
		return
	}
	h.Service.SetSessionCookie(w, auth.SessionRaw, auth.ExpiresAt)
	h.writeJSON(w, http.StatusOK, h.sessionResponse(auth))
}

func (h *Handler) logout(w http.ResponseWriter, r *http.Request) {
	p := PrincipalFromContext(r.Context())
	if err := h.Service.Logout(r.Context(), p, h.Service.ClientIP(r)); err != nil {
		h.mapErr(w, err)
		return
	}
	if p.AuthMethod != AuthMethodBearer {
		h.Service.ClearSessionCookie(w)
	}
	h.writeJSON(w, http.StatusOK, sessionDTO{Authenticated: false, PocDevMode: h.PocDevMode})
}

func (h *Handler) session(w http.ResponseWriter, r *http.Request) {
	p, err := h.Service.PrincipalFromRequest(w, r)
	if err != nil {
		h.writeJSON(w, http.StatusUnauthorized, sessionDTO{Authenticated: false, PocDevMode: h.PocDevMode})
		return
	}
	resp := h.principalResponse(p)
	resp.PocDevMode = h.PocDevMode
	h.writeJSON(w, http.StatusOK, resp)
}

func (h *Handler) listSessions(w http.ResponseWriter, r *http.Request) {
	p := PrincipalFromContext(r.Context())
	sessions, err := h.Service.ListSessions(r.Context(), p)
	if err != nil {
		h.mapErr(w, err)
		return
	}
	out := []managedSessionDTO{}
	for _, session := range sessions {
		out = append(out, managedSessionDTO{
			ID:                session.ID,
			UserAgent:         session.UserAgent,
			IPAddress:         session.IPAddress,
			CreatedAt:         session.CreatedAt.Format(time.RFC3339),
			LastSeenAt:        session.LastSeenAt.Format(time.RFC3339),
			IdleExpiresAt:     session.IdleExpiresAt.Format(time.RFC3339),
			AbsoluteExpiresAt: session.AbsoluteExpiresAt.Format(time.RFC3339),
			Current:           session.ID == p.SessionID,
		})
	}
	h.writeJSON(w, http.StatusOK, map[string]any{"sessions": out})
}

func (h *Handler) revokeSession(w http.ResponseWriter, r *http.Request) {
	p := PrincipalFromContext(r.Context())
	id := r.PathValue("id")
	if err := h.Service.RevokeSession(r.Context(), p, id, h.Service.ClientIP(r)); err != nil {
		h.mapErr(w, err)
		return
	}
	if id == p.SessionID && p.AuthMethod == AuthMethodCookie {
		h.Service.ClearSessionCookie(w)
	}
	h.writeJSON(w, http.StatusOK, map[string]any{"id": id, "revoked": true})
}

func (h *Handler) csrf(w http.ResponseWriter, r *http.Request) {
	p := PrincipalFromContext(r.Context())
	raw, err := h.Service.RotateCSRF(r.Context(), p)
	if err != nil {
		h.mapErr(w, err)
		return
	}
	h.writeJSON(w, http.StatusOK, map[string]string{"csrfToken": raw})
}

type changePasswordRequest struct {
	CurrentPassword string `json:"currentPassword"`
	NewPassword     string `json:"newPassword"`
}

func (h *Handler) changePassword(w http.ResponseWriter, r *http.Request) {
	var req changePasswordRequest
	if !h.decodeBody(w, r, &req) {
		return
	}
	p := PrincipalFromContext(r.Context())
	auth, err := h.Service.ChangePassword(r.Context(), p, req.CurrentPassword, req.NewPassword, r.UserAgent(), h.Service.ClientIP(r))
	if err != nil {
		h.mapErr(w, err)
		return
	}
	if p.AuthMethod == AuthMethodBearer {
		w.Header().Set(sessionTokenHeader, auth.SessionRaw)
		h.writeJSON(w, http.StatusOK, h.bearerSessionResponse(auth))
		return
	}
	h.Service.SetSessionCookie(w, auth.SessionRaw, auth.ExpiresAt)
	h.writeJSON(w, http.StatusOK, h.sessionResponse(auth))
}

type redeemRecoveryRequest struct {
	Token       string `json:"token"`
	NewPassword string `json:"newPassword"`
	Password    string `json:"password"` // accepted alias
}

func (h *Handler) redeemRecovery(w http.ResponseWriter, r *http.Request) {
	var req redeemRecoveryRequest
	if !h.decodeBody(w, r, &req) {
		return
	}
	pw := req.NewPassword
	if pw == "" {
		pw = req.Password
	}
	auth, err := h.Service.RedeemRecovery(r.Context(), req.Token, pw, r.UserAgent(), h.Service.ClientIP(r))
	if err != nil {
		h.mapErr(w, err)
		return
	}
	h.Service.SetSessionCookie(w, auth.SessionRaw, auth.ExpiresAt)
	h.writeJSON(w, http.StatusOK, h.sessionResponse(auth))
}

func (h *Handler) household(w http.ResponseWriter, r *http.Request) {
	p := PrincipalFromContext(r.Context())
	hh, err := h.Service.GetHousehold(r.Context(), p)
	if err != nil {
		h.mapErr(w, err)
		return
	}
	h.writeJSON(w, http.StatusOK, map[string]any{
		"id": hh.ID, "name": hh.Name, "yourRole": p.Role,
		"createdAt": hh.CreatedAt.Format(time.RFC3339),
	})
}

type memberDTO struct {
	ID        string  `json:"id"`
	UserID    string  `json:"userId"`
	LoginName string  `json:"loginName"`
	Role      string  `json:"role"`
	State     string  `json:"state"`
	CreatedAt string  `json:"createdAt"`
	RevokedAt *string `json:"revokedAt"`
}

func (h *Handler) listMembers(w http.ResponseWriter, r *http.Request) {
	p := PrincipalFromContext(r.Context())
	members, err := h.Service.ListMembers(r.Context(), p)
	if err != nil {
		h.mapErr(w, err)
		return
	}
	out := []memberDTO{}
	for _, m := range members {
		dto := memberDTO{
			ID: m.ID, UserID: m.UserID, LoginName: m.LoginName, Role: m.Role, State: m.State,
			CreatedAt: m.CreatedAt.Format(time.RFC3339),
		}
		if m.RevokedAt != nil {
			s := m.RevokedAt.Format(time.RFC3339)
			dto.RevokedAt = &s
		}
		out = append(out, dto)
	}
	h.writeJSON(w, http.StatusOK, map[string]any{"members": out})
}

func (h *Handler) createInvitation(w http.ResponseWriter, r *http.Request) {
	// Optional empty JSON body is accepted and ignored.
	_, _ = io.Copy(io.Discard, http.MaxBytesReader(w, r.Body, 4096))
	p := PrincipalFromContext(r.Context())
	inv, raw, err := h.Service.CreateInvitation(r.Context(), p, r.UserAgent(), h.Service.ClientIP(r))
	if err != nil {
		h.mapErr(w, err)
		return
	}
	h.writeJSON(w, http.StatusCreated, map[string]any{
		"id": inv.ID, "token": raw,
		"expiresAt": inv.ExpiresAt.Format(time.RFC3339),
		"createdAt": inv.CreatedAt.Format(time.RFC3339),
	})
}

type invitationDTO struct {
	ID         string  `json:"id"`
	State      string  `json:"state"`
	CreatedAt  string  `json:"createdAt"`
	ExpiresAt  string  `json:"expiresAt"`
	RedeemedAt *string `json:"redeemedAt"`
}

func (h *Handler) listInvitations(w http.ResponseWriter, r *http.Request) {
	p := PrincipalFromContext(r.Context())
	list, err := h.Service.ListInvitations(r.Context(), p)
	if err != nil {
		h.mapErr(w, err)
		return
	}
	out := []invitationDTO{}
	for _, inv := range list {
		dto := invitationDTO{
			ID: inv.ID, State: inv.State,
			CreatedAt: inv.CreatedAt.Format(time.RFC3339),
			ExpiresAt: inv.ExpiresAt.Format(time.RFC3339),
		}
		if inv.RedeemedAt != nil {
			s := inv.RedeemedAt.Format(time.RFC3339)
			dto.RedeemedAt = &s
		}
		out = append(out, dto)
	}
	h.writeJSON(w, http.StatusOK, map[string]any{"invitations": out})
}

func (h *Handler) revokeInvitation(w http.ResponseWriter, r *http.Request) {
	p := PrincipalFromContext(r.Context())
	id := r.PathValue("id")
	if err := h.Service.RevokeInvitation(r.Context(), p, id, h.Service.ClientIP(r)); err != nil {
		h.mapErr(w, err)
		return
	}
	h.writeJSON(w, http.StatusOK, map[string]string{"id": id, "state": InviteRevoked})
}

func (h *Handler) revokeMember(w http.ResponseWriter, r *http.Request) {
	p := PrincipalFromContext(r.Context())
	id := r.PathValue("id")
	if err := h.Service.RevokeMember(r.Context(), p, id, h.Service.ClientIP(r)); err != nil {
		h.mapErr(w, err)
		return
	}
	h.writeJSON(w, http.StatusOK, map[string]string{"id": id, "state": MemberRevoked})
}

func (h *Handler) issueRecovery(w http.ResponseWriter, r *http.Request) {
	_, _ = io.Copy(io.Discard, http.MaxBytesReader(w, r.Body, 4096))
	p := PrincipalFromContext(r.Context())
	id := r.PathValue("id")
	raw, expiresAt, err := h.Service.IssueRecovery(r.Context(), p, id, h.Service.ClientIP(r))
	if err != nil {
		h.mapErr(w, err)
		return
	}
	h.writeJSON(w, http.StatusCreated, map[string]any{
		"token": raw, "expiresAt": expiresAt.Format(time.RFC3339),
	})
}

type acceptInvitationRequest struct {
	Token     string `json:"token"`
	LoginName string `json:"loginName"`
	Password  string `json:"password"`
}

func (h *Handler) acceptInvitation(w http.ResponseWriter, r *http.Request) {
	var req acceptInvitationRequest
	if !h.decodeBody(w, r, &req) {
		return
	}
	// Optional authenticated principal (existing user joining): resolved
	// from the session cookie if present; an invalid/expired cookie is
	// ignored here so the unauthenticated path still works.
	var principal *Principal
	if p, err := h.Service.PrincipalFromRequest(w, r); err == nil {
		principal = p
	}
	auth, err := h.Service.AcceptInvitation(r.Context(), AcceptInvitationInput{
		Token: req.Token, LoginName: req.LoginName, Password: req.Password,
		Principal: principal, UserAgent: r.UserAgent(), IP: h.Service.ClientIP(r),
	})
	if err != nil {
		h.mapErr(w, err)
		return
	}
	h.Service.SetSessionCookie(w, auth.SessionRaw, auth.ExpiresAt)
	h.writeJSON(w, http.StatusCreated, h.sessionResponse(auth))
}
