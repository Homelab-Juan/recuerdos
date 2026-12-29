package cli

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"strings"
	"time"

	"github.com/spf13/cobra"

	"github.com/stozo04/speediance-cli/v2/internal/api"
	"github.com/stozo04/speediance-cli/v2/internal/config"
	"github.com/stozo04/speediance-cli/v2/internal/opengym"
	"github.com/stozo04/speediance-cli/v2/internal/workout"
)

// newOpengymPushCmd implements `opengym-push` — the headless half of the
// bridge (ADR 0025 D3, E2b; ADR 0026 S2 retargets it): the same converted
// rows the CSV bridge emits become openGym's workout document and upsert
// into the target store over the revision it read — the Recuerdos engine
// with --engine (the ADR 0026 document owner), the pod otherwise. One
// conflict retry, provenance-note idempotency, openGym-only workouts
// preserved. Read-only against Speediance like every other M13 command;
// it writes only the target store.
func newOpengymPushCmd(app *App) *cobra.Command {
	var (
		url       string
		token     string
		mapPath   string
		unit      string
		days      int
		fromDate  string
		toDate    string
		dryRun    bool
		engine    bool
		engineURL string
	)
	cmd := &cobra.Command{
		Use:   "opengym-push",
		Short: "Upsert the training history into openGym's state document (headless)",
		Long:  `Converts the Speediance session history the same way opengym-export does, groups the rows into openGym's workout document (the importer's own session key: date|start-time|workout), and upserts it into the scoped state document: a matching speediance:<training_id> note replaces its workout but keeps openGym's id, new sessions are appended, and openGym-only workouts (manual, coach-created) are preserved. Custom exercises merge by name. A lost revision race re-reads, re-merges and retries once. Dry-run builds and reports without writing. With --engine the write goes to the Recuerdos engine's trainingdoc route (the ADR 0026 document store, behind the identity login) instead of the pod; the pod stays live through the server-side mirror until S3. The report names the target that was used.`,
		Args:  cobra.NoArgs,
		RunE: runE(func(cmd *cobra.Command, _ []string) error {
			unit = strings.ToLower(strings.TrimSpace(unit))
			if unit != "kg" && unit != "lbs" {
				return withCode(ExitUsage, fmt.Errorf("--unit must be kg or lbs"))
			}
			if (fromDate == "") != (toDate == "") {
				return withCode(ExitUsage, fmt.Errorf("--from and --to must be provided together"))
			}
			if url == "" {
				url = os.Getenv("OPENGYM_URL")
			}
			if url == "" {
				url = opengym.DefaultBaseURL
			}
			if token == "" {
				token = os.Getenv("OPENGYM_TOKEN")
			}
			if engineURL == "" {
				engineURL = os.Getenv("RECUERDOS_URL")
			}
			if engineURL == "" {
				engineURL = opengym.DefaultEngineBaseURL
			}
			client, cfg, err := app.apiClient(true)
			if err != nil {
				return err
			}
			ctx := cmd.Context()

			var ws []workout.Workout
			switch {
			case fromDate != "":
				from, perr := time.ParseInLocation(time.DateOnly, fromDate, time.Local)
				if perr != nil {
					return withCode(ExitUsage, fmt.Errorf("--from must be YYYY-MM-DD"))
				}
				to, perr := time.ParseInLocation(time.DateOnly, toDate, time.Local)
				if perr != nil || to.Before(from) {
					return withCode(ExitUsage, fmt.Errorf("--to must be YYYY-MM-DD and not before --from"))
				}
				ws, err = client.FetchWorkoutsRange(ctx, from, to)
			case days > 0:
				ws, err = client.FetchWorkouts(ctx, days)
			default:
				ws, err = client.FetchWorkoutsRange(ctx, opengym.AllHistoryStart, time.Now())
			}
			if err != nil {
				return err
			}

			m, err := opengym.LoadMapping(mapPath)
			if err != nil {
				return withCode(ExitUsage, err)
			}
			rows, _, err := opengym.ConvertAll(ctx, ws,
				func(ctx context.Context, w workout.Workout) (*workout.SessionDetail, error) {
					return client.ResolveSession(ctx, w.TrainingID, api.ModeForType(w.SessionType))
				}, m, unit)
			if err != nil {
				return err
			}
			app.saveToken(cfg, client)

			built, customs, rep0, err := opengym.BuildWorkouts(rows, time.Local)
			if err != nil {
				return err
			}

			// Dry-run needs no token: it builds from the cloud history and
			// reports what a push would write, without touching openGym.
			if dryRun {
				names := make([]string, 0, len(customs))
				for _, c := range customs {
					names = append(names, c.N)
				}
				fprintf(cmd.ErrOrStderr(),
					"%d workout(s) built from %d session(s), %d custom exercise(s): %s — dry run, nothing written\n",
					rep0.Built, len(ws), len(customs), strings.Join(names, ", "))
				return nil
			}

			// The write target (ADR 0026 S2): the Recuerdos engine — the
			// document's owner from S2 on — or the pod while it lives.
			if engine {
				return pushToEngine(cmd, engineURL, cfg, built, customs)
			}

			pc := opengym.NewPushClient(url, token)
			doc, err := pc.Fetch(ctx)
			if err != nil {
				return err
			}
			stored := opengym.Doc{}
			if len(doc.Raw) > 0 {
				if uerr := json.Unmarshal(doc.Raw, &stored); uerr != nil {
					return fmt.Errorf("malformed openGym state document: %w", uerr)
				}
			}
			merged, rep := opengym.MergeWorkouts(stored.Workouts, built, stored.CustomEx, customs)

			res, conflict, err := pc.Put(ctx, opengym.MarshalState(merged), doc.Rev, doc.Wid)
			if conflict {
				// Re-read, re-merge over whatever landed, retry once.
				doc, err = pc.Fetch(ctx)
				if err != nil {
					return err
				}
				stored = opengym.Doc{}
				if len(doc.Raw) > 0 {
					if uerr := json.Unmarshal(doc.Raw, &stored); uerr != nil {
						return fmt.Errorf("malformed openGym state document: %w", uerr)
					}
				}
				merged, rep = opengym.MergeWorkouts(stored.Workouts, built, stored.CustomEx, customs)
				res, conflict, err = pc.Put(ctx, opengym.MarshalState(merged), doc.Rev, doc.Wid)
				if err != nil {
					return err
				}
				if conflict {
					return fmt.Errorf("openGym revision conflict persisted after retry; run again")
				}
			} else if err != nil {
				return err
			}

			fprintf(cmd.ErrOrStderr(),
				"pod target %s: %d workout(s) built: %d upserted, %d added, %d preserved, %d custom exercise(s); rev %d -> %d (unchanged=%t)\n",
				url, rep.Built, rep.Upserted, rep.Added, rep.Preserved, rep.Customs, doc.Rev, res.Rev, res.Unchanged)
			return nil
		}),
	}
	cmd.Flags().StringVar(&url, "url", "", "openGym base URL (default OPENGYM_URL or the house instance)")
	cmd.Flags().StringVar(&token, "token", "", "scoped access token (default OPENGYM_TOKEN)")
	cmd.Flags().StringVar(&mapPath, "map", "", "exercise map JSON to use instead of the embedded one")
	cmd.Flags().StringVar(&unit, "unit", "kg", "weight unit of the Speediance account")
	cmd.Flags().IntVar(&days, "days", 0, "only sessions of the last N days")
	cmd.Flags().StringVar(&fromDate, "from", "", "only sessions from this date (YYYY-MM-DD)")
	cmd.Flags().StringVar(&toDate, "to", "", "only sessions to this date (YYYY-MM-DD)")
	cmd.Flags().BoolVar(&dryRun, "dry-run", false, "build and report, write nothing")
	cmd.Flags().BoolVar(&engine, "engine", false,
		"write to the Recuerdos engine (the ADR 0026 document store) instead of the openGym pod")
	cmd.Flags().StringVar(&engineURL, "engine-url", "",
		"Recuerdos engine base URL (default RECUERDOS_URL or the house instance)")
	return cmd
}

