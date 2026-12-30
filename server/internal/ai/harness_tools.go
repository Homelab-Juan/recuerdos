// harness_tools.go — the M1a catalog: typed descriptors {name,
// description, args JSON Schema} for every existing read-only training
// and health tool (owner decision 2026-12-30, ADR 0027 open decision #4:
// the positive allowlists of both registries, minus the write tools).
// Payload size is not a constraint (local inference); the catalog is the
// whole read-only surface.
//
// Two rules the file encodes:
//   - The registry allowlists are positive, so the descriptors pin
//     exactly those names; the drift test (harness_test.go) fails when a
//     registry adds, renames or removes a tool the catalog does not
//     carry, and when a write tool leaks in.
//   - The qwen4-tools shim validates neither catalog nor arguments (M0),
//     so the harness validates its own schemas and every model-provided
//     argument set itself (validateHarnessArgs) before execution.
package ai

import (
	"bytes"
	"encoding/json"
	"fmt"
	"strings"
	"time"
)

// Harness domain labels (the ai.ToolCall dispatch vocabulary).
const (
	HarnessDomainTraining = "training"
	HarnessDomainHealth   = "health"
	// HarnessDomainMemory is the M3 memory plane (ADR 0028): its tools
	// execute through the HarnessStore, not a domain registry — the
	// drift test matches them against the harness-native allowlists
	// (harnessMemoryReads/harnessMemoryWrites) instead.
	HarnessDomainMemory = "memory"
	// HarnessDomainEvidence is the M4 evidence knowledge base (ADR
	// 0029 D5): harness-native like the memory plane — the drift test
	// matches its tools against harnessEvidenceReads.
	HarnessDomainEvidence = "evidence"
	// HarnessDomainConversation is the M5 transcript corpus (ADR 0027
	// D6): harness-native like the memory/evidence planes — the drift
	// test matches its tool against harnessConversationReads. The
	// person's own recall surface: no registry executes it.
	HarnessDomainConversation = "conversation"
	// HarnessDomainMCP is the M6 MCP client plane (ADR 0027 D4): its
	// tools come from the owner's allowlist (migration 00026, runtime
	// config) and execute through the MCPPlane over Streamable HTTP.
	// They NEVER ride harnessCatalog(): the CORE catalog is pinned by
	// the drift + count tests (27 since publish_plan joined as a
	// proposal-gated write — ADR 0021 D3's addendum; the recorded
	// reading: "N core + allowlisted MCP tools").
	HarnessDomainMCP = "mcp"
)

// HarnessTool is one catalog entry: the tool's name, its domain (which
// registry executes it) and its arguments JSON Schema. Descriptions are
// pinned to the registries' own (the drift test asserts equality).
type HarnessTool struct {
	Name        string          `json:"name"`
	Domain      string          `json:"domain"`
	Description string          `json:"description"`
	ArgsSchema  json.RawMessage `json:"args_schema"`
}

// Descriptor is the provider-facing shape (harness_provider.go).
func (t HarnessTool) Descriptor() ToolDescriptor {
	return ToolDescriptor{Name: t.Name, Description: t.Description, InputSchema: t.ArgsSchema}
}

// schemaJSON is the small literal-schema helper: object shape with
// typed properties, a required list and (for date strings) the format
// hint the validator enforces. The subset is what the registries'
// parseArgs/parseHealthToolArgs accept — no more.
func schemaJSON(properties, required string) json.RawMessage {
	return json.RawMessage(`{"type":"object","properties":{` + properties + `},"required":[` + required + `]}`)
}

