package training

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"time"
)

const (
	defaultCommandTimeout = 45 * time.Second
	timeoutExtended       = 3 * time.Minute
	maxStdoutBytes        = 16 << 20
	maxStderrBytes        = 8 << 10
)

// Binaries holds absolute, deployment-pinned executable paths.
type Binaries struct {
	Provision string
	Sync      string
	Publish   string
}

func (b Binaries) validate() error {
	for _, p := range []string{b.Provision, b.Sync, b.Publish} {
		if p == "" || !filepath.IsAbs(p) {
			return fmt.Errorf("%w: binary path must be absolute", ErrValidation)
		}
	}
	return nil
}

type runResult struct {
	Stdout []byte
	Stderr []byte
	Code   int
}

// run executes a capability-restricted binary with fixed argv, a strict
// environment allowlist and a clean working directory. No host environment is inherited.
func run(ctx context.Context, binary string, args, env []string, stdin []byte, timeout time.Duration) (runResult, error) {
	if timeout <= 0 {
		timeout = defaultCommandTimeout
	}
	ctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()

	cleanDir, err := os.MkdirTemp("", "speediance-run-*")
	if err != nil {
		return runResult{}, err
	}
	defer func() { _ = os.RemoveAll(cleanDir) }()

	cmd := exec.CommandContext(ctx, binary, args...) //nolint:gosec // absolute pinned path, fixed argv
	cmd.Dir = cleanDir
	cmd.Env = env
	if stdin != nil {
		cmd.Stdin = bytes.NewReader(stdin)
	}
	var out, errb bytes.Buffer
	outWriter := &limitedWriter{w: &out, max: maxStdoutBytes}
	errWriter := &limitedWriter{w: &errb, max: maxStderrBytes}
	cmd.Stdout = outWriter
	cmd.Stderr = errWriter
	err = cmd.Run()
	if outWriter.overflow {
		return runResult{}, fmt.Errorf("%w: subprocess output exceeded limit", ErrAPI)
	}
	if ctx.Err() != nil {
		return runResult{}, ctx.Err()
	}
	if err != nil {
		var ee *exec.ExitError
		if !errors.As(err, &ee) {
			return runResult{}, fmt.Errorf("%w: subprocess could not start", ErrAPI)
		}
		return runResult{Stdout: out.Bytes(), Stderr: errb.Bytes(), Code: ee.ExitCode()}, nil
	}
	return runResult{Stdout: out.Bytes(), Stderr: errb.Bytes(), Code: 0}, nil
}

type limitedWriter struct {
	w        *bytes.Buffer
	max      int
	overflow bool
}

func (l *limitedWriter) Write(p []byte) (int, error) {
	original := len(p)
	room := l.max - l.w.Len()
	if room <= 0 {
		l.overflow = true
		return original, nil
	}
	if len(p) > room {
		l.overflow = true
		p = p[:room]
	}
	_, err := l.w.Write(p)
	if err != nil {
		return 0, err
	}
	return original, nil
}

// strictEnv builds the complete child environment: no host variables are inherited.
// HOME/XDG_* point to fresh empty directories so no global config or token can be found.
func strictEnv(tokenPath, region, deviceType string, controlledDir string) []string {
	env := []string{
		"HOME=" + filepath.Join(controlledDir, "home"),
		"XDG_CONFIG_HOME=" + filepath.Join(controlledDir, "config"),
		"XDG_CACHE_HOME=" + filepath.Join(controlledDir, "cache"),
		"LC_ALL=C",
		"TZ=UTC",
	}
	if tokenPath != "" {
		env = append(env, "SPEEDIANCE_TOKEN_CACHE="+tokenPath)
	}
	if region != "" {
		env = append(env, "SPEEDIANCE_REGION="+region)
	}
	if deviceType != "" {
		env = append(env, "SPEEDIANCE_DEVICE_TYPE="+deviceType)
	}
	return env
}

func classifyExit(code int) error {
	switch code {
	case 0:
		return nil
	case 2:
		return ErrAuthExpired
	case 3:
		return ErrConflict
	case 4:
		return ErrAPI
	case 78:
		return ErrUnauthenticated
	default:
		return ErrAPI
	}
}
