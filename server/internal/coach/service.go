// service.go — the job pipeline's owner (ADR 0026 D4): single-flight per
// principal, ≤2 concurrent jobs, a ten-minute budget, restart orphans
// marked failed; pending + history records; the consent gate; and the
// decision routes' apply-or-drop through the engine's write semantics.
//
// Why the server owns proposals instead of the synced state blob (jobs.js's
// own argument): a client PUTs its whole state and the newest write wins.
// A scheduled review that wrote its proposal in there would be erased
// without trace by the next device to sync an older copy. So the proposal
// lives in the coach record, in a store this server alone writes, until
// the user decides what to do with it — at which point the apply layer
// writes the engine document and the outcome joins the decision log.
package coach

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/url"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"

	"recuerdos/internal/ai"
	"recuerdos/internal/opengym"
)

// Principal is the owner-scoped identity resolved from a Recuerdos session
// (the same shape every domain keeps for itself; the openGym engine's).
type Principal = opengym.Principal

// MaxConcurrent: these are minutes-scale jobs on a box that also serves the
// API — two at a time (jobs.js MAX_CONCURRENT).
const MaxConcurrent = 2

// CoachError is an enqueue refusal with the code the routes map to an HTTP
// status.
type CoachError struct {
	Code    string
	Message string
}

func (e *CoachError) Error() string { return e.Code + ": " + e.Message }

var (
	ErrCoachOff     = &CoachError{Code: "off", Message: "the Coach is not set up on this instance"}
	ErrCoachBusy    = &CoachError{Code: "busy", Message: "the Coach is already thinking about your training"}
	ErrCoachCap     = &CoachError{Code: "cap", Message: "the Coach is taking a rest day, try again tomorrow"}
	ErrCoachConsent = &CoachError{Code: "consent", Message: "the Coach needs your go-ahead first"}
)

// Service owns the coach pipeline for one process.
type Service struct {
	DB       *sql.DB
	Doc      *opengym.DocEngine
	Provider Provider
	AICfg    ai.Config
	Cfg      Config
	Log      *slog.Logger
	Now      func() time.Time

	// ToolWriter applies a settled toolplan's accepted calls (ADR 0026
	// S5b): the openGym tool registry, wired in main.go. nil = the resolve
	// answers honestly that the proposal cannot be applied yet.
	ToolWriter ai.OpenGymToolProvider

	store *Store

	mu       sync.Mutex
	queue    []*queuedJob
	running  int
	inflight map[string]bool
	aborts   map[string]context.CancelFunc
	wg       sync.WaitGroup
	closed   bool
}

type queuedJob struct {
	spec   jobSpec
	cancel context.CancelFunc
}

type jobSpec struct {
	ID        string
	Key       string // household\x00user — the single-flight key
	P         Principal
	Kind      string
	Trigger   string // manual | scheduled
	WorkoutID string
	Intake    map[string]any
	Note      string
	Refine    string
	Today     map[string]any
	Focus     *AdaptFocusIn
	ActiveID  string
	Lang      string
	Handle    string
}

// NewService builds the coach service; a nil Provider is the unconfigured
// coach (every route answers honestly, never a mock proposal).
func NewService(db *sql.DB, doc *opengym.DocEngine, provider Provider, aiCfg ai.Config, cfg Config, logger *slog.Logger) *Service {
	if logger == nil {
		logger = slog.Default()
	}
	if cfg.JobTimeout <= 0 {
		cfg.JobTimeout = defaultJobTimeout
	}
	return &Service{
		DB: db, Doc: doc, Provider: provider, AICfg: aiCfg, Cfg: cfg,
		Log: logger, Now: func() time.Time { return time.Now().UTC() },
		store:    &Store{DB: db},
		inflight: map[string]bool{},
		aborts:   map[string]context.CancelFunc{},
	}
}

func (s *Service) now() time.Time {
	if s.Now != nil {
		return s.Now()
	}
	return time.Now().UTC()
}

func (s *Service) logger() *slog.Logger {
	if s.Log != nil {
		return s.Log
	}
	return slog.Default()
}

// Enabled: the feature is on when configured, the provider is wired and
// the consent gate allows the class. The gate is the foundation's
// (AI_ARCHITECTURE §4): the homelab class needs no egress consent, an
// external one is fail-closed — pyroclast is the former today.
func (s *Service) Enabled() bool {
	if !s.Cfg.Enabled || s.Provider == nil || strings.TrimSpace(s.AICfg.BaseURL) == "" {
		return false
	}
	decision := ai.ConsentGate{}.Evaluate(ai.ClassHomelabLLM, nil)
	return decision.Allowed
}

// handleFor: the opaque per-principal pseudonym the payload carries instead
// of the uid. Their server keys an HMAC on its instance secret; this server
// has no secret file, so the digest of the principal stands in — same
// properties: opaque, stable across jobs, never the uid itself, never
// reversible.
func handleFor(p Principal) string {
	sum := sha256.Sum256([]byte("coach-handle:" + p.HouseholdID + "\x00" + p.UserID))
	return base64.RawURLEncoding.EncodeToString(sum[:])[:16]
}

func keyFor(p Principal) string { return p.HouseholdID + "\x00" + p.UserID }

func newJobID() string {
	b := make([]byte, 8)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}

