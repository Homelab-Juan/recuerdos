// Command recuerdos is the single Go binary: API + embedded PWA.
// Subcommands: (none) serve; `admin bootstrap` first-owner provisioning;
// `admin reset-password <login>` emergency host-local recovery.
package main

import (
	"context"
	"encoding/base64"
	"errors"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"time"

	"recuerdos/internal/ai"
	"recuerdos/internal/api"
	"recuerdos/internal/coach"
	"recuerdos/internal/finance"
	"recuerdos/internal/health"
	"recuerdos/internal/identity"
	"recuerdos/internal/opengym"
	"recuerdos/internal/platform"
	"recuerdos/internal/pocnotes"
	"recuerdos/internal/static"
	"recuerdos/internal/training"
)

func main() {
	if len(os.Args) > 1 && os.Args[1] == "admin" {
		if err := runAdmin(os.Args[2:], os.Stdin, os.Stdout); err != nil {
			slog.Error("admin command failed", "error", err)
			os.Exit(1)
		}
		return
	}
	if len(os.Args) > 1 {
		slog.Error("unknown command", "usage", "recuerdos [admin bootstrap|admin reset-password <login>]")
		os.Exit(2)
	}
	if err := run(); err != nil {
		slog.Error("fatal", "error", err)
		os.Exit(1)
	}
}

// appConfig is the process configuration parsed from the environment.
type appConfig struct {
	Port                  string
	DataDir               string
	Identity              identity.Config
	TrainingBinaries      training.Binaries
	TrainingCredentialKey [][]byte
	AI                    ai.Config
	OpenGym               opengym.Config
	Coach                 coach.Config
}

