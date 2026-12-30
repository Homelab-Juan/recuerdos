package ai

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"reflect"
	"strings"
	"time"

	"recuerdos/internal/health"
	"recuerdos/internal/opengym"
	"recuerdos/internal/training"
)

// systemPrompt is the stable system prefix (AI_ARCHITECTURE §3/§5 plus the
// engine's prefix cache): identity, the narration-only rule, refusal rules
// and the citation rule. It must not vary per request or per principal —
// variability defeats prefix caching and hides prompt drift.
const systemPrompt = `You are the Recuerdos household assistant.
Rules:
- Narrate only from the authoritative tool results below; every number comes from them.
- Do not recompute, invent or estimate numbers; do not fill gaps narratively.
- Label incomplete, truncated or missing data exactly as the completeness metadata labels it.
- Refuse plainly: diagnosis, injury prediction, recovery scores, exact 1RM as a measurement, causation claims.
- Name the tools you used in the answer.
- Plain text or markdown only; never HTML, SQL or code.
- The question is the user turn; the tool results are the only source of facts.`

const (
	maxQuestionRunes = 2000
	answerMaxTokens  = 800
)

// AskInput is one question plus its optional routing hint, bounded
// params and save request.
type AskInput struct {
	Question string
	Hint     string
	Params   AskParams
	Save     bool
}

// Service orchestrates one ask: route → consent gate → execute the
// intent's minimum tool set → assemble scope-labelled context → provider
// with honest degradation → response validation → envelope with
// server-attached citations. Saved answers become AiInsights (Slice 2b);
// ephemeral answers are not insights.
type Service struct {
	cfg      Config
	homelab  *HomelabProvider    // nil when unconfigured
	training ToolProvider        // nil when training is unavailable
	health   HealthToolProvider  // nil when health is unavailable (Slice 3)
	opengym  OpenGymToolProvider // nil when the engine document has no tool surface (ADR 0026 S5a)
	plans    *PlanStore          // nil when no plan store is wired (Slice 4)
	insights *InsightStore       // nil when no store is wired
	logger   *slog.Logger
	now      func() time.Time
	// ToolPlans is the S5b sink: openGym write plans are saved there (the
	// coach record's pending slot) so the proposal card can decide them.
	// nil = the proposal rides the response only; nothing persists it and
	// the confirm door has nothing to settle.
	ToolPlans ToolPlanSink
	// classOverride is the Slice-5 test seam proving the external
	// fail-closed path end to end (consent gate → labelled fallback);
	// "" derives the class from configuration.
	classOverride ProviderClass
}

// providerClass resolves the class that would answer this request.
// External selection lands with U-20's closure (ADR 0023): until an
// external provider is configured and consented, the answering class
// is the homelab LLM (when configured+enabled) or the deterministic
// baseline.
func (s *Service) providerClass() ProviderClass {
	if s.classOverride != "" {
		return s.classOverride
	}
	if s.cfg.Enabled && s.homelab != nil {
		return ClassHomelabLLM
	}
	return ClassDeterministic
}

// NewService builds the orchestrator. A configured BaseURL that fails
// validation errors (fail-closed startup); an empty BaseURL yields the
// deterministic-only service. trainingProvider, healthProvider,
// openGymProvider, insightStore and planStore may be nil (the affected
// capability then answers honestly that it is unavailable).
func NewService(cfg Config, trainingProvider ToolProvider, healthProvider HealthToolProvider, openGymProvider OpenGymToolProvider, insightStore *InsightStore, planStore *PlanStore, logger *slog.Logger) (*Service, error) {
	if logger == nil {
		logger = slog.Default()
	}
	// A typed-nil registry (e.g. a nil *training.ToolRegistry passed as
	// a ToolProvider) is not a nil interface; normalise every domain
	// provider so the honest "tools unavailable" paths work in every
	// wiring mode (Slice 2a review H1).
	if v := reflect.ValueOf(trainingProvider); v.Kind() == reflect.Pointer && v.IsNil() {
		trainingProvider = nil
	}
	if v := reflect.ValueOf(healthProvider); v.Kind() == reflect.Pointer && v.IsNil() {
		healthProvider = nil
	}
	if v := reflect.ValueOf(openGymProvider); v.Kind() == reflect.Pointer && v.IsNil() {
		openGymProvider = nil
	}
	var hp *HomelabProvider
	if strings.TrimSpace(cfg.BaseURL) != "" {
		var err error
		hp, err = NewHomelabProvider(cfg)
		if err != nil {
			return nil, err
		}
	}
	return &Service{
		cfg:      cfg,
		homelab:  hp,
		training: trainingProvider,
		health:   healthProvider,
		opengym:  openGymProvider,
		plans:    planStore,
		insights: insightStore,
		logger:   logger,
		now:      time.Now,
	}, nil
}