// EnqueueOptions is one job's request surface.
type EnqueueOptions struct {
	Kind      string
	Trigger   string
	WorkoutID string
	Intake    map[string]any
	Note      string
	Refine    string
	Today     map[string]any
	Focus     *AdaptFocusIn
	ActiveID  string
	Lang      string
}

// Enqueue validates the refusals, binds the single-flight slot and the
// day's spending, and pumps the queue. The write comes first: if it throws,
// nothing is left held for a job that was never queued.
func (s *Service) Enqueue(ctx context.Context, p Principal, opts EnqueueOptions) (string, error) {
	if !s.Enabled() {
		return "", ErrCoachOff
	}
	if !inList(Tasks, opts.Kind) {
		return "", &CoachError{Code: "invalid", Message: "unknown coach task " + opts.Kind}
	}
	// Consent is enforced here, server-side, not by the screen that
	// collects it: a UI-only gate is not a gate (FR-08/13). The coach's
	// own consent lives in the document (S.coach.consent.agreedAt).
	docSnap, err := s.Doc.Load(ctx, p)
	if err != nil {
		return "", err
	}
	S := parseDoc(docSnap.Doc)
	if !hasCoachConsent(S) {
		return "", ErrCoachConsent
	}
	rec, err := s.store.read(ctx, p)
	if err != nil {
		return "", err
	}
	today := todayISO(s.now())
	used, limit := capState(rec, today, s.Cfg.PerProfileDaily)
	if limit > 0 && used >= limit {
		return "", ErrCoachCap
	}

	key := keyFor(p)
	s.mu.Lock()
	if s.inflight[key] {
		s.mu.Unlock()
		return "", ErrCoachBusy
	}
	id := newJobID()
	spec := jobSpec{
		ID: id, Key: key, P: p, Kind: opts.Kind,
		Trigger:   orDefault(opts.Trigger, "manual"),
		WorkoutID: cutRunes(opts.WorkoutID, 40),
		Intake:    opts.Intake,
		Note:      clampMessage(opts.Note, s.Cfg.MaxMessageLen),
		Refine:    clampMessage(opts.Refine, s.Cfg.MaxMessageLen),
		Today:     opts.Today,
		Focus:     opts.Focus,
		ActiveID:  cutRunes(opts.ActiveID, 64),
		Lang:      langTag(opts.Lang),
		Handle:    handleFor(p),
	}
	s.inflight[key] = true
	rec = bumpDaily(rec, today)
	s.mu.Unlock()

	// The write comes first: if it throws, nothing is left held for a job
	// that was never queued.
	rec.CurrentJob = &CurrentJob{ID: id, Kind: spec.Kind, State: "queued", Trigger: spec.Trigger, StartedAt: fmtMs(s.now())}
	if err := s.store.write(ctx, p, rec, s.now()); err != nil {
		s.mu.Lock()
		delete(s.inflight, key)
		s.mu.Unlock()
		return "", err
	}
	s.mu.Lock()
	s.queue = append(s.queue, &queuedJob{spec: spec})
	s.mu.Unlock()
	s.pump()
	return id, nil
}

// clampMessage: the configured length is the real limit; this is the one
// place it is enforced.
func clampMessage(text string, maxLen int) string {
	if text == "" {
		return ""
	}
	if maxLen <= 0 {
		maxLen = defaultMaxMessageLen
	}
	return cutRunes(text, maxLen)
}

func hasCoachConsent(S map[string]any) bool {
	coachBlock := dmap(S["coach"])
	if coachBlock == nil {
		return false
	}
	consent := dmap(coachBlock["consent"])
	if consent == nil {
		return false
	}
	at, _ := consent["agreedAt"].(string)
	return strings.TrimSpace(at) != ""
}

func parseDoc(raw json.RawMessage) map[string]any {
	if len(raw) == 0 {
		return map[string]any{}
	}
	dec := json.NewDecoder(strings.NewReader(string(raw)))
	dec.UseNumber()
	S := map[string]any{}
	if dec.Decode(&S) != nil {
		return map[string]any{}
	}
	return S
}

// pump starts jobs while the concurrency bound allows.
func (s *Service) pump() {
	for {
		s.mu.Lock()
		if s.closed || s.running >= MaxConcurrent || len(s.queue) == 0 {
			s.mu.Unlock()
			return
		}
		jc := s.queue[0]
		s.queue = s.queue[1:]
		s.running++
		s.mu.Unlock()
		s.wg.Add(1)
		go s.execute(jc)
	}
}

// Wait blocks until every queued job finished (the test seam, and the
// graceful-shutdown path).
func (s *Service) Wait() { s.wg.Wait() }

