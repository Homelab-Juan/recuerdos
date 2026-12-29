// prompt.go — prompt assembly (ported from api/coach/core/prompt.js). The
// editable source is prompts/*.md, embedded verbatim; the split into
// `system` and `user` is what lets pyroclast reuse its KV prefix cache
// across jobs: the system block is byte-identical for every job of the
// same task, deliberately free of anything user- or day-specific, and only
// the payload is re-processed.
package coach

import (
	"encoding/json"
	"fmt"
	"strings"
)

// PromptParts is the two-part prompt.
type PromptParts struct {
	System string
	User   string
	Task   string
}

// RepairInput is the one repair round's account of what went wrong.
type RepairInput struct {
	Previous string
	Errors   []string
}

// TaskOf: the prompt task a job runs under. A create job carrying a
// revision runs the refine rules (which answer in the create format).
func TaskOf(kind string, payload map[string]any) string {
	switch kind {
	case "review":
		return "review"
	case "debrief":
		return "debrief"
	case "ask":
		return "ask"
	case "adapt":
		return "adapt"
	}
	if _, refining := payload["refine"]; refining {
		return "refine"
	}
	return "create"
}

// BuildPromptParts assembles the prompt. The user turn is the compact
// payload in a fenced block (the indentation was ~30% of the payload's
// tokens and a model reads either just as well); on the one repair round
// the previous answer and the validator's errors ride along.
func BuildPromptParts(kind string, payload map[string]any, repair *RepairInput) (PromptParts, error) {
	task := TaskOf(kind, payload)
	system, err := PromptTask(task)
	if err != nil {
		return PromptParts{}, err
	}
	user, err := marshalCompact(payload)
	if err != nil {
		return PromptParts{}, fmt.Errorf("coach prompt: payload: %w", err)
	}
	userText := "## Payload\n\n```json\n" + user + "\n```\n"
	if repair != nil {
		repairPrompt := Prompt("repair")
		previous := repair.Previous
		if len(previous) > 4000 {
			previous = cutRunes(previous, 4000)
		}
		errLines := make([]string, 0, len(repair.Errors))
		for _, e := range repair.Errors {
			errLines = append(errLines, "- "+e)
		}
		userText += "\n\n---\n\n" +
			strings.ReplaceAll(strings.ReplaceAll(repairPrompt, "{{PREVIOUS}}", previous), "{{ERRORS}}", strings.Join(errLines, "\n"))
	}
	return PromptParts{System: system, User: userText, Task: task}, nil
}

// BuildPrompt is the two parts as one string — the shape a provider without
// message roles would consume (kept for parity with their buildPrompt).
func BuildPrompt(kind string, payload map[string]any, repair *RepairInput) (string, error) {
	parts, err := BuildPromptParts(kind, payload, repair)
	if err != nil {
		return "", err
	}
	return parts.System + "\n\n---\n\n" + parts.User, nil
}

// marshalCompact is JSON.stringify: compact, no indentation.
func marshalCompact(v any) (string, error) {
	var sb strings.Builder
	enc := json.NewEncoder(&sb)
	enc.SetEscapeHTML(false)
	if err := enc.Encode(v); err != nil {
		return "", err
	}
	return strings.TrimRight(sb.String(), "\n"), nil
}
