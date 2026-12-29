package opengym

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/cookiejar"
	"strings"
	"time"
)

// DefaultEngineBaseURL is the house Recuerdos instance (ADR 0026 D2):
// from S2 on the engine — not the pod — is the source of truth for the
// training document; the pod stays live through the server-side mirror
// until S3 deletes it.
const DefaultEngineBaseURL = "https://recuerdos.juancasa.party"

// EngineClient is the Recuerdos engine's trainingdoc surface (ADR 0026
// S2): the identity login route mints the session, then
// GET/PUT /api/v1/trainingdoc/state run behind it (cookie + CSRF, exactly
// like the browser — the CLI holds no document token of its own). It
// lives beside PushClient because the push lives here: same converters,
// same merge, two targets.
type EngineClient struct {
	BaseURL string
	HC      *http.Client
	csrf    string
}

// NewEngineClient builds the client with the package timeout and a
// cookie jar that carries the session across the login and the doc calls.
func NewEngineClient(baseURL string) *EngineClient {
	jar, _ := cookiejar.New(nil)
	return &EngineClient{
		BaseURL: strings.TrimRight(baseURL, "/"),
		HC:      &http.Client{Timeout: 15 * time.Second, Jar: jar},
	}
}

type engineLoginResponse struct {
	Authenticated bool   `json:"authenticated"`
	CSRFToken     string `json:"csrfToken"`
	Code          string `json:"code"`
	Message       string `json:"message"`
}

// Login authenticates with the account's credentials over the identity
// login route and keeps the session cookie + CSRF token for the doc
// routes.
func (c *EngineClient) Login(ctx context.Context, loginName, password string) error {
	if loginName == "" || password == "" {
		return fmt.Errorf("opengym-push --engine: no credentials to log in with " +
			"(the config's email/password — a read-only build keeps them out)")
	}
	status, raw, err := c.do(ctx, http.MethodPost, "/api/v1/auth/login",
		map[string]any{"loginName": loginName, "password": password})
	if err != nil {
		return err
	}
	var resp engineLoginResponse
	if uerr := json.Unmarshal(raw, &resp); uerr != nil {
		return fmt.Errorf("opengym-push --engine: malformed login answer: %w", uerr)
	}
	if status != http.StatusOK || !resp.Authenticated {
		return fmt.Errorf("opengym-push --engine: login failed (%d): %s",
			status, firstNonEmpty(resp.Message, resp.Code))
	}
	c.csrf = resp.CSRFToken
	return nil
}

// EngineDoc is GET /api/v1/trainingdoc/state: the engine document plus
// the revision to write over. Raw is nil for the empty document.
type EngineDoc struct {
	Raw json.RawMessage
	Rev int
}

type engineStateResponse struct {
	State   json.RawMessage `json:"state"`
	Rev     int             `json:"rev"`
	Code    string          `json:"code"`
	Message string          `json:"message"`
}

// FetchState reads the engine document and the revision to write over.
func (c *EngineClient) FetchState(ctx context.Context) (*EngineDoc, error) {
	status, raw, err := c.do(ctx, http.MethodGet, "/api/v1/trainingdoc/state", nil)
	if err != nil {
		return nil, err
	}
	var resp engineStateResponse
	if uerr := json.Unmarshal(raw, &resp); uerr != nil {
		return nil, fmt.Errorf("opengym-push --engine: malformed state answer: %w", uerr)
	}
	if status != http.StatusOK {
		return nil, fmt.Errorf("opengym-push --engine: state read failed (%d): %s",
			status, firstNonEmpty(resp.Message, resp.Code))
	}
	state := resp.State
	if len(state) == 0 || string(state) == "null" {
		state = nil
	}
	return &EngineDoc{Raw: state, Rev: resp.Rev}, nil
}

// EnginePutResult is a successful PUT answer.
type EnginePutResult struct {
	Rev       int
	Unchanged bool
}

type enginePutResponse struct {
	Rev       int    `json:"rev"`
	Unchanged bool   `json:"unchanged"`
	Code      string `json:"code"`
	Message   string `json:"message"`
}

// PutState writes the touched categories over the exact revision read. A
// stale baseRev comes back as conflict=true (not an error): the caller
// re-reads, re-merges and retries once — the pod path's own rule.
func (c *EngineClient) PutState(ctx context.Context, state any, baseRev int) (*EnginePutResult, bool, error) {
	status, raw, err := c.do(ctx, http.MethodPut, "/api/v1/trainingdoc/state",
		map[string]any{"state": state, "baseRev": baseRev})
	if err != nil {
		return nil, false, err
	}
	var resp enginePutResponse
	if uerr := json.Unmarshal(raw, &resp); uerr != nil {
		return nil, false, fmt.Errorf("opengym-push --engine: malformed put answer: %w", uerr)
	}
	switch status {
	case http.StatusOK:
		return &EnginePutResult{Rev: resp.Rev, Unchanged: resp.Unchanged}, false, nil
	case http.StatusConflict:
		return nil, true, nil
	default:
		return nil, false, fmt.Errorf("opengym-push --engine: put failed (%d): %s",
			status, firstNonEmpty(resp.Message, resp.Code))
	}
}

func (c *EngineClient) do(ctx context.Context, method, path string, body any) (int, []byte, error) {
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
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if c.csrf != "" {
		req.Header.Set("X-CSRF-Token", c.csrf)
	}
	res, err := c.HC.Do(req)
	if err != nil {
		return 0, nil, err
	}
	defer func() { _ = res.Body.Close() }()
	raw, err := io.ReadAll(io.LimitReader(res.Body, 16<<20))
	if err != nil {
		return res.StatusCode, nil, err
	}
	return res.StatusCode, raw, nil
}

func firstNonEmpty(values ...string) string {
	for _, v := range values {
		if v != "" {
			return v
		}
	}
	return ""
}