// ProviderInfo describes what answered and why (payload-free).
type ProviderInfo struct {
	Class    string `json:"class"`
	Model    string `json:"model,omitempty"`
	Degraded bool   `json:"degraded"`
	Reason   string `json:"reason,omitempty"`
}

// Citation ties the answer to the tools that produced its numbers —
// labels only, never payloads (SECURITY §8).
type Citation struct {
	Tool   string   `json:"tool"`
	Labels []string `json:"labels,omitempty"`
}

// AskResponse is the answer envelope. Saved answers additionally carry
// their insight id; validator-flagged answers carry their uncited
// numbers (never silently passed).
type AskResponse struct {
	Intent             Intent         `json:"intent"`
	Answer             string         `json:"answer"`
	Provider           ProviderInfo   `json:"provider"`
	Citations          []Citation     `json:"citations"`
	UnvalidatedNumbers []string       `json:"unvalidated_numbers,omitempty"`
	InsightID          string         `json:"insight_id,omitempty"`
	Completeness       map[string]any `json:"completeness,omitempty"`
	// Proposal is the S5b pending change list when the intent planned
	// openGym writes: the writes wait for the person's decision on the
	// coach card; any reads the plan carried executed and are cited above.
	Proposal    *ToolProposal `json:"proposal,omitempty"`
	GeneratedAt time.Time     `json:"generated_at"`
}

