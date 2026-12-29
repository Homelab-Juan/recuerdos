// prompts.go — the embedded prompt corpus (ADR 0026 D4). Their
// api/coach/prompts/*.md, verbatim (byte-identical to the generated
// core/prompts.js of v1.4.7, pinned by prompt_test.go): `common` rides as
// the system prefix of every task, one task file as the task rules, and
// the split is what lets pyroclast reuse its KV prefix cache across jobs —
// only the payload is re-processed.
package coach

import (
	"embed"
	"errors"
	"fmt"
	"strings"
)

//go:embed prompts/*.md
var promptFS embed.FS

// promptNames is the task vocabulary (the generated PROMPTS keys).
var promptNames = []string{"common", "create", "review", "debrief", "ask", "adapt", "refine", "repair"}

var promptCache = map[string]string{}

// Prompt returns one corpus file's text (trimmed of the trailing newline
// the generator strips, matching core/prompts.js exactly).
func Prompt(name string) string {
	if s, ok := promptCache[name]; ok {
		return s
	}
	raw, err := promptFS.ReadFile("prompts/" + name + ".md")
	if err != nil {
		return ""
	}
	s := strings.TrimRight(string(raw), "\n")
	promptCache[name] = s
	return s
}

// PromptTask returns the system rules of one task: common + the task's
// rules, byte-identical for every job of the same task (the prefix-cache
// contract). A refine answers in the create format with the refine rules
// appended — create.md's Output section in front of refine.md, exactly as
// prompt.js does it.
func PromptTask(task string) (string, error) {
	common := Prompt("common")
	if common == "" {
		return "", fmt.Errorf("coach prompts: %w", errMissingPrompt)
	}
	switch task {
	case "create", "review", "debrief", "ask", "adapt":
		rules := Prompt(task)
		if rules == "" {
			return "", fmt.Errorf("coach prompts: %w (%s)", errMissingPrompt, task)
		}
		return common + "\n\n---\n\n" + rules, nil
	case "refine":
		create := Prompt("create")
		refine := Prompt("refine")
		if create == "" || refine == "" {
			return "", fmt.Errorf("coach prompts: %w (refine)", errMissingPrompt)
		}
		return common + "\n\n---\n\n" + create + "\n\n---\n\n" + refine, nil
	default:
		return "", fmt.Errorf("coach prompts: unknown task %q", task)
	}
}

var errMissingPrompt = errors.New("prompt file missing from the embed")
