-- ADR 0027 D4 M6: the MCP server allowlist — RUNTIME CONFIG, not env
-- (the owner's M6 decision 2026-12-30: "runtime config, no restart").
-- The operator IS the instance's owner (the household's owner
-- principal); the admin routes are owner-only and the allowlist is
-- owner-scoped like every plane (household_id + owner_user_id on every
-- query — belt and suspenders over the routes' owner middleware, the
-- household invitation precedent). The partner's view is hidden ≡
-- missing.
--
-- The credential is WRITE-ONLY: stored server-side, sent to the MCP
-- server as a static Bearer header (D4: no OAuth client flow), never
-- returned by any route and never logged — the audit rows stay
-- payload-free and the DTOs carry the honest `has_credential`
-- metadata instead.
--
-- name is the namespace key (mcp__<name>__<tool>): the store validates
-- it (non-empty, bounded, no "__" — the namespace split takes the
-- FIRST separator after the prefix) and the URL (http(s) only — D4:
-- Streamable HTTP; stdio is rejected at the door). UNIQUE per
-- (household, owner, name): PUT upserts by name.

-- +goose Up

CREATE TABLE ai_mcp_servers (
    id            TEXT PRIMARY KEY,
    household_id  TEXT NOT NULL REFERENCES households (id),
    owner_user_id TEXT NOT NULL REFERENCES users (id),
    name          TEXT NOT NULL,
    url           TEXT NOT NULL,
    credential    TEXT NOT NULL DEFAULT '',
    enabled       INTEGER NOT NULL DEFAULT 1,
    created_at    TEXT NOT NULL,
    updated_at    TEXT NOT NULL,
    UNIQUE (household_id, owner_user_id, name)
);

CREATE INDEX idx_ai_mcp_servers_owner ON ai_mcp_servers (household_id, owner_user_id);

-- +goose Down

DROP TABLE ai_mcp_servers;