// harnessCatalog returns the full catalog: the 16 read-only training and
// health tools, the memory plane's read tool (ADR 0028 M3), the evidence
// plane's two read tools (ADR 0029 D5 M4), plus the 7 proposal-gated
// writes (6 training M1c — publish_plan joins per ADR 0021 D3's
// addendum — plus capture_memory), in registry order. A
// write-tool call inside a run is never executed — it becomes a change
// on the run's proposal (isHarnessWrite gates the capture); the drift
// test pins the catalog against both registry allowlists (Tools +
// WriteTools) and the harness-native memory/evidence allowlists.
func harnessCatalog() []HarnessTool {
	const (
		limitProp = `"limit":{"type":"integer","minimum":1,"maximum":200}`
		dateStr   = `"type":"string","format":"date"`
	)
	return []HarnessTool{
		// --- training (training.ToolRegistry's positive allowlist) ---
		{Name: "list_workouts", Domain: HarnessDomainTraining,
			Description: "List the owner's immutable workout summaries with sync completeness metadata.",
			ArgsSchema:  schemaJSON(limitProp, ``)},
		{Name: "get_workout", Domain: HarnessDomainTraining,
			Description: "Inspect one workout and its normalized exercises, sets, allowlisted provider-reported fields and annotations; archived raw payloads are excluded.",
			ArgsSchema:  schemaJSON(`"session_id":{"type":"string"}`, `"session_id"`)},
		{Name: "compare_periods", Domain: HarnessDomainTraining,
			Description: "Compare reported session counts, duration and calories across UTC date windows; account-local timezone is not available in the provider payload.",
			ArgsSchema: schemaJSON(
				`"from_a":{`+dateStr+`},"to_a":{`+dateStr+`},"from_b":{`+dateStr+`},"to_b":{`+dateStr+`}`,
				`"from_a","to_a","from_b","to_b"`)},
		{Name: "exercise_progression", Domain: HarnessDomainTraining,
			Description: "Report dated sets and reported loads for a named exercise across the owner's history.",
			ArgsSchema:  schemaJSON(`"exercise":{"type":"string"}`, `"exercise"`)},
		{Name: "weekly_summary", Domain: HarnessDomainTraining,
			Description: "Summarize weekly training frequency, reported volume and consistency.",
			ArgsSchema:  schemaJSON(``, ``)},
		{Name: "list_plans", Domain: HarnessDomainTraining,
			Description: "List the owner's Recuerdos training plans and their published state.",
			ArgsSchema:  schemaJSON(``, ``)},
		{Name: "list_exercises", Domain: HarnessDomainTraining,
			Description: "List exercise names and IDs from the linked account's cloud catalogue for authoring a future plan.",
			ArgsSchema:  schemaJSON(``, ``)},
		// M2 (ADR 0027 D6): the embedded library's deterministic similarity
		// tool — the ranking is opengym's own surface; the owner's logged
		// history marks the candidates inside the training registry.
		{Name: "find_similar_exercises", Domain: HarnessDomainTraining,
			Description: "Rank the app's exercise library for candidates similar to one named exercise (shared muscles, equipment, body part, category); the owner's logged history marks each candidate. Read-only: no remote write.",
			ArgsSchema: schemaJSON(
				`"exercise":{"type":"string"},"equipment":{"type":"string"},"body_part":{"type":"string"},"category":{"type":"string"},"limit":{"type":"integer","minimum":1,"maximum":50}`,
				`"exercise"`)},
		{Name: "list_plan_versions", Domain: HarnessDomainTraining,
			Description: "Inspect prior immutable revisions of one owner-scoped training plan.",
			ArgsSchema:  schemaJSON(`"plan_id":{"type":"string"}`, `"plan_id"`)},
		// --- training writes (the M1c proposal-gated set; registry
		// order). Cataloged so the model can propose them; the runtime
		// captures a call instead of executing it (executeOneToolCall).
		{Name: "create_plan", Domain: HarnessDomainTraining,
			Description: "Create a future workout plan in Recuerdos (local only until explicitly published).",
			ArgsSchema: schemaJSON(
				`"name":{"type":"string"},"exercises":{"type":"array"}`,
				`"name","exercises"`)},
		{Name: "update_plan", Domain: HarnessDomainTraining,
			Description: "Edit a future workout plan in Recuerdos with a revision guard; never modifies completed history.",
			ArgsSchema: schemaJSON(
				`"plan_id":{"type":"string"},"revision":{"type":"integer","minimum":1},`+
					`"name":{"type":"string"},"exercises":{"type":"array"}`,
				`"plan_id","revision","name","exercises"`)},
		{Name: "replace_exercise", Domain: HarnessDomainTraining,
			Description: "Replace one exercise in a future plan while preserving set count, rest and intended training objective.",
			ArgsSchema: schemaJSON(
				`"plan_id":{"type":"string"},"revision":{"type":"integer","minimum":1},`+
					`"exercise_index":{"type":"integer","minimum":0},"replacement":{"type":"object"}`,
				`"plan_id","revision","exercise_index","replacement"`)},
		{Name: "list_preferences", Domain: HarnessDomainTraining,
			Description: "Read the owner's structured exercise restrictions and equipment context.",
			ArgsSchema:  schemaJSON(``, ``)},
		{Name: "set_preference", Domain: HarnessDomainTraining,
			Description: "Persist a structured exercise restriction, equipment note or preference for future plan adaptation.",
			ArgsSchema: schemaJSON(
				`"kind":{"type":"string"},"subject":{"type":"string"},"value":{"type":"string"}`,
				`"kind","subject","value"`)},
		{Name: "annotate_session", Domain: HarnessDomainTraining,
			Description: "Attach a user-owned note to an immutable completed workout.",
			ArgsSchema: schemaJSON(
				`"session_id":{"type":"string"},"body":{"type":"string"}`,
				`"session_id","body"`)},
		// preview_plan_publish performs no remote write (its description
		// says so; training.PublishPreview composes the payload without
		// sending it) — it is read-only and stays in the catalog.
		{Name: "preview_plan_publish", Domain: HarnessDomainTraining,
			Description: "Preview the exact provider payload for an explicitly authorized future-plan publication; this tool performs no remote write.",
			ArgsSchema: schemaJSON(
				`"plan_id":{"type":"string"},"date":{`+dateStr+`}`,
				`"plan_id","date"`)},
		// publish_plan is the sixth proposal-gated training write (ADR
		// 0021 D3's addendum amends "Publishing is not exposed as an AI
		// tool"): the remote create rides the resolve path — the
		// person's card confirmation IS the explicit authorization.
		// Create-only: remote template edit/delete stays deferred.
		{Name: "publish_plan", Domain: HarnessDomainTraining,
			Description: "Publish a future plan as a Speediance custom training template, guarded by the plan's expected revision; create-only — remote template edit/delete stays deferred pending provider checks. Proposal-gated: only the person's confirmation on the proposal card executes it.",
			ArgsSchema: schemaJSON(
				`"plan_id":{"type":"string"},"revision":{"type":"integer","minimum":1},"date":{`+dateStr+`}`,
				`"plan_id","revision"`)},
		// --- health (health.ToolRegistry's positive allowlist) ---
		{Name: "list_health_measurements", Domain: HarnessDomainHealth,
			Description: "List the owner's recent Health measurement events as bounded summaries with per-value class and presence status.",
			ArgsSchema: schemaJSON(
				`"limit":{"type":"integer","minimum":1,"maximum":50},"cursor":{"type":"string"}`, ``)},
		{Name: "get_health_measurement", Domain: HarnessDomainHealth,
			Description: "One Health event in full owner-scoped detail: reported vs derived values labelled, frozen profile snapshot, quality flags.",
			ArgsSchema:  schemaJSON(`"event_id":{"type":"string"}`, `"event_id"`)},
		{Name: "health_trend", Domain: HarnessDomainHealth,
			Description: "Owner-scoped canonical point series for one metric kind, grouped by comparability bucket (never silently combined); empty buckets are insufficient_data, never filled.",
			ArgsSchema: schemaJSON(
				`"kind":{"type":"string"},"limit":{"type":"integer","minimum":1,"maximum":200}`, ``)},
		{Name: "health_period_summary", Domain: HarnessDomainHealth,
			Description: "Counts, coverage and gaps over the owner's recent Health events — deterministic, no interpretation.",
			ArgsSchema:  schemaJSON(`"limit":{"type":"integer","minimum":1,"maximum":50}`, ``)},
		{Name: "compare_health_periods", Domain: HarnessDomainHealth,
			Description: "Two bounded date ranges for one kind: per-bucket first/last/count/min/max. A bucket change inside a range refuses with a labelled reason; an empty range is insufficient_data.",
			ArgsSchema: schemaJSON(
				`"kind":{"type":"string"},"from":{`+dateStr+`},"to":{`+dateStr+`},"range_b_from":{`+dateStr+`}`,
				`"from","to"`)},
		// --- memory (ADR 0028 M3 — the Personal Context plane; the
		// HarnessStore executes these, never a registry). ---
		{Name: "memory.search", Domain: HarnessDomainMemory,
			Description: "Search the person's memory: the SQL prefilter (principal/visibility/validity, conflict exclusion) scopes the matches, full-text ranking narrows within it. Pending, rejected, superseded, expired, conflicting and deleted items never surface. Read-only: no remote write.",
			ArgsSchema: schemaJSON(
				`"query":{"type":"string"},"limit":{"type":"integer","minimum":1,"maximum":20}`,
				`"query"`)},
		// capture_memory is the memory plane's ONLY model-side write
		// (proposal-gated like the training writes): the call lands as a
		// pending ai_inferred item for the person's review — approval
		// creates the asserted user-declared revision. The model never
		// mutates memory directly, and never supplies visibility/origin/
		// status (server-stamped; visibility is not even offered).
		{Name: "capture_memory", Domain: HarnessDomainMemory,
			Description: "Propose one memory item for the person's review: it lands pending (ai_inferred, private by default) and the person's approval creates the asserted user-declared revision. Secrets and full payloads are rejected; the model never mutates memory directly.",
			ArgsSchema: schemaJSON(
				`"topic":{"type":"string"},"kind":{"type":"string","enum":["profile","preference","fact","goal","rule","constraint","habit"]},`+
					`"statement":{"type":"string"},"details":{"type":"object"},`+
					`"domain_scope":{"type":"string","enum":["finance","health","training","general"]},`+
					`"entity_refs":{"type":"array"},"valid_from":{`+dateStr+`},"valid_until":{`+dateStr+`},`+
					`"confidence":{"type":"string","enum":["low","medium","high"]}`,
				`"topic","kind","statement"`)},
		// --- evidence (ADR 0029 D5 M4 — the seeded knowledge base;
		// the HarnessStore executes these, never a registry). Every
		// number the coach gives must trace to a claim here; the
		// results carry the coverage label (an empty or partial search
		// is a coverage gap, never a verdict) and each source's
		// redistribution flag (the KB stores citation metadata, claim
		// summaries and short attributed quotations — never the source
		// texts). ---
		{Name: "evidence.search", Domain: HarnessDomainEvidence,
			Description: "Search the evidence knowledge base (upstream research claims): full-text token match over claim summaries, quotations, uses, populations and numbers, bm25-ranked within the prefiltered set (the topic/contested filters scope it); an exact claim ID matches directly. Results carry the source's attribution metadata and redistribution flag; contested claims carry the flag. Read-only: no remote write. An empty result means the seeded subset does not cover the query — a coverage gap, never a verdict.",
			ArgsSchema: schemaJSON(
				`"query":{"type":"string"},`+
					`"topic":{"type":"string","enum":["SAF","POP","STR","END","CLB","MON","NUT","BEH"]},`+
					`"contested":{"type":"boolean"},`+
					`"limit":{"type":"integer","minimum":1,"maximum":20}`,
				`"query"`)},
		{Name: "evidence.get", Domain: HarnessDomainEvidence,
			Description: "Fetch one evidence claim by ID (e.g. STR-01) with its full source metadata and the attributed quotation (≤200 words), or one source by key with the IDs of the claims it backs. Exactly one of id/source. The source texts themselves are never stored (the raw fields are pointers). An unknown ID is not in the seeded subset — a coverage fact, not an error.",
			ArgsSchema: schemaJSON(
				`"id":{"type":"string"},"source":{"type":"string"}`, ``)},
		// --- conversation (ADR 0027 D6 M5 — the transcript corpus; the
		// HarnessStore executes it, never a registry). The person's own
		// recall surface: the model explicitly selects the retrieval
		// (the ADR 0028 §1.8 pattern — memory.search's precedent), so
		// it runs for every provider class; the egress rule gates the
		// always-injected blocks, not the tool the model itself asked
		// for. Cross-conversation recall: the run's OWN conversation
		// window is already injected; this tool reaches the rest. ---
		{Name: "conversation.search", Domain: HarnessDomainConversation,
			Description: "Search the person's conversation history — their own transcript lines across every conversation they own: the owner-scoped SQL prefilter (redacted and deleted lines excluded) scopes the matches, full-text ranking narrows within it. Deleted and redacted content never surfaces. Read-only: no remote write. An empty result means the transcript does not cover the query — a coverage fact, never a verdict.",
			ArgsSchema: schemaJSON(
				`"query":{"type":"string"},"conversation_id":{"type":"string"},"limit":{"type":"integer","minimum":1,"maximum":20}`,
				`"query"`)},
	}
}

