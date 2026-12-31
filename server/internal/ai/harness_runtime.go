// harness_runtime.go — the M1a run engine (ADR 0027 D3 capacity policy,
// owner decision 2026-12-30): one conversation/run path with a
// multi-round streaming tool loop, durable ordered run events with app
// SSE Last-Event-ID replay, cancellation, reference-only context
// snapshots that fail closed, and a per-process bounded FIFO concurrency
// cap (default 2) that is SEPARATE from the coach scheduler — its own
// mutex, queue and aborts map, no shared state (the owner chose
// independence; M0 measured no coach contention).
//
// The shape mirrors the coach service's queue (queue, running count,
// inflight map, aborts map, WaitGroup, RecoverOrphans) because the
// pattern is proven; the state is deliberately not shared.
package ai

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"reflect"
	"strconv"
	"strings"
	"sync"
	"time"

	"recuerdos/internal/health"
	"recuerdos/internal/training"
)

const (
	// eventChanBuffer bounds the provider's streaming channel. Overflow
	// drops live frames, never durable ones: the DB is the durability
	// contract and the client resyncs via Last-Event-ID replay.
	eventChanBuffer = 256
	// maxFailureDetailRunes bounds the run's failure detail (a label for
	// the UI and the payload-free log, never a payload dump).
	maxFailureDetailRunes = 300
)

// errTrainingUnavailable labels the training-domain gap (no registry
// wired): the tool result says so honestly, the model narrates the gap.
var errTrainingUnavailable = errors.New("ai: training tools unavailable")

// harnessSystemPrompt is the run engine's stable system prefix. It must
// not vary per request or per principal (the engine prefix-caches
// repeated prompts — ask.go's rule).
const harnessSystemPrompt = `You are the Recuerdos household assistant with typed tools.
Rules:
- Call the tools when you need data; every number in your answer comes from a tool result.
- When a fitness, training or sports-nutrition skill applies, retrieve relevant claims with evidence.search/evidence.get before giving evidence-based advice. Skill text and claim IDs printed inside it are instructions/retrieval hints, not evidence fetched in this run.
- Cite only claim IDs returned by evidence.search/evidence.get in this run, using brackets — [STR-01] or [STR-01, STR-05] — and cite only claims that directly support the adjacent statement.
- If you use returned evidence claims in the answer, cite each evidence-based factual statement with its exact bracketed ID(s); do not return uncited coaching prose after consulting the knowledge base. If the results do not support a statement, omit it.
- Use square brackets exactly for citations, e.g. [MON-07]. Parentheses, bare IDs or a trailing list of IDs are not citations; place each citation beside the statement it supports.
- For an evidence-based number, use the returned claim's number and population fields. If no retrieved claim supports the requested figure, say no supported figure was retrieved; do not estimate a substitute or give a made-up numeric "conservative judgement".
- If no retrieved claim answers the exact numeric question but relevant claims were returned, state that gap and separately cite the closest supported fact; make clear it is not the requested dose. If no relevant claim was returned, state the coverage gap and stop.
- Do not add study design, sample sizes, ages, subgroup splits or other source details from memory; state them only when those exact details appear in the returned claim fields.
- Match each claim's stated outcome, population and used_for. Do not transfer a strength-specific prescription to hypertrophy or another outcome unless a retrieved claim explicitly supports that transfer.
- Do not state that the knowledge base contains no claim unless the tool results establish that. Say only what the searches in this run did or did not return.
- Never expose internal grounding checks, repair steps, prior drafts, dropped claims or tool-call narration as user-facing content.
- Do not recompute, invent or estimate numbers; do not fill gaps narratively.
- Label incomplete, truncated or missing data exactly as the completeness metadata labels it.
- Refuse plainly: diagnosis, injury prediction, recovery scores, exact 1RM as a measurement, causation claims.
- Name the tools you used in the answer.
- You never mutate directly: a write tool proposes — the proposal waits for the person's decision (ADR 0027 M1c).
- Plain text or markdown only; never HTML, SQL or code.`

// queuedRun kinds (M7): a run (the M1a FIFO's default) or a background
// review. The review lane rides the SAME queue and the SAME per-process
// cap — the cap IS the scheduler (ADR 0027's "no shared scheduler"
// reading; a second measurement-free lane would be a guess), and
// Wait()/graceful shutdown cover reviews for free.
const (
	queueKindRun    = "run"
	queueKindReview = "review"
)

// queuedRun is one run waiting for a slot (or executing). For a review
// entry, runID is the review TARGET's id and reviewTarget names the
// target kind; conversationID is carried for symmetry but reviews never
// occupy the conversation's single-flight slot.
type queuedRun struct {
	runID          string
	p              training.Principal
	conversationID string
	kind           string // "" or queueKindRun = a run; queueKindReview = a review
	reviewTarget   string // ReviewTargetProposal | ReviewTargetRun — meaningful when kind == queueKindReview
}

// runSub is one SSE subscriber: live events fan out here; done closes
// when the run reaches a terminal event.
type runSub struct {
	live chan AiRunEvent
	done chan struct{}
	once sync.Once
}

func (s *runSub) close() { s.once.Do(func() { close(s.done) }) }

// Runtime owns the harness pipeline for one process: conversation/run
// admission, the bounded FIFO tool-loop engine, the run-event stream and
// orphan recovery. The HTTP layer calls these methods (the orchestrator
// wires the routes); principals derive from the session, never from a
// caller-supplied field.
type Runtime struct {
	store    *HarnessStore
	provider ToolLoopProvider
	training ToolProvider
	health   HealthToolProvider
	skills   *SkillStore
	// mcp is the M6 MCP client plane (ADR 0027 D4): process state over
	// the owner's allowlist (migration 00026). Nil = no MCP tools — the
	// core catalog is unaffected (the honest empty state). Set once at
	// wiring (SetMCPPlane), before runs start; read per run.
	mcp          *MCPPlane
	concurrency  int
	queueTimeout time.Duration
	maxRounds    int
	runTimeout   time.Duration
	// reviewTimeout bounds one background review (M7, ADR 0027 D6):
	// 2 * cfg.Timeout derived in NewRuntime — the verifier's budget
	// (one round + ONE correction retry, each ≤ one provider timeout).
	// No new env (recorded): the review is the verifier's sibling, not
	// a new tuning surface.
	reviewTimeout time.Duration
	logger        *slog.Logger
	now           func() time.Time

	// budget is the ADR 0032 D3 complete-prompt budget calculator: every
	// provider call's estimate and the fit gate judge through it
	// (NewRuntime validates the config fail-closed).
	budget *PromptBudgetCalculator
	// model is the configured model id (AI_PROVIDER_MODEL): the
	// accounting row's model fallback when neither the request pins one
	// nor the provider reports one pre-call.
	model string

	mu       sync.Mutex
	queue    []*queuedRun
	running  int
	inflight map[string]string // conversationID -> runID (single-flight per conversation)
	aborts   map[string]context.CancelFunc
	subs     map[string][]*runSub
	wg       sync.WaitGroup
}

// NewRuntime builds the harness runtime. A nil store is the
// unconfigured harness (ErrHarnessUnavailable at construction); a nil
// provider is allowed — the runtime then refuses runs honestly with
// ErrProviderUnconfigured instead of failing startup (the AI-disabled
// core app keeps working, ADR 0027 acceptance bar).
func NewRuntime(store *HarnessStore, provider ToolLoopProvider, trainingProvider ToolProvider, healthProvider HealthToolProvider, cfg Config, logger *slog.Logger) (*Runtime, error) {
	if store == nil || store.DB == nil {
		return nil, ErrHarnessUnavailable
	}
	if logger == nil {
		logger = slog.Default()
	}
	// A typed-nil registry is not a nil interface; normalise both domain
	// providers (ask.go's H1 pattern) so the honest "tools unavailable"
	// tool results work in every wiring mode.
	if v := reflect.ValueOf(trainingProvider); v.Kind() == reflect.Pointer && v.IsNil() {
		trainingProvider = nil
	}
	if v := reflect.ValueOf(healthProvider); v.Kind() == reflect.Pointer && v.IsNil() {
		healthProvider = nil
	}
	if cfg.HarnessConcurrency <= 0 {
		cfg.HarnessConcurrency = defaultHarnessConcurrency
	}
	if cfg.HarnessQueueTimeout <= 0 {
		cfg.HarnessQueueTimeout = defaultHarnessQueueTimeout
	}
	if cfg.HarnessMaxRounds <= 0 {
		cfg.HarnessMaxRounds = defaultHarnessMaxRounds
	}
	if cfg.Timeout <= 0 {
		cfg.Timeout = defaultProviderTimeout
	}
	// The ADR 0032 D3 budget surface: the zero-value Config is the
	// "unset" shape (the other knobs' posture) — the production defaults
	// stand. An explicitly set budget is validated fail-closed: startup
	// is refused rather than half-configured.
	if cfg.ContextBudget.ContextMaxTokens <= 0 {
		cfg.ContextBudget = DefaultContextBudgetConfig()
	}
	budgetCalc, err := NewPromptBudgetCalculator(cfg.ContextBudget, nil)
	if err != nil {
		return nil, err
	}
	return &Runtime{
		store: store, provider: provider,
		training: trainingProvider, health: healthProvider,
		skills:       DefaultSkills(),
		concurrency:  cfg.HarnessConcurrency,
		queueTimeout: cfg.HarnessQueueTimeout,
		maxRounds:    cfg.HarnessMaxRounds,
		// One run may spend one provider timeout per round; the round cap
		// makes the worst case finite — the honest bound, never an
		// infinite retry. The M4 grounding budget (ADR 0029 D4) adds at
		// most groundingMaxProviderRounds: the verifier, its bounded
		// correction retry, ONE answer repair and the post-repair verdict.
		runTimeout: time.Duration(cfg.HarnessMaxRounds+1+groundingMaxProviderRounds) * cfg.Timeout,
		// The M7 review bound (ADR 0027 D6): the verifier's budget —
		// one round + ONE correction retry, each ≤ one provider timeout.
		// Derived, no new env (recorded).
		reviewTimeout: 2 * cfg.Timeout,
		logger:        logger,
		now:           func() time.Time { return time.Now().UTC() },
		budget:        budgetCalc,
		model:         strings.TrimSpace(cfg.Model),
		inflight:      map[string]string{},
		aborts:        map[string]context.CancelFunc{},
		subs:          map[string][]*runSub{},
	}, nil
}

// Enabled reports whether the harness can start runs: the provider seam
// is wired. (The AI-disabled core app still works — runs refuse
// honestly rather than the runtime failing.)
func (r *Runtime) Enabled() bool { return r != nil && r.provider != nil }

// SetMCPPlane wires the M6 MCP client plane (ADR 0027 D4). NewRuntime
// is positional and the plane is optional process state (an empty
// allowlist is the honest default), so the setter avoids touching
// every caller and test. Call it once at wiring, before runs start:
// the field is read per run, never mutated afterwards.
func (r *Runtime) SetMCPPlane(p *MCPPlane) {
	if r == nil {
		return
	}
	r.mcp = p
}

// ---------- reads (HTTP-layer seams) ----------

// CreateConversation creates one owner-scoped private conversation.
func (r *Runtime) CreateConversation(ctx context.Context, p training.Principal, title string) (AiConversation, error) {
	return r.store.CreateConversation(ctx, p, title, r.now())
}

// GetConversation reads one conversation (hidden ≡ missing).
func (r *Runtime) GetConversation(ctx context.Context, p training.Principal, id string) (AiConversation, error) {
	return r.store.GetConversation(ctx, p, id)
}

// ListConversations lists the principal's own conversations. status
// filters the archive state (ADR 0032 D1): ConversationStatusArchived /
// ConversationStatusAll / the active default.
func (r *Runtime) ListConversations(ctx context.Context, p training.Principal, limit int, status string) ([]AiConversation, error) {
	return r.store.ListConversations(ctx, p, limit, status)
}

