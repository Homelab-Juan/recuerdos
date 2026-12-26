package cli

import (
	"encoding/json"
	"fmt"
	"time"

	"github.com/spf13/cobra"

	"github.com/stozo04/speediance-cli/v2/internal/workout"
)

// newWorkoutsCmd implements `workouts [--days N] [--json]` (GOAL.md §9.2).
func newWorkoutsCmd(app *App) *cobra.Command {
	var (
		days        int
		asJSON      bool
		providerRaw bool
		fromDate    string
		toDate      string
	)
	cmd := &cobra.Command{
		Use:   "workouts",
		Short: "List recent completed sessions",
		Args:  cobra.NoArgs,
		RunE: runE(func(cmd *cobra.Command, _ []string) error {
			if providerRaw && !asJSON {
				return withCode(ExitUsage, fmt.Errorf("--provider-raw requires --json"))
			}
			if (fromDate == "") != (toDate == "") {
				return withCode(ExitUsage, fmt.Errorf("--from and --to must be provided together"))
			}
			client, cfg, err := app.apiClient(true)
			if err != nil {
				return err
			}
			var ws []workout.Workout
			if fromDate != "" {
				from, parseErr := time.ParseInLocation(time.DateOnly, fromDate, time.Local)
				if parseErr != nil {
					return withCode(ExitUsage, fmt.Errorf("--from must be YYYY-MM-DD"))
				}
				to, parseErr := time.ParseInLocation(time.DateOnly, toDate, time.Local)
				if parseErr != nil || to.Before(from) {
					return withCode(ExitUsage, fmt.Errorf("--to must be YYYY-MM-DD and not before --from"))
				}
				ws, err = client.FetchWorkoutsRange(cmd.Context(), from, to)
			} else {
				ws, err = client.FetchWorkouts(cmd.Context(), days)
			}
			if err != nil {
				return err
			}
			app.saveToken(cfg, client)

			// Build a non-nil slice so an empty result encodes as [] (not null),
			// matching Python's json.dumps([]).
			rows := make([]workout.Summary, 0, len(ws))
			for _, w := range ws {
				rows = append(rows, w.Summary())
			}

			out := cmd.OutOrStdout()
			if asJSON {
				if providerRaw {
					rawRows := make([]json.RawMessage, 0, len(ws))
					for _, w := range ws {
						rawRows = append(rawRows, w.ProviderRaw)
					}
					return writeJSON(out, rawRows)
				}
				return writeJSON(out, rows)
			}
			if len(rows) == 0 {
				if fromDate != "" {
					fprintf(out, "No completed workouts from %s through %s.\n", fromDate, toDate)
				} else {
					fprintf(out, "No completed workouts in the last %d day(s).\n", days)
				}
				return nil
			}
			if fromDate != "" {
				fprintf(out, "Found %d session(s) from %s through %s:\n\n", len(rows), fromDate, toDate)
			} else {
				fprintf(out, "Found %d session(s) in the last %d day(s):\n\n", len(rows), days)
			}
			for _, r := range rows {
				date := "None"
				if r.Date != nil {
					date = *r.Date
				}
				fprintf(out, "  - %s  %s  -  %d min, %d kcal  (id %d)\n",
					date, r.Title, r.DurationSecs/60, r.Calories, r.TrainingID)
			}
			return nil
		}),
	}
	cmd.Flags().IntVar(&days, "days", 3, "look back this many days")
	cmd.Flags().BoolVar(&asJSON, "json", false, "machine-readable output")
	cmd.Flags().BoolVar(&providerRaw, "provider-raw", false, "emit original provider list rows (requires --json)")
	cmd.Flags().StringVar(&fromDate, "from", "", "inclusive start date (YYYY-MM-DD; requires --to)")
	cmd.Flags().StringVar(&toDate, "to", "", "inclusive end date (YYYY-MM-DD; requires --from)")
	return cmd
}