// execute runs one job to its ending: the payload, the provider, the
// validator's one repair round, and the record it leaves behind.
func (s *Service) execute(jc *queuedJob) {
	defer s.wg.Done()
	defer func() {
		s.mu.Lock()
		s.running--
		delete(s.inflight, jc.spec.Key)
		s.mu.Unlock()
		s.pump()
	}()

	ctx, cancel := context.WithTimeout(context.Background(), s.Cfg.JobTimeout)
	s.mu.Lock()
	s.aborts[jc.spec.Key] = cancel
	s.mu.Unlock()
	defer func() {
		s.mu.Lock()
		delete(s.aborts, jc.spec.Key)
		s.mu.Unlock()
		cancel()
	}()

	job := jc.spec
	started := s.now()
	s.markRunning(job)

	fail := func(class ErrorClass, detail string) {
		s.finishFailed(job, class, detail, started)
	}

	// Checked again here, not only at enqueue: a job can wait behind two
	// others, and consent withdrawn or the Coach switched off in the
	// meantime means no payload leaves for it.
	docSnap, err := s.Doc.Load(ctx, job.P)
	if err != nil {
		fail(ClassProvider, err.Error())
		return
	}
	S := parseDoc(docSnap.Doc)
	if !hasCoachConsent(S) {
		fail("consent", "the Coach needs your go-ahead first")
		return
	}
	if !s.Enabled() {
		fail(ClassMissing, "the Coach is not set up on this instance")
		return
	}
	if job.Kind == "debrief" && findWorkout(S, job.WorkoutID) == nil {
		fail("noworkout", "there is no workout to debrief yet")
		return
	}

	// The bundle a revision revises: the pending create proposal, if any.
	var previous any
	rec, err := s.store.read(ctx, job.P)
	if err != nil {
		fail(ClassProvider, err.Error())
		return
	}
	if job.Refine != "" && rec.Pending != nil && rec.Pending.Kind == "create" && rec.Pending.Bundle != nil {
		previous = rec.Pending.Bundle
	}

	payload, err := Build(S, BuildOptions{
		Handle:    job.Handle,
		Kind:      job.Kind,
		Intake:    job.Intake,
		Note:      job.Note,
		Refine:    job.Refine,
		Previous:  previous,
		WorkoutID: job.WorkoutID,
		Today:     job.Today,
		Focus:     job.Focus,
		Lang:      job.Lang,
		Now:       s.now(),
	})
	if err != nil {
		fail(ClassUnusable, err.Error())
		return
	}
	// The payload is paid for with the instance's key, and it is built
	// from state the client wrote. The builder bounds each field; a payload
	// that is still bigger than any real training history makes is refused
	// here, before a provider is called, rather than sent and billed.
	payloadJSON, err := marshalCompact(payload)
	if err != nil {
		fail(ClassUnusable, err.Error())
		return
	}
	if len(payloadJSON) > MaxPayloadChars {
		fail(ClassToolarge, fmt.Sprintf("payload of %dk characters", len(payloadJSON)/1000))
		return
	}

	attempt := RunPipeline(ctx, PipelineOptions{
		Provider:  s.Provider,
		Kind:      job.Kind,
		Payload:   payload,
		MaxTokens: s.Cfg.MaxOutputTokens,
	})
	durationMS := fmtMs(s.now()) - fmtMs(started)

	switch {
	case !attempt.OK:
		fail(attempt.ErrorClass, firstNonEmpty(attempt.Detail, whyUnusable(attempt.Errors)))
	case attempt.NoChange:
		s.finishNoChange(job, attempt, durationMS)
	default:
		s.finishReady(job, attempt, durationMS, rec)
	}
}

// whyUnusable: why an answer was rejected, for the admin card — the
// validator's own lines, quoted values cut out, capped.
func whyUnusable(errorsList []string) string {
	if len(errorsList) == 0 {
		return ""
	}
	var parts []string
	for _, e := range errorsList {
		if len(parts) >= 3 {
			break
		}
		parts = append(parts, quoteCut.ReplaceAllString(e, `"…"`))
	}
	joined := strings.Join(parts, "; ")
	return cutRunes(joined, 300)
}

var quoteCut = regexp.MustCompile(`"[^"]*"`)

func (s *Service) markRunning(job jobSpec) {
	ctx := context.Background()
	rec, err := s.store.read(ctx, job.P)
	if err != nil {
		return
	}
	if rec.CurrentJob != nil && rec.CurrentJob.ID == job.ID {
		rec.CurrentJob.State = "running"
		_ = s.store.write(ctx, job.P, rec, s.now())
	}
}

func (s *Service) finishFailed(job jobSpec, class ErrorClass, detail string, started time.Time) {
	ctx := context.Background()
	now := s.now()
	message := UserMessageFor(class, detail)
	if class != ClassMissing || strings.TrimSpace(s.AICfg.BaseURL) != "" {
		s.logger().Warn("coach job failed",
			"job", job.ID, "kind", job.Kind, "class", string(class),
			"detail", Redact(detail, 300), "duration_ms", fmtMs(now)-fmtMs(started))
	}
	rec, err := s.store.read(ctx, job.P)
	if err != nil {
		return
	}
	rec.History = appendHistory(rec.History, HistoryRow{
		ID: job.ID, Kind: job.Kind, Trigger: job.Trigger, Outcome: "failed",
		ErrorClass: string(class), Message: message, At: fmtMs(now),
		DurationMS: fmtMs(now) - fmtMs(started),
	})
	rec.CurrentJob = nil
	// A failed job does not clear the pending proposal: it stands until a
	// decision or its expiry.
	s.writeChatLine(job, rec, "error", message, now)
	_ = s.store.write(ctx, job.P, rec, now)
}

func (s *Service) finishNoChange(job jobSpec, attempt *Attempt, durationMS int64) {
	ctx := context.Background()
	now := s.now()
	reading := cutRunes(attempt.Reading, 4000)
	rec, err := s.store.read(ctx, job.P)
	if err != nil {
		return
	}
	rec.History = appendHistory(rec.History, HistoryRow{
		ID: job.ID, Kind: job.Kind, Trigger: job.Trigger, Outcome: "nochange",
		Reading: reading, At: fmtMs(now), DurationMS: durationMS,
	})
	rec.CurrentJob = nil
	rec.Pending = nil // "nothing to change" settles the slot
	s.writeChatLine(job, rec, "nochange", reading, now)
	// The chat line and the record share one write path; the document's
	// coach category rides the doc write when there is one to make.
	_ = s.store.write(ctx, job.P, rec, now)
}

