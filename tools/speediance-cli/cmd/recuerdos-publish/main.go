// Command recuerdos-publish publishes a Recuerdos-authored training plan to a
// Speediance account using a preloaded session token. It never logs in, never
// writes files, and accepts a single fixed request from stdin.
package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"os/signal"
	"strconv"
	"strings"
	"time"

	"github.com/stozo04/speediance-cli/v2/internal/api"
	"github.com/stozo04/speediance-cli/v2/internal/auth"
	"github.com/stozo04/speediance-cli/v2/internal/template"
)

const (
	maxInputBytes = 1 << 20
	exitFailure   = 1
	exitAuth      = 2
	exitSchedule  = 3
	exitAPI       = 4
)

type request struct {
	Region string        `json:"region"`
	DryRun bool          `json:"dry_run"`
	Date   string        `json:"date"`
	Plan   template.Plan `json:"plan"`
}

type publishResult struct {
	TemplateCode  string  `json:"template_code"`
	ScheduledDate *string `json:"scheduled_date"`
}

var baseURLOverride string // test-only

func main() { os.Exit(run()) }

func run() int { return runIO(os.Stdin, os.Stdout, os.Stderr, os.Getenv) }

func runIO(in io.Reader, out, errOut io.Writer, getenv func(string) string) int {
	tokenPath := strings.TrimSpace(getenv("SPEEDIANCE_TOKEN_CACHE"))
	if tokenPath == "" {
		fmt.Fprintln(errOut, "recuerdos-publish: token cache path required")
		return exitFailure
	}
	deviceType := 1
	if raw := strings.TrimSpace(getenv("SPEEDIANCE_DEVICE_TYPE")); raw != "" {
		n, err := strconv.Atoi(raw)
		if err != nil || n < 1 {
			fmt.Fprintln(os.Stderr, "recuerdos-publish: invalid device type")
			return exitFailure
		}
		deviceType = n
	}

	data, err := io.ReadAll(io.LimitReader(in, maxInputBytes+1))
	if err != nil || len(data) > maxInputBytes {
		fmt.Fprintln(errOut, "recuerdos-publish: invalid input")
		return exitFailure
	}
	var req request
	if err := json.Unmarshal(data, &req); err != nil {
		fmt.Fprintln(errOut, "recuerdos-publish: invalid JSON input")
		return exitFailure
	}
	if !api.IsSupportedRegion(req.Region) || strings.TrimSpace(req.Plan.Name) == "" || len(req.Plan.Exercises) == 0 {
		fmt.Fprintln(errOut, "recuerdos-publish: region, plan name and exercises are required")
		return exitFailure
	}
	day, err := parseDay(req.Date, time.Now())
	if err != nil {
		fmt.Fprintln(errOut, "recuerdos-publish: invalid schedule date")
		return exitFailure
	}

	tok, _, err := auth.Load(tokenPath)
	if err != nil || tok.Empty() || tok.UserID == "" {
		fmt.Fprintln(errOut, "recuerdos-publish: valid preloaded token required")
		return exitAuth
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt)
	defer stop()

	client := api.New(api.Config{
		Region:   req.Region,
		Token:    tok,
		ReadOnly: true,
		BaseURL:  baseURLOverride,
	})
	if req.DryRun {
		payload, err := template.BuildPayload(ctx, client, req.Plan.Name, req.Plan.Exercises, deviceType)
		if err != nil {
			return classifyPublishErr(errOut, err)
		}
		return writeResult(out, errOut, map[string]any{"payload": payload}, 0)
	}

	created, err := template.CreateTemplate(ctx, client, req.Plan.Name, req.Plan.Exercises, deviceType)
	if err != nil {
		return classifyPublishErr(errOut, err)
	}
	var code string
	if err := json.Unmarshal(created, &code); err != nil || code == "" {
		fmt.Fprintln(errOut, "recuerdos-publish: incomplete create response")
		return exitAPI
	}
	res := publishResult{TemplateCode: code}
	if day != "" {
		if err := client.ReserveTemplate(ctx, code, day, deviceType); err != nil {
			_ = writeResult(out, errOut, res, 0)
			fmt.Fprintln(errOut, "recuerdos-publish: template created but calendar reservation failed")
			return exitSchedule
		}
		res.ScheduledDate = &day
	}
	return writeResult(out, errOut, res, 0)
}

func parseDay(raw string, now time.Time) (string, error) {
	if raw == "" {
		return "", nil
	}
	d, err := time.Parse(time.DateOnly, raw)
	if err != nil {
		return "", err
	}
	y, m, day := now.Date()
	if d.Before(time.Date(y, m, day, 0, 0, 0, 0, time.Local)) {
		return "", fmt.Errorf("past date")
	}
	return d.Format(time.DateOnly), nil
}

func classifyPublishErr(errOut io.Writer, err error) int {
	var ae *api.AuthError
	if errors.As(err, &ae) {
		fmt.Fprintln(errOut, "recuerdos-publish: authentication failed")
		return exitAuth
	}
	var ape *api.APIError
	if errors.As(err, &ape) {
		fmt.Fprintln(errOut, "recuerdos-publish: upstream API rejected the request")
		return exitAPI
	}
	fmt.Fprintln(errOut, "recuerdos-publish: publish request failed")
	return exitFailure
}

func writeResult(out, errOut io.Writer, v any, code int) int {
	enc := json.NewEncoder(out)
	enc.SetEscapeHTML(false)
	if err := enc.Encode(v); err != nil {
		fmt.Fprintln(errOut, "recuerdos-publish: output failed")
		return exitFailure
	}
	return code
}