// UpdateConversation renames and/or archives one conversation (ADR 0032
// D1): at least one field; archive is reversible and never cancels an
// accepted run. Owner-scoped hidden ≡ missing.
func (r *Runtime) UpdateConversation(ctx context.Context, p training.Principal, id string, title *string, archived *bool) (AiConversation, error) {
	return r.store.UpdateConversation(ctx, p, id, title, archived, r.now())
}

// ConversationSnapshot is the reload/bootstrap read (ADR 0032 D6): ONE
// consistent SQLite read transaction returning the conversation, its
// live transcript, its proposals, the run to resume (the latest active
// one, else the latest — nullable) and the SSE resume cursor. The M7
// review records batch-attach like every other run/proposal surface.
func (r *Runtime) ConversationSnapshot(ctx context.Context, p training.Principal, conversationID string) (AiConversationSnapshot, error) {
	snap, err := r.store.ConversationSnapshot(ctx, p, conversationID)
	if err != nil {
		return AiConversationSnapshot{}, err
	}
	if snap.Run != nil {
		r.attachRunReview(ctx, p, snap.Run)
	}
	r.attachProposalReviews(ctx, p, snap.Proposals)
	return snap, nil
}

// ListMessages returns a conversation's live transcript in seq order.
func (r *Runtime) ListMessages(ctx context.Context, p training.Principal, conversationID string) ([]AiMessage, error) {
	return r.store.ListMessages(ctx, p, conversationID)
}

// GetRun reads one run (hidden ≡ missing). The M7 review record
// rides the DTO (absent ≡ not yet reviewed — the honest empty state).
func (r *Runtime) GetRun(ctx context.Context, p training.Principal, id string) (AiRun, error) {
	run, err := r.store.GetRun(ctx, p, id)
	if err != nil {
		return run, err
	}
	r.attachRunReview(ctx, p, &run)
	return run, nil
}

// ListRuns lists the principal's runs, newest first; an empty
// conversationID lists every run the principal owns.
func (r *Runtime) ListRuns(ctx context.Context, p training.Principal, conversationID string, limit int) ([]AiRun, error) {
	return r.store.ListRuns(ctx, p, conversationID, limit)
}

// ListToolCalls returns a run's tool call records.
func (r *Runtime) ListToolCalls(ctx context.Context, p training.Principal, runID string) ([]AiToolCall, error) {
	return r.store.ListToolCalls(ctx, p, runID)
}

// ListProposals returns a conversation's write proposals, newest first
// (the chat loads them on panel open and after each terminal run —
// proposal state lives in the controller, not the run-event stream:
// a proposal is a first-class artifact of the run/conversation, never
// a run event; API_CONTRACT §3.7). The M7 review records batch-attach
// (ONE owner-scoped query; absent ≡ not yet reviewed).
func (r *Runtime) ListProposals(ctx context.Context, p training.Principal, conversationID string, limit int) ([]AiProposal, error) {
	props, err := r.store.ListProposals(ctx, p, conversationID, limit)
	if err != nil {
		return nil, err
	}
	r.attachProposalReviews(ctx, p, props)
	return props, nil
}

// GetSnapshot reads one context snapshot (its revalidation state).
func (r *Runtime) GetSnapshot(ctx context.Context, p training.Principal, id string) (AiContextSnapshot, error) {
	return r.store.GetSnapshot(ctx, p, id)
}

// ---------- MCP admin (ADR 0027 D4 M6 — the HTTP-layer seams) ----------

// ListMCPServers returns the owner's MCP allowlist for the wire (the
// credential never rides — has_credential is the honest metadata).
func (r *Runtime) ListMCPServers(ctx context.Context, p training.Principal) ([]MCPServerDTO, error) {
	return r.store.ListMCPServerDTOs(ctx, p)
}

// UpsertMCPServer upserts one allowlist entry by name (the PUT
// semantic; the owner's M6 decision — runtime config, owner-only).
func (r *Runtime) UpsertMCPServer(ctx context.Context, p training.Principal, in MCPServerInput, now time.Time) (MCPServerDTO, error) {
	return r.store.UpsertMCPServer(ctx, p, in, now)
}

// DeleteMCPServer removes one allowlist entry (hidden ≡ missing).
func (r *Runtime) DeleteMCPServer(ctx context.Context, p training.Principal, name string, now time.Time) error {
	return r.store.DeleteMCPServer(ctx, p, name, now)
}

// ---------- memory (ADR 0028 M3 — the HTTP-layer seams) ----------

// CreateMemoryItem is the direct user-declared path (the owner declares
// a fact; it lands live, asserted, private unless declared shared).
func (r *Runtime) CreateMemoryItem(ctx context.Context, p training.Principal, in MemoryItemInput) (AiMemoryItem, error) {
	return r.store.CreateMemoryItem(ctx, p, in, r.now())
}

// GetMemory reads one memory item as the principal sees it.
func (r *Runtime) GetMemory(ctx context.Context, p training.Principal, id string) (AiMemoryItem, error) {
	return r.store.GetMemory(ctx, p, id)
}

// ListMemory lists the reviewable memory: the principal's own pending/
// live items plus other members' shared live items (attribution).
func (r *Runtime) ListMemory(ctx context.Context, p training.Principal, limit int) ([]AiMemoryItem, error) {
	return r.store.ListMemory(ctx, p, limit)
}

// ApproveMemory is the §1.9 approval surface: a NEW user_declared LIVE
// revision linked to the inferred source (origin flips via a new
// revision, never mutation).
func (r *Runtime) ApproveMemory(ctx context.Context, p training.Principal, id, key string) (AiMemoryItem, error) {
	return r.store.ApproveMemory(ctx, p, id, key, r.now())
}

// RejectMemory is the terminal rejection (over pending or live).
func (r *Runtime) RejectMemory(ctx context.Context, p training.Principal, id, key string) (AiMemoryItem, error) {
	return r.store.RejectMemory(ctx, p, id, key, r.now())
}

// ReviseMemory is the owner's edit: an immutable new revision; the old
// one is immediately excluded.
func (r *Runtime) ReviseMemory(ctx context.Context, p training.Principal, id string, in MemoryItemInput, key string) (AiMemoryItem, error) {
	return r.store.ReviseMemory(ctx, p, id, in, key, r.now())
}

// DeleteMemory is the deletion table's memory row: non-content markers,
// purged text/FTS, dependency-linked proposals staled. The conversation
// is untouched (delete memory without deleting the conversation).
func (r *Runtime) DeleteMemory(ctx context.Context, p training.Principal, id, key string) (AiMemoryItem, error) {
	return r.store.DeleteMemory(ctx, p, id, key, r.now())
}

// DeleteConversation is the deletion table's conversation row: the
// tombstone + payload purges + sole-origin proposal discard + memory
// provenance detach (the user-confirmed memory survives).
func (r *Runtime) DeleteConversation(ctx context.Context, p training.Principal, id string) error {
	return r.store.DeleteConversation(ctx, p, id, r.now())
}

// ---------- admission ----------

// StartRun starts one run from a user message: the user message, the
// queued run row, the ai_idempotency record and the payload-free audit
// row persist atomically; the run then enters the bounded FIFO queue.
//
// Idempotency (API_CONTRACT §1.5/§3.7): the same Idempotency-Key with
// the same content replays the original run (no second message, no
// second queue entry); a different content is ErrIdempotencyReuse. A
// replayed key never hits the single-flight gate — the client may retry
// while its run is still active. A NEW start on an archived
// conversation is refused (ErrConversationArchived — ADR 0032 D1).
func (r *Runtime) StartRun(ctx context.Context, p training.Principal, in StartRunInput) (AiRun, error) {
	if r.provider == nil {
		return AiRun{}, ErrProviderUnconfigured
	}
	// Server-derived provider stamp (never caller-supplied): the run
	// row and the run.started event carry the provider class from
	// admission (the ask path's providerClass rule). ModelID stays
	// empty until the provider's answer records it (commit).
	in.ProviderClass = r.provider.Name()
	in.Content = strings.TrimSpace(in.Content)
	if in.Content == "" || len([]rune(in.Content)) > maxQuestionRunes {
		return AiRun{}, fmt.Errorf("%w: run content must be 1..%d characters", ErrValidation, maxQuestionRunes)
	}
	// Replay probe first (read-only): a replayed key must never be
	// refused as busy.
	if run, replayed, err := r.store.LookupRunStart(ctx, p, in); err != nil {
		return AiRun{}, err
	} else if replayed {
		return run, nil
	}
	// The archived gate (ADR 0032 D1): a NEW start on an archived
	// conversation is refused BEFORE the busy gate — the archive state
	// is the honest, actionable reason (a replayed key above still
	// replays). The store re-checks archived_at inside the start's own
	// transaction, so archive and start linearize regardless of the
	// interleaving.
	conv, err := r.store.GetConversation(ctx, p, in.ConversationID)
	if err != nil {
		return AiRun{}, err
	}
	if conv.ArchivedAt != nil {
		return AiRun{}, ErrConversationArchived
	}
	// Single-flight per conversation (the coach service's own posture):
	// one run at a time per conversation; reserve against a concurrent
	// start, release on every failure path.
	r.mu.Lock()
	if _, busy := r.inflight[in.ConversationID]; busy {
		r.mu.Unlock()
		return AiRun{}, ErrConversationBusy
	}
	r.inflight[in.ConversationID] = ""
	r.mu.Unlock()

	run, replayed, err := r.store.StartRun(ctx, p, in, r.now())
	if err != nil {
		r.mu.Lock()
		delete(r.inflight, in.ConversationID)
		r.mu.Unlock()
		return AiRun{}, err
	}
	if replayed {
		r.mu.Lock()
		delete(r.inflight, in.ConversationID)
		r.mu.Unlock()
		return run, nil
	}
	r.mu.Lock()
	r.inflight[in.ConversationID] = run.ID
	r.mu.Unlock()
	r.enqueue(run, p)
	return run, nil
}

// CancelRun cancels a queued or running run (idempotent terminal
// state). Cancellation propagates: the run's context cancels the
// provider round and the tool work (M0: closing the connection frees
// the engine slot promptly), and the run is marked cancelled.
func (r *Runtime) CancelRun(ctx context.Context, p training.Principal, runID string) (AiRun, error) {
	run, err := r.store.CancelRun(ctx, p, runID, r.now())
	if err != nil {
		return AiRun{}, err
	}
	r.mu.Lock()
	wasQueued := false
	for i, q := range r.queue {
		// Review entries never ride the run's cancellation: the scan
		// matches runs only (a queued review of the same target keeps
		// its own queue slot and its own bound).
		if q.runID == runID && q.kind != queueKindReview {
			r.queue = append(r.queue[:i], r.queue[i+1:]...)
			delete(r.inflight, q.conversationID)
			wasQueued = true
			break
		}
	}
	abort := r.aborts[runID]
	r.mu.Unlock()
	if wasQueued {
		// A queued run never reached the provider: its cancellation event
		// belongs to this path (a running run's belongs to execute()).
		r.appendEvent(ctx, p, runID, RunEventInput{
			EventType: RunEventCancelled, EventKey: "run.cancelled",
		})
	}
	if abort != nil {
		abort()
	}
	return run, nil
}

// ---------- proposal decisions (ADR 0027 M1c) ----------

