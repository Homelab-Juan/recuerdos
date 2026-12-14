package health

import (
	"bytes"
	"context"
	"crypto/md5" //nolint:gosec // vendor login protocol: MD5(password) is the wire requirement
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"
)

// OkOK cloud client (ADR 0016): a stdlib port of the semantics of
// GMVoice's retired Python client (okok.py, removed in gmvoice
// c1f5458). The vendor API is unofficial/reverse-engineered; every
// failure collapses to one of the two generic sentinels below —
// upstream codes/messages never escape this file.

var (
	ErrOkokAuth     = errors.New("okok authentication failed")
	ErrOkokUpstream = errors.New("okok upstream unavailable")
)

const (
	okokBaseURL = "https://intl.chips-cloud.com/v3"
	okokAppID   = "ebcad75de0d42a844d98a755644e30"
	okokAppSrc  = "intel"
	okokTimeout = 30 * time.Second
)

// OkokRole is one person/profile inside an OkOK cloud account.
type OkokRole struct {
	ID         int64   `json:"id"`
	Nickname   string  `json:"nickname"`
	HeightCm   int     `json:"heightCm"`
	SexMale    bool    `json:"sexMale"`
	SexKnown   bool    `json:"sexKnown"`
	Birthday   string  `json:"birthday,omitempty"`
	WeightGoal float64 `json:"weightGoal,omitempty"`
}

// OkokRawMeasurement is one /mdata_ex record exactly as reported.
// Zero means absent-or-zero in the vendor payload; the mapper
// (okok_map.go) owns the sentinel interpretation.
type OkokRawMeasurement struct {
	ID          int64
	RoleID      int64
	WeightKg    float64
	WeightTime  string
	BMI         float64
	FatPct      float64 // source field "axunge"
	BoneKg      float64
	MuscleKg    float64
	WaterPct    float64
	Metabolism  float64 // kcal
	BodyAge     float64
	VisceralFat float64
	Score       int64
	HeightCm    int64
	AgeYears    int64
	SexMale     bool
	SexKnown    bool
}

// OkokClient is the narrow cloud seam the sync service depends on.
type OkokClient interface {
	Login(ctx context.Context, email, password string) ([]OkokRole, error)
	FetchMeasurements(ctx context.Context, roleID, startMs, endMs int64) ([]OkokRawMeasurement, error)
}

// HTTPOkokClient implements OkokClient over net/http. One instance
// carries one login session (token + expiry returned in headers).
type HTTPOkokClient struct {
	BaseURL string // "" => okokBaseURL (tests override)
	HTTP    *http.Client
	Now     func() time.Time

	mu          sync.Mutex
	token       string
	tokenExpiry string
	deviceID    string
}

func (c *HTTPOkokClient) now() time.Time {
	if c.Now != nil {
		return c.Now()
	}
	return time.Now()
}

func (c *HTTPOkokClient) httpClient() *http.Client {
	if c.HTTP != nil {
		return c.HTTP
	}
	return &http.Client{Timeout: okokTimeout}
}

func (c *HTTPOkokClient) base() string {
	if c.BaseURL != "" {
		return strings.TrimRight(c.BaseURL, "/")
	}
	return okokBaseURL
}

// Login authenticates (MD5 password, as the vendor app does) and
// returns the account's roles.
func (c *HTTPOkokClient) Login(ctx context.Context, email, password string) ([]OkokRole, error) {
	c.mu.Lock()
	c.deviceID = newUUIDv4()
	c.token, c.tokenExpiry = "", ""
	c.mu.Unlock()

	sum := md5.Sum([]byte(password)) //nolint:gosec // vendor protocol requirement
	wdata, _ := json.Marshal(map[string]string{
		"device_id":   c.deviceID,
		"app_version": "3.1.66",
		"package":     "com.chipsea.btcontrol.en",
	})
	payload := map[string]any{
		"uid":        email,
		"password":   hex.EncodeToString(sum[:]),
		"company_id": 1,
		"wdata":      string(wdata),
	}
	body, err := marshalJSON(payload)
	if err != nil {
		return nil, fmt.Errorf("%w: encode", ErrOkokUpstream)
	}
	data, err := c.request(ctx, http.MethodPost, "/account/login", body, nil)
	if err != nil {
		return nil, err
	}
	dataMap, _ := data.(map[string]any)
	account, _ := dataMap["account"].(map[string]any)
	if account == nil || len(account) == 0 {
		return nil, fmt.Errorf("%w: empty account", ErrOkokAuth)
	}
	return c.Roles(ctx)
}