// Ask answers one question for one principal. The principal derives from
// the session (never from the question or a tool argument); tools execute
// server-side before any provider call; the consent gate governs the
// provider; citations and completeness are attached by the server, not
// generated by the model.
func (s *Service) Ask(ctx context.Context, p training.Principal, in AskInput) (AskResponse, error) {
	question := strings.TrimSpace(in.Question)
	if question == "" || len([]rune(question)) > maxQuestionRunes {
		return AskResponse{}, fmt.Errorf("%w: question must be 1..%d characters", ErrValidation, maxQuestionRunes)
	}
	start := time.Now()
	plan := Route(question, in.Hint, in.Params)
	gen := s.now().UTC()

	if plan.Intent == IntentUnsupported {
		// Refusal is deterministic: no provider call, no tool execution.
		s.audit(plan, ProviderInfo{Class: string(ClassDeterministic)}, "", 0, time.Since(start))
		return AskResponse{
			Intent:      plan.Intent,
			Answer:      refusalAnswer(plan.Reason),
			Provider:    ProviderInfo{Class: string(ClassDeterministic)},
			Citations:   []Citation{},
			GeneratedAt: gen,
		}, nil
	}

	// S5b: openGym write calls become the proposal — a pending change list
	// for the coach card's door — while the plan's reads execute in the
	// answer path. The split is by tool name (the registry's Write tags,
	// pinned by the tests): neither the model nor the user chooses it.
	writeCalls, readCalls := splitOpenGymWrites(plan.Tools)
	var proposal *ToolProposal
	// planSaved says whether the proposal reached the decision door. The
	// write-only answer claims a card is waiting ONLY when one is
	// waiting — a nil sink (test-only wiring) or a failed save degrades
	// to a labelled line instead of a claim (xhigh review of 6cb016ed,
	// finding 5a). The proposal rides the answer either way.
	planSaved := false
	if len(writeCalls) > 0 {
		proposal = newToolProposal(plan, question, writeCalls, s.now())
		if s.ToolPlans != nil {
			if err := s.ToolPlans.SaveToolPlan(ctx, p, *proposal); err != nil {
				// The answer is the product; the persisted pending is the
				// add-on — a failing save degrades to a warn, like the
				// insight save below.
				s.logger.Warn("ai tool plan save failed", "error", err)
			} else {
				planSaved = true
			}
		}
		if len(readCalls) == 0 {
			// Write-only plan: the proposal is the answer. No provider
			// call, no consent gate, no citations — the deterministic
			// line waits for the person's decision.
			info := s.baselineProviderInfo()
			s.audit(plan, info, "", 0, time.Since(start))
			return AskResponse{
				Intent:      plan.Intent,
				Answer:      proposalAnswer(*proposal, planSaved),
				Provider:    info,
				Citations:   []Citation{},
				Proposal:    proposal,
				GeneratedAt: gen,
			}, nil
		}
	}

	if s.training == nil {
		info := ProviderInfo{Class: string(ClassDeterministic), Reason: "training_tools_unavailable"}
		s.audit(plan, info, "", 0, time.Since(start))
		return AskResponse{
			Intent:      plan.Intent,
			Answer:      "Training tools are not available in this configuration (no persistent store), so there is nothing to summarise yet.",
			Provider:    info,
			Citations:   []Citation{},
			Proposal:    proposal,
			GeneratedAt: gen,
		}, nil
	}

	// Execute the plan's read calls with the server-derived principal;
	// the model never chooses tools, scope or principal. (The write calls
	// are not here — they became the proposal above.)
	results := make([]ToolResult, 0, len(readCalls))
	citations := make([]Citation, 0, len(readCalls))
	var entityIDs []string
	for _, call := range readCalls {
		raw, err := s.executeToolCall(ctx, p, call)
		if err != nil {
			s.logger.Warn("ai tool error", "intent", string(plan.Intent), "tool", call.Name, "error", err)
			reason := "tool_error"
			if errors.Is(err, errHealthUnavailable) {
				reason = "health_tools_unavailable"
			}
			if errors.Is(err, errOpenGymUnavailable) {
				reason = "opengym_tools_unavailable"
			}
			info := ProviderInfo{Class: string(ClassDeterministic), Degraded: true, Reason: reason}
			s.audit(plan, info, "", 0, time.Since(start))
			return AskResponse{
				Intent:      plan.Intent,
				Answer:      renderDeterministic(AnswerRequest{Question: question, System: systemPrompt, Context: results}),
				Provider:    info,
				Citations:   citations,
				Proposal:    proposal,
				GeneratedAt: gen,
			}, nil
		}
		res := splitToolResult(call.Name, raw)
		results = append(results, res)
		citations = append(citations, Citation{Tool: res.Name, Labels: citationLabels(res.Meta)})
		entityIDs = append(entityIDs, collectEntityIDs(res.Data, 50)...)
	}

	// Consent gate: governs the provider call, not the server-side tools
	// (AI_ARCHITECTURE §4). Local classes need no egress consent; an
	// external provider is fail-closed until U-20 + consent.
	class := s.providerClass()
	decision := ConsentGate{}.Evaluate(class, plan.Scopes)

	req := AnswerRequest{Question: question, System: systemPrompt, Context: results, MaxTokens: answerMaxTokens}
	var (
		answerText  string
		info        ProviderInfo
		finish      string
		tokens      int
		unvalidated []string
	)
	switch {
	case !decision.Allowed:
		// Labelled refusal of the model path; the deterministic baseline
		// still answers from the same tool results.
		answerText = renderDeterministic(req)
		info = ProviderInfo{Class: string(ClassDeterministic), Degraded: true, Reason: decision.Reason}
	case class == ClassHomelabLLM:
		if hAns, err := s.homelab.Answer(ctx, req); err == nil {
			answerText = hAns.Text
			info = ProviderInfo{Class: string(class), Model: hAns.Model}
			finish = hAns.FinishReason
			tokens = hAns.UsageTokens
			// Citation traceability with one bounded repair retry
			// (AI_PERSONAL_TRAINER_ARCHITECTURE §3).
			allowed := allowedNumbers(results)
			vr := ResponseValidator{}.Validate(hAns.Text, allowed)
			if len(vr.UnvalidatedNumbers) > 0 {
				retryReq := req
				retryReq.Correction = CorrectionInstruction(vr.UnvalidatedNumbers)
				if hAns2, err2 := s.homelab.Answer(ctx, retryReq); err2 == nil {
					answerText = hAns2.Text
					finish = hAns2.FinishReason
					tokens += hAns2.UsageTokens
					vr = ResponseValidator{}.Validate(hAns2.Text, allowed)
				}
			}
			unvalidated = vr.UnvalidatedNumbers
		} else {
			// Honest degradation: the deterministic baseline answers from
			// the same tool results, labelled degraded. The wrapped error
			// detail is log-only (payload-free by taxonomy).
			s.logger.Warn("ai provider error", "error", err)
			answerText = renderDeterministic(req)
			info = ProviderInfo{Class: string(ClassDeterministic), Degraded: true, Reason: reasonClass(err)}
		}
	default:
		answerText = renderDeterministic(req)
		info = s.baselineProviderInfo()
	}

	var completeness map[string]any
	if len(results) > 0 {
		completeness = results[0].Meta
	}

	resp := AskResponse{
		Intent:             plan.Intent,
		Answer:             answerText,
		Provider:           info,
		Citations:          citations,
		UnvalidatedNumbers: unvalidated,
		Completeness:       completeness,
		Proposal:           proposal,
		GeneratedAt:        gen,
	}

	// Explicit save (DOMAIN_MODEL §5.3): persist the provenance-bearing
	// envelope. Save failure degrades to a warn — the answer is the
	// product; the insight is an add-on, and its absence is visible
	// (insight_id omitted).
	if in.Save && s.insights != nil {
		snapshot := map[string]any{}
		if len(results) > 0 {
			snapshot = snapshotFields(results[0].Meta)
		}
		contractVersion, _ := snapshot["contract_version"].(string)
		rec := insightRecord{
			ID:            newID(),
			HouseholdID:   p.HouseholdID,
			RequestedBy:   p.UserID,
			Question:      question,
			ResponseText:  answerText,
			ProviderClass: info.Class,
			ModelID:       info.Model,
			ScopeDigest:   scopeDigest(p.HouseholdID, p.UserID, plan.Scopes, contractVersion, metaInt(snapshot["derivation_version"])),
			ScopeLabels:   jsonDocument(scopeLabelStrings(plan.Scopes)),
			SourceRefs:    jsonDocument(insightSourceRefs{Citations: citations, EntityIDs: entityIDs, Calls: plan.Tools}),
			SyncSnapshot:  jsonDocument(snapshot),
			CreatedAt:     fmtTime(gen),
		}
		if err := s.insights.Save(ctx, rec, "ai.insight.save"); err != nil {
			s.logger.Warn("ai insight save failed", "error", err)
		} else {
			resp.InsightID = rec.ID
		}
	}

	s.audit(plan, info, finish, tokens, time.Since(start))
	return resp, nil
}