func (s *Service) finishReady(job jobSpec, attempt *Attempt, durationMS int64, recPre coachRecord) {
	ctx := context.Background()
	now := s.now()
	kind := job.Kind
	from := ""
	if attempt.Kind != "" {
		kind = attempt.Kind
		from = job.Kind
	}
	pending := &Proposal{
		ID:        job.ID,
		Kind:      kind,
		CreatedAt: fmtMs(now),
		ExpiresAt: fmtMs(now.AddDate(0, 0, PendingDays)),
		PlanHash:  "",
	}
	// The fingerprint of the plan the proposal was computed against: the
	// document as it stands when the job ran (recomputed here so a proposal
	// whose plan moved mid-job is stale from the start — honest).
	if docSnap, err := s.Doc.Load(ctx, job.P); err == nil {
		pending.PlanHash = PlanHash(parseDoc(docSnap.Doc))
	}
	if job.Refine != "" && recPre.Pending != nil {
		pending.Iteration = recPre.Pending.Iteration + 1
	} else {
		pending.Iteration = 1
	}
	if job.Trigger == "scheduled" {
		pending.Trigger = "scheduled"
	}
	if from != "" {
		pending.From = from
	}
	if attempt.Result != nil {
		r := *attempt.Result
		pending.Summary = r.Summary
		pending.Evidence = r.Evidence
		pending.Changes = r.Changes
		pending.Notes = r.Notes
		pending.Bundle = r.Bundle
		pending.Score = r.Score
		pending.Highlights = r.Highlights
		pending.Watch = r.Watch
		pending.NextTime = r.NextTime
		pending.Answer = r.Answer
		pending.Actions = r.Actions
	}
	if job.Kind == "debrief" {
		if docSnap, err := s.Doc.Load(ctx, job.P); err == nil {
			pending.Workout = workoutMeta(parseDoc(docSnap.Doc), job.WorkoutID)
		}
	}
	// A question's running session holds the pending slot only for as long
	// as it takes to read it: the proposal still waiting for a decision
	// rides along on the answer and comes back once it is read.
	if kind == "ask" || kind == "adapt" {
		recPre2, err := s.store.read(ctx, job.P)
		if err == nil && recPre2.Pending != nil {
			if prev := waitingProposal(recPre2.Pending, fmtMs(now)); prev != nil {
				pending.Prev, _ = json.Marshal(prev)
			}
		}
		if job.Kind == "adapt" {
			pending.ActiveID = job.ActiveID
			if job.Focus != nil {
				pending.Focus = &AdaptFocus{Entry: job.Focus.Entry, Reason: job.Focus.Reason}
			}
		}
	}
	rec, err := s.store.read(ctx, job.P)
	if err != nil {
		return
	}
	rec.History = appendHistory(rec.History, HistoryRow{
		ID: job.ID, Kind: job.Kind, Trigger: job.Trigger, Outcome: "ready",
		At: fmtMs(now), DurationMS: durationMS,
	})
	rec.CurrentJob = nil
	rec.Pending = pending
	// The conversation line: what the Coach did with the message.
	chatText := pending.Summary
	if kind == "ask" {
		chatText = pending.Answer
	}
	chatKind := "text"
	if kind == "nochange" {
		chatKind = "nochange"
	}
	s.writeChatLine(job, rec, chatKind, chatText, now)
	_ = s.store.write(ctx, job.P, rec, now)
}

// writeChatLine appends one coach line to the document's conversation (the
// user's own lines are the client's to write; the payload's conversation
// window reads both). A failure here is a warning, never a failed job.
func (s *Service) writeChatLine(job jobSpec, rec coachRecord, kind, text string, now time.Time) {
	if strings.TrimSpace(text) == "" {
		return
	}
	ctx := context.Background()
	docSnap, err := s.Doc.Load(ctx, job.P)
	if err != nil {
		return
	}
	S := parseDoc(docSnap.Doc)
	coachBlock := CoachBlockOf(S)
	AppendChat(coachBlock, map[string]any{"role": "coach", "kind": kind, "text": cutRunes(text, 4000)}, now)
	raw, err := json.Marshal(map[string]json.RawMessage{"coach": coachRaw(coachBlock)})
	if err != nil {
		return
	}
	baseRev := docSnap.Rev
	if _, conf, werr := s.Doc.Write(ctx, job.P, raw, &baseRev); werr != nil || conf != nil {
		s.logger().Warn("coach chat line write failed; the record stands", "error", werr)
	}
	_ = rec
}

func coachRaw(coachBlock map[string]any) json.RawMessage {
	b, _ := json.Marshal(coachBlock)
	return b
}

// waitingProposal (pending.js): the proposal an ask/adapt question was
// asked beside, still unexpired.
func waitingProposal(p *Proposal, now int64) *Proposal {
	if p == nil {
		return nil
	}
	if p.Kind == "ask" || p.Kind == "adapt" {
		var prev Proposal
		if len(p.Prev) > 0 && json.Unmarshal(p.Prev, &prev) == nil {
			return waitingProposal(&prev, now)
		}
		return nil
	}
	if p.ExpiresAt != 0 && p.ExpiresAt < now {
		return nil
	}
	return p
}