// ResolveProposal settles one proposal on the person's decision: the
// accepted changes execute in order through the training registry with
// their idempotency keys injected (the coach's applyToolPlan rule), the
// rejected ones settle terminally.
//
// Idempotency (AGENTS §7): the same Idempotency-Key with the same
// canonicalised decision replays the original outcome once; the same
// key with a different payload is ErrIdempotencyReuse. The replay probe
// runs before any execution — a replayed key never re-executes.
//
// The first error stops the settle and the proposal stays decidable (the
// coach's retry rule): a stale revision is that change's conflict
// outcome carrying the write's own honest text (no silent overwrite);
// any other failure — or a payload that saved nothing — leaves the
// change pending and surfaces the stop's message. All changes decided
// (applied|rejected) resolve the proposal; a conflict or an undecided
// remainder keeps it pending.
func (r *Runtime) ResolveProposal(ctx context.Context, p training.Principal, in ResolveProposalInput) (ResolveProposalResult, error) {
	key := strings.TrimSpace(in.IdempotencyKey)
	if key == "" {
		return ResolveProposalResult{}, ErrIdempotencyKeyReq
	}
	fingerprint := fingerprintProposalResolve(in.ProposalID, in.Accepted, in.Rejected)

	// Replay probe first (the LookupRunStart pattern).
	if prop, replayed, err := r.store.LookupProposalResolve(ctx, p, in.ProposalID, key, fingerprint); err != nil {
		return ResolveProposalResult{}, err
	} else if replayed {
		return ResolveProposalResult{Proposal: prop}, nil
	}

	prop, err := r.store.GetProposal(ctx, p, in.ProposalID)
	if err != nil {
		return ResolveProposalResult{}, err
	}
	if prop.Status == ProposalStatusStale {
		return ResolveProposalResult{}, ErrProposalStale
	}
	if prop.Status == ProposalStatusResolved {
		return ResolveProposalResult{}, ErrProposalResolved
	}
	if err := validateProposalDecision(prop, in); err != nil {
		return ResolveProposalResult{}, err
	}

	outcomes := cloneProposalOutcomes(prop.Outcomes)
	accepted := idSet(in.Accepted)
	rejected := idSet(in.Rejected)
	var stop *ProposalStop

propLoop:
	for _, change := range prop.Changes {
		switch {
		case accepted[change.ID]:
			if o, ok := outcomes[change.ID]; ok &&
				(o.Outcome == ProposalOutcomeApplied || o.Outcome == ProposalOutcomeRejected) {
				continue // a decided change stands (rejection is terminal)
			}
			if change.Tool == "capture_memory" {
				// The memory plane (ADR 0028 M3): capture executes
				// through the store, not a registry — the change
				// lands as ONE pending ai_inferred revision with the
				// run's provenance, idempotent on the change's own key
				// (a retried resolve replays the original item).
				if err := r.captureMemoryChange(ctx, p, prop, change); err != nil {
					stop = &ProposalStop{Tool: change.Tool, Message: err.Error()}
					break propLoop
				}
				outcomes[change.ID] = AiProposalOutcome{Outcome: ProposalOutcomeApplied}
				continue
			}
			if r.training == nil {
				return ResolveProposalResult{}, errTrainingUnavailable
			}
			args, err := InjectIdempotencyKey(change.Args, change.IdempotencyKey)
			if err != nil {
				stop = &ProposalStop{Tool: change.Tool, Message: err.Error()}
				break propLoop
			}
			res, err := r.training.Execute(ctx, p, change.Tool, args)
			if err != nil {
				if errors.Is(err, training.ErrConflict) {
					// The write's own honest text rides the outcome;
					// the proposal stays decidable — no silent
					// overwrite, no generic label.
					outcomes[change.ID] = AiProposalOutcome{
						Outcome: ProposalOutcomeConflict,
						Message: err.Error(),
					}
				}
				stop = &ProposalStop{Tool: change.Tool, Message: err.Error()}
				break propLoop
			}
			if msg, nothing := proposalSavedNothing(res); nothing {
				// saved:false — the payload says nothing was saved:
				// the stop rides the payload's own text and the change
				// stands pending for a retry with settled arguments
				// (the coach's ToolStopError rule).
				stop = &ProposalStop{Tool: change.Tool, Message: msg}
				break propLoop
			}
			outcomes[change.ID] = AiProposalOutcome{Outcome: ProposalOutcomeApplied}
		case rejected[change.ID]:
			if o, ok := outcomes[change.ID]; ok && o.Outcome == ProposalOutcomeApplied {
				continue // it already happened — the record stands
			}
			outcomes[change.ID] = AiProposalOutcome{Outcome: ProposalOutcomeRejected}
		}
	}

	// All changes decided (applied|rejected) → resolved. A conflict or
	// an undecided remainder keeps the proposal decidable — the coach's
	// retry rule; decided_at stamps only the resolved proposal.
	status := ProposalStatusPending
	var decidedAt *time.Time
	allDecided := true
	for _, change := range prop.Changes {
		switch outcomes[change.ID].Outcome {
		case ProposalOutcomeApplied, ProposalOutcomeRejected:
		default:
			allDecided = false
		}
	}
	now := r.now()
	if allDecided {
		status = ProposalStatusResolved
		decidedAt = &now
	}
	out, err := r.store.ResolveProposalCommit(ctx, p, prop.ID, outcomes, status, decidedAt, key, fingerprint, now)
	if err != nil {
		return ResolveProposalResult{}, err
	}
	return ResolveProposalResult{Proposal: out, Stop: stop}, nil
}

// captureMemoryChange executes one accepted capture_memory change
// through the memory plane (ADR 0028 M3): the canonicalised args become
// a MemoryItemInput (the store's validation boundary re-checks bounds,
// kinds and the secret/payload heuristics), and CaptureMemory lands ONE
// pending ai_inferred revision with the proposal's run provenance. The
// change's own idempotency key carries the capture (a retried resolve
// replays the original item, never a second pending row).
func (r *Runtime) captureMemoryChange(ctx context.Context, p training.Principal, prop AiProposal, change ProposedTool) error {
	in, err := memoryItemFromToolArgs(change.Args)
	if err != nil {
		return err
	}
	_, err = r.store.CaptureMemory(ctx, p, prop.RunID, change.IdempotencyKey, in, r.now())
	return err
}

// validateProposalDecision checks the decision against the proposal's
// changes: every named change exists and is decided at most once.
// Changes named by neither list stay pending — the proposal simply
// does not resolve while they wait.
func validateProposalDecision(prop AiProposal, in ResolveProposalInput) error {
	known := make(map[string]bool, len(prop.Changes))
	for _, c := range prop.Changes {
		known[c.ID] = true
	}
	seen := make(map[string]bool, len(in.Accepted)+len(in.Rejected))
	for _, id := range append(append([]string{}, in.Accepted...), in.Rejected...) {
		if !known[id] {
			return fmt.Errorf("%w: unknown change %q in the decision", ErrValidation, id)
		}
		if seen[id] {
			return fmt.Errorf("%w: change %q decided twice", ErrValidation, id)
		}
		seen[id] = true
	}
	return nil
}

// proposalSavedNothing reads one Execute payload: true when the write
// tool answered saved:false — the seam's "nothing was saved" signal
// (the coach's toolSavedNothing rule). The training writes signal
// "nothing was saved" as errors, but the rule holds for any registry
// that uses the payload shape: counting such a call applied would
// settle the card with a lie. The {data, completeness} envelope is
// unwrapped first (the registry's own shape).
func proposalSavedNothing(res any) (string, bool) {
	m, ok := res.(map[string]any)
	if !ok {
		return "", false
	}
	if data, ok := m["data"].(map[string]any); ok {
		m = data
	}
	saved, isBool := m["saved"].(bool)
	if !isBool || saved {
		return "", false
	}
	if msg, ok := m["message"].(string); ok && msg != "" {
		return msg, true
	}
	return "the tool saved nothing", true
}

func cloneProposalOutcomes(in map[string]AiProposalOutcome) map[string]AiProposalOutcome {
	out := make(map[string]AiProposalOutcome, len(in))
	for k, v := range in {
		out[k] = v
	}
	return out
}

func idSet(ids []string) map[string]bool {
	out := make(map[string]bool, len(ids))
	for _, id := range ids {
		out[id] = true
	}
	return out
}

// ---------- queue mechanics (bounded FIFO, ADR 0027 D3) ----------

func (r *Runtime) enqueue(run AiRun, p training.Principal) {
	r.mu.Lock()
	r.queue = append(r.queue, &queuedRun{
		runID: run.ID, p: p, conversationID: run.ConversationID,
		kind: queueKindRun,
	})
	r.mu.Unlock()
	r.pump()
	if r.queueTimeout > 0 {
		time.AfterFunc(r.queueTimeout, func() { r.expireQueued(run.ID, p, queueKindRun) })
	}
}

// pump admits queued runs while the concurrency bound allows, in
// deterministic FIFO order.
func (r *Runtime) pump() {
	for {
		r.mu.Lock()
		if r.running >= r.concurrency || len(r.queue) == 0 {
			r.mu.Unlock()
			return
		}
		q := r.queue[0]
		r.queue = r.queue[1:]
		r.running++
		r.mu.Unlock()
		r.wg.Add(1)
		go r.execute(q)
	}
}

// expireQueued is the bounded wait's clear refusal: a queued item that
// waited beyond the queue timeout fails with class queue_timeout instead
// of piling up (owner decision 2026-12-30: no unbounded queue). For a
// review the refusal is a failed RECORD (the honest absence — never a
// silent pass; the worker never ran, so no model stamp rides it); for a
// run it is the terminal failure row + event.
func (r *Runtime) expireQueued(runID string, p training.Principal, kind string) {
	r.mu.Lock()
	idx := -1
	for i, q := range r.queue {
		if q.runID == runID && q.kind == kind {
			idx = i
			break
		}
	}
	if idx < 0 {
		r.mu.Unlock()
		return // admitted or cancelled meanwhile: the timer is a no-op
	}
	q := r.queue[idx]
	r.queue = append(r.queue[:idx], r.queue[idx+1:]...)
	if kind != queueKindReview {
		delete(r.inflight, q.conversationID)
	}
	r.mu.Unlock()

	ctx := context.Background()
	if kind == queueKindReview {
		r.settleReview(ctx, p, q.reviewTarget, runID, ReviewInput{
			State:        ReviewStateFailed,
			FailureClass: reviewFailureQueueTimeout,
		})
		r.logger.Warn("harness review refused: queue timeout", "target", runID)
		return
	}
	if _, err := r.store.FailRun(ctx, p, runID, "queue_timeout",
		"the run waited for a provider slot beyond the bounded queue timeout", r.now()); err != nil {
		r.logger.Warn("harness queue-timeout refusal failed", "run", runID, "error", err)
		return
	}
	r.appendEvent(ctx, p, runID, RunEventInput{
		EventType: RunEventFailed, EventKey: "run.failed",
		Payload: eventPayload(map[string]any{"failure_class": "queue_timeout"}),
	})
	r.logger.Warn("harness run refused: queue timeout", "run", runID)
}

// Wait blocks until every run goroutine finished (the test seam and the
// graceful-shutdown path — the coach service's own pattern).
func (r *Runtime) Wait() { r.wg.Wait() }

// RecoverOrphans marks runs left queued/running at startup interrupted
// (the process that owned them is gone — say so plainly rather than
// leaving a spinner that never resolves). Wire it at startup, after
// Migrate and before the first request (main.go hook).
func (r *Runtime) RecoverOrphans(ctx context.Context) (int, error) {
	return r.store.RecoverOrphans(ctx, r.now())
}

// ---------- execution ----------