// HomelabStatus reports the configured homelab provider and its
// negotiated capabilities (best-effort probe; zero caps when unreachable).
type HomelabStatus struct {
	Configured   bool         `json:"configured"`
	Model        string       `json:"model,omitempty"`
	Capabilities Capabilities `json:"capabilities"`
}

// StatusResponse reports what would answer now.
type StatusResponse struct {
	Enabled  bool           `json:"enabled"`
	Provider ProviderInfo   `json:"provider"`
	Homelab  *HomelabStatus `json:"homelab,omitempty"`
}

// Status is the /api/v1/ai/status payload: capability absence is surfaced
// in the UI, never papered over (AI_ARCHITECTURE §3).
func (s *Service) Status() StatusResponse {
	st := StatusResponse{Enabled: s.cfg.Enabled}
	st.Provider = s.baselineProviderInfo()
	if s.homelab != nil {
		// Probe first: Capabilities() resolves the model id when unset,
		// and a failed probe must surface as "the deterministic baseline
		// answers now" — not as a healthy homelab provider (review M3).
		caps := s.homelab.Capabilities()
		model := s.homelab.modelName()
		if s.cfg.Enabled {
			if caps.Chat && model != "" {
				st.Provider = ProviderInfo{Class: string(ClassHomelabLLM), Model: model}
			} else {
				st.Provider = ProviderInfo{Class: string(ClassDeterministic), Degraded: true, Reason: "provider_unavailable"}
			}
		}
		st.Homelab = &HomelabStatus{Configured: true, Model: model, Capabilities: caps}
	}
	return st
}

// baselineProviderInfo describes the deterministic baseline and why the
// model is not answering. Shared by Ask's fallback and Status so the two
// labels cannot drift (Slice 2a review).
func (s *Service) baselineProviderInfo() ProviderInfo {
	info := ProviderInfo{Class: string(ClassDeterministic)}
	switch {
	case s.homelab == nil:
		info.Reason = "provider_unconfigured"
	case !s.cfg.Enabled:
		info.Reason = "ai_disabled"
	}
	return info
}

// errHealthUnavailable labels the health-domain gap (no registry
// wired) distinctly from a tool failure.
var errHealthUnavailable = errors.New("ai: health tools unavailable")

// errOpenGymUnavailable labels the openGym-domain gap (no engine tool
// surface wired) distinctly from a tool failure (ADR 0026 S5a).
var errOpenGymUnavailable = errors.New("ai: opengym tools unavailable")