// ---------- status ----------

// RunningJob is the single-flight slot as the status route shows it.
type RunningJob struct {
	ID        string `json:"id"`
	Kind      string `json:"kind"`
	State     string `json:"state"`
	Trigger   string `json:"trigger,omitempty"`
	StartedAt int64  `json:"startedAt"`
}

// LastOutcome is how the most recent job ended, so the chat can say
// "nothing to change" or "that failed" in the Coach's own bubble.
type LastOutcome struct {
	ID         string `json:"id"`
	Kind       string `json:"kind"`
	Outcome    string `json:"outcome"`
	ErrorClass string `json:"errorClass,omitempty"`
	Message    string `json:"message,omitempty"`
	Reading    string `json:"reading,omitempty"`
	Trigger    string `json:"trigger,omitempty"`
	At         int64  `json:"at"`
}

// StatusResponse is what the client polls.
type StatusResponse struct {
	Running       *RunningJob  `json:"running"`
	Pending       *Proposal    `json:"pending"`
	Last          *LastOutcome `json:"last"`
	ETAHint       *int         `json:"etaHint"`
	MaxMessageLen int          `json:"maxMessageLen"`
}

// Status reads the principal's coach state: expiry is enforced lazily here
// rather than on a timer.
func (s *Service) Status(ctx context.Context, p Principal) (StatusResponse, error) {
	rec, err := s.store.read(ctx, p)
	if err != nil {
		return StatusResponse{}, err
	}
	now := fmtMs(s.now())
	if rec.Pending != nil && rec.Pending.ExpiresAt != 0 && rec.Pending.ExpiresAt < now {
		rec = s.archiveExpired(ctx, p, rec, now)
	}
	out := StatusResponse{MaxMessageLen: s.Cfg.MaxMessageLen}
	if rec.CurrentJob != nil {
		out.Running = &RunningJob{
			ID: rec.CurrentJob.ID, Kind: rec.CurrentJob.Kind, State: rec.CurrentJob.State,
			Trigger: rec.CurrentJob.Trigger, StartedAt: rec.CurrentJob.StartedAt,
		}
	}
	if rec.Pending != nil {
		out.Pending = s.stalePending(ctx, p, rec.Pending)
	}
	if len(rec.History) > 0 {
		h := rec.History[len(rec.History)-1]
		out.Last = &LastOutcome{
			ID: h.ID, Kind: h.Kind, Outcome: h.Outcome, ErrorClass: h.ErrorClass,
			Message: h.Message, Reading: h.Reading, Trigger: h.Trigger, At: h.At,
		}
	}
	out.ETAHint = s.etaHint(rec)
	return out, nil
}

// Proposal reads the typed pending proposal for the proposal-card feed,
// stale-marked against the live document.
func (s *Service) Proposal(ctx context.Context, p Principal) (*Proposal, error) {
	rec, err := s.store.read(ctx, p)
	if err != nil {
		return nil, err
	}
	now := fmtMs(s.now())
	if rec.Pending != nil && rec.Pending.ExpiresAt != 0 && rec.Pending.ExpiresAt < now {
		rec = s.archiveExpired(ctx, p, rec, now)
	}
	if rec.Pending == nil {
		return nil, nil
	}
	return s.stalePending(ctx, p, rec.Pending), nil
}

func (s *Service) stalePending(ctx context.Context, p Principal, pending *Proposal) *Proposal {
	docSnap, err := s.Doc.Load(ctx, p)
	if err != nil {
		return pending
	}
	return MarkStale(pending, parseDoc(docSnap.Doc))
}

// archiveExpired retires an expired proposal into the history.
func (s *Service) archiveExpired(ctx context.Context, p Principal, rec coachRecord, now int64) coachRecord {
	if rec.Pending == nil {
		return rec
	}
	rec.History = appendHistory(rec.History, HistoryRow{
		ID: rec.Pending.ID, Kind: rec.Pending.Kind, Outcome: "expired", At: now,
	})
	rec.Pending = nil
	_ = s.store.write(ctx, p, rec, time.UnixMilli(now))
	return rec
}

// etaHint: what to promise in the typing bubble — the median of the
// observed runs, but never slower than the most recent one (coach.js
// estimateMs). Nil without runs to read.
func (s *Service) etaHint(rec coachRecord) *int {
	var runs []int64
	for _, h := range rec.History {
		if h.DurationMS > 0 {
			runs = append(runs, h.DurationMS)
		}
	}
	if len(runs) == 0 {
		return nil
	}
	if len(runs) > 5 {
		runs = runs[len(runs)-5:]
	}
	sorted := append([]int64(nil), runs...)
	sort.Slice(sorted, func(i, j int) bool { return sorted[i] < sorted[j] })
	median := sorted[len(sorted)/2]
	last := runs[len(runs)-1]
	hint := median
	if last < hint {
		hint = last
	}
	v := int(hint)
	return &v
}

// ---------- decisions ----------

// ResolveRequest is the decision the client sends for one pending
// proposal: per-change accept/reject, or a dismissal whole.
type ResolveRequest struct {
	ID        string
	Accepted  []string
	Rejected  []string
	Dismissed bool
	// Schedule moves a created plan's week into the document (the card's
	// "add to my week" switch). Only meaningful for kind create.
	Schedule bool
}