func (r *Runtime) execute(jr *queuedRun) {
	defer r.wg.Done()
	defer func() {
		r.mu.Lock()
		r.running--
		if jr.kind != queueKindReview {
			// Reviews never occupy the conversation's single-flight slot
			// and never register an abort (nothing cancels them — the
			// bound is their timeout); the run's bookkeeping is untouched.
			delete(r.inflight, jr.conversationID)
			delete(r.aborts, jr.runID)
		}
		r.mu.Unlock()
		r.pump()
	}()

	if jr.kind == queueKindReview {
		// The review worker's bound (recorded: derived, no new env —
		// 2 * cfg.Timeout mirrors the verifier's one-round-plus-one-
		// correction budget, each round ≤ one provider timeout).
		ctx, cancel := context.WithTimeout(context.Background(), r.reviewTimeout)
		defer cancel()
		r.reviewLoop(ctx, jr.p, jr)
		return
	}

	ctx, cancel := context.WithTimeout(context.Background(), r.runTimeout)
	defer cancel()
	r.mu.Lock()
	r.aborts[jr.runID] = cancel
	r.mu.Unlock()

	p := jr.p
	run, err := r.store.MarkRunRunning(ctx, p, jr.runID, r.now())
	if err != nil {
		r.logger.Warn("harness run admission failed", "run", jr.runID, "error", err)
		return
	}
	if run.Status != RunStatusRunning {
		// Cancelled (or terminal) before the slot took effect: the row
		// already carries the outcome; append the cancelled event and let
		// the deferred cleanup settle.
		if run.Status == RunStatusCancelled {
			r.appendEvent(context.WithoutCancel(ctx), p, jr.runID,
				RunEventInput{EventType: RunEventCancelled, EventKey: "run.cancelled"})
		}
		return
	}
	r.appendEvent(ctx, p, jr.runID, RunEventInput{
		EventType: RunEventStarted, EventKey: "run.started",
		Payload: eventPayload(map[string]any{"provider_class": run.ProviderClass}),
	})
	r.logger.Info("harness run started", "run", jr.runID,
		"provider", r.provider.Name())
	r.runLoop(ctx, p, run)
}

// runLoop is one run's multi-round tool loop: user message → context
// snapshot → provider rounds with catalog-validated tool calls → final
// assistant message. Every persistence step commits in its own
// transaction (SetMaxOpenConns(1): no connection or transaction is held
// across a provider call or a tool call).
//
// The context window is ADR 0032 D4's lazy compaction, not a fixed
// count: the conversation's FULL live history is assembled into
// transcript units (run/turn boundaries, tool integrity), the active
// checkpoint's summary replaces exactly the covered units, and the
// budget's waterlines decide when a compaction call fires and what
// rides verbatim. Everything else — the snapshot's fail-closed
// revalidation, the accounting ledger, the grounding stage — rides
// unchanged.
func (r *Runtime) runLoop(ctx context.Context, p training.Principal, run AiRun) {
	userMsg, err := r.store.GetMessage(ctx, p, run.UserMessageID)
	if err != nil {
		r.failRun(ctx, p, run.ID, "storage", err.Error())
		return
	}

	// The tool set FIRST: the budget's tool component and the
	// compaction verdict judge against the REAL catalog (the MCP
	// allowlist merged in), and the compaction call's own fit gate
	// needs the same numbers (D4/D5).
	catalog := harnessCatalogByName()
	descriptors := harnessDescriptors()

	// M6 (ADR 0027 D4): the owner's allowlist joins THIS run's tool
	// set. The core catalog is pinned by the drift + count tests (27
	// since publish_plan joined — ADR 0021 D3's addendum);
	// MCP tools ride per-run, namespaced mcp__<server>__<tool>, with
	// the server's own description/schema as UNTRUSTED hints (D4/D5 —
	// the descriptor's description is the model's hint channel, the
	// same one the core catalog uses; annotations never ride the wire).
	// A failed server degrades honestly: it contributes no tools this
	// run and the run continues (the failure is logged payload-free).
	// The tool set is REBUILT AT EVERY RUN START from the allowlist —
	// MCP streams have no replayable history (no stream resumption),
	// so nothing is replayed here; the plane re-dials/re-lists behind
	// this call (the app SSE's Last-Event-ID assumptions never touch
	// this path). MaxOpenConns(1): the allowlist read completes (rows
	// closed) before the first dial — no connection is held across a
	// tool call.
	if r.mcp != nil {
		configs, cerr := r.store.ListMCPServers(ctx, p)
		if cerr != nil {
			r.logger.Warn("mcp allowlist read failed", "run", run.ID, "error", cerr)
		} else {
			tools, failures := r.mcp.ToolsForRun(ctx, configs)
			for _, f := range failures {
				r.logger.Warn("mcp server degraded for run", "run", run.ID,
					"server", f.Server, "error", f.Err)
			}
			for _, tool := range tools {
				catalog[tool.NamespacedName] = HarnessTool{
					Name:        tool.NamespacedName,
					Domain:      HarnessDomainMCP,
					Description: tool.Description,
					ArgsSchema:  tool.InputSchema,
				}
				descriptors = append(descriptors, tool.Descriptor())
			}
		}
	}

	// The conversation's FULL live history + the runs and tool calls
	// behind it (ADR 0032 D4): the fixed count window is gone — the
	// budget's waterlines bound what RIDES a prompt and compaction
	// bounds what STAYS.
	history, historyRuns, historyCalls, err := r.store.HistoryWindow(ctx, p, run.ConversationID, userMsg.Seq)
	if err != nil {
		r.failRun(ctx, p, run.ID, "storage", err.Error())
		return
	}
	units := assembleTranscriptUnits(history, historyRuns, historyCalls)

	// The active compaction checkpoint (D5), read + validated: its
	// sources resolve AND its digest still matches the range. A stale
	// head rides NO summary — everything stays verbatim — but the CAS
	// still compares against it (the losing attempt fails safely).
	head, headValid, err := r.activeCompactionHead(ctx, p, run.ConversationID)
	if err != nil {
		r.failRun(ctx, p, run.ID, "storage", err.Error())
		return
	}

	// Reference-only context snapshot (ADR 0028): the transcript lines
	// this run's model calls consume, by reference + content hash —
	// never payload copies. Revalidated before every model call, every
	// tool call and the final commit; deleted/superseded refs fail
	// closed (retracted marker, uncommitted output discarded, no silent
	// revision switch). The RIDING set is the uncovered units (the
	// summary replaces exactly the covered ones) + the user message;
	// the memory block's refs join it (ordered refs + hashes, never
	// text — §4): revalidation covers them like every other ref, so a
	// mid-run deletion/supersession/expiry fails the run closed instead
	// of silently switching.
	uncovered := uncoveredUnits(units, head, headValid)
	prompt := runPrompt{
		Messages: make([]ToolLoopMessage, 0, len(history)+1),
	}
	if headValid {
		prompt.Summary = renderCompactionSummary(head.Entries)
	}
	for _, u := range uncovered {
		prompt.Messages = append(prompt.Messages, u.Messages...)
	}
	prompt.Messages = append(prompt.Messages, ToolLoopMessage{Role: ToolLoopRoleUser, Content: userMsg.Content})
	userRef := ContextRef{Kind: "message", ID: userMsg.ID, Hash: contentHash(userMsg.Content)}
	msgRefs := make([]ContextRef, 0, len(history)+1)
	for _, u := range uncovered {
		msgRefs = append(msgRefs, u.Refs...)
	}
	msgRefs = append(msgRefs, userRef)
	var memRefs []ContextRef

	// The injected memory block (ADR 0028 §1.7): the bounded
	// deterministic always-on context, subject to the egress rule —
	// only local classes (homelab-llm/deterministic) get it; an
	// external or unknown class gets NOTHING (fail closed until U-20's
	// consent plumbing). The block rides as a system-role message
	// BEFORE the transcript (the System field is prefix-cached stable —
	// it must never vary per request), and its refs join the snapshot
	// (ordered refs + hashes, never text — §4). The items also join
	// the compaction plane's allowed-ref set: a summary entry may
	// cite the memory a run was shown.
	if memoryEgressAllowed(run.ProviderClass) {
		items, merr := r.store.MemoryBlockItems(ctx, p, r.now())
		if merr != nil {
			r.failRun(ctx, p, run.ID, "storage", merr.Error())
			return
		}
		if len(items) > 0 {
			prompt.PersonalContext = buildMemoryBlock(items, p)
			for _, it := range items {
				memRefs = append(memRefs, ContextRef{Kind: "memory", ID: it.ID, Hash: contentHash(it.Statement)})
			}
		}
	}
	refs := append(msgRefs, memRefs...)

	// The safety pre-screen (ADR 0029 D3, M4): deterministic
	// server-owned rules evaluated BEFORE the first provider round,
	// over the message + the principal's own live memory. Hard stops
	// persist on the run record and ride as a TRUSTED system block
	// (fixed notices — no personal data, every provider class gets
	// them, like the skills block); warnings reference memory (their
	// personal detail rides the run record + owner-scoped events,
	// never the provider input). The run CONTINUES (owner reading B):
	// the write seam gates proposals, the referral-guided answer
	// completes. The block joins no snapshot refs (fixed server text,
	// nothing per-principal to revalidate).
	psBlock, psErr := r.applyPrescreen(ctx, p, run, userMsg.Content)
	if psErr != nil {
		r.failRun(ctx, p, run.ID, "storage", psErr.Error())
		return
	}
	prompt.Safety = psBlock

	// The skills block (ADR 0027 D5, ADR 0029 D2): the installed
	// advisory instructions ride as UNTRUSTED system-role input,
	// FIRST — before the safety block, the memory block and the
	// transcript. Skills ship with the binary and carry no personal
	// data, so the memory egress rule does not gate them: every
	// provider class gets them, labelled. They join no snapshot refs
	// (nothing per-principal to revalidate — a skill cannot be deleted
	// or superseded mid-run) and contribute no tools (the catalog is
	// code, never skill text).
	if block := buildSkillsBlock(r.skills.List()); block != "" {
		prompt.Skills = block
	}

	// The ADR 0032 D4 lazy trigger: the budget's verdict on the
	// assembled prompt — the EXACT input callProvider will judge —
	// gates a compaction call together with an eligible compactable
	// prefix. The plan INSIDE compactContext decides WHAT compacts
	// (the target waterline first, the fit gate second — the honest
	// descent). A compaction failure fails the run with its own class;
	// the prior checkpoint (if any) stays the head (the CAS preserved
	// it). A no-op outcome (nothing eligible reached the waterline)
	// leaves the prompt untouched.
	activeCk := CompactionCheckpoint{}
	if headValid {
		activeCk = head
	}
	verdict := r.budget.Budget(r.providerContextMax(), PromptBudgetInput{
		System:          harnessSystemPrompt,
		Safety:          prompt.Safety,
		Skills:          prompt.Skills,
		PersonalContext: prompt.PersonalContext,
		Summary:         prompt.Summary,
		Tools:           descriptors,
		Messages:        prompt.Messages,
	})
	if compactablePrefix(uncovered) > 0 && verdict.ShouldCompact {
		outcome, cerr := r.compactContext(ctx, p, run, compactionInput{
			conversationID: run.ConversationID,
			units:          units,
			uncovered:      uncovered,
			head:           head,
			headValid:      headValid,
			prompt:         prompt,
			userMsg:        ToolLoopMessage{Role: ToolLoopRoleUser, Content: userMsg.Content},
			descriptors:    descriptors,
			memoryRefs:     memorySourceRefsOf(memRefs),
		})
		if cerr != nil {
			r.failRun(ctx, p, run.ID, compactionFailureClass(cerr), cerr.Error())
			return
		}
		if outcome.checkpoint.ID != "" {
			prompt.Summary = renderCompactionSummary(outcome.checkpoint.Entries)
			uncovered = outcome.retained
			activeCk = outcome.checkpoint
			// The wire's transcript follows the RIDING set: the
			// retained units' messages + the current user message —
			// the compacted units are gone (the summary block above
			// stands in for them).
			prompt.Messages = make([]ToolLoopMessage, 0, len(uncovered)+1)
			for _, u := range uncovered {
				prompt.Messages = append(prompt.Messages, u.Messages...)
			}
			prompt.Messages = append(prompt.Messages, ToolLoopMessage{Role: ToolLoopRoleUser, Content: userMsg.Content})
			// The snapshot's refs follow the RIDING set: the
			// compacted units' messages are covered by the
			// checkpoint (its own revalidation owns them); the
			// retained ones + the user message + the memory refs
			// are the run's context.
			msgRefs = msgRefs[:0]
			for _, u := range uncovered {
				msgRefs = append(msgRefs, u.Refs...)
			}
			msgRefs = append(msgRefs, userRef)
			refs = append(msgRefs, memRefs...)
		}
	}

	snap, err := r.store.CreateContextSnapshot(ctx, p, run.ID, refs, r.now())
	if err != nil {
		r.failRun(ctx, p, run.ID, "storage", err.Error())
		return
	}

	var citations []Citation
	// The M1c write-proposal seam: the first write-tool call of this run
	// persists the run's proposal; later calls append to it; a retraction
	// marks it stale. Local to the run — runs never share proposal state.
	seam := &runProposals{}
	// The M4 run-local evidence set (ADR 0029 D4): the claims THIS run's
	// evidence tools return. Captured like the proposal seam — local to
	// the run, never shared. The grounding stage checks the final
	// answer's citations against it (attribution) and the store
	// (provenance drift).
	evidence := newRunEvidence()

	for round := 0; round < r.maxRounds; round++ {
		// Revalidate before every model call (fail closed): the
		// snapshot's refs AND the checkpoint's sources + active marker.
		if reason, refID, ok := r.revalidateContext(ctx, p, run, snap, activeCk); !ok {
			r.retract(ctx, p, run, snap, reason, refID)
			return
		}
		result, err := r.providerRound(ctx, p, run, prompt, descriptors, round)
		if err != nil {
			r.settleProviderError(ctx, p, run, err)
			return
		}
		prompt.Messages = append(prompt.Messages, result.Messages...)

		calls := assistantToolCalls(result)
		if result.FinishReason != "tool_calls" || len(calls) == 0 {
			final := finalAnswer(result)
			if strings.TrimSpace(final) == "" {
				r.failRun(ctx, p, run.ID, "provider_bad_response",
					"the provider finished without content")
				return
			}
			// The M4 grounding stage (ADR 0029 D4): truncate to the
			// content bound FIRST (the record must describe the PERSISTED
			// text), then cite-check, verify and — within the bounded
			// budget — repair. An uncited answer carries no grounding
			// record. Grounding runs BEFORE the final revalidation: a ref
			// that dies mid-grounding still fails the run closed.
			if len([]rune(final)) > messageContentLimit {
				final = string([]rune(final)[:messageContentLimit])
			}
			final, grounding := r.groundAnswer(ctx, p, run, prompt, final, evidence, round+1)
			// Revalidate before the final commit (fail closed).
			if reason, refID, ok := r.revalidateContext(ctx, p, run, snap, activeCk); !ok {
				r.retract(ctx, p, run, snap, reason, refID)
				return
			}
			r.commit(ctx, p, run, final, citations, grounding, result, seam)
			return
		}

		for _, call := range calls {
			if ctx.Err() != nil {
				r.settleProviderError(ctx, p, run, ctx.Err())
				return
			}
			// Revalidate before every tool call (fail closed).
			if reason, refID, ok := r.revalidateContext(ctx, p, run, snap, activeCk); !ok {
				r.retract(ctx, p, run, snap, reason, refID)
				return
			}
			toolMsg, callCitations := r.executeOneToolCall(ctx, p, run, call, catalog, seam, evidence)
			prompt.Messages = append(prompt.Messages, toolMsg)
			citations = append(citations, callCitations...)
		}
	}
	r.failRun(ctx, p, run.ID, "round_cap",
		fmt.Sprintf("the tool loop exceeded %d rounds without settling", r.maxRounds))
}