// parseConfig builds and validates the process config from the
// environment (via lookup, for testability). Production fails closed:
// POC_DEV_MODE=1 or COOKIE_SECURE=false with APP_ENV=production (the
// default) refuse startup.
func parseConfig(lookup func(string) (string, bool)) (*appConfig, error) {
	get := func(name string) string {
		v, _ := lookup(name)
		return v
	}
	getBool := func(name string, def bool) (bool, error) {
		v, ok := lookup(name)
		if !ok || strings.TrimSpace(v) == "" {
			return def, nil
		}
		switch strings.ToLower(strings.TrimSpace(v)) {
		case "1", "true", "yes":
			return true, nil
		case "0", "false", "no":
			return false, nil
		default:
			return def, errors.New(name + " must be a boolean (1/0/true/false)")
		}
	}
	getDur := func(name string, def time.Duration) (time.Duration, error) {
		v := strings.TrimSpace(get(name))
		if v == "" {
			return def, nil
		}
		d, err := time.ParseDuration(v)
		if err != nil {
			return def, errors.New(name + " must be a Go duration (e.g. 336h, 24h)")
		}
		return d, nil
	}

	port := get("PORT")
	if port == "" {
		port = "8080"
	}
	if _, err := strconv.Atoi(port); err != nil {
		return nil, errors.New("PORT must be numeric")
	}
	env := strings.ToLower(strings.TrimSpace(get("APP_ENV")))
	if env == "" {
		env = identity.EnvProduction
	}
	pocEnabled, err := getBool("POC_DEV_MODE", false)
	if err != nil {
		return nil, err
	}
	// Cookie Secure defaults to true in production, false in
	// development/test (explicit COOKIE_SECURE always wins, then
	// production validation rejects false).
	isProd := env == identity.EnvProduction
	cookieSecure, err := getBool("COOKIE_SECURE", isProd)
	if err != nil {
		return nil, err
	}
	cfg := identity.DefaultConfig()
	cfg.Environment = env
	cfg.PocDevMode = pocEnabled
	cfg.CookieSecure = cookieSecure
	cfg.AppOrigin = strings.TrimSpace(get("APP_ORIGIN"))
	cfg.TrustProxy, err = getBool("TRUST_PROXY", false)
	if err != nil {
		return nil, err
	}
	if cfg.SessionIdleTTL, err = getDur("SESSION_IDLE_TTL", cfg.SessionIdleTTL); err != nil {
		return nil, err
	}
	if cfg.SessionAbsoluteTTL, err = getDur("SESSION_ABSOLUTE_TTL", cfg.SessionAbsoluteTTL); err != nil {
		return nil, err
	}
	if cfg.SessionRotationEvery, err = getDur("SESSION_ROTATION_INTERVAL", cfg.SessionRotationEvery); err != nil {
		return nil, err
	}
	if cfg.InvitationTTL, err = getDur("INVITATION_TTL", cfg.InvitationTTL); err != nil {
		return nil, err
	}
	if cfg.RecoveryTTL, err = getDur("RECOVERY_TTL", cfg.RecoveryTTL); err != nil {
		return nil, err
	}
	if err := cfg.Validate(); err != nil {
		return nil, err
	}
	aiCfg, err := ai.ConfigFromEnv(lookup)
	if err != nil {
		return nil, err
	}
	ogCfg, err := opengym.ConfigFromEnv(lookup)
	if err != nil {
		return nil, err
	}
	coachCfg, err := coach.ConfigFromEnv(lookup)
	if err != nil {
		return nil, err
	}
	pathOr := func(key, fallback string) string {
		v := strings.TrimSpace(get(key))
		if v == "" {
			return fallback
		}
		return v
	}
	parseKey := func(name string) ([]byte, error) {
		raw := strings.TrimSpace(get(name))
		if raw == "" {
			return nil, nil
		}
		key, err := base64.StdEncoding.DecodeString(raw)
		if err != nil {
			return nil, errors.New(name + " must be a base64-encoded 32-byte key")
		}
		if len(key) != 32 {
			return nil, errors.New(name + " must decode to exactly 32 bytes")
		}
		return key, nil
	}
	currentKey, err := parseKey("SPEEDIANCE_CREDENTIAL_KEY")
	if err != nil {
		return nil, err
	}
	previousKey, err := parseKey("SPEEDIANCE_CREDENTIAL_KEY_PREVIOUS")
	if err != nil {
		return nil, err
	}
	if previousKey != nil && currentKey == nil {
		return nil, errors.New("SPEEDIANCE_CREDENTIAL_KEY must be set when SPEEDIANCE_CREDENTIAL_KEY_PREVIOUS is set")
	}
	var credentialKeys [][]byte
	if currentKey != nil {
		credentialKeys = append(credentialKeys, currentKey)
	}
	if previousKey != nil {
		credentialKeys = append(credentialKeys, previousKey)
	}
	return &appConfig{
		TrainingCredentialKey: credentialKeys,
		Port:                  port, DataDir: get("DATA_DIR"), Identity: cfg, AI: aiCfg, OpenGym: ogCfg, Coach: coachCfg,
		TrainingBinaries: training.Binaries{
			Provision: pathOr("SPEEDIANCE_PROVISION_BIN", "/usr/local/bin/recuerdos-provision"),
			Sync:      pathOr("SPEEDIANCE_SYNC_BIN", "/usr/local/bin/speediance-sync"),
			Publish:   pathOr("SPEEDIANCE_PUBLISH_BIN", "/usr/local/bin/recuerdos-publish"),
		},
	}, nil
}

