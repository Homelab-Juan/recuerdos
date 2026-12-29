// warmup.go — keeps a local model's prefix cache warm, so nobody pays the
// cold start (ported from api/coach/warmup.js).
//
// The rules ride as a byte-identical system message precisely so pyroclast
// can reuse its KV prefix across jobs — but the cache only exists after
// something has sent that prefix once. Without this, the first review
// after a reboot quietly costs the cold read instead of a warm one.
//
// So: when the configured provider is a keyless compatible endpoint, send
// each chat prefix once at boot and then again every half hour. A warm ping
// is nearly free; a cold one does the expensive read exactly once, off
// anyone's clock. A keyed endpoint is a hosted API where the request is
// billed and the prefix cache is not ours to keep warm — it is left alone.
package coach

import (
	"context"
	"log/slog"
	"time"
)

const (
	warmupInterval = 30 * time.Minute
	warmupTimeout  = 10 * time.Minute
)

// The two kinds a chat runs day to day; `create` happens once per user
// and may pay cold. Review is deliberately LAST: with one live slot,
// it belongs to whatever ran most recently.
var warmupKinds = []string{"debrief", "review"}

// WarmOnce pings the debrief+review system prefixes. It never throws; a
// failed warmup is only a missed optimisation.
func (s *Service) WarmOnce(ctx context.Context) (ok bool, skipped bool) {
	if !s.Enabled() || s.Provider == nil {
		return false, true
	}
	// A keyed endpoint is not a model on this machine: pinging it costs
	// money and warms nothing.
	if s.AICfg.APIKey != "" {
		return false, true
	}
	for _, kind := range warmupKinds {
		parts, err := BuildPromptParts(kind, map[string]any{}, nil)
		if err != nil {
			return false, true
		}
		pingCtx, cancel := context.WithTimeout(ctx, warmupTimeout)
		t0 := time.Now()
		_, err = s.Provider.Complete(pingCtx, CompletionRequest{
			System:    parts.System,
			User:      `Reply with exactly {"coach_contract":1} and nothing else.`,
			MaxTokens: s.Cfg.MaxOutputTokens,
		})
		cancel()
		if err != nil {
			s.logger().Info("coach warmup: endpoint not reachable, will retry later",
				"kind", kind, "error", err)
			return false, false
		}
		// >5s means the prefix was actually (re)read — worth a line; a warm
		// ping is noise.
		if ms := time.Since(t0); ms > 5*time.Second {
			s.logger().Info("coach warmup: prefix cached", "kind", kind, "seconds", int(ms.Seconds()))
		}
	}
	return true, false
}

// StartWarmup: boot (after a settle) + every half hour.
func (s *Service) StartWarmup(ctx context.Context) {
	go func() {
		settle := time.NewTimer(5 * time.Second)
		select {
		case <-ctx.Done():
			settle.Stop()
			return
		case <-settle.C:
		}
		tick := time.NewTicker(warmupInterval)
		defer tick.Stop()
		for {
			func() {
				defer func() {
					if r := recover(); r != nil {
						slogDefault().Warn("coach warmup panicked", "panic", r)
					}
				}()
				_, _ = s.WarmOnce(ctx)
			}()
			select {
			case <-ctx.Done():
				return
			case <-tick.C:
			}
		}
	}()
}

func slogDefault() *slog.Logger { return slog.Default() }