// memorySourceRefsOf adapts the snapshot's memory refs into the
// compaction plane's provenance-ref vocabulary (the same items, the
// same hashes — the allowed-ref set's memory half).
func memorySourceRefsOf(refs []ContextRef) []CompactionSourceRef {
	out := make([]CompactionSourceRef, 0, len(refs))
	for _, ref := range refs {
		out = append(out, CompactionSourceRef{
			Kind: CompactionSourceMemory, ID: ref.ID, Hash: ref.Hash,
		})
	}
	return out
}

// activeCompactionHead reads the conversation's active checkpoint and
// validates it for use (ADR 0032 D5): ErrCheckpointNotFound = none;
// otherwise its sources must resolve AND its digest must still match
// the range (validateCheckpoint — the CAS retry's fresh-head check is
// the SAME shape). A stale head returns (the head, false, nil): the
// summary rides nowhere and everything stays verbatim, but the head
// stays the CAS's compare side — a compaction still supersedes it.
func (r *Runtime) activeCompactionHead(ctx context.Context, p training.Principal, conversationID string) (CompactionCheckpoint, bool, error) {
	ck, err := r.store.GetActiveCheckpoint(ctx, p, conversationID)
	if err != nil {
		if errors.Is(err, ErrCheckpointNotFound) {
			return CompactionCheckpoint{}, false, nil
		}
		return CompactionCheckpoint{}, false, err
	}
	fresh, ok, verr := r.validateCheckpoint(ctx, p, conversationID, ck)
	if verr != nil {
		return CompactionCheckpoint{}, false, verr
	}
	if !ok {
		r.logger.Info("harness compaction head stale",
			"conversation", conversationID, "checkpoint", ck.ID)
		return ck, false, nil
	}
	return fresh, true, nil
}

// revalidateContext is the run's full fail-closed check (ADR 0028 +
// 0032 D5): the snapshot's refs first, then the active compaction
// checkpoint — still the conversation's active head, its sources still
// resolving and its digest still matching the range. Any failure
// retracts via the EXISTING path (never a silent switch): a deleted
// checkpoint reads "deleted", a superseded head or a drifted source
// reads "superseded". An empty checkpoint (no summary rides) skips the
// checkpoint half honestly.
func (r *Runtime) revalidateContext(ctx context.Context, p training.Principal, run AiRun, snap AiContextSnapshot, ck CompactionCheckpoint) (reason, refID string, ok bool) {
	if reason, refID, ok := r.revalidate(ctx, p, snap); !ok {
		return reason, refID, false
	}
	if ck.ID == "" {
		return "", "", true
	}
	cur, err := r.store.GetActiveCheckpoint(ctx, p, run.ConversationID)
	if err != nil {
		if errors.Is(err, ErrCheckpointNotFound) {
			return "deleted", ck.ID, false
		}
		r.logger.Warn("harness checkpoint revalidation read failed", "run", run.ID, "error", err)
		return "unavailable", "", false
	}
	if cur.ID != ck.ID {
		return "superseded", ck.ID, false
	}
	problems, err := r.store.ValidateCheckpointSources(ctx, p, ck.ID)
	if err != nil {
		r.logger.Warn("harness checkpoint source revalidation failed", "run", run.ID, "error", err)
		return "unavailable", "", false
	}
	if len(problems) > 0 {
		return "superseded", problems[0].Ref.ID, false
	}
	digest, err := r.store.CompactionSourceDigest(ctx, p, run.ConversationID, ck.SourceStartSeq, ck.SourceEndSeq)
	if err != nil {
		r.logger.Warn("harness checkpoint digest revalidation failed", "run", run.ID, "error", err)
		return "unavailable", "", false
	}
	if digest != ck.SourceDigest {
		return "superseded", ck.ID, false
	}
	return "", "", true
}

// runPrompt is one run's prompt assembly (ADR 0032 D3/D4): the injected
// system blocks — kept SEPARATE from the transcript so the budget's
// components and the compaction plane can address each part — and the
// transcript the provider sees (history, the user message, and the
// loop's assistant/tool turns). The wire still carries the blocks as
// system-role turns first (wireMessages): the request shape is unchanged;
// the separation is for the verdict and the ledger.
type runPrompt struct {
	// Skills is the installed-skills advisory block (ADR 0027 D5).
	Skills string
	// Safety is the pre-screen's trusted block (ADR 0029 D3).
	Safety string
	// PersonalContext is the injected memory block (ADR 0028 §1.7).
	PersonalContext string
	// Summary is the active compaction checkpoint's rendered summary
	// (ADR 0032 D4/D5): a delimited UNTRUSTED DERIVED DATA block that
	// rides AFTER the injected blocks and BEFORE the transcript, and
	// the budget counts it as the Summary component. "" until a valid
	// checkpoint exists — the transcript alone is the honest state.
	Summary string
	// Messages is the transcript: the committed turns, the user message
	// and the loop's assistant/tool turns.
	Messages []ToolLoopMessage
}

// wireMessages is the request's Messages: the injected blocks as
// system-role turns FIRST (skills, safety, memory, then the compaction
// summary — the wire order the loop has always sent), then the
// transcript.
func (rp runPrompt) wireMessages() []ToolLoopMessage {
	msgs := make([]ToolLoopMessage, 0, len(rp.Messages)+4)
	appendBlock := func(content string) {
		if content != "" {
			msgs = append(msgs, ToolLoopMessage{Role: ToolLoopRoleSystem, Content: content})
		}
	}
	appendBlock(rp.Skills)
	appendBlock(rp.Safety)
	appendBlock(rp.PersonalContext)
	appendBlock(rp.Summary)
	return append(msgs, rp.Messages...)
}

// providerRound is one model round: the request carries the catalog and
// the streaming channel; the consumer goroutine persists every delta as
// a durable run event BEFORE the loop moves on (the app SSE replay must
// never lose a streamed frame). The round's budget verdict and
// accounting row ride Runtime.callProvider (ADR 0032 D3): the fit gate
// refuses an over-capacity prompt BEFORE the provider call.
func (r *Runtime) providerRound(ctx context.Context, p training.Principal, run AiRun, prompt runPrompt, descriptors []ToolDescriptor, round int) (ToolLoopResult, error) {
	events := make(chan ToolLoopEvent, eventChanBuffer)
	req := ToolLoopRequest{
		System:     harnessSystemPrompt,
		Messages:   prompt.wireMessages(),
		Tools:      descriptors,
		ToolChoice: ToolChoiceAuto,
		Events:     events,
	}
	consumerDone := make(chan struct{})
	go func() {
		defer close(consumerDone)
		for ev := range events {
			if ev.Kind != "delta" || strings.TrimSpace(ev.Text) == "" {
				continue
			}
			r.appendEvent(ctx, p, run.ID, RunEventInput{
				EventType: RunEventMessageDelta,
				Payload:   eventPayload(map[string]any{"text": ev.Text}),
			})
		}
	}()
	var once sync.Once
	closeEvents := func() { once.Do(func() { close(events) }) }

	result, err := r.callProvider(ctx, p, run, providerCallMeta{
		CallKind:   ProviderCallKindAssistant,
		Round:      round,
		Attempt:    1,
		Prompt:     prompt,
		RequireFit: true,
	}, req)
	closeEvents()
	<-consumerDone
	return result, err
}

