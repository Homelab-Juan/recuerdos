package training

import (
	"context"
	"os"
	"reflect"
	"strings"
	"testing"
	"time"
)

func TestStrictEnvIsAnAllowlist(t *testing.T) {
	for _, key := range []string{"SPEEDIANCE_EMAIL", "SPEEDIANCE_PASSWORD", "SPEEDIANCE_CONFIG", "HTTP_PROXY", "LD_PRELOAD", "PATH"} {
		t.Setenv(key, "host-secret")
	}
	env := strictEnv("/secrets/mapping/token.json", "EU", "2", "/controlled")
	want := []string{
		"HOME=/controlled/home",
		"XDG_CONFIG_HOME=/controlled/config",
		"XDG_CACHE_HOME=/controlled/cache",
		"LC_ALL=C",
		"TZ=UTC",
		"SPEEDIANCE_TOKEN_CACHE=/secrets/mapping/token.json",
		"SPEEDIANCE_REGION=EU",
		"SPEEDIANCE_DEVICE_TYPE=2",
	}
	if !reflect.DeepEqual(env, want) {
		t.Fatalf("child env = %#v, want %#v", env, want)
	}
	if strings.Contains(strings.Join(env, "\n"), "host-secret") {
		t.Fatal("host environment value inherited")
	}
}

func TestRunUsesChildEnvironmentAndSeparatesOutput(t *testing.T) {
	if os.Getenv("TRAINING_RUN_HELPER") == "1" {
		if os.Getenv("SPEEDIANCE_PASSWORD") != "" || os.Getenv("HOST_SENTINEL") != "" {
			_, _ = os.Stderr.WriteString("environment leaked")
			os.Exit(7)
		}
		_, _ = os.Stdout.WriteString("stdout-only")
		_, _ = os.Stderr.WriteString("stderr-only")
		os.Exit(0)
	}
	t.Setenv("HOST_SENTINEL", "not-inherited")
	bin, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	env := append(strictEnv("", "", "", t.TempDir()), "TRAINING_RUN_HELPER=1")
	res, err := run(context.Background(), bin, []string{"-test.run=^TestRunUsesChildEnvironmentAndSeparatesOutput$"}, env, nil, time.Second*10)
	if err != nil {
		t.Fatal(err)
	}
	if res.Code != 0 || string(res.Stdout) != "stdout-only" || string(res.Stderr) != "stderr-only" {
		t.Fatalf("result = code %d stdout %q stderr %q", res.Code, res.Stdout, res.Stderr)
	}
}
