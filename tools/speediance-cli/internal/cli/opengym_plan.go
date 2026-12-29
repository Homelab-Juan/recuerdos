package cli

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"github.com/spf13/cobra"

	"github.com/stozo04/speediance-cli/v2/internal/config"
	"github.com/stozo04/speediance-cli/v2/internal/opengym"
)

// newOpengymPlanCmd implements `opengym-plan` — the publish adapter's
// first link (ADR 0025 D3 E4): openGym's routines become the frozen plan
// JSON files `push <plan.json>` then publishes with the M13
// confirmed-publish rules. The reverse exercise index is the map read
// backwards (openGym catalogue ids -> Speediance library ids); openGym
// customs have no Speediance counterpart and are skipped, counted, never
// invented. Read-only against openGym: it writes only the plan files.
func newOpengymPlanCmd(app *App) *cobra.Command {
	var (
		url       string
		token     string
		mapPath   string
		outDir    string
		routine   string
		dryRun    bool
		engine    bool
		engineURL string
	)
	cmd := &cobra.Command{
		Use:   "opengym-plan",
		Short: "Convert openGym routines into Speediance plan JSON files",
		Long:  `Reads the openGym state document with a scoped token, converts each routine into the frozen plan JSON shape (push <plan.json> publishes it with exact preview + explicit confirm + create-only), and writes one file per routine into --out-dir. Exercises without a Speediance counterpart (openGym customs) are skipped and counted. --routine filters by id or name; --dry-run converts and reports without writing. With --engine the document is read from the Recuerdos engine's trainingdoc route (the ADR 0026 document store, behind the identity login) instead of the pod.`,
		Args:  cobra.NoArgs,
		RunE: runE(func(cmd *cobra.Command, _ []string) error {
			if url == "" {
				url = os.Getenv("OPENGYM_URL")
			}
			if url == "" {
				url = opengym.DefaultBaseURL
			}
			if engineURL == "" {
				engineURL = os.Getenv("RECUERDOS_URL")
			}
			if engineURL == "" {
				engineURL = opengym.DefaultEngineBaseURL
			}
			m, err := opengym.LoadMapping(mapPath)
			if err != nil {
				return withCode(ExitUsage, err)
			}
			idx, err := opengym.ReverseMap(m)
			if err != nil {
				return withCode(ExitUsage, err)
			}
			// The read target (ADR 0026 S5 close-out): the Recuerdos
			// engine owns the document — read it behind the identity
			// login — or the pod while it lives.
			var raw json.RawMessage
			if engine {
				cfg, cfgErr := app.resolveConfig()
				if cfgErr != nil {
					return cfgErr
				}
				if cfg.Email == "" || cfg.Password == "" {
					return withCode(ExitConfig, fmt.Errorf(
						"--engine logs into the Recuerdos server with the config credentials; "+
							"none resolved (a read-only build keeps them out — set %s/%s or config.json)",
						config.EnvEmail, config.EnvPassword))
				}
				ec := opengym.NewEngineClient(engineURL)
				if err := ec.Login(cmd.Context(), cfg.Email, cfg.Password); err != nil {
					return err
				}
				doc, err := ec.FetchState(cmd.Context())
				if err != nil {
					return err
				}
				raw = doc.Raw
			} else {
				if token == "" {
					token = os.Getenv("OPENGYM_TOKEN")
				}
				if token == "" {
					return withCode(ExitUsage, fmt.Errorf("--token or OPENGYM_TOKEN required (a scoped token with the plans category at apply)"))
				}
				pc := opengym.NewPushClient(url, token)
				doc, err := pc.Fetch(cmd.Context())
				if err != nil {
					return err
				}
				raw = doc.Raw
			}
			var state struct {
				Routines []opengym.OGRoutine `json:"routines"`
			}
			if len(raw) > 0 {
				if uerr := json.Unmarshal(raw, &state); uerr != nil {
					return fmt.Errorf("malformed openGym state document: %w", uerr)
				}
			}
			if routine != "" {
				filtered := make([]opengym.OGRoutine, 0, 1)
				for _, r := range state.Routines {
					if r.ID == routine || strings.EqualFold(strings.TrimSpace(r.Name), strings.TrimSpace(routine)) {
						filtered = append(filtered, r)
					}
				}
				state.Routines = filtered
			}
			plans, rep, err := opengym.BuildPlans(state.Routines, idx)
			if err != nil {
				return withCode(ExitUsage, err)
			}

			names := make([]string, 0, len(plans))
			for i, pl := range plans {
				name := slugPlanName(pl.Name)
				names = append(names, name+".plan.json")
				if dryRun {
					continue
				}
				if err := os.MkdirAll(outDir, 0o755); err != nil {
					return err
				}
				buf, merr := json.MarshalIndent(pl, "", "  ")
				if merr != nil {
					return merr
				}
				buf = append(buf, '\n')
				if werr := os.WriteFile(filepath.Join(outDir, name+".plan.json"), buf, 0o644); werr != nil {
					return werr
				}
				_ = i
			}
			verb := "written"
			if dryRun {
				verb = "would be written"
			}
			fprintf(cmd.ErrOrStderr(),
				"%d routine(s) -> %d plan file(s) %s in %s (%d set(s); %d exercise(s) skipped: no Speediance counterpart; %d empty routine(s)) — publish each with: push <file>\n",
				rep.Routines, rep.Built, verb, outDir, rep.Sets, rep.ExercisesSkipped, rep.SkippedEmpty)
			if len(names) > 0 {
				fprintf(cmd.ErrOrStderr(), "  %s\n", strings.Join(names, ", "))
			}
			return nil
		}),
	}
	cmd.Flags().StringVar(&url, "url", "", "openGym base URL (default OPENGYM_URL or the house instance)")
	cmd.Flags().StringVar(&token, "token", "", "scoped access token (default OPENGYM_TOKEN)")
	cmd.Flags().StringVar(&mapPath, "map", "", "exercise map JSON to use instead of the embedded one")
	cmd.Flags().StringVar(&outDir, "out-dir", ".", "write the plan JSON files here")
	cmd.Flags().StringVar(&routine, "routine", "", "convert only this routine (id or name)")
	cmd.Flags().BoolVar(&dryRun, "dry-run", false, "convert and report, write nothing")
	cmd.Flags().BoolVar(&engine, "engine", false,
		"read the Recuerdos engine (the ADR 0026 document store) instead of the openGym pod")
	cmd.Flags().StringVar(&engineURL, "engine-url", "",
		"Recuerdos engine base URL (default RECUERDOS_URL or the house instance)")
	return cmd
}

// slugPlanName is a filename-safe plan name: the same spelling the plan
// keeps inside the file, trimmed of path separators.
func slugPlanName(name string) string {
	s := strings.TrimSpace(name)
	if s == "" {
		return "plan"
	}
	repl := strings.NewReplacer("/", "-", " ", "-", ":", "-", "(", "", ")", "", "（", "", "）", "")
	s = repl.Replace(s)
	for strings.Contains(s, "--") {
		s = strings.ReplaceAll(s, "--", "-")
	}
	s = strings.Trim(s, "-")
	if s == "" {
		return "plan"
	}
	return s
}