// harnessTrainingWrites is the M1c proposal-gated training write set
// (ADR 0027 M1c; ADR 0026 S5b; ADR 0021 D3's addendum adds
// publish_plan): the six training writes the training registry's
// WriteTools allowlist pins (the drift test compares them).
var harnessTrainingWrites = []string{
	"create_plan", "update_plan", "replace_exercise", "set_preference", "annotate_session",
	"publish_plan",
}

// harnessMemoryWrites is the memory plane's proposal-gated write set
// (ADR 0028 M3): capture_memory is the ONLY memory write the model gets
// — the memory decisions (approve/reject/revise/delete) are the person's
// surface, never tools. Harness-native: the HarnessStore executes it, no
// registry does.
var harnessMemoryWrites = []string{"capture_memory"}

// harnessMemoryReads is the memory plane's read set: memory.search.
// Harness-native like its write (the HarnessStore executes it).
var harnessMemoryReads = []string{"memory.search"}

// harnessEvidenceReads is the evidence plane's read set (ADR 0029 D5
// M4): evidence.search + evidence.get. Harness-native like the memory
// plane — the HarnessStore executes them over the GLOBAL knowledge
// base; no registry does, and there are no evidence writes.
var harnessEvidenceReads = []string{"evidence.search", "evidence.get"}

