// failure.go — what went wrong at the provider, in a word an owner can act
// on (ported from api/coach/core/failure.js).
//
// Every failed provider call used to reach the job runner as one class, and
// the chat answered every one of them with one line. So a spent quota, a
// revoked key, an endpoint that will not serve the request shape and a
// provider that was simply down all read "The Coach couldn't run." — the
// owner had no way to tell which of four different fixes was the one.
//
// Two rules this file exists to keep:
//
//   - what a lifter reads is one short line that names the next step; the
//     provider's own words never reach a chat, they go to the job log;
//   - nothing that reaches a log may carry the credential. A provider that
//     echoes the key it refused is common enough that Redact is not
//     optional.
package coach

import (
	"regexp"
	"strings"
)

// ErrorClass is the failure taxonomy (classifyFailure's answers).
type ErrorClass string

const (
	ClassAuth        ErrorClass = "auth"
	ClassQuota       ErrorClass = "quota"
	ClassSchema      ErrorClass = "schema"
	ClassOutage      ErrorClass = "outage"
	ClassCutoff      ErrorClass = "cutoff"
	ClassUnreachable ErrorClass = "unreachable"
	ClassTimeout     ErrorClass = "timeout"
	ClassMissing     ErrorClass = "missing"
	ClassProvider    ErrorClass = "provider"
)

// FinalFailures: a failure another try cannot fix — it counts as this
// round's review for the cadence, or the tick queued it again every minute
// and spent the day's cap on it (due.js FINAL_FAILURES).
var FinalFailures = map[ErrorClass]bool{
	ClassAuth: true, ClassQuota: true, ClassMissing: true, ClassProvider: true,
	ClassSchema: true,
	// Ours, on top of theirs (the Go server has no `unprivileged` drop and
	// no `nostate`/`noworkout`/`forgotten` taxonomy — those are job-level
	// classes, below):
	"toolarge": true, "unusable": true,
}

var (
	authWordsRe = regexp.MustCompile(`(?i)(?:^|[^a-z0-9])(?:api[-_ ]?key|credential|unauthori[sz]ed|unauthenticated|permission|forbidden|invalid key|login|sign in)(?:[^a-z0-9]|$)`)
	quotaExRe   = regexp.MustCompile(`(?i)\b(insufficient_quota|exceeded your current quota|credit balance|out of credit|billing|payment required|spend limit)\b`)
	quotaWords  = regexp.MustCompile(`(?i)\b(quota|resource_exhausted|rate limit|too many requests|billing)\b`)
	// The shapes a schema-constrained request is refused with: `response_format`
	// and `json_schema` are ours; `additionalProperties` and `schema` are the
	// validator's; `grammar` is a local server's (failure.js SCHEMA_WORDS).
	schemaWords = regexp.MustCompile(`(?i)\b(response_format|json_schema|json_object|json mode|structured output|schema|additionalproperties|grammar|constrained decoding|optional parameters)\b`)
	cutoffWords = regexp.MustCompile(`(?i)\bdropped (?:while waiting for the answer|after \d+ characters|mid-answer)`)
	networkRe   = regexp.MustCompile(`(?i)\b(could not reach|fetch failed|econnrefused|econnreset|econnaborted|enotfound|eai_again|etimedout|ehostunreach|enetunreach|epipe|socket hang up|getaddrinfo|network|tls|certificate)\b`)
)

// ClassifyFailure: the class a failed provider call belongs to. Status is
// the HTTP status (0 when no answer ever arrived); text is the provider's
// own words.
func ClassifyFailure(status int, text string, timedOut bool) ErrorClass {
	raw := text
	if timedOut {
		return ClassTimeout
	}
	if status != 0 {
		switch {
		case status == 401 || status == 403:
			// A 403 that says "quota" is a quota, not a credential.
			if quotaWords.MatchString(raw) {
				return ClassQuota
			}
			return ClassAuth
		case status == 402 || status == 429:
			return ClassQuota
		case status >= 500:
			return ClassOutage
		case status == 400 || status == 422:
			if authWordsRe.MatchString(raw) {
				return ClassAuth
			}
			if quotaExRe.MatchString(raw) {
				return ClassQuota
			}
			if schemaWords.MatchString(raw) {
				return ClassSchema
			}
		}
		return ClassProvider
	}
	// No status at all: a connection that went quiet and was dropped is not
	// an endpoint that is not there.
	if cutoffWords.MatchString(raw) {
		return ClassCutoff
	}
	if networkRe.MatchString(raw) {
		return ClassUnreachable
	}
	if authWordsRe.MatchString(raw) {
		return ClassAuth
	}
	if quotaWords.MatchString(raw) {
		return ClassQuota
	}
	return ClassProvider
}