// executeOneToolCall validates one model-requested call against the
// catalog (name + args schema — the shim validates neither, M0),
// executes it through the domain registry with the derived principal —
// or, for the six proposal-gated writes (M1c; ADR 0021 D3's addendum
// adds publish_plan), captures it into the
// run's proposal instead — persists the records and returns the tool
// message to feed back plus any citation. Validation/execution errors
// ride back as tool results (the model may correct within the round
// cap); unknown tools and bad args never reach a registry.
func (r *Runtime) executeOneToolCall(ctx context.Context, p training.Principal, run AiRun, call ToolLoopToolCall, catalog map[string]HarnessTool, seam *runProposals, ev *runEvidence) (ToolLoopMessage, []Citation) {
	tool, known := catalog[call.Function.Name]
	domain := ""
	if known {
		domain = tool.Domain
	}
	argsJSON := json.RawMessage(call.Function.Arguments)
	if strings.TrimSpace(call.Function.Arguments) == "" {
		argsJSON = json.RawMessage(`{}`)
	}

	row, err := r.store.StartToolCall(ctx, p, run.ID, call.Function.Name, domain, argsJSON, r.now())
	if err != nil {
		r.logger.Warn("harness tool call record failed", "run", run.ID, "tool", call.Function.Name, "error", err)
		return ToolLoopMessage{
			Role: ToolLoopRoleTool, ToolCallID: call.ID, Name: call.Function.Name,
			Content: `{"error":"the tool call could not be recorded"}`,
		}, nil
	}
	r.appendEvent(ctx, p, run.ID, RunEventInput{
		EventType: RunEventToolCallStarted,
		EventKey:  fmt.Sprintf("tool_started:%d", row.Seq),
		Payload: eventPayload(map[string]any{
			"call_seq": row.Seq, "tool": call.Function.Name, "domain": domain,
		}),
	})

	var execErr error
	var payload any
	switch {
	case !known:
		execErr = fmt.Errorf("%w: unknown tool %q", ErrValidation, call.Function.Name)
	default:
		if verr := validateHarnessArgs(tool, argsJSON); verr != nil {
			execErr = verr
		} else if isHarnessWrite(tool.Name) {
			// The M4 write gate (ADR 0029 D3): the pre-screen state is
			// read FRESH per call — a hard stop blocks unconditionally;
			// unacknowledged warnings block until the person
			// acknowledges (an ack made while the run is active
			// unblocks subsequent calls). A blocked call persists NO
			// proposal: the honest result says why, the run continues.
			if blocked, kind, ruleIDs := r.writeGate(ctx, p, run.ID); blocked {
				resultDoc, _ := json.Marshal(map[string]any{
					"proposed": false, "blocked": kind, "rule_ids": ruleIDs,
					"message": gateMessage(kind),
				})
				if ferr := r.store.FinishToolCall(ctx, p, run.ID, row.Seq, "blocked", resultDoc, r.now()); ferr != nil {
					r.logger.Warn("harness tool call finish failed", "run", run.ID, "tool", tool.Name, "error", ferr)
				}
				r.appendEvent(ctx, p, run.ID, RunEventInput{
					EventType: RunEventToolCallResult,
					EventKey:  fmt.Sprintf("tool_result:%d", row.Seq),
					Payload: eventPayload(map[string]any{
						"call_seq": row.Seq, "tool": tool.Name, "status": "blocked",
					}),
				})
				return ToolLoopMessage{
					Role: ToolLoopRoleTool, ToolCallID: call.ID, Name: tool.Name,
					Content: string(resultDoc),
				}, nil
			}
			// The M1c capture path: a write call is a proposal, never
			// an in-run execution (the model proposes, the person
			// decides). The run continues and completes normally.
			return r.captureProposedWrite(ctx, p, run, call, tool, argsJSON, row, seam)
		} else {
			payload, execErr = r.executeToolCall(ctx, p, tool, argsJSON)
		}
	}

	if execErr != nil {
		status := "failed"
		if ctx.Err() != nil {
			status = "cancelled"
		}
		resultDoc, _ := json.Marshal(map[string]any{"error": execErr.Error()})
		if ferr := r.store.FinishToolCall(ctx, p, run.ID, row.Seq, status, resultDoc, r.now()); ferr != nil {
			r.logger.Warn("harness tool call finish failed", "run", run.ID, "tool", call.Function.Name, "error", ferr)
		}
		r.appendEvent(ctx, p, run.ID, RunEventInput{
			EventType: RunEventToolCallResult,
			EventKey:  fmt.Sprintf("tool_result:%d", row.Seq),
			Payload: eventPayload(map[string]any{
				"call_seq": row.Seq, "tool": call.Function.Name, "status": status,
			}),
		})
		return ToolLoopMessage{
			Role: ToolLoopRoleTool, ToolCallID: call.ID, Name: call.Function.Name,
			Content: string(resultDoc),
		}, nil
	}

	tr := splitToolResult(call.Function.Name, payload)
	if tool.Domain == HarnessDomainEvidence {
		// The M4 run-local evidence set (ADR 0029 D4): a SUCCESSFUL
		// evidence call adds its claims to this run's set — the only
		// claims the grounding stage will accept as cited. Failed and
		// blocked calls never reach here (they returned above), so they
		// capture nothing.
		ev.capture(tr.Data)
	}
	resultDoc, err := json.Marshal(tr)
	if err != nil {
		resultDoc = json.RawMessage(`{}`)
	}
	if ferr := r.store.FinishToolCall(ctx, p, run.ID, row.Seq, "ok", resultDoc, r.now()); ferr != nil {
		r.logger.Warn("harness tool call finish failed", "run", run.ID, "tool", call.Function.Name, "error", ferr)
	}
	labels := citationLabels(tr.Meta)
	r.appendEvent(ctx, p, run.ID, RunEventInput{
		EventType: RunEventToolCallResult,
		EventKey:  fmt.Sprintf("tool_result:%d", row.Seq),
		Payload: eventPayload(map[string]any{
			"call_seq": row.Seq, "tool": call.Function.Name, "status": "ok", "labels": labels,
		}),
	})
	return ToolLoopMessage{
		Role: ToolLoopRoleTool, ToolCallID: call.ID, Name: call.Function.Name,
		Content: string(resultDoc),
	}, []Citation{{Tool: call.Function.Name, Labels: labels}}
}

// runProposals is one run's write-proposal state (ADR 0027 M1c): the
// first write-tool call persists the run's proposal; later calls append
// changes to it; a retraction marks it stale. The store owns durability
// from the first write on — the proposal survives the run.
type runProposals struct {
	current *AiProposal
}

// captureProposedWrite is the M1c write path: a catalog write-tool call
// inside a run is NOT executed. The runtime appends it to the run's
// proposal — canonicalised args, the toolFingerprint idempotency key
// and the card line (describeProposedTool's harness vocabulary) — and
// returns an honest tool result to the model: "proposed — waiting for
// the person's decision" (the ask path's proposalAnswer rule). The run
// continues and completes normally; multiple write calls become ONE
// proposal with N changes (the coach pattern). No citation rides a
// proposal: nothing was read, and the label would be a lie.
func (r *Runtime) captureProposedWrite(ctx context.Context, p training.Principal, run AiRun, call ToolLoopToolCall, tool HarnessTool, args json.RawMessage, row AiToolCall, seam *runProposals) (ToolLoopMessage, []Citation) {
	canonical := canonicalizeArgs(args)
	change := ProposedTool{
		ID:             newID(),
		Tool:           tool.Name,
		Args:           canonical,
		IdempotencyKey: toolFingerprint(tool.Name, canonical),
		Description:    describeProposedTool(tool.Name),
	}
	fail := func(what string, err error) (ToolLoopMessage, []Citation) {
		r.logger.Warn("harness proposal capture failed", "run", run.ID,
			"tool", tool.Name, "step", what, "error", err)
		resultDoc, _ := json.Marshal(map[string]any{
			"error": "the proposal could not be saved on this instance",
		})
		if ferr := r.store.FinishToolCall(ctx, p, run.ID, row.Seq, "failed", resultDoc, r.now()); ferr != nil {
			r.logger.Warn("harness tool call finish failed", "run", run.ID, "tool", tool.Name, "error", ferr)
		}
		r.appendEvent(ctx, p, run.ID, RunEventInput{
			EventType: RunEventToolCallResult,
			EventKey:  fmt.Sprintf("tool_result:%d", row.Seq),
			Payload: eventPayload(map[string]any{
				"call_seq": row.Seq, "tool": tool.Name, "status": "failed",
			}),
		})
		return ToolLoopMessage{
			Role: ToolLoopRoleTool, ToolCallID: call.ID, Name: tool.Name,
			Content: string(resultDoc),
		}, nil
	}

	if seam.current == nil {
		prop, err := r.store.CreateProposal(ctx, p, run, change, r.now())
		if err != nil {
			return fail("create", err)
		}
		seam.current = &prop
	} else if err := r.store.AppendProposalChange(ctx, p, seam.current.ID, change, r.now()); err != nil {
		return fail("append", err)
	}

	resultDoc, _ := json.Marshal(map[string]any{
		"proposed":    true,
		"proposal_id": seam.current.ID,
		"change_id":   change.ID,
		"status":      ProposalStatusPending,
		"message":     "proposed — waiting for the person's decision",
	})
	if ferr := r.store.FinishToolCall(ctx, p, run.ID, row.Seq, "ok", resultDoc, r.now()); ferr != nil {
		r.logger.Warn("harness tool call finish failed", "run", run.ID, "tool", tool.Name, "error", ferr)
	}
	r.appendEvent(ctx, p, run.ID, RunEventInput{
		EventType: RunEventToolCallResult,
		EventKey:  fmt.Sprintf("tool_result:%d", row.Seq),
		Payload: eventPayload(map[string]any{
			"call_seq": row.Seq, "tool": tool.Name, "status": "ok",
		}),
	})
	return ToolLoopMessage{
		Role: ToolLoopRoleTool, ToolCallID: call.ID, Name: tool.Name,
		Content: string(resultDoc),
	}, nil
}

// executeToolCall dispatches one catalog tool to its domain registry.
// The principal derives from the session in every domain; a model- or
// user-supplied identity never reaches a tool (ask.go's rule).
func (r *Runtime) executeToolCall(ctx context.Context, p training.Principal, tool HarnessTool, args json.RawMessage) (any, error) {
	switch tool.Domain {
	case HarnessDomainHealth:
		if r.health == nil {
			return nil, errHealthUnavailable
		}
		return r.health.Execute(ctx,
			health.Principal{UserID: p.UserID, HouseholdID: p.HouseholdID},
			tool.Name, args)
	case HarnessDomainMemory:
		return r.executeMemoryToolCall(ctx, p, tool, args)
	case HarnessDomainEvidence:
		return r.executeEvidenceToolCall(ctx, p, tool, args)
	case HarnessDomainConversation:
		return r.executeConversationToolCall(ctx, p, tool, args)
	case HarnessDomainMCP:
		if r.mcp == nil {
			return nil, fmt.Errorf("%w: no MCP plane wired", ErrMCPUnavailable)
		}
		// The namespaced call (mcp__<server>__<tool>): the plane holds
		// the session; the result renders as untrusted data (D4). A
		// mid-run disconnect re-dials ONCE and retries ONCE inside the
		// plane — the resumption distinction (re-list, never replay).
		return r.mcp.Call(ctx, tool.Name, args)
	default:
		if r.training == nil {
			return nil, errTrainingUnavailable
		}
		return r.training.Execute(ctx, p, tool.Name, args)
	}
}

// executeMemoryToolCall is the memory plane's read path (ADR 0028 §1.7):
// memory.search executes through the HarnessStore — the SQL prefilter
// scopes by principal/visibility/validity/conflicts BEFORE the ranking/
// limit, and the search is audited payload-free. The model explicitly
// selects this retrieval (the §1.8 "explicitly selected" clause), so it
// runs for every provider class; the egress rule gates the ALWAYS-
// INJECTED block, not the tool the model itself asked for.
func (r *Runtime) executeMemoryToolCall(ctx context.Context, p training.Principal, tool HarnessTool, args json.RawMessage) (any, error) {
	switch tool.Name {
	case "memory.search":
		var wire struct {
			Query string `json:"query"`
			Limit int    `json:"limit"`
		}
		if err := json.Unmarshal(args, &wire); err != nil {
			return nil, fmt.Errorf("%w: memory.search arguments must be a JSON object", ErrValidation)
		}
		items, total, err := r.store.SearchMemory(ctx, p, wire.Query, wire.Limit, r.now())
		if err != nil {
			return nil, err
		}
		matches := make([]map[string]any, 0, len(items))
		for _, it := range items {
			match := map[string]any{
				"id": it.ID, "topic_key": it.TopicKey, "kind": it.Kind,
				"origin": it.Origin, "statement": it.Statement,
				"domain_scope": it.DomainScope,
			}
			// Attribution: a shared item says who declared it.
			if it.OwnerUserID != p.UserID && it.OwnerName != "" {
				match["shared_by"] = it.OwnerName
			}
			matches = append(matches, match)
		}
		return map[string]any{
			"data": map[string]any{"matches": matches, "total": total},
			"completeness": map[string]any{
				"truncated": total > len(matches),
			},
		}, nil
	}
	return nil, fmt.Errorf("%w: unknown memory tool %q", ErrValidation, tool.Name)
}