// Roles lists the account's roles (requires Login first).
func (c *HTTPOkokClient) Roles(ctx context.Context) ([]OkokRole, error) {
	q := url.Values{"noCount": {"1"}}
	data, err := c.request(ctx, http.MethodGet, "/roles", nil, q)
	if err != nil {
		return nil, err
	}
	var rawList []any
	switch d := data.(type) {
	case []any:
		rawList = d
	case map[string]any:
		if l, ok := d["role"].([]any); ok {
			rawList = l
		} else if l, ok := d["roles"].([]any); ok {
			rawList = l
		}
	}
	roles := make([]OkokRole, 0, len(rawList))
	for _, item := range rawList {
		m, ok := item.(map[string]any)
		if !ok {
			continue
		}
		r := OkokRole{
			ID:         numInt64(m["id"]),
			Nickname:   strAny(m["nickname"]),
			HeightCm:   int(numInt64(m["height"])),
			Birthday:   strAny(m["birthday"]),
			WeightGoal: numFloat(m["weight_goal"]),
		}
		r.SexMale, r.SexKnown = parseOkokSex(m["sex"])
		if r.ID != 0 {
			roles = append(roles, r)
		}
	}
	return roles, nil
}

// FetchMeasurements returns records for one role in [startMs,endMs]
// (0 disables a bound), as reported.
func (c *HTTPOkokClient) FetchMeasurements(ctx context.Context, roleID, startMs, endMs int64) ([]OkokRawMeasurement, error) {
	q := url.Values{}
	if roleID != 0 {
		q.Set("role_id", strconv.FormatInt(roleID, 10))
	}
	if startMs != 0 {
		q.Set("start", strconv.FormatInt(startMs, 10))
	}
	if endMs != 0 {
		q.Set("end", strconv.FormatInt(endMs, 10))
	}
	data, err := c.request(ctx, http.MethodGet, "/mdata_ex", nil, q)
	if err != nil {
		return nil, err
	}
	dm, _ := data.(map[string]any)
	list, _ := dm["mdata"].([]any)
	out := make([]OkokRawMeasurement, 0, len(list))
	for _, item := range list {
		m, ok := item.(map[string]any)
		if !ok {
			continue
		}
		r := OkokRawMeasurement{
			ID:          numInt64(m["id"]),
			RoleID:      numInt64(m["role_id"]),
			WeightKg:    numFloat(m["weight"]),
			WeightTime:  strAny(m["weight_time"]),
			BMI:         numFloat(m["bmi"]),
			FatPct:      numFloat(m["axunge"]),
			BoneKg:      numFloat(m["bone"]),
			MuscleKg:    numFloat(m["muscle"]),
			WaterPct:    numFloat(m["water"]),
			Metabolism:  numFloat(m["metabolism"]),
			BodyAge:     numFloat(m["body_age"]),
			VisceralFat: numFloat(m["viscera"]),
			Score:       numInt64(m["score"]),
			HeightCm:    numInt64(m["height"]),
			AgeYears:    numInt64(m["age"]),
		}
		r.SexMale, r.SexKnown = parseOkokSex(m["sex"])
		out = append(out, r)
	}
	return out, nil
}

