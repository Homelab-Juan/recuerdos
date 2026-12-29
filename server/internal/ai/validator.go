package ai

import (
	"encoding/json"
	"regexp"
	"strings"
)

// numberRe matches numeric tokens in free text (integers and decimals
// with . or , separators — the shapes models actually write).
var numberRe = regexp.MustCompile(`\d+(?:[.,]\d+)?`)

// allowedNumbers collects every numeric token present in the request's
// tool results (their serialised JSON plus citation labels): the only
// numbers an answer may cite ("uncited quantitative claims are a defect",
// AI_ARCHITECTURE §1.5).
func allowedNumbers(results []ToolResult) map[string]bool {
	allowed := map[string]bool{}
	for _, res := range results {
		b, err := json.Marshal(res.Data)
		if err == nil {
			for _, tok := range numberRe.FindAllString(string(b), -1) {
				allowed[normaliseNumber(tok)] = true
			}
		}
		for _, label := range citationLabels(res.Meta) {
			for _, tok := range numberRe.FindAllString(label, -1) {
				allowed[normaliseNumber(tok)] = true
			}
		}
	}
	return allowed
}

func normaliseNumber(tok string) string {
	return strings.ReplaceAll(tok, ",", ".")
}

// uncitedNumbers returns the answer's numeric tokens missing from the
// allowed set — first-appearance order, deduplicated.
func uncitedNumbers(answer string, allowed map[string]bool) []string {
	var out []string
	seen := map[string]bool{}
	for _, tok := range numberRe.FindAllString(answer, -1) {
		n := normaliseNumber(tok)
		if !allowed[n] && !seen[n] {
			seen[n] = true
			out = append(out, tok)
		}
	}
	return out
}

// ValidationResult is the validator's verdict (payload-free).
type ValidationResult struct {
	Text               string
	UnvalidatedNumbers []string
}

// ResponseValidator enforces citation traceability for free-text answers.
// The orchestrator applies it to the model path only: the deterministic
// baseline is cited by construction (its numbers ARE the tools' numbers,
// merely formatted), so validating it would be circular.
//
// Policy (AI_PERSONAL_TRAINER_ARCHITECTURE §3): one bounded retry with a
// correction instruction; a second failure labels the answer unvalidated
// rather than passing it silently or dropping it.
type ResponseValidator struct{}

// Validate reports the answer's uncited numeric tokens.
func (ResponseValidator) Validate(answer string, allowed map[string]bool) ValidationResult {
	return ValidationResult{Text: answer, UnvalidatedNumbers: uncitedNumbers(answer, allowed)}
}

// CorrectionInstruction is the single bounded retry's user-turn addition.
func CorrectionInstruction(bad []string) string {
	return "Your previous answer contained numbers not present in the tool results: " +
		strings.Join(bad, ", ") + ". Cite them from the tool results or drop them."
}