// harnessConversationReads is the transcript corpus's read set (ADR
// 0027 D6 M5): conversation.search. Harness-native like the memory and
// evidence planes — the HarnessStore executes it over the principal's
// OWN transcript; no registry does, and there are no conversation
// writes from the model.
var harnessConversationReads = []string{"conversation.search"}

// harnessWriteTools is the full write set the proposal seam gates: the
// training writes JOIN the catalog proposal-gated — a call inside a run
// is captured into the run's proposal, never executed in-run — plus the
// memory plane's capture_memory (ADR 0028 M3). The drift test pins the
// training half against training.ToolRegistry.WriteTools and the memory
// half against harnessMemoryWrites.
var harnessWriteTools = append(append([]string(nil), harnessTrainingWrites...), harnessMemoryWrites...)

// harnessWriteSet indexes harnessWriteTools for the capture gate.
var harnessWriteSet = func() map[string]bool {
	out := make(map[string]bool, len(harnessWriteTools))
	for _, name := range harnessWriteTools {
		out[name] = true
	}
	return out
}()

// isHarnessWrite classifies one catalog tool as a proposal-gated write
// (a catalog fact, never a per-call decision — the openGym
// classification's own rule, toolplan.go).
func isHarnessWrite(name string) bool { return harnessWriteSet[name] }

