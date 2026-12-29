// parse.go — getting a JSON object back out of whatever the provider
// actually said (ported from api/coach/core/parse.js). This is plumbing,
// not validation: it answers "is there a JSON object in here, and does it
// claim the contract this build speaks", and nothing about whether the
// contents are safe to act on — that judgement is validate.go's, and it is
// the actual security boundary.
package coach

import (
	"encoding/json"
	"regexp"
	"strings"
)

var thinkRe = regexp.MustCompile(`(?s)<think>.*?</think>`)
var fencedRe = regexp.MustCompile("(?s)```(?:json)?\\s*(.*?)```")

// ParseResult is extractJSON's answer: a value, or the reason there is not
// one.
type ParseResult struct {
	Value any
	Error string
}

// ExtractJSON mirrors parse.js: matched <think> blocks are removed (a
// reasoning model's chain of thought may hold braces of its own), a
// leftover unmatched </think> slices past it, then bare JSON, a fenced
// block, and finally the first-brace-to-last-brace slice. Anything past
// that is a provider having a bad day.
func ExtractJSON(text string) ParseResult {
	body := thinkRe.ReplaceAllString(text, "")
	if closing := strings.LastIndex(body, "</think>"); closing >= 0 {
		body = body[closing+len("</think>"):]
	}
	raw := strings.TrimSpace(body)
	if raw == "" {
		return ParseResult{Error: "the provider returned nothing"}
	}
	var v any
	if err := json.Unmarshal([]byte(raw), &v); err == nil {
		return ParseResult{Value: v}
	}
	if m := fencedRe.FindStringSubmatch(raw); m != nil {
		if err := json.Unmarshal([]byte(m[1]), &v); err == nil {
			return ParseResult{Value: v}
		}
	}
	first, last := strings.Index(raw, "{"), strings.LastIndex(raw, "}")
	if first >= 0 && last > first {
		if err := json.Unmarshal([]byte(raw[first:last+1]), &v); err == nil {
			return ParseResult{Value: v}
		}
	}
	return ParseResult{Error: "the answer was not JSON"}
}

// ContractOK: an answer may omit the contract field; it may not claim a
// different one.
func ContractOK(v any) bool {
	m := dmap(v)
	if m == nil {
		return false
	}
	c, ok := m["coach_contract"]
	if !ok || c == nil {
		return true
	}
	if f, ok := dfint(c); ok {
		return f == Contract
	}
	return false
}

// decodeJSON re-parses with json.Number so every number keeps the
// document's own spelling through the validator and the proposal.
func decodeJSON(raw []byte) (any, error) {
	dec := json.NewDecoder(strings.NewReader(string(raw)))
	dec.UseNumber()
	var v any
	if err := dec.Decode(&v); err != nil {
		return nil, err
	}
	return v, nil
}