// pushToEngine is the --engine write target: log into the Recuerdos
// server with the config's credentials (the identity login route), read
// the engine document, merge by provenance note exactly like the pod
// path, and PUT the touched categories with baseRev. The engine answers
// 409 with the current revision; one re-read + re-merge + retry, the
// pod path's own rule.
func pushToEngine(cmd *cobra.Command, engineURL string, cfg *config.Config,
	built []opengym.DocWorkout, customs []opengym.DocCustomEx) error {
	if cfg.Email == "" || cfg.Password == "" {
		return withCode(ExitConfig, fmt.Errorf(
			"--engine logs into the Recuerdos server with the config credentials; "+
				"none resolved (a read-only build keeps them out — set %s/%s or config.json)",
			config.EnvEmail, config.EnvPassword))
	}
	ec := opengym.NewEngineClient(engineURL)
	ctx := cmd.Context()
	if err := ec.Login(ctx, cfg.Email, cfg.Password); err != nil {
		return err
	}
	doc, err := ec.FetchState(ctx)
	if err != nil {
		return err
	}
	stored := opengym.Doc{}
	if len(doc.Raw) > 0 {
		if uerr := json.Unmarshal(doc.Raw, &stored); uerr != nil {
			return fmt.Errorf("malformed engine state document: %w", uerr)
		}
	}
	merged, rep := opengym.MergeWorkouts(stored.Workouts, built, stored.CustomEx, customs)

	res, conflict, err := ec.PutState(ctx, opengym.MarshalState(merged), doc.Rev)
	if err != nil {
		return err
	}
	if conflict {
		doc, err = ec.FetchState(ctx)
		if err != nil {
			return err
		}
		stored = opengym.Doc{}
		if len(doc.Raw) > 0 {
			if uerr := json.Unmarshal(doc.Raw, &stored); uerr != nil {
				return fmt.Errorf("malformed engine state document: %w", uerr)
			}
		}
		merged, rep = opengym.MergeWorkouts(stored.Workouts, built, stored.CustomEx, customs)
		res, conflict, err = ec.PutState(ctx, opengym.MarshalState(merged), doc.Rev)
		if err != nil {
			return err
		}
		if conflict {
			return fmt.Errorf("engine revision conflict persisted after retry; run again")
		}
	}

	fprintf(cmd.ErrOrStderr(),
		"engine target %s: %d workout(s) built: %d upserted, %d added, %d preserved, %d custom exercise(s); rev %d -> %d (unchanged=%t)\n",
		engineURL, rep.Built, rep.Upserted, rep.Added, rep.Preserved, rep.Customs, doc.Rev, res.Rev, res.Unchanged)
	return nil
}