func run() error {
	cfg, err := parseConfig(os.LookupEnv)
	if err != nil {
		return err
	}
	logger := slog.New(slog.NewJSONHandler(os.Stdout, &slog.HandlerOptions{Level: slog.LevelInfo}))
	slog.SetDefault(logger)

	if cfg.Identity.PocDevMode {
		logger.Warn("POC_DEV_MODE=1 (non-production only): demonstrator endpoints enabled; X-Poc-Principal is a harness, not authentication")
	}
	if !cfg.Identity.CookieSecure {
		logger.Warn("session cookies will NOT have the Secure attribute (non-production config only)")
	}

	// DATA_DIR set -> durable SQLite store (migrations at startup,
	// single-instance/single-migrator). Unset -> ephemeral in-memory
	// database (auth data lost on restart; bootstrap impossible).
	dbPath := ":memory:"
	if cfg.DataDir != "" {
		if err := os.MkdirAll(cfg.DataDir, 0o750); err != nil {
			return err
		}
		dbPath = filepath.Join(cfg.DataDir, "recuerdos.sqlite")
	} else {
		logger.Warn("DATA_DIR unset: using ephemeral in-memory database; set DATA_DIR for durable accounts, sessions and households")
	}
	db, err := platform.OpenSQLite(dbPath)
	if err != nil {
		return err
	}
	defer db.Close()
	migrateCtx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	err = platform.Migrate(migrateCtx, db)
	cancel()
	if err != nil {
		return err
	}
	logger.Info("sqlite store ready", "path", dbPath)

	idSvc := identity.NewService(db, cfg.Identity)
	_ = idSvc.CleanupExpiredSessions(context.Background())
	finSvc := finance.NewService(db, idSvc)
	// M10.6 health: production SQLite repository + real device
	// credential resolver only (no mock authenticator path exists).
	healthRepo := health.NewSQLiteRepository(db)
	healthDeviceSvc := health.NewDeviceService(db)
	healthIngest := &health.IngestService{Repo: healthRepo}
	// ADR 0016: OkOK cloud secrets live in 0600 files outside
	// SQLite (data dir); ephemeral in-memory store only when no
	// data dir is configured (same posture as the DB itself).
	var healthSecrets health.SecretStore
	if cfg.DataDir != "" {
		healthSecrets = &health.FileSecretStore{Dir: filepath.Join(cfg.DataDir, "secrets", "okok")}
	} else {
		healthSecrets = health.NewMemorySecretStore()
		logger.Warn("DATA_DIR unset: OkOK cloud credentials kept in memory only")
	}
	healthCloudSvc := health.NewCloudService(db, healthSecrets, healthIngest)
	healthReads := health.NewReadService(db)
	// ADR 0035 v2 health events (additive route + owner-scoped reads).
	healthEvents := health.NewEventsService(db)
	healthHandler := &health.Handler{
		Service:      healthIngest,
		Authenticate: healthDeviceSvc.Authenticate,
		Devices:      healthDeviceSvc,
		Reads:        healthReads,
		Cloud:        healthCloudSvc,
		Events:       healthEvents,
		Identity:     idSvc,
	}

	var trainingSvc *training.Service
	var trainingHandler *training.Handler
	if cfg.DataDir != "" {
		trainingSvc, err = training.NewService(db, &training.TokenStore{Dir: filepath.Join(cfg.DataDir, "secrets")}, cfg.TrainingBinaries)
		if err != nil {
			return err
		}
		credStore, err := training.NewCredentialStore(filepath.Join(cfg.DataDir, "secrets"), cfg.TrainingCredentialKey...)
		if err != nil {
			return err
		}
		trainingSvc.Credentials = credStore
		idSvc.OnMembershipRevoked = trainingSvc.RevokeOwner
		trainingHandler = &training.Handler{Service: trainingSvc, Identity: idSvc}
	} else {
		logger.Warn("DATA_DIR unset: Speediance connection and Training persistence disabled")
	}

	// Slice 2a AI foundation (ADR 0019): the deterministic baseline is
	// always available; the homelab provider activates only when
	// AI_PROVIDER_BASE_URL is configured. Training tools bind when
	// training is persisted; without them the service answers honestly.
	// Declared as the interface type so an absent registry is a true
	// nil interface, not a typed nil (Slice 2a review H1).
	var trainingTools ai.ToolProvider
	if trainingSvc != nil {
		trainingTools = &training.ToolRegistry{Service: trainingSvc}
	}
	// ADR 0026 S5a: the openGym tool surface over the engine document,
	// always wired — the engine answers honestly "no state" for a profile
	// that never synced. The write tools' exposure belongs to the
	// orchestrator's proposal-and-confirmation design (S5b), not to this
	// wiring; the registry carries the whole catalog from the day the
	// router plans it.
	docEngine := &opengym.DocEngine{DB: db}
	// Hoisted so the coach's resolve can apply accepted tool calls
	// through the SAME registry (S5b): one catalog, one writer.
	ogTools := &opengym.ToolRegistry{Engine: docEngine}
	aiSvc, err := ai.NewService(cfg.AI, trainingTools,
		&health.ToolRegistry{Reads: healthReads},
		ogTools,
		&ai.InsightStore{DB: db}, &ai.PlanStore{DB: db}, logger)
	if err != nil {
		return err
	}
	aiHandler := &ai.Handler{Service: aiSvc, Identity: idSvc}
	if cfg.AI.BaseURL != "" {
		logger.Info("ai homelab provider configured", "model", cfg.AI.Model, "enabled", cfg.AI.Enabled)
	}

	var pocStore pocnotes.Store = pocnotes.NewMemoryStore()
	if cfg.DataDir != "" {
		pocStore = pocnotes.NewSQLiteStore(db)
	}
	// ADR 0026 S5 close-out: the feed targets the engine — the E2a weight
	// seam (health store -> engine document) keeps its merge logic and
	// only its store changes. The pod-facing seams retired with it: the
	// mirror and the seed at S3's end (the pod document froze at the
	// seed, rev 11), the scoped-token client and the webhook receiver
	// now — the pod itself retires with the close-out. The opengym
	// package keeps those seams as tested records. (docEngine is built
	// above, with the AI tool surface that reads the same document.)
	opengymHandler := &opengym.Handler{
		Feed: &opengym.Feed{
			Client:  opengym.NewEngineTokenAPI(docEngine),
			Weights: &opengym.SQLWeightSource{DB: db},
		},
		Doc:      docEngine,
		Identity: idSvc,
	}

	// ADR 0026 S4: the coach pipeline over the engine document. The
	// provider is the foundation's homelab endpoint (pyroclast, ADR
	// 0019). Without one the service is built with a nil provider and
	// the routes answer honestly 503 ("The Coach isn't configured on
	// this instance") — an operator step, never a mock proposal and
	// never a bare 404 from a missing route. Jobs interrupted by a
	// restart are marked failed here; the cadence + warmup tickers join
	// the process context below so shutdown cancels them.
	var coachHandler *coach.Handler
	var coachProvider coach.Provider
	// Hoisted so the harness runtime (ADR 0027 M1a) reuses the SAME
	// provider seam: one endpoint configuration, two consumers.
	var homelabProvider *ai.HomelabProvider
	if cfg.AI.BaseURL != "" {
		hp, hpErr := ai.NewHomelabProvider(cfg.AI)
		if hpErr != nil {
			return hpErr
		}
		homelabProvider = hp
		coachProvider = coach.NewAIProvider(hp)
	}
	coachSvc := coach.NewService(db, docEngine, coachProvider, cfg.AI, cfg.Coach, logger)
	coachHandler = &coach.Handler{Service: coachSvc, Identity: idSvc}
	// ADR 0026 S5b: the orchestrator's two ends, wired
	// unconditionally — provider-less included, because the router plans
	// deterministically: that is exactly how the e2e boot exercises the
	// loop. The foundation saves write-tool plans through the coach's
	// pending slot (the S4 decision door), and the coach's resolve
	// applies the accepted calls through the SAME openGym registry the
	// router planned against. One catalog, one writer.
	aiSvc.ToolPlans = coach.NewToolPlanSink(coachSvc)
	coachSvc.ToolWriter = ogTools
	if n, rerr := coachSvc.RecoverOrphans(context.Background()); rerr != nil {
		logger.Warn("coach orphan recovery failed", "error", rerr)
	} else if n > 0 {
		logger.Info("coach: cleared job(s) interrupted by restart", "count", n)
	}
	if coachProvider != nil {
		logger.Info("coach configured", "model", cfg.AI.Model, "enabled", cfg.Coach.Enabled)
	} else {
		logger.Warn("AI_PROVIDER_BASE_URL unset: coach inert, routes answer 503")
	}

	// ADR 0027 M1a: the personal AI harness. Its own bounded-FIFO
	// runtime — the coach scheduler stays independent and uncoordinated
	// (owner decision 2026-12-30). The homelab provider is reused when
	// configured AND enabled (ask.go's gate); otherwise the runtime
	// refuses runs honestly with 503 while conversations keep working.
	// The domain tool registries are the SAME seams the ask path uses
	// (positive allowlists; write tools stay unexposed until M13).
	harnessStore := &ai.HarnessStore{DB: db}
	var harnessProvider ai.ToolLoopProvider
	if homelabProvider != nil && cfg.AI.Enabled {
		harnessProvider = homelabProvider
	}
	harnessRT, harnessErr := ai.NewRuntime(harnessStore, harnessProvider,
		trainingTools, &health.ToolRegistry{Reads: healthReads}, cfg.AI, logger)
	if harnessErr != nil {
		return harnessErr
	}
	// M6 (ADR 0027 D4): the MCP client plane — process state over the
	// owner's allowlist (migration 00026, runtime config, no restart).
	// An empty allowlist is the honest default: no MCP tools, the core
	// catalog unaffected. The plane is set once, before runs start.
	harnessRT.SetMCPPlane(ai.NewMCPPlane(logger))
	harnessHandler := &ai.HarnessHandler{Runtime: harnessRT, Identity: idSvc}
	// Runs left queued/running by a previous process are marked
	// interrupted here — say so plainly rather than leaving a spinner
	// that never resolves (same posture as the coach's recovery above).
	if n, rerr := harnessRT.RecoverOrphans(context.Background()); rerr != nil {
		logger.Warn("harness orphan recovery failed", "error", rerr)
	} else if n > 0 {
		logger.Info("harness: marked run(s) interrupted by restart", "count", n)
	}
	if harnessRT.Enabled() {
		logger.Info("ai harness configured", "model", cfg.AI.Model,
			"concurrency", cfg.AI.HarnessConcurrency)
	} else {
		logger.Warn("ai harness provider-less: conversations work, runs refuse 503")
	}

	ready := func(r *http.Request) bool { return platform.Ping(r.Context(), db) }

	srv := &api.Server{
		Logger:     logger,
		Static:     static.FS(),
		Ready:      ready,
		PocEnabled: cfg.Identity.PocDevMode,
		PocStore:   pocStore,
		Identity:   idSvc,
		Finance:    finSvc,
		Health:     healthHandler,
		Training:   trainingHandler,
		AI:         aiHandler,
		OpenGym:    opengymHandler,
		Coach:      coachHandler,
		Harness:    harnessHandler,
		// ADR 0025 D2: the PWA's CSP frame-src names the embedded plane.
		OpenGymFrameOrigin: cfg.OpenGym.BaseURL,
	}

	httpServer := &http.Server{
		Addr:              ":" + cfg.Port,
		Handler:           srv.Handler(),
		ReadHeaderTimeout: 10 * time.Second,
	}

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()
	if coachHandler != nil {
		coachHandler.Service.StartCadence(ctx, 60*time.Second)
		coachHandler.Service.StartWarmup(ctx)
	}
	errCh := make(chan error, 1)
	go func() {
		logger.Info("recuerdos listening", "addr", httpServer.Addr, "env", cfg.Identity.Environment)
		if err := httpServer.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			errCh <- err
		}
		close(errCh)
	}()

	select {
	case err := <-errCh:
		return err
	case <-ctx.Done():
		logger.Info("shutting down")
		shutdownCtx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
		defer cancel()
		if err := httpServer.Shutdown(shutdownCtx); err != nil {
			return err
		}
		// Harness graceful shutdown: in-flight runs commit their
		// outcomes within a bounded window; runs still going when the
		// window elapses are marked interrupted at the next boot
		// (RecoverOrphans) — the honest bound, never an infinite wait.
		harnessDone := make(chan struct{})
		go func() { harnessRT.Wait(); close(harnessDone) }()
		harnessCtx, harnessCancel := context.WithTimeout(context.Background(), 10*time.Second)
		select {
		case <-harnessDone:
		case <-harnessCtx.Done():
			logger.Warn("harness: shutdown window elapsed with runs in flight")
		}
		harnessCancel()
		return nil
	}
}