func (c *HTTPOkokClient) request(ctx context.Context, method, path string, body []byte, q url.Values) (any, error) {
	u := c.base() + path
	if len(q) > 0 {
		u += "?" + q.Encode()
	}
	var rdr io.Reader
	if body != nil {
		rdr = bytes.NewReader(body)
	}
	req, err := http.NewRequestWithContext(ctx, method, u, rdr)
	if err != nil {
		return nil, fmt.Errorf("%w: build request", ErrOkokUpstream)
	}
	c.mu.Lock()
	token, expiry, deviceID := c.token, c.tokenExpiry, c.deviceID
	c.mu.Unlock()

	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("cs-app-id", okokAppID)
	req.Header.Set("appSource", okokAppSrc)
	req.Header.Set("user-agent", "OKOK/3.1.66 (com.chipsea.btcontrol.en)")
	if token != "" {
		req.Header.Set("cs-token", token)
	}
	if expiry != "" {
		req.Header.Set("cs-token-expirytime", expiry)
	}
	if deviceID != "" {
		req.Header.Set("cs-device-id", deviceID)
	}

	resp, err := c.httpClient().Do(req)
	if err != nil {
		return nil, fmt.Errorf("%w: transport", ErrOkokUpstream)
	}
	defer resp.Body.Close() //nolint:errcheck

	if t := resp.Header.Get("Cs-Token"); t != "" {
		c.mu.Lock()
		c.token = t
		c.mu.Unlock()
	}
	if t := resp.Header.Get("Cs-Token-Expirytime"); t != "" {
		c.mu.Lock()
		c.tokenExpiry = t
		c.mu.Unlock()
	}

	raw, err := io.ReadAll(io.LimitReader(resp.Body, 8<<20))
	if err != nil {
		return nil, fmt.Errorf("%w: read", ErrOkokUpstream)
	}
	if resp.StatusCode == http.StatusUnauthorized || resp.StatusCode == http.StatusForbidden {
		return nil, fmt.Errorf("%w: status", ErrOkokAuth)
	}
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("%w: status", ErrOkokUpstream)
	}
	var envelope struct {
		Code int             `json:"code"`
		Data json.RawMessage `json:"data"`
	}
	if err := json.Unmarshal(raw, &envelope); err != nil {
		return nil, fmt.Errorf("%w: decode", ErrOkokUpstream)
	}
	switch envelope.Code {
	case 200, 0:
		// ok
	case 401, 403:
		return nil, fmt.Errorf("%w: code", ErrOkokAuth)
	default:
		return nil, fmt.Errorf("%w: code", ErrOkokUpstream)
	}
	if len(envelope.Data) == 0 || string(envelope.Data) == "null" {
		return nil, nil
	}
	var data any
	dec := json.NewDecoder(bytes.NewReader(envelope.Data))
	dec.UseNumber()
	if err := dec.Decode(&data); err != nil {
		return nil, fmt.Errorf("%w: decode data", ErrOkokUpstream)
	}
	return data, nil
}

func marshalJSON(v any) ([]byte, error) {
	var buf bytes.Buffer
	enc := json.NewEncoder(&buf)
	enc.SetEscapeHTML(false)
	if err := enc.Encode(v); err != nil {
		return nil, err
	}
	return bytes.TrimRight(buf.Bytes(), "\n"), nil
}

func numFloat(v any) float64 {
	switch t := v.(type) {
	case json.Number:
		f, _ := t.Float64()
		return f
	case float64:
		return t
	case string:
		f, _ := strconv.ParseFloat(strings.TrimSpace(t), 64)
		return f
	}
	return 0
}

func numInt64(v any) int64 {
	switch t := v.(type) {
	case json.Number:
		if i, err := t.Int64(); err == nil {
			return i
		}
		f, _ := t.Float64()
		return int64(f)
	case float64:
		return int64(t)
	case string:
		i, _ := strconv.ParseInt(strings.TrimSpace(t), 10, 64)
		return i
	}
	return 0
}

func strAny(v any) string {
	if s, ok := v.(string); ok {
		return s
	}
	return ""
}

// parseOkokSex mirrors the audited Python _parse_sex: vendor 0 =
// male, 1 = female, with Chinese-label and numeric-string forms.
// Anything else is unknown (never guessed).
func parseOkokSex(v any) (male, known bool) {
	switch t := v.(type) {
	case json.Number:
		switch t.String() {
		case "0":
			return true, true
		case "1":
			return false, true
		}
		if i := numInt64(t); i == 0 {
			return true, true
		}
		if i := numInt64(t); i == 1 {
			return false, true
		}
	case float64:
		if t == 0 {
			return true, true
		}
		if t == 1 {
			return false, true
		}
	case string:
		switch strings.TrimSpace(t) {
		case "男", "0":
			return true, true
		case "女", "1":
			return false, true
		}
	}
	return false, false
}