// ResolveResult is what the decision did.
type ResolveResult struct {
	OK       bool `json:"ok"`
	Applied  int  `json:"applied"`
	Rejected int  `json:"rejected"`
}

// Resolve applies-or-drops the pending proposal and records the outcome.
// A decision names the proposal it is about: a late or resent one must not
// settle the next.
func (s *Service) Resolve(ctx context.Context, p Principal, req ResolveRequest) (ResolveResult, error) {
	rec, err := s.store.read(ctx, p)
	if err != nil {
		return ResolveResult{}, err
	}
	now := s.now()
	nowMS := fmtMs(now)
	if rec.Pending != nil && rec.Pending.ExpiresAt != 0 && rec.Pending.ExpiresAt < nowMS {
		rec = s.archiveExpired(ctx, p, rec, nowMS)
	}
	if rec.Pending == nil || (req.ID != "" && rec.Pending.ID != req.ID) {
		return ResolveResult{OK: true}, nil
	}
	pending := rec.Pending
	result := ResolveResult{OK: true}

	switch pending.Kind {
	case "create", "review":
		{
			applied, rejected, err := s.applyProposal(ctx, p, pending, req, now)
			if err != nil {
				return ResolveResult{}, err
			}
			result.Applied, result.Rejected = applied, rejected
		}
	case "debrief":
		{
			docSnap, err := s.Doc.Load(ctx, p)
			if err != nil {
				return ResolveResult{}, err
			}
			S := parseDoc(docSnap.Doc)
			RecordDebrief(S, pending, now)
			if err := s.writeCategories(ctx, p, docSnap.Rev, []string{"coach"}, S); err != nil {
				return ResolveResult{}, err
			}
			result.Applied, result.Rejected = 1, 0
		}
	case "toolplan":
		{
			// S5b: execute the accepted tool calls through the openGym
			// writer. The first error stops the run and the pending
			// stands, so the decision can be retried — the write path's
			// own guards (content dedupe, revision contract) make the
			// retry safe.
			applied, rejected, err := s.applyToolPlan(ctx, p, pending, req)
			if err != nil {
				return ResolveResult{}, err
			}
			result.Applied, result.Rejected = applied, rejected
		}
	default:
		{
			// ask / adapt: the decision is recorded; the card actions and the
			// running-session changes are the client's to apply. The proposal
			// asked beside rides back with the answer.
			result.Applied, result.Rejected = len(req.Accepted), len(req.Rejected)
		}
	}

	// The history row + the conversation line + the slot.
	if req.Dismissed {
		RecordDismissalDoc(s, ctx, p, pending, now)
		result.Applied, result.Rejected = 0, 0
	}
	rec2, err := s.store.read(ctx, p)
	if err != nil {
		return ResolveResult{}, err
	}
	outcome := "applied"
	if req.Dismissed {
		outcome = "dismissed"
	}
	rec2.History = appendHistory(rec2.History, HistoryRow{
		ID: pending.ID, Kind: pending.Kind, Outcome: outcome,
		Accepted: ptrInt(len(req.Accepted)), Rejected: ptrInt(len(req.Rejected)), At: nowMS,
	})
	// A read answer or a settled toolplan gives back the proposal it was
	// asked beside / displaced (S5b: a toolplan saved over a waiting
	// review returns it once the decision is made).
	if pending.Kind == "ask" || pending.Kind == "adapt" || pending.Kind == "toolplan" {
		if prev := waitingProposal(decodeProposal(pending.Prev), nowMS); prev != nil {
			rec2.Pending = prev
		} else {
			rec2.Pending = nil
		}
	} else {
		rec2.Pending = nil
	}
	chatKind := "applied"
	chatText := pending.Summary
	if req.Dismissed {
		chatKind = "dismissed"
		chatText = ""
	}
	s.writeChatLineRaw(p, chatKind, chatText, now)
	return result, s.store.write(ctx, p, rec2, now)
}

func decodeProposal(raw json.RawMessage) *Proposal {
	var out Proposal
	if len(raw) == 0 || json.Unmarshal(raw, &out) != nil {
		return nil
	}
	return &out
}

func ptrInt(v int) *int { return &v }

