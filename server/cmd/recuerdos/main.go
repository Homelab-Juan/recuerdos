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

	"recuerdos/internal/api"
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

	srv := &api.Server{
		Logger:     logger,
		Static:     static.FS(),
		PocEnabled: pocEnabled,
		PocStore:   pocnotes.NewMemoryStore(), // replaced by the SQLite store in slice 3 when DATA_DIR is set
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