// harnessCatalogByName indexes the catalog for dispatch and validation.
func harnessCatalogByName() map[string]HarnessTool {
	out := map[string]HarnessTool{}
	for _, t := range harnessCatalog() {
		out[t.Name] = t
	}
	return out
}

// harnessDescriptors is the catalog in provider-wire shape.
func harnessDescriptors() []ToolDescriptor {
	tools := harnessCatalog()
	out := make([]ToolDescriptor, 0, len(tools))
	for _, t := range tools {
		out = append(out, t.Descriptor())
	}
	return out
}

// harnessSchema is the decoded subset of one descriptor's args schema:
// object shape with typed properties, a required list and the "date"
// format. Anything outside the subset is documentation for the model,
// not a validation rule (the registries re-check semantics anyway).
type harnessSchema struct {
	Type       string                     `json:"type"`
	Properties map[string]harnessPropRule `json:"properties"`
	Required   []string                   `json:"required"`
}

type harnessPropRule struct {
	Type    string   `json:"type"`
	Format  string   `json:"format"`
	Minimum *float64 `json:"minimum"`
	Maximum *float64 `json:"maximum"`
	Enum    []string `json:"enum"`
}

// validateHarnessArgs validates model-provided tool arguments against
// the descriptor's schema subset. The shim does not validate (M0), so
// this is the harness's own boundary: JSON object shape, required
// properties present and non-empty, per-property types, date format and
// numeric bounds. Unknown properties are tolerated — the registries'
// json.Unmarshal posture ignores them too; the schema documents, the
// validator enforces what the registry actually checks.
func validateHarnessArgs(tool HarnessTool, args json.RawMessage) error {
	var schema harnessSchema
	if err := json.Unmarshal(tool.ArgsSchema, &schema); err != nil {
		return fmt.Errorf("%w: invalid args schema for tool %q", ErrValidation, tool.Name)
	}
	trimmed := bytes.TrimSpace(args)
	if len(trimmed) == 0 {
		trimmed = json.RawMessage(`{}`)
	}
	dec := json.NewDecoder(bytes.NewReader(trimmed))
	dec.UseNumber()
	var doc map[string]json.RawMessage
	if err := dec.Decode(&doc); err != nil {
		return fmt.Errorf("%w: tool %q arguments must be a JSON object", ErrValidation, tool.Name)
	}
	// A trailing second document is malformed arguments, not a prefix.
	var trailing json.RawMessage
	if err := dec.Decode(&trailing); err == nil {
		return fmt.Errorf("%w: tool %q arguments must be a single JSON object", ErrValidation, tool.Name)
	}

	for _, req := range schema.Required {
		raw, ok := doc[req]
		if !ok || string(raw) == "null" {
			return fmt.Errorf("%w: tool %q requires %q", ErrValidation, tool.Name, req)
		}
		var s string
		if err := json.Unmarshal(raw, &s); err == nil && strings.TrimSpace(s) == "" {
			return fmt.Errorf("%w: tool %q requires non-empty %q", ErrValidation, tool.Name, req)
		}
	}

	for name, raw := range doc {
		rule, ok := schema.Properties[name]
		if !ok {
			continue // unknown property: tolerated, ignored (registry posture)
		}
		if string(raw) == "null" {
			// A null optional property is absent for the registries'
			// decoders; only a required property would have failed above.
			continue
		}
		if err := validatePropValue(tool.Name, name, raw, rule); err != nil {
			return err
		}
	}
	return nil
}