// applyProposal writes an applied create/review proposal into the engine
// document: snapshot first, mutate, write the touched categories over the
// revision read, retry once on a lost revision race.
func (s *Service) applyProposal(ctx context.Context, p Principal, pending *Proposal, req ResolveRequest, now time.Time) (int, int, error) {
	mutate := func(S map[string]any) (int, int, *ApplyResult, error) {
		switch pending.Kind {
		case "create":
			res, err := ApplyCreatedPlan(S, pending, req.Schedule, now)
			if err != nil {
				return 0, 0, res, err
			}
			return 1, 0, res, nil
		default:
			{
				applied, rejected, res, err := ApplyChangeSet(S, pending, req.Accepted, now)
				return applied, rejected, res, err
			}
		}
	}
	// Pre-apply snapshot of the unit of revert, from the document as it
	// stands before the write.
	docSnap, err := s.Doc.Load(ctx, p)
	if err != nil {
		return 0, 0, err
	}
	S := parseDoc(docSnap.Doc)
	preRoutines, _ := json.Marshal(S["routines"])
	preWeek, _ := json.Marshal(S["week"])
	applied, rejected, res, err := mutate(S)
	if err != nil {
		return 0, 0, err
	}
	if applied == 0 {
		// Nothing applied, but the decision still settled: the changes the
		// person did not accept are the rejected ones.
		return 0, rejected, nil
	}
	state := categoriesRaw(S, res.Touched)
	baseRev := docSnap.Rev
	wr, conf, err := s.Doc.Write(ctx, p, mustRaw(state), &baseRev)
	if err != nil {
		return 0, 0, err
	}
	if conf != nil {
		// The document moved under the apply: re-read, re-apply once (the
		// engine client's own pattern). A second conflict is honest.
		docSnap2, err := s.Doc.Load(ctx, p)
		if err != nil {
			return 0, 0, err
		}
		S2 := parseDoc(docSnap2.Doc)
		applied, rejected, res, err = mutate(S2)
		if err != nil {
			return 0, 0, err
		}
		if applied == 0 {
			return 0, 0, nil
		}
		preRoutines, _ = json.Marshal(S2["routines"])
		preWeek, _ = json.Marshal(S2["week"])
		state = categoriesRaw(S2, res.Touched)
		baseRev = docSnap2.Rev
		if wr, conf, err = s.Doc.Write(ctx, p, mustRaw(state), &baseRev); err != nil {
			return 0, 0, err
		} else if conf != nil {
			return 0, 0, errors.New("the plan moved twice during the apply; review it again")
		}
	}
	// The undo ring: one unit per applied proposal, capped (SNAPSHOT_MAX).
	label := "Before the Coach's changes"
	if pending.Kind == "create" {
		label = "Before the Coach's plan"
	}
	rec, err := s.store.read(ctx, p)
	if err != nil {
		return applied, rejected, nil
	}
	snap := Snapshot{
		At: fmtMs(now), ProposalID: pending.ID, Label: label,
		Routines: orJSONNull(preRoutines), Week: orJSONNull(preWeek),
	}
	if len(res.DayPlanDrops) > 0 {
		snap.DayPlanRestore = res.DayPlanDrops
	}
	if len(res.DayPlanIDsDrops) > 0 {
		snap.DayPlanIDsRestore = res.DayPlanIDsDrops
	}
	if res.ProgrammeRestore != nil {
		snap.ProgrammeRestore = res.ProgrammeRestore
	}
	rec.Snapshots = pushSnapshot(rec.Snapshots, snap)
	if err := s.store.write(ctx, p, rec, now); err != nil {
		return applied, rejected, err
	}
	_ = wr
	return applied, rejected, nil
}

func orJSONNull(b []byte) json.RawMessage {
	if len(b) == 0 {
		return json.RawMessage("null")
	}
	return b
}

// categoriesRaw collects the document categories an apply touched, as raw
// JSON — the engine's category isolation keeps every other category
// byte-identical.
func categoriesRaw(S map[string]any, touched map[string]bool) map[string]json.RawMessage {
	out := map[string]json.RawMessage{}
	for category := range touched {
		if v, ok := S[category]; ok {
			if b, err := json.Marshal(v); err == nil {
				out[category] = b
			}
		}
	}
	return out
}

func mustRaw(m map[string]json.RawMessage) json.RawMessage {
	b, err := json.Marshal(m)
	if err != nil {
		return json.RawMessage("{}")
	}
	return b
}

// writeCategories writes named categories of the document over a revision.
func (s *Service) writeCategories(ctx context.Context, p Principal, baseRev int, categories []string, S map[string]any) error {
	state := map[string]json.RawMessage{}
	for _, category := range categories {
		if v, ok := S[category]; ok {
			if b, err := json.Marshal(v); err == nil {
				state[category] = b
			}
		}
	}
	if len(state) == 0 {
		return nil
	}
	_, conf, err := s.Doc.Write(ctx, p, mustRaw(state), &baseRev)
	if err != nil {
		return err
	}
	if conf != nil {
		return errors.New("the document moved during the coach write")
	}
	return nil
}

// RecordDismissalDoc stamps a dismissal into the document (the decision
// log; a non-create dismissal also stamps lastReview, like theirs).
func RecordDismissalDoc(s *Service, ctx context.Context, p Principal, pending *Proposal, now time.Time) {
	docSnap, err := s.Doc.Load(ctx, p)
	if err != nil {
		return
	}
	S := parseDoc(docSnap.Doc)
	RecordDismissal(S, pending, now)
	_ = s.writeCategories(ctx, p, docSnap.Rev, []string{"coach"}, S)
}

// writeChatLineRaw is writeChatLine without the record (the resolve path
// already holds one).
func (s *Service) writeChatLineRaw(p Principal, kind, text string, now time.Time) {
	if strings.TrimSpace(text) == "" {
		return
	}
	ctx := context.Background()
	docSnap, err := s.Doc.Load(ctx, p)
	if err != nil {
		return
	}
	S := parseDoc(docSnap.Doc)
	coachBlock := CoachBlockOf(S)
	AppendChat(coachBlock, map[string]any{"role": "coach", "kind": kind, "text": cutRunes(text, 4000)}, now)
	_ = s.writeCategories(ctx, p, docSnap.Rev, []string{"coach"}, S)
}

