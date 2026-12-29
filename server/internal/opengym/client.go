// Package opengym is the inbound-feed edge adapter (ADR 0025 D3, E2):
// a scoped-token client over openGym's state document plus the merge
// that makes Recuerdos authoritative for the parts it owns. openGym
// keeps its UI and its coach; this package is the seam that feeds the
// house's weight (and, later, history) into its chart without anyone
// typing anything twice.
//
// The contract is openGym v1.4.7's token surface (api/server.js):
//
//	GET  /api/token/data    → { state, rev, wid? }   (state null = never synced)
//	PUT  /api/token/data    ← { state, baseRev, baseWid? }
//	   200 { ok, unchanged?, rev?, wid? } — mergeScoped keeps untouched keys
//	   409 { error: 'conflict', rev, state, wid? } — write over a stale revision
//	   409 { error, code: 'not-synced' } — the profile never synced from a device
//	   503 { error: 'state unreadable' }
//
// Authentication is `Authorization: Bearer ogt_…`; the PUT is CSRF-exempt
// because the bearer is the credential that acts. Only the keys the feed
// writes travel in the PUT body — mergeScoped merges per category, so an
// untouched category (routines, plans) stays exactly as stored.
package opengym

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"
)

// DefaultTimeout bounds one openGym call; the state document is small
// (the house's own profile) but the pod may be cold.
const DefaultTimeout = 15 * time.Second

// Client talks to one openGym instance with one scoped token.
type Client struct {
	BaseURL string
	Token   string
	HC      *http.Client
}

// NewClient builds a client from operator config; a nil HC keeps the
// default transport. Tests override HC with an httptest client.
func NewClient(cfg Config) *Client {
	return &Client{
		BaseURL: strings.TrimRight(cfg.BaseURL, "/"),
		Token:   cfg.Token,
		HC:      &http.Client{Timeout: cfg.Timeout},
	}
}

func (c *Client) http() *http.Client {
	if c.HC != nil {
		return c.HC
	}
	return &http.Client{Timeout: DefaultTimeout}
}

// ErrNotConfigured is the honest unconfigured state: no token, no feed.
var ErrNotConfigured = errors.New("opengym feed not configured")

// TokenData is what GET /api/token/data answers. State is nil when the
// profile has never synced from a device (openGym's own 409 'not-synced').
type TokenData struct {
	State json.RawMessage // nil = the document is null
	Rev   int
	Wid   string
}

type tokenDataResponse struct {
	State json.RawMessage `json:"state"`
	Rev   int             `json:"rev"`
	Wid   string          `json:"wid"`
	Error string          `json:"error"`
}

// PutResult is a successful PUT answer.
type PutResult struct {
	OK        bool
	Unchanged bool
	Rev       int
	Wid       string
}

// Conflict carries openGym's 409: the revision we wrote over and the
// current scoped document (the retry path re-merges against it).
type Conflict struct {
	NotSynced bool
	Rev       int
	Wid       string
	State     json.RawMessage
}

type putResponse struct {
	OK        bool            `json:"ok"`
	Unchanged bool            `json:"unchanged"`
	Rev       int             `json:"rev"`
	Wid       string          `json:"wid"`
	Error     string          `json:"error"`
	Code      string          `json:"code"`
	State     json.RawMessage `json:"state"`
}

func (c *Client) do(ctx context.Context, method, path string, body any) (int, []byte, error) {
	if c.Token == "" {
		return 0, nil, ErrNotConfigured
	}
	var rdr io.Reader
	if body != nil {
		buf, err := json.Marshal(body)
		if err != nil {
			return 0, nil, err
		}
		rdr = bytes.NewReader(buf)
	}
	req, err := http.NewRequestWithContext(ctx, method, c.BaseURL+path, rdr)
	if err != nil {
		return 0, nil, err
	}
	req.Header.Set("Authorization", "Bearer "+c.Token)
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	res, err := c.http().Do(req)
	if err != nil {
		return 0, nil, err
	}
	defer func() { _ = res.Body.Close() }()
	raw, err := io.ReadAll(io.LimitReader(res.Body, 8<<20))
	if err != nil {
		return res.StatusCode, nil, err
	}
	return res.StatusCode, raw, nil
}

// Fetch reads the scoped state document with the revision to write over.
func (c *Client) Fetch(ctx context.Context) (*TokenData, error) {
	status, raw, err := c.do(ctx, http.MethodGet, "/api/token/data", nil)
	if err != nil {
		return nil, err
	}
	var resp tokenDataResponse
	if uerr := json.Unmarshal(raw, &resp); uerr != nil {
		return nil, fmt.Errorf("opengym: malformed fetch answer: %w", uerr)
	}
	if status != http.StatusOK {
		return nil, fmt.Errorf("opengym: fetch failed (%d): %s", status, resp.Error)
	}
	state := resp.State
	if len(state) == 0 || string(state) == "null" {
		state = nil // a never-synced profile: the feed's ErrNotSynced
	}
	return &TokenData{State: state, Rev: resp.Rev, Wid: resp.Wid}, nil
}

// Put writes the feed's keys over the exact revision it read. A 409 comes
// back as a *Conflict (not an error) so the caller can re-merge and retry.
func (c *Client) Put(ctx context.Context, state any, baseRev int, baseWid string) (*PutResult, *Conflict, error) {
	body := map[string]any{"state": state, "baseRev": baseRev}
	if baseWid != "" {
		body["baseWid"] = baseWid
	}
	status, raw, err := c.do(ctx, http.MethodPut, "/api/token/data", body)
	if err != nil {
		return nil, nil, err
	}
	var resp putResponse
	if uerr := json.Unmarshal(raw, &resp); uerr != nil {
		return nil, nil, fmt.Errorf("opengym: malformed put answer: %w", uerr)
	}
	switch status {
	case http.StatusOK:
		return &PutResult{OK: resp.OK, Unchanged: resp.Unchanged, Rev: resp.Rev, Wid: resp.Wid}, nil, nil
	case http.StatusConflict:
		conf := &Conflict{Rev: resp.Rev, Wid: resp.Wid, State: resp.State}
		if resp.Code == "not-synced" {
			conf.NotSynced = true
		}
		return nil, conf, nil
	default:
		return nil, nil, fmt.Errorf("opengym: put failed (%d): %s", status, resp.Error)
	}
}
