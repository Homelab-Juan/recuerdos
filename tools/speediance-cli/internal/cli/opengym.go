package cli

import (
	"context"
	"fmt"
	"os"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/spf13/cobra"

	"github.com/stozo04/speediance-cli/v2/internal/api"
	"github.com/stozo04/speediance-cli/v2/internal/opengym"
	"github.com/stozo04/speediance-cli/v2/internal/workout"
)

// newOpengymExportCmd implements `opengym-export` — the Speediance→openGym
// bridge: the training history as openGym's generic CSV import dialect.
// Read-only against Speediance (the M13 sync invariant); it writes only the
// --out file (or stdout), never the working directory.
func newOpengymExportCmd(app *App) *cobra.Command {
	var (
		outPath  string
		mapPath  string
		unit     string
		days     int
		fromDate string
		toDate   string
		dryRun   bool
	)
	cmd := &cobra.Command{
		Use:   "opengym-export",
		Short: "Export the training history as an openGym import CSV",
		Long:  `Converts the Speediance session history into the generic CSV dialect openGym imports (Settings → Data & backup → Import from another app). One row per logged set; totals-only sessions (freestyle Free Lift, rowing/ski totals) become one summary row each. Mapped exercise names carry openGym catalogue ids; unmapped names import as custom exercises. Every workout note carries speediance:<training_id> so Recuerdos can dedup. The import is day-idempotent: re-exporting only adds new days.`,
		Args:  cobra.NoArgs,
		RunE: runE(func(cmd *cobra.Command, _ []string) error {
			unit = strings.ToLower(strings.TrimSpace(unit))
			if unit != "kg" && unit != "lbs" {
				return withCode(ExitUsage, fmt.Errorf("--unit must be kg or lbs"))
			}
			if (fromDate == "") != (toDate == "") {
				return withCode(ExitUsage, fmt.Errorf("--from and --to must be provided together"))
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
			rows, stats, err := opengym.ConvertAll(ctx, ws,
				func(ctx context.Context, w workout.Workout) (*workout.SessionDetail, error) {
					return client.ResolveSession(ctx, w.TrainingID, api.ModeForType(w.SessionType))
				}, m, unit)
			if err != nil {
				return err
			}
			app.saveToken(cfg, client)

			fprintf(cmd.ErrOrStderr(), "%s",
				exportReport(stats, len(ws), m, mapPath, unit, outPath, dryRun))
			if dryRun {
				return nil
			}
			if outPath == "" {
				return opengym.WriteCSV(cmd.OutOrStdout(), rows, unit)
			}
			f, err := os.Create(outPath)
			if err != nil {
				return err
			}
			werr := opengym.WriteCSV(f, rows, unit)
			cerr := f.Close()
			if werr != nil {
				return werr
			}
			return cerr
		}),
	}
	cmd.Flags().StringVar(&outPath, "out", "", "write the CSV here instead of stdout")
	cmd.Flags().StringVar(&mapPath, "map", "", "exercise map JSON to use instead of the embedded one")
	cmd.Flags().StringVar(&unit, "unit", "kg", "weight unit of the exported rows (kg or lbs — the Speediance account unit)")
	cmd.Flags().IntVar(&days, "days", 0, "export the last N days (0 = full history)")
	cmd.Flags().StringVar(&fromDate, "from", "", "export from YYYY-MM-DD (requires --to)")
	cmd.Flags().StringVar(&toDate, "to", "", "export through YYYY-MM-DD (requires --from)")
	cmd.Flags().BoolVar(&dryRun, "dry-run", false, "print the stats report and write nothing")
	return cmd
}

// exportReport renders the stderr report. stdout stays parseable (the CSV)
// and no secret reaches either stream (CLAWHUB_STANDARDS §3).
func exportReport(stats opengym.Stats, fetched int, m *opengym.Mapping, mapPath, unit, dest string, dryRun bool) string {
	kinds := make([]string, 0, len(stats.ByKind))
	for k, v := range stats.ByKind {
		if strings.TrimSpace(k) == "" {
			k = "(unknown)"
		}
		kinds = append(kinds, fmt.Sprintf("%s %d", k, v))
	}
	sort.Strings(kinds)

	var b strings.Builder
	fmt.Fprintf(&b, "opengym-export: fetched %d session(s)", fetched)
	if stats.Sessions > 0 {
		fmt.Fprintf(&b, ", resolved %d", stats.Sessions)
		if len(kinds) > 0 {
			fmt.Fprintf(&b, " (%s)", strings.Join(kinds, ", "))
		}
	}
	if stats.Failed > 0 {
		fmt.Fprintf(&b, ", %d failed", stats.Failed)
		if len(stats.FailedIDs) > 0 {
			ids := make([]string, 0, len(stats.FailedIDs))
			for _, id := range stats.FailedIDs {
				ids = append(ids, strconv.FormatInt(id, 10))
			}
			fmt.Fprintf(&b, " (ids %s)", strings.Join(ids, ", "))
		}
	}
	b.WriteString("\n")
	fmt.Fprintf(&b, "  %d set(s): %d rep, %d timed, %d vita; %d skipped; %d summary row(s)\n",
		stats.SetsReps+stats.SetsTimed+stats.SetsVita,
		stats.SetsReps, stats.SetsTimed, stats.SetsVita,
		stats.SetsSkipped, stats.SummaryRows)
	if stats.WatchRows > 0 {
		fmt.Fprintf(&b, "  %d watch/cardio record(s) → summary rows\n", stats.WatchRows)
	}
	if stats.FailedErr != "" {
		fmt.Fprintf(&b, "  first failure: %s\n", stats.FailedErr)
	}
	fmt.Fprintf(&b, "  %d distinct exercise(s): %d mapped, %d custom\n",
		stats.Exercises, stats.MappedExercises, stats.CustomExercises)
	fmt.Fprintf(&b, "  %d row(s), unit %s — ", stats.Rows, unit)
	switch {
	case dryRun:
		b.WriteString("dry run, nothing written")
	case dest != "":
		fmt.Fprintf(&b, "written to %s", dest)
	default:
		b.WriteString("written to stdout")
	}
	origin := "embedded map"
	if mapPath != "" {
		origin = "--map " + mapPath
	}
	fmt.Fprintf(&b, "\n  exercise map: %d mapped entr(ies), %s\n", m.MappedCount(), origin)
	return b.String()
}