// Undo puts the plan back the way it was before the last applied
// change-set (the unit of revert, FR-30/31). Workouts are untouched, and
// that is not an oversight: the log is what happened.
func (s *Service) Undo(ctx context.Context, p Principal) (bool, error) {
	rec, err := s.store.read(ctx, p)
	if err != nil {
		return false, err
	}
	if len(rec.Snapshots) == 0 {
		return false, nil
	}
	snap := rec.Snapshots[len(rec.Snapshots)-1]
	rec.Snapshots = rec.Snapshots[:len(rec.Snapshots)-1]

	docSnap, err := s.Doc.Load(ctx, p)
	if err != nil {
		return false, err
	}
	S := parseDoc(docSnap.Doc)
	var routines, week any
	_ = json.Unmarshal(snap.Routines, &routines)
	_ = json.Unmarshal(snap.Week, &week)
	S["routines"] = routines
	S["week"] = week
	touched := map[string]bool{"routines": true, "week": true}
	if len(snap.DayPlanRestore) > 0 {
		dayPlan := dmap(S["dayPlan"])
		if dayPlan == nil {
			dayPlan = map[string]any{}
		}
		for k, v := range snap.DayPlanRestore {
			dayPlan[k] = v
		}
		S["dayPlan"] = dayPlan
		touched["dayPlan"] = true
	}
	if len(snap.DayPlanIDsRestore) > 0 {
		ids := dmap(S["dayPlanIds"])
		if ids == nil {
			ids = map[string]any{}
		}
		for k, v := range snap.DayPlanIDsRestore {
			ids[k] = v
		}
		S["dayPlanIds"] = ids
		touched["dayPlanIds"] = true
	}
	if snap.ProgrammeRestore != nil {
		programmes := dmap(S["programmes"])
		if programmes == nil {
			programmes = map[string]any{}
		}
		id := snap.ProgrammeRestore.ID
		if len(snap.ProgrammeRestore.Prev) > 0 {
			var prev any
			_ = json.Unmarshal(snap.ProgrammeRestore.Prev, &prev)
			programmes[id] = prev
		} else if run := dmap(S["programme"]); run == nil || strOf(run["id"]) != id {
			delete(programmes, id)
		}
		S["programmes"] = programmes
		touched["programmes"] = true
	}
	RecordRevert(S, snap, s.now())
	touched["coach"] = true
	if err := s.writeCategories(ctx, p, docSnap.Rev, categoryList(touched), S); err != nil {
		return false, err
	}
	// Persist the popped ring (the rec read above already holds it).
	if err := s.store.write(ctx, p, rec, s.now()); err != nil {
		return false, err
	}
	return true, nil
}

func categoryList(touched map[string]bool) []string {
	var out []string
	for k := range touched {
		out = append(out, k)
	}
	sort.Strings(out)
	return out
}

// ---------- account disclosure ----------

// AccountInfo is the provider identity for the disclosure screen: who the
// coach talks to, and what it may read.
type AccountInfo struct {
	Provider   string   `json:"provider"`
	Model      string   `json:"model"`
	Host       string   `json:"host"`
	Categories []string `json:"categories"`
	Version    int      `json:"version"`
	// Configured is false when no provider is wired: the panel then says
	// "the Coach isn't configured" instead of offering triggers that 503.
	Configured bool `json:"configured"`
}

// Account answers the disclosure route.
func (s *Service) Account() AccountInfo {
	host := ""
	if u, err := url.Parse(s.AICfg.BaseURL); err == nil {
		host = u.Host
	}
	model := ""
	if s.Provider != nil {
		model = s.Provider.Model()
	}
	return AccountInfo{
		Provider:   "homelab-llm",
		Model:      model,
		Host:       host,
		Categories: DataCategories,
		Version:    1,
		Configured: s.Provider != nil && strings.TrimSpace(s.AICfg.BaseURL) != "" && s.Cfg.Enabled,
	}
}

// ---------- restart recovery ----------

// RecoverOrphans: a job that was running when the process died is not
// coming back. Say so plainly and let the user retry, rather than leaving
// a spinner that never resolves or silently re-running work that may
// already have cost them a provider call.
func (s *Service) RecoverOrphans(ctx context.Context) (int, error) {
	rows, err := s.DB.QueryContext(ctx, `
		SELECT household_id, owner_user_id, current_job FROM coach_records
		WHERE current_job IS NOT NULL`)
	if err != nil {
		return 0, err
	}
	type orphan struct {
		p   Principal
		job CurrentJob
	}
	var orphans []orphan
	for rows.Next() {
		var h, u string
		var current string
		if err := rows.Scan(&h, &u, &current); err != nil {
			rows.Close()
			return 0, err
		}
		var cj CurrentJob
		if json.Unmarshal([]byte(current), &cj) != nil {
			continue
		}
		orphans = append(orphans, orphan{p: Principal{UserID: u, HouseholdID: h}, job: cj})
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return 0, err
	}
	now := s.now()
	for _, o := range orphans {
		rec, err := s.store.read(ctx, o.p)
		if err != nil {
			return 0, err
		}
		if rec.CurrentJob == nil || rec.CurrentJob.ID != o.job.ID {
			continue
		}
		rec.History = appendHistory(rec.History, HistoryRow{
			ID: o.job.ID, Kind: o.job.Kind, Trigger: o.job.Trigger,
			Outcome: "failed", ErrorClass: "restart", At: fmtMs(now),
		})
		rec.CurrentJob = nil
		if err := s.store.write(ctx, o.p, rec, now); err != nil {
			return 0, err
		}
	}
	return len(orphans), nil
}
