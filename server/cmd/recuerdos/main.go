// Command recuerdos is the single Go binary: API + embedded PWA.
// Subcommands: (none) serve; `admin bootstrap` first-owner provisioning;
// `admin reset-password <login>` emergency host-local recovery.
package main

import (
	"context"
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
	Port             string
	DataDir          string
	Identity         identity.Config
	TrainingBinaries training.Binaries
	AI               ai.Config
	OpenGym          opengym.Config
	Coach            coach.Config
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
	return &appConfig{
		Port: port, DataDir: get("DATA_DIR"), Identity: cfg, AI: aiCfg, OpenGym: ogCfg, Coach: coachCfg,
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
	healthHandler := &health.Handler{
		Service:      healthIngest,
		Authenticate: healthDeviceSvc.Authenticate,
		Devices:      healthDeviceSvc,
		Reads:        healthReads,
		Cloud:        healthCloudSvc,
		Identity:     idSvc,
	}

	var trainingSvc *training.Service
	var trainingHandler *training.Handler
	if cfg.DataDir != "" {
		trainingSvc, err = training.NewService(db, &training.TokenStore{Dir: filepath.Join(cfg.DataDir, "secrets")}, cfg.TrainingBinaries)
		if err != nil {
			return err
		}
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
	aiSvc, err := ai.NewService(cfg.AI, trainingTools,
		&health.ToolRegistry{Reads: healthReads},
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
	// ADR 0025 E2: the openGym inbound feed — the house's weight pushed
	// into the embedded training plane's chart. Env-driven (config
	// fails closed at startup); an absent token leaves the route honest
	// 503 — an operator step, not a crash.
	if cfg.OpenGym.Token == "" {
		logger.Warn("OPENGYM_TOKEN unset: openGym feed inert, route answers 503")
	}
	ogClient := opengym.NewClient(cfg.OpenGym)
	// ADR 0026 S2: the engine owns the state document (D2); the pod is
	// the mirror target while it lives (D5). No token: the engine works,
	// the mirror skips silently, the startup seed does not run.
	docEngine := &opengym.DocEngine{DB: db}
	if cfg.OpenGym.Token != "" {
		docEngine.Mirror = &opengym.ClientMirror{Client: ogClient}
		// One-shot migration from the pod: seed the engine document from
		// the pod's state exactly once, under the webhook's owner-scope
		// rule (the sole membership, never guessed — ADR 0025 D4). An
		// unreachable pod or a wrong scope is an honest warning, never a
		// refused startup.
		seedCtx, seedCancel := context.WithTimeout(context.Background(), 30*time.Second)
		seed, serr := docEngine.SeedSolePrincipal(seedCtx, ogClient)
		seedCancel()
		switch {
		case serr != nil:
			logger.Warn("opengym engine seed from the pod failed", "error", serr)
		case seed.Seeded:
			logger.Info("opengym engine document seeded from the pod", "rev", seed.Rev)
		default:
			logger.Info("opengym engine seed skipped", "reason", seed.Skipped)
		}
	}
	opengymHandler := &opengym.Handler{
		Feed: &opengym.Feed{
			Client:  ogClient,
			Weights: &opengym.SQLWeightSource{DB: db},
		},
		Webhook: &opengym.WebhookReceiver{
			DB:     db,
			Secret: []byte(cfg.OpenGym.WebhookSecret),
		},
		Doc:      docEngine,
		Identity: idSvc,
	}

	// ADR 0026 S4: the coach pipeline over the engine document. The
	// provider is the foundation's homelab endpoint (pyroclast, ADR
	// 0019); without one the routes answer honestly 503 — an operator
	// step, never a mock proposal. Jobs interrupted by a restart are
	// marked failed here; the cadence + warmup tickers join the process
	// context below so shutdown cancels them.
	var coachHandler *coach.Handler
	if cfg.AI.BaseURL != "" {
		hp, hpErr := ai.NewHomelabProvider(cfg.AI)
		if hpErr != nil {
			return hpErr
		}
		coachSvc := coach.NewService(db, docEngine, coach.NewAIProvider(hp), cfg.AI, cfg.Coach, logger)
		coachHandler = &coach.Handler{Service: coachSvc, Identity: idSvc}
		if n, rerr := coachSvc.RecoverOrphans(context.Background()); rerr != nil {
			logger.Warn("coach orphan recovery failed", "error", rerr)
		} else if n > 0 {
			logger.Info("coach: cleared job(s) interrupted by restart", "count", n)
		}
		logger.Info("coach configured", "model", cfg.AI.Model, "enabled", cfg.Coach.Enabled)
	} else {
		logger.Warn("AI_PROVIDER_BASE_URL unset: coach inert, routes answer 503")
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
		return httpServer.Shutdown(shutdownCtx)
	}
}
