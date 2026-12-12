package main

import (
	"bufio"
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"time"

	"golang.org/x/term"

	"recuerdos/internal/identity"
	"recuerdos/internal/platform"
)

// Admin CLI: host-local operator procedures. Passwords are collected
// interactively (no echo on a terminal) and are NEVER accepted as
// command-line arguments, flags, or environment variables. Run against
// the same data directory as the server while the server is stopped:
//
//	 recuerdos admin bootstrap        (empty database only)
//	 recuerdos admin reset-password <login>
//
// DATA_DIR selects the SQLite directory (or --data-dir <path>).

func adminDataDir(args []string) (dir string, rest []string, err error) {
	for i := 0; i < len(args); i++ {
		a := args[i]
		if a == "--data-dir" {
			if i+1 >= len(args) {
				return "", nil, errors.New("--data-dir requires a value")
			}
			dir = args[i+1]
			i++
			continue
		}
		if strings.HasPrefix(a, "--data-dir=") {
			dir = strings.TrimPrefix(a, "--data-dir=")
			continue
		}
		rest = append(rest, a)
	}
	if dir == "" {
		dir = os.Getenv("DATA_DIR")
	}
	if dir == "" {
		return "", nil, errors.New("DATA_DIR is not set: point it at the application data directory (the one containing recuerdos.sqlite) or pass --data-dir <path>")
	}
	return dir, rest, nil
}

func openAdminDB(dir string) (svc *identity.Service, closeFn func(), err error) {
	if err := os.MkdirAll(dir, 0o750); err != nil {
		return nil, nil, err
	}
	db, err := platform.OpenSQLite(filepath.Join(dir, "recuerdos.sqlite"))
	if err != nil {
		return nil, nil, err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	if err := platform.Migrate(ctx, db); err != nil {
		db.Close()
		return nil, nil, err
	}
	cfg := identity.DefaultConfig()
	return identity.NewService(db, cfg), func() { db.Close() }, nil
}

// readLine reads a visible prompt line (login, household name).
type lineReader struct{ r *bufio.Reader }

func (lr *lineReader) readVisible(prompt string, out io.Writer) (string, error) {
	fmt.Fprint(out, prompt)
	line, err := lr.r.ReadString('\n')
	if err != nil && line == "" {
		return "", err
	}
	return strings.TrimRight(line, "\r\n"), nil
}

// readPasswordInteractive reads a password with echo disabled when the
// input is a terminal; from a pipe (tests) it reads a line (no echo
// concern off-terminal). The returned string excludes the newline.
func readPasswordInteractive(in io.Reader, lr *lineReader, prompt string, out io.Writer) (string, error) {
	fmt.Fprint(out, prompt)
	if f, ok := in.(*os.File); ok && term.IsTerminal(int(f.Fd())) {
		b, err := term.ReadPassword(int(f.Fd()))
		fmt.Fprintln(out)
		if err != nil {
			return "", err
		}
		return string(b), nil
	}
	line, err := lr.r.ReadString('\n')
	if err != nil && line == "" {
		return "", err
	}
	return strings.TrimRight(line, "\r\n"), nil
}

func runAdmin(args []string, in io.Reader, out io.Writer) error {
	if len(args) == 0 {
		return errors.New("usage: recuerdos admin <bootstrap|reset-password <login>> [--data-dir <path>]")
	}
	cmd := args[0]
	switch cmd {
	case "bootstrap":
		dir, rest, err := adminDataDir(args[1:])
		if err != nil {
			return err
		}
		if len(rest) > 0 {
			return errors.New("bootstrap takes no positional arguments (passwords are never accepted as arguments)")
		}
		return adminBootstrap(dir, in, out)
	case "reset-password":
		dir, rest, err := adminDataDir(args[1:])
		if err != nil {
			return err
		}
		if len(rest) != 1 {
			return errors.New("usage: recuerdos admin reset-password <login> [--data-dir <path>] (password is prompted, never an argument)")
		}
		return adminResetPassword(dir, rest[0], in, out)
	default:
		return fmt.Errorf("unknown admin command %q", cmd)
	}
}

func promptPasswordTwice(in io.Reader, lr *lineReader, out io.Writer) (string, error) {
	pw1, err := readPasswordInteractive(in, lr, "Password: ", out)
	if err != nil {
		return "", err
	}
	pw2, err := readPasswordInteractive(in, lr, "Confirm password: ", out)
	if err != nil {
		return "", err
	}
	if pw1 != pw2 {
		return "", errors.New("passwords do not match")
	}
	return pw1, nil
}

func adminBootstrap(dir string, in io.Reader, out io.Writer) error {
	svc, closeFn, err := openAdminDB(dir)
	if err != nil {
		return err
	}
	defer closeFn()
	lr := &lineReader{r: bufio.NewReader(in)}
	login, err := lr.readVisible("Login identifier: ", out)
	if err != nil {
		return err
	}
	household, err := lr.readVisible("Household name (blank for 'Household'): ", out)
	if err != nil {
		return err
	}
	pw, err := promptPasswordTwice(in, lr, out)
	if err != nil {
		return err
	}
	_, _, err = svc.Bootstrap(context.Background(), login, household, pw)
	if err != nil {
		return err
	}
	fmt.Fprintln(out, "Bootstrap complete: initial owner created. Start the server and log in.")
	return nil
}

func adminResetPassword(dir, login string, in io.Reader, out io.Writer) error {
	svc, closeFn, err := openAdminDB(dir)
	if err != nil {
		return err
	}
	defer closeFn()
	lr := &lineReader{r: bufio.NewReader(in)}
	pw, err := promptPasswordTwice(in, lr, out)
	if err != nil {
		return err
	}
	if err := svc.AdminResetPassword(context.Background(), login, pw); err != nil {
		return err
	}
	fmt.Fprintln(out, "Password reset complete; all sessions revoked. Convey the new password to the user over a trusted channel.")
	return nil
}
