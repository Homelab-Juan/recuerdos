// harness_mcp_store.go — the M6 MCP server allowlist (ADR 0027 D4).
//
// The owner's M6 decision (2026-12-30, recorded): the allowlist is
// RUNTIME CONFIG — a migration-backed table (00026), not env-only; the
// operator is the instance's owner (the household's owner principal)
// and the admin routes are OWNER-ONLY; the partner's view is
// hidden ≡ missing. The credential is WRITE-ONLY: stored server-side,
// sent to the MCP server as a static Bearer header, never returned by
// any route and never logged (the audit rows stay payload-free; the
// DTOs carry the honest `has_credential` metadata instead).
//
// Scope: owner-scoped like every plane — (household_id, owner_user_id)
// on every query, belt and suspenders over the routes' owner
// middleware (the household invitation precedent).
package ai

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"net/url"
	"strings"
	"time"

	"recuerdos/internal/training"
)

// The MCP admin audit operations (payload-free, the house pattern).
const (
	harnessMCPServerUpsertOperation = "ai.mcp.server.upsert"
	harnessMCPServerDeleteOperation = "ai.mcp.server.delete"
)

// mcpNameMaxRunes / mcpURLMaxRunes bound the allowlist entry (the
// house bounds its text fields; an unbounded name would poison the
// namespace).
const (
	mcpNameMaxRunes = 64
	mcpURLMaxRunes  = 2048
)

// ErrMCPServerNotFound is the hidden≡missing error: an allowlist name
// the owner does not have (404 at the route).
var ErrMCPServerNotFound = errors.New("ai: mcp server not found")

// MCPServerInput is one upsert's validated payload. Name comes from
// the route's path (validated here); Enabled is a pointer — absent on
// the wire means "keep the stored value" on an update and "enabled"
// on a create (recorded: a PUT without the field never disables).
type MCPServerInput struct {
	Name       string
	URL        string
	Credential string // empty = keep the stored credential (write-only)
	Enabled    *bool
}

// MCPServerDTO is the wire shape: the credential NEVER rides (has
// credential is the honest metadata).
type MCPServerDTO struct {
	Name          string    `json:"name"`
	URL           string    `json:"url"`
	Enabled       bool      `json:"enabled"`
	HasCredential bool      `json:"has_credential"`
	CreatedAt     time.Time `json:"created_at"`
	UpdatedAt     time.Time `json:"updated_at"`
}

// ValidateMCPEntry is the entry's validation (the store owns it — the
// route and any future caller validate the same way): the name is the
// namespace key (mcp__<name>__<tool>), so it must be non-empty,
// bounded and free of the "__" separator (the namespace split takes
// the FIRST separator after the prefix — a server name carrying it
// would split wrong); the URL must be http(s) (D4: Streamable HTTP
// only — stdio is rejected HERE, at the door).
func ValidateMCPEntry(name, rawURL string) error {
	name = strings.TrimSpace(name)
	if name == "" {
		return fmt.Errorf("%w: MCP server name must not be empty", ErrValidation)
	}
	if len([]rune(name)) > mcpNameMaxRunes {
		return fmt.Errorf("%w: MCP server name must be ≤%d characters", ErrValidation, mcpNameMaxRunes)
	}
	if strings.Contains(name, mcpSep) {
		return fmt.Errorf("%w: MCP server name must not contain %q (the namespace separator)", ErrValidation, mcpSep)
	}
	u, err := url.Parse(strings.TrimSpace(rawURL))
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
		return fmt.Errorf("%w: MCP server URL must be http(s) — Streamable HTTP only: %q", ErrValidation, rawURL)
	}
	if len([]rune(rawURL)) > mcpURLMaxRunes {
		return fmt.Errorf("%w: MCP server URL must be ≤%d characters", ErrValidation, mcpURLMaxRunes)
	}
	return nil
}

