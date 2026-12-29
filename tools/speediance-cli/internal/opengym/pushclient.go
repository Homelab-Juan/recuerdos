package opengym

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"
)

// DefaultBaseURL is the house openGym instance (ADR 0022 D1 / 0025 D2).
const DefaultBaseURL = "https://opengym.juancasa.party"

// PushClient is the scoped-token client for `opengym-push`: the same
// token surface the server's E2a feed uses (GET/PUT /api/token/data,
// bearer auth, 409 carries the current scoped document). It lives here
// because the push lives here — the exercise map and the converter are
// this module's, and the repo has no go.work to share them across.
type PushClient struct {
	BaseURL string
	Token   string
	HC      *http.Client
}

// NewPushClient builds the client with the package timeout.
func NewPushClient(baseURL, token string) *PushClient {
	return &PushClient{
		BaseURL: strings.TrimRight(baseURL, "/"),
		Token:   token,
		HC:      &http.Client{Timeout: 15 * time.Second},
	}
}

// PushDoc is GET /api/token/data: the scoped state document plus the
// revision to write over. Raw is nil for a never-synced profile.
type PushDoc struct {
	Raw json.RawMessage
	Rev int
	Wid string
}

type pushFetchResponse struct {
	State json.RawMessage `json:"state"`
	Rev   int             `json:"rev"`
	Wid   string          `json:"wid"`
	Error string          `json:"error"`
}

type pushPutResponse struct {
	OK        bool            `json:"ok"`
	Unchanged bool            `json:"unchanged"`
	Rev       int             `json:"rev"`
	Wid       string          `json:"wid"`
	Error     string          `json:"error"`
	Code      string          `json:"code"`
	State     json.RawMessage `json:"state"`
}

func (c *PushClient) do(ctx context.Context, method, path string, body any) (int, []byte, error) {
	if c.Token == "" {
		return 0, nil, fmt.Errorf("opengym-push: no token (--token or OPENGYM_TOKEN)")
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

// Fetch reads the scoped state document with its revision.
func (c *PushClient) Fetch(ctx context.Context) (*PushDoc, error) {
	status, raw, err := c.do(ctx, http.MethodGet, "/api/token/data", nil)
	if err != nil {
		return nil, err
	}
	var resp pushFetchResponse
	if uerr := json.Unmarshal(raw, &resp); uerr != nil {
		return nil, fmt.Errorf("opengym-push: malformed fetch answer: %w", uerr)
	}
	if status != http.StatusOK {
		return nil, fmt.Errorf("opengym-push: fetch failed (%d): %s", status, resp.Error)
	}
	state := resp.State
	if len(state) == 0 || string(state) == "null" {
		state = nil
	}
	return &PushDoc{Raw: state, Rev: resp.Rev, Wid: resp.Wid}, nil
}

// PutResult is a successful PUT answer.
type PutResult struct {
	OK        bool
	Unchanged bool
	Rev       int
}

// Put writes the two owned categories over the exact revision read. A
// lost revision race comes back as conflict=true (not an error) so the
// caller can re-read, re-merge and retry once.
func (c *PushClient) Put(ctx context.Context, state any, baseRev int, baseWid string) (*PutResult, bool, error) {
	body := map[string]any{"state": state, "baseRev": baseRev}
	if baseWid != "" {
		body["baseWid"] = baseWid
	}
	status, raw, err := c.do(ctx, http.MethodPut, "/api/token/data", body)
	if err != nil {
		return nil, false, err
	}
	var resp pushPutResponse
	if uerr := json.Unmarshal(raw, &resp); uerr != nil {
		return nil, false, fmt.Errorf("opengym-push: malformed put answer: %w", uerr)
	}
	switch status {
	case http.StatusOK:
		return &PutResult{OK: resp.OK, Unchanged: resp.Unchanged, Rev: resp.Rev}, false, nil
	case http.StatusConflict:
		return nil, true, nil
	default:
		return nil, false, fmt.Errorf("opengym-push: put failed (%d): %s", status, resp.Error)
	}
}