// jsonNumberLiteral guards the numeric cases below: json.Number decodes
// a JSON string ("20") as a number, so the literal's first byte must be
// a sign or a digit — a string value is not a number here.
func jsonNumberLiteral(raw json.RawMessage) bool {
	b := bytes.TrimSpace(raw)
	return len(b) > 0 && (b[0] == '-' || (b[0] >= '0' && b[0] <= '9'))
}

func validatePropValue(tool, prop string, raw json.RawMessage, rule harnessPropRule) error {
	bad := func(format string, a ...any) error {
		return fmt.Errorf("%w: tool %q argument %q: "+format,
			append([]any{ErrValidation, tool, prop}, a...)...)
	}
	switch rule.Type {
	case "string":
		var s string
		if err := json.Unmarshal(raw, &s); err != nil {
			return bad("must be a string")
		}
		if rule.Format == "date" {
			if _, err := time.Parse(time.DateOnly, s); err != nil {
				return bad("must be a YYYY-MM-DD date")
			}
		}
		if len(rule.Enum) > 0 {
			found := false
			for _, e := range rule.Enum {
				if e == s {
					found = true
					break
				}
			}
			if !found {
				return bad("must be one of %v", rule.Enum)
			}
		}
	case "integer":
		if !jsonNumberLiteral(raw) {
			return bad("must be an integer")
		}
		var n json.Number
		if err := json.Unmarshal(raw, &n); err != nil {
			return bad("must be an integer")
		}
		f, err := n.Float64()
		if err != nil || f != float64(int64(f)) {
			return bad("must be an integer")
		}
		if rule.Minimum != nil && f < *rule.Minimum {
			return bad("must be >= %v", *rule.Minimum)
		}
		if rule.Maximum != nil && f > *rule.Maximum {
			return bad("must be <= %v", *rule.Maximum)
		}
	case "number":
		if !jsonNumberLiteral(raw) {
			return bad("must be a number")
		}
		var n json.Number
		if err := json.Unmarshal(raw, &n); err != nil {
			return bad("must be a number")
		}
		if rule.Minimum != nil {
			if f, err := n.Float64(); err != nil || f < *rule.Minimum {
				return bad("must be >= %v", *rule.Minimum)
			}
		}
		if rule.Maximum != nil {
			if f, err := n.Float64(); err != nil || f > *rule.Maximum {
				return bad("must be <= %v", *rule.Maximum)
			}
		}
	case "boolean":
		var b bool
		if err := json.Unmarshal(raw, &b); err != nil {
			return bad("must be a boolean")
		}
	case "object":
		var m map[string]json.RawMessage
		if err := json.Unmarshal(raw, &m); err != nil {
			return bad("must be an object")
		}
	case "array":
		var a []json.RawMessage
		if err := json.Unmarshal(raw, &a); err != nil {
			return bad("must be an array")
		}
	default:
		// No type rule: anything goes (the schema documents only).
	}
	return nil
}