// ListMCPServers returns the owner's allowlist in name order. The
// credential rides (the plane needs it); the DTO drops it.
func (s *HarnessStore) ListMCPServers(ctx context.Context, p training.Principal) ([]MCPServerConfig, error) {
	rows, err := s.DB.QueryContext(ctx, `
		SELECT name, url, credential, enabled, created_at, updated_at
		FROM ai_mcp_servers
		WHERE household_id=? AND owner_user_id=?
		ORDER BY name`, p.HouseholdID, p.UserID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []MCPServerConfig
	for rows.Next() {
		var c MCPServerConfig
		var enabled int
		var created, updated string
		if err := rows.Scan(&c.Name, &c.URL, &c.Credential, &enabled, &created, &updated); err != nil {
			return nil, err
		}
		c.Enabled = enabled != 0
		out = append(out, c)
	}
	return out, rows.Err()
}

// ListMCPServerDTOs returns the owner's allowlist for the wire (name
// order): the credential NEVER rides (has_credential is the honest
// metadata).
func (s *HarnessStore) ListMCPServerDTOs(ctx context.Context, p training.Principal) ([]MCPServerDTO, error) {
	rows, err := s.DB.QueryContext(ctx, `
		SELECT name, url, credential, enabled, created_at, updated_at
		FROM ai_mcp_servers
		WHERE household_id=? AND owner_user_id=?
		ORDER BY name`, p.HouseholdID, p.UserID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []MCPServerDTO
	for rows.Next() {
		var name, rawURL, credential, created, updated string
		var enabled int
		if err := rows.Scan(&name, &rawURL, &credential, &enabled, &created, &updated); err != nil {
			return nil, err
		}
		out = append(out, MCPServerDTO{
			Name:          name,
			URL:           rawURL,
			Enabled:       enabled != 0,
			HasCredential: strings.TrimSpace(credential) != "",
			CreatedAt:     parseTime(created),
			UpdatedAt:     parseTime(updated),
		})
	}
	return out, rows.Err()
}

// UpsertMCPServer upserts one allowlist entry BY NAME (the PUT
// semantic, the owner's M6 decision): a create inserts; an update
// replaces url + enabled and keeps the stored credential when the
// input carries none (write-only — an omitted credential means
// "keep"; rotating it means sending the new value; clearing it is not
// in M6's scope, recorded). The audit row is payload-free: the
// credential never reaches it. Returns the entry's DTO.
func (s *HarnessStore) UpsertMCPServer(ctx context.Context, p training.Principal, in MCPServerInput, now time.Time) (MCPServerDTO, error) {
	name := strings.TrimSpace(in.Name)
	if err := ValidateMCPEntry(name, in.URL); err != nil {
		return MCPServerDTO{}, err
	}
	enabled := true
	if in.Enabled != nil {
		enabled = *in.Enabled
	}

	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return MCPServerDTO{}, err
	}
	defer func() { _ = tx.Rollback() }()

	var existingID, storedCred string
	var existingEnabled int
	err = tx.QueryRowContext(ctx, `
		SELECT id, credential, enabled FROM ai_mcp_servers
		WHERE household_id=? AND owner_user_id=? AND name=?`,
		p.HouseholdID, p.UserID, name).Scan(&existingID, &storedCred, &existingEnabled)
	credential := in.Credential
	switch {
	case err == nil:
		if strings.TrimSpace(credential) == "" {
			credential = storedCred // write-only: omitted = keep
		}
		if _, err := tx.ExecContext(ctx, `
			UPDATE ai_mcp_servers SET url=?, credential=?, enabled=?, updated_at=?
			WHERE id=?`, strings.TrimSpace(in.URL), credential, enabled, fmtTime(now), existingID); err != nil {
			return MCPServerDTO{}, err
		}
	case errors.Is(err, sql.ErrNoRows):
		credential = strings.TrimSpace(credential)
		if _, err := tx.ExecContext(ctx, `
			INSERT INTO ai_mcp_servers
			(id, household_id, owner_user_id, name, url, credential, enabled, created_at, updated_at)
			VALUES (?,?,?,?,?,?,?,?,?)`,
			newID(), p.HouseholdID, p.UserID, name, strings.TrimSpace(in.URL),
			credential, enabled, fmtTime(now), fmtTime(now)); err != nil {
			return MCPServerDTO{}, err
		}
	default:
		return MCPServerDTO{}, err
	}
	if err := commitAuditTx(ctx, tx, harnessMCPServerUpsertOperation, p.UserID, p.HouseholdID); err != nil {
		return MCPServerDTO{}, err
	}
	if err := tx.Commit(); err != nil {
		return MCPServerDTO{}, err
	}
	return s.mcpServerRow(ctx, p, name)
}

// mcpServerRow reads one entry back as its DTO (hidden ≡ missing).
func (s *HarnessStore) mcpServerRow(ctx context.Context, p training.Principal, name string) (MCPServerDTO, error) {
	var dto MCPServerDTO
	var credential, created, updated string
	var enabled int
	err := s.DB.QueryRowContext(ctx, `
		SELECT name, url, credential, enabled, created_at, updated_at
		FROM ai_mcp_servers
		WHERE household_id=? AND owner_user_id=? AND name=?`,
		p.HouseholdID, p.UserID, name).
		Scan(&dto.Name, &dto.URL, &credential, &enabled, &created, &updated)
	if errors.Is(err, sql.ErrNoRows) {
		return MCPServerDTO{}, ErrMCPServerNotFound
	}
	if err != nil {
		return MCPServerDTO{}, err
	}
	dto.Enabled = enabled != 0
	dto.HasCredential = strings.TrimSpace(credential) != ""
	dto.CreatedAt = parseTime(created)
	dto.UpdatedAt = parseTime(updated)
	return dto, nil
}

// DeleteMCPServer removes one allowlist entry (the run's tool set
// picks the removal up at the next run start — the plane re-lists from
// the allowlist; no replay). Hidden ≡ missing: an unknown name is
// ErrMCPServerNotFound, never a silent success.
func (s *HarnessStore) DeleteMCPServer(ctx context.Context, p training.Principal, name string, now time.Time) error {
	name = strings.TrimSpace(name)
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()

	var existingID string
	err = tx.QueryRowContext(ctx, `
		SELECT id FROM ai_mcp_servers
		WHERE household_id=? AND owner_user_id=? AND name=?`,
		p.HouseholdID, p.UserID, name).Scan(&existingID)
	if errors.Is(err, sql.ErrNoRows) {
		return ErrMCPServerNotFound
	}
	if err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM ai_mcp_servers WHERE id=?`, existingID); err != nil {
		return err
	}
	if err := commitAuditTx(ctx, tx, harnessMCPServerDeleteOperation, p.UserID, p.HouseholdID); err != nil {
		return err
	}
	return tx.Commit()
}
