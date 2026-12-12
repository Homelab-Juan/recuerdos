// Command recuerdos is the single Go binary: API + embedded PWA.
package main

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"strconv"
	"syscall"
	"time"

	"path/filepath"

	"recuerdos/internal/api"
	"recuerdos/internal/platform"
	"recuerdos/internal/pocnotes"
	"recuerdos/internal/static"
)

func main() {
	if err := run(); err != nil {
		slog.Error("fatal", "error", err)
		os.Exit(1)
	}
}

func run() error {
	logger := slog.New(slog.NewJSONHandler(os.Stdout, &slog.HandlerOptions{Level: slog.LevelInfo}))
	slog.SetDefault(logger)

	port := os.Getenv("PORT")
	if port == "" {
		port = "8080"
	}
	if _, err := strconv.Atoi(port); err != nil {
		return errors.New("PORT must be numeric")
	}

	pocEnabled := os.Getenv("POC_DEV_MODE") == "1"
	if pocEnabled {
		logger.Warn("POC_DEV_MODE=1: demonstrator endpoints enabled; X-Poc-Principal is a harness, not authentication")
	}

	// DATA_DIR set -> durable SQLite store (migrations at startup,
	// single-instance/single-migrator). Unset -> in-memory dev store.
	var pocStore pocnotes.Store = pocnotes.NewMemoryStore()
	var ready api.ReadyFunc
	if dataDir := os.Getenv("DATA_DIR"); dataDir != "" {
		dbPath := filepath.Join(dataDir, "recuerdos.sqlite")
		db, err := platform.OpenSQLite(dbPath)
		if err != nil {
			return err
		}
		defer db.Close()
		migrateCtx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
		err = pocnotes.Migrate(migrateCtx, db)
		cancel()
		if err != nil {
			return err
		}
		pocStore = pocnotes.NewSQLiteStore(db)
		ready = func(r *http.Request) bool { return platform.Ping(r.Context(), db) }
		logger.Info("sqlite store ready", "path", dbPath)
	}

	srv := &api.Server{
		Logger:     logger,
		Static:     static.FS(),
		Ready:      ready,
		PocEnabled: pocEnabled,
		PocStore:   pocStore,
	}

	httpServer := &http.Server{
		Addr:              ":" + port,
		Handler:           srv.Handler(),
		ReadHeaderTimeout: 10 * time.Second,
	}

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	errCh := make(chan error, 1)
	go func() {
		logger.Info("recuerdos listening", "addr", httpServer.Addr)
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