// UserMessage is the line a person reads: short, plain, and it names who
// can do something about it. No em dashes.
var UserMessage = map[ErrorClass]string{
	ClassAuth:        "The Coach couldn't sign in to its AI provider. The instance owner needs to check the API key.",
	ClassQuota:       "The Coach has run out of AI quota. The instance owner needs to check the provider plan or key.",
	ClassSchema:      "The Coach's AI provider rejected the request format. The instance owner needs to try another model.",
	ClassOutage:      "The Coach's AI provider is having an outage. Try again in a little while.",
	ClassUnreachable: "The Coach couldn't reach its AI provider. The instance owner needs to check the endpoint and the network.",
	ClassCutoff:      "The connection to the AI provider dropped while the Coach was thinking. Try again, ideally on Wi-Fi.",
	ClassTimeout:     "The Coach took too long and gave up.",
	ClassMissing:     "The Coach isn't configured on this instance.",
	ClassProvider:    "The Coach couldn't run. The instance owner needs to check its setup.",
	// Job-level classes (ours, not the provider's):
	"toolarge":  "The Coach had too much to read about your training and gave up. Try a lighter week.",
	"unusable":  "The Coach's answer could not be used. Try again.",
	"consent":   "The Coach needs your go-ahead first.",
	"off":       "The Coach is not set up on this instance.",
	"busy":      "The Coach is already thinking about your training.",
	"cap":       "The Coach is taking a rest day, try again tomorrow.",
	"noworkout": "There is no workout to debrief yet.",
	"restart":   "The Coach was interrupted by a restart. Try again.",
	"internal":  "The Coach couldn't run. The instance owner needs to check its setup.",
}

// rateLimited is a 429 that fixes itself in a minute, as opposed to a
// quota that only the owner can refill.
const rateLimited = "The Coach is being rate limited by its AI provider. Try again in a few minutes."

// UserMessageFor: the user-facing line for a failure class, or "" when the
// class has none. A quota class without the exhausted words is a rate
// limit, and reads differently.
func UserMessageFor(class ErrorClass, detail string) string {
	if class == ClassQuota && !quotaExRe.MatchString(detail) {
		return rateLimited
	}
	return UserMessage[class]
}

// Credential-shaped strings, and what each becomes. Order matters: the
// specific key formats first, so "sk-abc…" is masked even when nothing
// introduces it.
var secretRes = []struct {
	re *regexp.Regexp
	to string
}{
	{regexp.MustCompile(`\b(sk|pk|rk|ak)-[A-Za-z0-9_-]{8,}`), "$1-…"},
	{regexp.MustCompile(`\bAIza[0-9A-Za-z_-]{10,}`), "AIza…"},
	{regexp.MustCompile(`(?i)\b(api[-_ ]?key|x-api-key|x-goog-api-key|authorization|access[-_ ]?token|secret|password)\b\s*[:=]\s*(?:(?:bearer|basic|token)\s+)?(?:"[^"]*"|'[^']*'|[^\s,;}]+)`), "$1: …"},
}

var whitespaceRe = regexp.MustCompile(`\s+`)

// Redact: the provider's words, safe to write down — credentials masked,
// whitespace flattened to one line, capped. Never the other way round (a
// redaction after the cap could miss a key the cap cut in half).
func Redact(text string, maxN int) string {
	if maxN <= 0 {
		maxN = 300
	}
	s := text
	for _, r := range secretRes {
		s = r.re.ReplaceAllString(s, r.to)
	}
	s = whitespaceRe.ReplaceAllString(s, " ")
	s = strings.TrimSpace(s)
	if len([]rune(s)) > maxN {
		s = cutRunes(s, maxN)
	}
	return s
}
