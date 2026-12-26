// Command recuerdos-provision performs the one-time Speediance account login
// for Recuerdos. It reads email/password/region from stdin only, writes no
// files, and emits only the resulting account identity and token on stdout.
package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"os/signal"
	"strings"

	"github.com/stozo04/speediance-cli/v2/internal/api"
)

const maxInputBytes = 64 << 10

type request struct {
	Email    string `json:"email"`
	Password string `json:"password"`
	Region   string `json:"region"`
}

type response struct {
	UserID string `json:"user_id"`
	Token  string `json:"token"`
	Region string `json:"region"`
}

var baseURLOverride string // test-only

func run() int { return runIO(os.Stdin, os.Stdout, os.Stderr) }

func runIO(in io.Reader, out, errOut io.Writer) int {
	data, err := io.ReadAll(io.LimitReader(in, maxInputBytes+1))
	defer wipe(data)
	if err != nil || len(data) > maxInputBytes {
		fmt.Fprintln(errOut, "recuerdos-provision: invalid input")
		return 1
	}
	var req request
	if err := json.Unmarshal(data, &req); err != nil {
		fmt.Fprintln(errOut, "recuerdos-provision: invalid JSON input")
		return 1
	}
	req.Email = strings.TrimSpace(req.Email)
	if req.Email == "" || len(req.Email) > 254 || !strings.Contains(req.Email, "@") ||
		req.Password == "" || len(req.Password) > 256 || !api.IsSupportedRegion(req.Region) {
		fmt.Fprintln(errOut, "recuerdos-provision: email, password and an exact supported region are required")
		return 1
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt)
	defer stop()

	client := api.New(api.Config{
		Region:   req.Region,
		Email:    req.Email,
		Password: req.Password,
		BaseURL:  baseURLOverride,
	})
	if err := client.Login(ctx); err != nil {
		client.ClearCredentials()
		req.Password = ""
		var ae *api.AuthError
		if errors.As(err, &ae) {
			fmt.Fprintln(errOut, "recuerdos-provision: authentication failed")
			return 2
		}
		fmt.Fprintln(errOut, "recuerdos-provision: login request failed")
		return 1
	}
	client.ClearCredentials()
	req.Password = ""
	tok := client.Token()
	if tok.Token == "" || tok.UserID == "" {
		fmt.Fprintln(errOut, "recuerdos-provision: incomplete login response")
		return 1
	}
	enc := json.NewEncoder(out)
	enc.SetEscapeHTML(false)
	if err := enc.Encode(response{UserID: tok.UserID, Token: tok.Token, Region: req.Region}); err != nil {
		return 1
	}
	return 0
}

func wipe(b []byte) {
	for i := range b {
		b[i] = 0
	}
}

func main() { os.Exit(run()) }