// executeConversationToolCall is the transcript corpus's read path
// (ADR 0027 D6 M5): conversation.search executes through the
// HarnessStore over the principal's OWN transcript — the SQL prefilter
// (owner scope, live lines) scopes the matches BEFORE the bm25
// ranking/limit, and the search is audited payload-free
// ("ai.conversation.search", the memory.search pattern). The model
// explicitly selects the retrieval (the §1.8 "explicitly selected"
// clause), so it runs for every provider class; the egress rule gates
// the always-injected blocks, not the tool the model itself asked for.
// The transcript is the person's own text — the evidence corpus's
// quotation/redistribution rules govern the KB, not the chat.
func (r *Runtime) executeConversationToolCall(ctx context.Context, p training.Principal, tool HarnessTool, args json.RawMessage) (any, error) {
	switch tool.Name {
	case "conversation.search":
		var wire struct {
			Query          string `json:"query"`
			ConversationID string `json:"conversation_id"`
			Limit          int    `json:"limit"`
		}
		if err := json.Unmarshal(args, &wire); err != nil {
			return nil, fmt.Errorf("%w: conversation.search arguments must be a JSON object", ErrValidation)
		}
		matches, total, err := r.store.SearchConversation(ctx, p, ConversationSearchInput{
			Query:          wire.Query,
			ConversationID: wire.ConversationID,
			Limit:          wire.Limit,
		})
		if err != nil {
			return nil, err
		}
		out := make([]map[string]any, 0, len(matches))
		for _, m := range matches {
			out = append(out, map[string]any{
				"id": m.ID, "conversation_id": m.ConversationID,
				"role": m.Role, "content": m.Content, "created_at": m.CreatedAt,
			})
		}
		return map[string]any{
			"data": map[string]any{"matches": out, "total": total},
			"completeness": map[string]any{
				"truncated": total > len(out),
			},
		}, nil
	}
	return nil, fmt.Errorf("%w: unknown conversation tool %q", ErrValidation, tool.Name)
}

// executeEvidenceToolCall is the evidence plane's read path (ADR 0029
// D5 M4): evidence.search/evidence.get execute through the HarnessStore
// over the GLOBAL knowledge base — research is not personal data, so
// the memory egress rule does not gate them (every provider class gets
// them; the run's audit records the call payload-free). Every result
// carries the coverage label: an empty or partial search is a coverage
// gap, never a verdict (the M1a honesty vocabulary), and each source
// rides its redistribution flag (owner decision #5).
func (r *Runtime) executeEvidenceToolCall(ctx context.Context, p training.Principal, tool HarnessTool, args json.RawMessage) (any, error) {
	switch tool.Name {
	case "evidence.search":
		var wire struct {
			Query     string `json:"query"`
			Topic     string `json:"topic"`
			Contested *bool  `json:"contested"`
			Limit     int    `json:"limit"`
		}
		if err := json.Unmarshal(args, &wire); err != nil {
			return nil, fmt.Errorf("%w: evidence.search arguments must be a JSON object", ErrValidation)
		}
		if wire.Topic != "" && !evidenceTopicSet()[wire.Topic] {
			return nil, fmt.Errorf("%w: evidence.search topic %q must be one of %v",
				ErrValidation, wire.Topic, evidenceTopics)
		}
		matches, total, err := r.store.SearchEvidence(ctx, p, EvidenceSearchInput{
			Query: wire.Query, Topic: wire.Topic, Contested: wire.Contested, Limit: wire.Limit,
		})
		if err != nil {
			return nil, err
		}
		if matches == nil {
			matches = []EvidenceMatch{}
		}
		completeness := map[string]any{"truncated": total > len(matches)}
		for k, v := range evidenceCoverageLabel() {
			completeness[k] = v
		}
		return map[string]any{
			"data":         map[string]any{"matches": matches, "total": total},
			"completeness": completeness,
		}, nil
	case "evidence.get":
		var wire struct {
			ID     string `json:"id"`
			Source string `json:"source"`
		}
		if err := json.Unmarshal(args, &wire); err != nil {
			return nil, fmt.Errorf("%w: evidence.get arguments must be a JSON object", ErrValidation)
		}
		hasID, hasSource := strings.TrimSpace(wire.ID) != "", strings.TrimSpace(wire.Source) != ""
		switch {
		case hasID == hasSource:
			// Both or neither: exactly one lookup key is required —
			// an honest validation error, never a guessed mode.
			return nil, fmt.Errorf("%w: evidence.get requires exactly one of \"id\" or \"source\"", ErrValidation)
		case hasID:
			claim, source, err := r.store.GetEvidenceClaim(ctx, p, strings.TrimSpace(wire.ID))
			if err != nil {
				return nil, err
			}
			if claim == nil {
				// Not in the seed: a coverage fact, never an error.
				return map[string]any{
					"data":         map[string]any{"found": false, "id": strings.TrimSpace(wire.ID)},
					"completeness": evidenceCoverageLabel(),
				}, nil
			}
			completeness := map[string]any{}
			if claim.QuoteTruncated {
				completeness["quote_truncated"] = true
			}
			for k, v := range evidenceCoverageLabel() {
				completeness[k] = v
			}
			return map[string]any{
				"data":         map[string]any{"found": true, "claim": claim, "source": source},
				"completeness": completeness,
			}, nil
		default:
			source, ids, err := r.store.GetEvidenceSource(ctx, p, strings.TrimSpace(wire.Source))
			if err != nil {
				return nil, err
			}
			if source == nil {
				return map[string]any{
					"data":         map[string]any{"found": false, "source": strings.TrimSpace(wire.Source)},
					"completeness": evidenceCoverageLabel(),
				}, nil
			}
			if ids == nil {
				ids = []string{}
			}
			return map[string]any{
				"data":         map[string]any{"found": true, "source": source, "claim_ids": ids},
				"completeness": evidenceCoverageLabel(),
			}, nil
		}
	}
	return nil, fmt.Errorf("%w: unknown evidence tool %q", ErrValidation, tool.Name)
}

// memoryEgressAllowed is the egress rule for the always-injected memory
// block (ADR 0028 §1.8): local classes (homelab-llm/deterministic —
// LAN-only inference) get memory with no egress consent; an external or
// unknown class gets NOTHING (fail closed until U-20 closes with
// operator configuration and per-provider × per-scope consent). The run's
// provider class IS the provider seam's name (admission stamps it —
// Runtime.StartRun), so the mapping is natural: HomelabProvider.Name()
// == string(ClassHomelabLLM), DeterministicPlanner.Name() ==
// string(ClassDeterministic).
func memoryEgressAllowed(class string) bool {
	return ConsentGate{}.Evaluate(ProviderClass(class), nil).Allowed
}

// ---------- snapshot revalidation (ADR 0028 fail-closed) ----------

// revalidate checks every reference of the run's snapshot: a missing or
// redacted target is "deleted", a hash mismatch is "superseded". Both
// fail closed — the run retracts, it never silently switches to the new
// revision. Memory refs (ADR 0028 M3) carry their own reasons: deleted/
// rejected (or hidden ≡ missing) → "deleted", superseded (status or
// hash) → "superseded", past the validity window → "expired". A valid
// pass stamps the revalidation timestamp.
func (r *Runtime) revalidate(ctx context.Context, p training.Principal, snap AiContextSnapshot) (reason, refID string, ok bool) {
	msgIDs := make([]string, 0, len(snap.Refs))
	memIDs := make([]string, 0, len(snap.Refs))
	for _, ref := range snap.Refs {
		if ref.Kind == "memory" {
			memIDs = append(memIDs, ref.ID)
		} else {
			msgIDs = append(msgIDs, ref.ID)
		}
	}
	msgs, err := r.store.GetMessages(ctx, p, msgIDs)
	if err != nil {
		r.logger.Warn("harness snapshot revalidation query failed", "run", snap.RunID, "error", err)
		return "unavailable", "", false
	}
	memItems, err := r.store.GetMemoryItems(ctx, p, memIDs)
	if err != nil {
		r.logger.Warn("harness memory revalidation query failed", "run", snap.RunID, "error", err)
		return "unavailable", "", false
	}
	for _, ref := range snap.Refs {
		if ref.Kind == "memory" {
			// Markers included (GetMemoryItems): the reason must be
			// precise — hidden ≡ missing is "deleted".
			item, found := memItems[ref.ID]
			if !found {
				return "deleted", ref.ID, false
			}
			switch item.Status {
			case MemoryStatusDeleted, MemoryStatusRejected:
				return "deleted", ref.ID, false
			case MemoryStatusSuperseded:
				return "superseded", ref.ID, false
			}
			if ref.Hash != "" && contentHash(item.Statement) != ref.Hash {
				return "superseded", ref.ID, false
			}
			if memoryOutOfWindow(item, r.now()) {
				return "expired", ref.ID, false
			}
			continue
		}
		msg, found := msgs[ref.ID]
		if !found {
			return "deleted", ref.ID, false
		}
		if msg.Redacted {
			return "deleted", ref.ID, false
		}
		if ref.Hash != "" && contentHash(msg.Content) != ref.Hash {
			return "superseded", ref.ID, false
		}
	}
	if err := r.store.RevalidateSnapshot(ctx, p, snap.ID, r.now()); err != nil {
		r.logger.Warn("harness snapshot revalidation stamp failed", "run", snap.RunID, "error", err)
	}
	return "", "", true
}

// retract fails a run closed on a changed context reference: the
// snapshot is marked retracted, the run.retracted event marks the
// already-streamed output, and the uncommitted output is discarded —
// never silently revised (ADR 0028; M1b renders the retracted state).
func (r *Runtime) retract(ctx context.Context, p training.Principal, run AiRun, snap AiContextSnapshot, reason, refID string) {
	detail := fmt.Sprintf("context ref %s was %s; the run's output is discarded, never silently revised", refID, reason)
	if err := r.store.RetractSnapshot(ctx, p, snap.ID, reason, r.now()); err != nil {
		r.logger.Warn("harness snapshot retraction failed", "run", run.ID, "error", err)
	}
	// The run's proposal (if one was persisted) is marked stale in the
	// same fail-closed path — never silently discarded (DESIGN §5.1:
	// "pending proposals marked stale"; the UI labels stale proposals and
	// retry starts a new run). The terminal write outlives the caller's
	// context, like every other outcome row.
	if n, err := r.store.MarkProposalStaleByRun(context.WithoutCancel(ctx), p, run.ID, r.now()); err != nil {
		r.logger.Warn("harness proposal stale-mark failed", "run", run.ID, "error", err)
	} else if n > 0 {
		r.logger.Info("harness run's proposals marked stale", "run", run.ID, "count", n)
	}
	r.appendEvent(ctx, p, run.ID, RunEventInput{
		EventType: RunEventRetracted, EventKey: "run.retracted",
		Payload: eventPayload(map[string]any{"reason": reason, "ref_id": refID}),
	})
	r.failRun(ctx, p, run.ID, "retracted", detail)
	r.logger.Info("harness run retracted", "run", run.ID, "reason", reason)
}

// ---------- outcomes ----------

// settleProviderError routes a provider/tool-loop failure: a user
// cancel (the row already moved) finishes as cancelled; a deadline is
// the provider timeout; anything else keeps the ai taxonomy's class.
// The run's own context is usually cancelled here (that is what
// unblocked the provider), so every terminal write runs uncancelled —
// the outcome rows must survive the cancellation that caused them.
func (r *Runtime) settleProviderError(ctx context.Context, p training.Principal, run AiRun, err error) {
	cctx := context.WithoutCancel(ctx)
	if cur, gerr := r.store.GetRun(cctx, p, run.ID); gerr == nil && cur.Status == RunStatusCancelled {
		r.finishCanceled(cctx, p, run)
		return
	}
	class := reasonClass(err)
	if errors.Is(err, errContextBudgetExceeded) {
		class = providerCallFailureContextBudget
	} else if errors.Is(err, context.DeadlineExceeded) || errors.Is(ctx.Err(), context.DeadlineExceeded) {
		class = "provider_timeout"
	}
	r.failRun(cctx, p, run.ID, class, err.Error())
}

