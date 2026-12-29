package cli

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"github.com/spf13/cobra"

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
		url     string
		token   string
		mapPath string
		outDir  string
		routine string
		dryRun  bool
	)
	cmd := &cobra.Command{
		Use:   "opengym-plan",
		Short: "Convert openGym routines into Speediance plan JSON files",
		Long:  `Reads the openGym state document with a scoped token, converts each routine into the frozen plan JSON shape (push <plan.json> publishes it with exact preview + explicit confirm + create-only), and writes one file per routine into --out-dir. Exercises without a Speediance counterpart (openGym customs) are skipped and counted. --routine filters by id or name; --dry-run converts and reports without writing.`,
		Args:  cobra.NoArgs,
		RunE: runE(func(cmd *cobra.Command, _ []string) error {
			if url == "" {
				url = os.Getenv("OPENGYM_URL")
			}
			if url == "" {
				url = opengym.DefaultBaseURL
			}
			if token == "" {
				token = os.Getenv("OPENGYM_TOKEN")
			}
			if token == "" {
				return withCode(ExitUsage, fmt.Errorf("--token or OPENGYM_TOKEN required (a scoped token with the plans category at apply)"))
			}
			m, err := opengym.LoadMapping(mapPath)
			if err != nil {
				return withCode(ExitUsage, err)
			}
			idx, err := opengym.ReverseMap(m)
			if err != nil {
				return withCode(ExitUsage, err)
			}
			pc := opengym.NewPushClient(url, token)
			doc, err := pc.Fetch(cmd.Context())
			if err != nil {
				return err
			}
			var state struct {
				Routines []opengym.OGRoutine `json:"routines"`
			}
			if len(doc.Raw) > 0 {
				if uerr := json.Unmarshal(doc.Raw, &state); uerr != nil {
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