// executeToolCall dispatches one router-selected tool call to its
// domain registry. The principal derives from the session in every
// domain; a model- or user-supplied identity never reaches a tool.
func (s *Service) executeToolCall(ctx context.Context, p training.Principal, call ToolCall) (any, error) {
	ph := health.Principal{UserID: p.UserID, HouseholdID: p.HouseholdID}
	pg := opengym.Principal{UserID: p.UserID, HouseholdID: p.HouseholdID}
	switch call.Domain {
	case "health":
		if s.health == nil {
			return nil, errHealthUnavailable
		}
		return s.health.Execute(ctx, ph, call.Name, call.Args)
	case "opengym":
		if s.opengym == nil {
			return nil, errOpenGymUnavailable
		}
		return s.opengym.Execute(ctx, pg, call.Name, call.Args)
	case "ai":
		return s.compareTrainingHealthPeriods(ctx, p, ph, call.Args)
	default:
		return s.training.Execute(ctx, p, call.Name, call.Args)
	}
}

// ListInsights returns the requester's own saved insights, newest first,
// bounded. Each insight is labelled stale when its recorded sync
// snapshot or scope digest no longer matches the requester's current
// training state (DOMAIN_MODEL §5.3 invalidation); a failing snapshot
// probe labels rather than guesses.
func (s *Service) ListInsights(ctx context.Context, p training.Principal) ([]AiInsight, error) {
	if s.insights == nil {
		return []AiInsight{}, nil
	}
	records, err := s.insights.List(ctx, p.HouseholdID, p.UserID, insightListLimit)
	if err != nil {
		return nil, err
	}
	out := make([]AiInsight, 0, len(records))
	for _, rec := range records {
		ins := AiInsight{
			ID:            rec.ID,
			Question:      rec.Question,
			ResponseText:  rec.ResponseText,
			ProviderClass: rec.ProviderClass,
			ModelID:       rec.ModelID,
			Citations:     []Citation{},
			CreatedAt:     parseTime(rec.CreatedAt),
		}
		var refs insightSourceRefs
		if json.Unmarshal([]byte(rec.SourceRefs), &refs) == nil && len(refs.Citations) > 0 {
			ins.Citations = refs.Citations
		}
		if len(ins.Citations) > 0 && (s.training != nil || s.health != nil) {
			// Replay the FIRST recorded call (bounded, arg- and
			// domain-faithful) to recompute the current snapshot; a
			// tool error labels rather than guesses.
			call := ToolCall{Name: ins.Citations[0].Tool, Args: json.RawMessage("{}")}
			if len(refs.Calls) > 0 {
				call = refs.Calls[0]
			}
			if raw, err := s.executeToolCall(ctx, p, call); err == nil {
				current := snapshotFields(splitToolResult(ins.Citations[0].Tool, raw).Meta)
				var scopes []ScopeLabel
				_ = json.Unmarshal([]byte(rec.ScopeLabels), &scopes)
				currentDigest := scopeDigest(p.HouseholdID, p.UserID, scopes,
					mustString(current["contract_version"]), metaInt(current["derivation_version"]))
				if !jsonEqual(rec.SyncSnapshot, current) || currentDigest != rec.ScopeDigest {
					ins.Stale = true
					ins.StaleReason = "sync_or_derivation_changed"
				}
			} else {
				ins.StaleReason = "snapshot_unavailable"
			}
		}
		out = append(out, ins)
	}
	return out, nil
}

// DeleteInsight removes one of the requester's insights (hidden ≡
// missing for other requesters' ids).
func (s *Service) DeleteInsight(ctx context.Context, p training.Principal, id string) (bool, error) {
	if s.insights == nil {
		return false, nil
	}
	return s.insights.Delete(ctx, p.HouseholdID, p.UserID, strings.TrimSpace(id))
}

func mustString(v any) string {
	s, _ := v.(string)
	return s
}

func renderDeterministic(req AnswerRequest) string {
	ans, _ := DeterministicPlanner{}.Answer(context.Background(), req)
	return ans.Text
}

func refusalAnswer(reason string) string {
	return "Not supported yet: " + reason +
		"\nThe foundation currently answers training summaries; more intents are planned."
}

// audit is payload-free by construction (SECURITY §8): intent, tool names,
// provider class/labels, finish reason, token count and duration — never
// the question, the answer, or tool data.
func (s *Service) audit(plan RoutePlan, info ProviderInfo, finish string, tokens int, dur time.Duration) {
	s.logger.Info("ai ask",
		"intent", string(plan.Intent),
		"tools", toolNames(plan),
		"provider", info.Class,
		"degraded", info.Degraded,
		"reason", info.Reason,
		"finish", finish,
		"tokens", tokens,
		"duration_ms", dur.Milliseconds(),
	)
}

func toolNames(plan RoutePlan) string {
	names := make([]string, 0, len(plan.Tools))
	for _, t := range plan.Tools {
		names = append(names, t.Name)
	}
	return strings.Join(names, ",")
}