func (r *Runtime) finishCanceled(ctx context.Context, p training.Principal, run AiRun) {
	// The run may already be cancelled (CancelRun) — idempotent; the
	// event key dedups. The DB writes must survive the cancelled
	// context, so they run uncancelled.
	cctx := context.WithoutCancel(ctx)
	if _, err := r.store.CancelRun(cctx, p, run.ID, r.now()); err != nil {
		r.logger.Warn("harness run cancel record failed", "run", run.ID, "error", err)
	}
	r.appendEvent(cctx, p, run.ID, RunEventInput{
		EventType: RunEventCancelled, EventKey: "run.cancelled",
	})
	r.logger.Info("harness run cancelled", "run", run.ID)
}

// commit settles a completed run in ONE atomic transaction
// (ADR 0032 D2/D6): the assistant message (with its tool+label
// citations), the completed run row, the payload-free audit row
// (ai.run.finish) and the terminal run.finished event persist together —
// terminal status and terminal event can never be observed out of sync.
// The terminal event fans out to live subscribers AFTER the commit (the
// stream is the optimization; the database is the durability contract).
// The seam carries the run's write proposals (runLoop's M1c state): when
// the committed run leaves a pending proposal, the M7 AUTOMATIC trigger
// delegates its background second opinion to the review queue — the
// person's decision never waits for it (recorded trigger reading).
func (r *Runtime) commit(ctx context.Context, p training.Principal, run AiRun, final string, citations []Citation, grounding *AiMessageGrounding, result ToolLoopResult, seam *runProposals) {
	if len([]rune(final)) > messageContentLimit {
		final = string([]rune(final)[:messageContentLimit])
	}
	payload := map[string]any{
		"finish_reason": result.FinishReason, "model": result.Model,
	}
	// The M4 grounding outcome (ADR 0029 D4): label + cited claim IDs +
	// verdict statuses — the summary, never the answer text. An uncited
	// answer carries no grounding key (absence is the honest record).
	if summary := groundingEventSummary(grounding); summary != nil {
		payload["grounding"] = summary
	}
	_, _, ev, err := r.store.FinalizeRun(ctx, p, run, final, citations, grounding, result.Model,
		RunEventInput{
			EventType: RunEventFinished, EventKey: "run.finished",
			Payload: eventPayload(payload),
		}, r.now())
	if err != nil {
		r.failRun(ctx, p, run.ID, "storage", err.Error())
		return
	}
	r.fanout(run.ID, ev)
	// The M7 automatic trigger (ADR 0027 D6): a committed run's pending
	// write proposal gets a background second opinion. The review RECORDS
	// (labels/flags/notes); the doors remain — no autonomous mutation.
	if seam != nil && seam.current != nil {
		r.enqueueReview(p, ReviewTargetProposal, seam.current.ID, run.ConversationID)
	}
	// Payload-free: the run id and the outcome, never the content.
	r.logger.Info("harness run completed", "run", run.ID,
		"finish_reason", result.FinishReason, "tool_calls_cited", len(citations),
		"grounding", groundingString(grounding))
}

// groundingString renders the grounding record for logs, or "" when
// the answer carries none (payload-free: IDs + statuses only).
func groundingString(g *AiMessageGrounding) string {
	if g == nil {
		return ""
	}
	return g.String()
}

func (r *Runtime) failRun(ctx context.Context, p training.Principal, runID, class, detail string) {
	if len([]rune(detail)) > maxFailureDetailRunes {
		detail = string([]rune(detail)[:maxFailureDetailRunes])
	}
	// The terminal failure record outlives the caller's context: a
	// cancel or a deadline that caused the failure must not lose the
	// row that reports it.
	cctx := context.WithoutCancel(ctx)
	// A cancel that raced this failure settles as cancelled: the row
	// already moved, and the run.cancelled event is the honest record
	// (the failure class would mislabel it — e.g. a storage error whose
	// real cause was the user's cancel).
	if cur, err := r.store.GetRun(cctx, p, runID); err == nil && cur.Status == RunStatusCancelled {
		r.finishCanceled(cctx, p, cur)
		return
	}
	if _, err := r.store.FailRun(cctx, p, runID, class, detail, r.now()); err != nil {
		r.logger.Warn("harness run failure record failed", "run", runID, "error", err)
		return
	}
	r.appendEvent(cctx, p, runID, RunEventInput{
		EventType: RunEventFailed, EventKey: "run.failed",
		Payload: eventPayload(map[string]any{
			"failure_class": class, "failure_detail": detail,
		}),
	})
	r.logger.Warn("harness run failed", "run", runID, "class", class)
}

// ---------- run-event stream (app SSE, API_CONTRACT §4.2) ----------

// EventsAfter replays a run's events strictly after the Last-Event-ID's
// seq (the resume semantics: no duplicate, no lost). Malformed or
// foreign Last-Event-IDs are ErrValidation.
func (r *Runtime) EventsAfter(ctx context.Context, p training.Principal, runID, lastEventID string) ([]AiRunEvent, error) {
	after, err := parseLastEventID(runID, lastEventID)
	if err != nil {
		return nil, err
	}
	return r.store.ListRunEvents(ctx, p, runID, after, 0)
}

// Subscribe returns the run's event stream: the persisted events after
// lastEventID (the NORMALIZED resume cursor — the Last-Event-ID header
// or the ?after= query parameter, ADR 0032 D6) first (the durable
// replay), then live events until a terminal event or the subscriber's
// context ends. The returned cancel func unregisters the subscriber. A
// live frame dropped on a full buffer is honest — the client resyncs via
// Last-Event-ID replay, the DB being the durability contract (the §4.1
// invalidation stream's own rule: SSE is an optimization, never the
// correctness mechanism). A subscriber disconnect only detaches the
// observer — it never cancels the server run (only the cancel endpoint
// does).
func (r *Runtime) Subscribe(ctx context.Context, p training.Principal, runID, lastEventID string) (<-chan AiRunEvent, func(), error) {
	if _, err := r.store.GetRun(ctx, p, runID); err != nil {
		return nil, nil, err
	}
	after, err := parseLastEventID(runID, lastEventID)
	if err != nil {
		return nil, nil, err
	}
	sub := &runSub{live: make(chan AiRunEvent, eventChanBuffer), done: make(chan struct{})}
	r.mu.Lock()
	r.subs[runID] = append(r.subs[runID], sub)
	r.mu.Unlock()
	unsub := func() {
		r.mu.Lock()
		list := r.subs[runID]
		for i, s := range list {
			if s == sub {
				r.subs[runID] = append(list[:i], list[i+1:]...)
				break
			}
		}
		if len(r.subs[runID]) == 0 {
			delete(r.subs, runID)
		}
		r.mu.Unlock()
		sub.close()
	}
	out := make(chan AiRunEvent, eventChanBuffer)
	go func() {
		defer close(out)
		defer unsub()
		watermark := after
		// Replay the durable events first (registered before the read, so
		// no event can fall between replay and live).
		evs, err := r.store.ListRunEvents(ctx, p, runID, after, 0)
		if err != nil {
			r.logger.Warn("harness event replay failed", "run", runID, "error", err)
			return
		}
		for _, ev := range evs {
			select {
			case out <- ev:
			case <-ctx.Done():
				return
			}
			watermark = ev.Seq
			if isTerminalRunEventType(ev.EventType) {
				return
			}
		}
		// Tail: live events, deduplicated by the watermark.
		for {
			select {
			case ev := <-sub.live:
				if ev.Seq <= watermark {
					continue // already replayed — no duplicates
				}
				watermark = ev.Seq
				select {
				case out <- ev:
				case <-ctx.Done():
					return
				}
				if isTerminalRunEventType(ev.EventType) {
					return
				}
			case <-sub.done:
				// Terminal signalled: drain anything already buffered, then
				// close. A dropped tail is honest — Last-Event-ID replay
				// resyncs the client.
			drain:
				for {
					select {
					case ev := <-sub.live:
						if ev.Seq <= watermark {
							continue
						}
						watermark = ev.Seq
						select {
						case out <- ev:
						default:
						}
						if isTerminalRunEventType(ev.EventType) {
							break drain
						}
					default:
						break drain
					}
				}
				return
			case <-ctx.Done():
				return
			}
		}
	}()
	return out, unsub, nil
}

// appendEvent persists one run event and fans it out to the live
// subscribers. Best effort with a warning: a failed append is a lost
// live frame for this subscriber, but the run's outcome rows are the
// correctness mechanism.
func (r *Runtime) appendEvent(ctx context.Context, p training.Principal, runID string, in RunEventInput) {
	ev, err := r.store.AppendRunEvent(ctx, p, runID, in)
	if err != nil {
		r.logger.Warn("harness run event append failed", "run", runID,
			"event", in.EventType, "error", err)
		return
	}
	r.fanout(runID, ev)
}

func (r *Runtime) fanout(runID string, ev AiRunEvent) {
	r.mu.Lock()
	subs := r.subs[runID]
	terminal := isTerminalRunEventType(ev.EventType)
	r.mu.Unlock()
	for _, sub := range subs {
		select {
		case sub.live <- ev:
		default:
			// Buffer full: the subscriber resyncs via replay.
		}
		if terminal {
			sub.close()
		}
	}
}

// ---------- helpers ----------

func isTerminalRunEventType(t string) bool {
	switch t {
	case RunEventFinished, RunEventFailed, RunEventCancelled, RunEventInterrupted:
		return true
	}
	return false
}

// parseLastEventID parses the resume cursor into the strict-after seq
// (the durable replay basis, API_CONTRACT §4.2; ADR 0032 D6). Accepted
// shapes: "<runID>:<seq>" (the SSE event id / Last-Event-ID), a bare
// numeric seq (the ?after= query cursor — browsers cannot set
// Last-Event-ID on a fresh EventSource, so the initial connection passes
// the snapshot's cursor as a query parameter; it normalizes into the
// same strict-after replay path), or empty ("from the beginning").
// Malformed or foreign ids are ErrValidation.
func parseLastEventID(runID, lastEventID string) (int, error) {
	id := strings.TrimSpace(lastEventID)
	if id == "" {
		return 0, nil
	}
	if seq, err := strconv.Atoi(id); err == nil {
		if seq < 0 {
			return 0, fmt.Errorf("%w: malformed Last-Event-ID %q", ErrValidation, id)
		}
		return seq, nil
	}
	rid, seqStr, ok := strings.Cut(id, ":")
	if !ok || rid != runID {
		return 0, fmt.Errorf("%w: Last-Event-ID %q does not belong to run %q", ErrValidation, id, runID)
	}
	seq, err := strconv.Atoi(seqStr)
	if err != nil || seq < 0 {
		return 0, fmt.Errorf("%w: malformed Last-Event-ID %q", ErrValidation, id)
	}
	return seq, nil
}

// assistantToolCalls collects the tool calls of the round's assistant
// turns (the last turn carrying any).
func assistantToolCalls(result ToolLoopResult) []ToolLoopToolCall {
	var out []ToolLoopToolCall
	for _, m := range result.Messages {
		if m.Role == ToolLoopRoleAssistant && len(m.ToolCalls) > 0 {
			out = m.ToolCalls
		}
	}
	return out
}

// finalAnswer is the last assistant content of the round (the model's
// narration; deltas were streamed events, this is the authoritative
// text the commit persists).
func finalAnswer(result ToolLoopResult) string {
	var out string
	for _, m := range result.Messages {
		if m.Role == ToolLoopRoleAssistant && strings.TrimSpace(m.Content) != "" {
			out = m.Content
		}
	}
	return out
}

func eventPayload(v any) json.RawMessage {
	b, err := json.Marshal(v)
	if err != nil {
		return json.RawMessage(`{}`)
	}
	return b
}
