package config_test

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/RJuho/jokateko/internal/config"
)

func TestP2PConfigDefaultsAndEnvOverrides(t *testing.T) {
	t.Setenv(config.EnvP2PEnabled, "")
	// Ensure JOKATEKO_P2P_SIGNALING_URL is unset so default loading is tested cleanly,
	// while still restoring any inherited value via t.Setenv cleanup.
	t.Setenv(config.EnvP2PSignalingURL, "")
	if err := os.Unsetenv(config.EnvP2PSignalingURL); err != nil {
		t.Fatal(err)
	}

	dir := t.TempDir()
	cfg := config.Default(dir)

	if !cfg.P2P.Enabled {
		t.Error("expected P2P.Enabled to default to true")
	}
	if len(cfg.P2P.STUNServers) != 2 {
		t.Fatalf("expected 2 default STUN servers, got %v", cfg.P2P.STUNServers)
	}
	if cfg.P2P.SignalingURL != "https://signal.jokateko.dev" {
		t.Errorf("expected default SignalingURL %q, got %q", "https://signal.jokateko.dev", cfg.P2P.SignalingURL)
	}
	if !cfg.P2P.PushEnabled {
		t.Error("expected P2P.PushEnabled to default to true")
	}
	if cfg.P2P.PushSubject != "mailto:jokateko@localhost" {
		t.Errorf("expected default PushSubject, got %q", cfg.P2P.PushSubject)
	}

	// Verify P2P translation keys are present in default.toml
	for _, key := range []string{
		"p2p_remote_access", "p2p_modal_title", "p2p_rotate_code",
		"arial_p2p_modal", "arial_p2p_trigger", "arial_p2p_qr",
	} {
		if cfg.Translations[key] == "" {
			t.Errorf("missing expected default translation key %q", key)
		}
	}

	// Default load without overrides keeps P2P enabled and default signaling URL.
	loaded, err := config.Load(dir)
	if err != nil {
		t.Fatalf("config.Load default: %v", err)
	}
	if !loaded.P2P.Enabled {
		t.Error("expected config.Load to default P2P.Enabled to true")
	}
	if loaded.P2P.SignalingURL != "https://signal.jokateko.dev" {
		t.Errorf("expected config.Load default SignalingURL %q, got %q", "https://signal.jokateko.dev", loaded.P2P.SignalingURL)
	}

	// JOKATEKO_P2P_SIGNALING_URL="" explicitly clears the default signaling URL.
	t.Setenv(config.EnvP2PSignalingURL, "")
	loaded, err = config.Load(dir)
	if err != nil {
		t.Fatalf("config.Load with empty JOKATEKO_P2P_SIGNALING_URL: %v", err)
	}
	if loaded.P2P.SignalingURL != "" {
		t.Errorf("expected empty JOKATEKO_P2P_SIGNALING_URL to clear default, got %q", loaded.P2P.SignalingURL)
	}

	// JOKATEKO_P2P_ENABLED=false disables P2P.
	t.Setenv(config.EnvP2PEnabled, "false")
	loaded, err = config.Load(dir)
	if err != nil {
		t.Fatalf("config.Load with JOKATEKO_P2P_ENABLED=false: %v", err)
	}
	if loaded.P2P.Enabled {
		t.Error("expected JOKATEKO_P2P_ENABLED=false to disable P2P")
	}

	// JOKATEKO_P2P_ENABLED=0 also disables P2P.
	t.Setenv(config.EnvP2PEnabled, "0")
	loaded, err = config.Load(dir)
	if err != nil {
		t.Fatalf("config.Load with JOKATEKO_P2P_ENABLED=0: %v", err)
	}
	if loaded.P2P.Enabled {
		t.Error("expected JOKATEKO_P2P_ENABLED=0 to disable P2P")
	}

	// JOKATEKO_P2P_ENABLED=true and JOKATEKO_P2P_SIGNALING_URL override config.
	t.Setenv(config.EnvP2PEnabled, "true")
	t.Setenv(config.EnvP2PSignalingURL, "https://signal.example.com")
	loaded, err = config.Load(dir)
	if err != nil {
		t.Fatalf("config.Load with env overrides: %v", err)
	}
	if !loaded.P2P.Enabled {
		t.Error("expected JOKATEKO_P2P_ENABLED=true to enable P2P")
	}
	if loaded.P2P.SignalingURL != "https://signal.example.com" {
		t.Errorf("expected env signaling_url, got %q", loaded.P2P.SignalingURL)
	}
}

func TestP2PConfigTOMLAndValidation(t *testing.T) {
	t.Run("TOML enabled = false disables P2P cleanly", func(t *testing.T) {
		t.Setenv(config.EnvP2PEnabled, "")
		dir := t.TempDir()
		if err := os.MkdirAll(filepath.Join(dir, ".jokateko"), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(dir, ".jokateko", "config.toml"), []byte("[p2p]\nenabled = false\n"), 0o644); err != nil {
			t.Fatal(err)
		}
		loaded, err := config.Load(dir)
		if err != nil {
			t.Fatalf("config.Load with [p2p] enabled = false: %v", err)
		}
		if loaded.P2P.Enabled {
			t.Error("expected [p2p] enabled = false in config.toml to disable P2P")
		}
	})

	t.Run("valid TOML with TURN and loopback http signaling", func(t *testing.T) {
		dir := t.TempDir()
		tomlData := `
[p2p]
enabled = true
stun_servers = ["stun:stun.example.com:3478", "stuns:stun.example.com:5349"]
signaling_url = "http://127.0.0.1:8090"
push_enabled = false
push_subject = "https://jokateko.dev"

[[p2p.turn_servers]]
urls = ["turn:turn.example.com:3478?transport=udp", "turns:turn.example.com:5349"]
username = "jokateko"
credential_env = "JOKATEKO_TURN_SECRET"
`
		if err := os.MkdirAll(filepath.Join(dir, ".jokateko"), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(dir, ".jokateko", "config.toml"), []byte(tomlData), 0o644); err != nil {
			t.Fatal(err)
		}
		cfg, err := config.Load(dir)
		if err != nil {
			t.Fatalf("expected valid config, got: %v", err)
		}
		if !cfg.P2P.Enabled || cfg.P2P.PushEnabled {
			t.Errorf("unexpected flags: enabled=%v push=%v", cfg.P2P.Enabled, cfg.P2P.PushEnabled)
		}
		if len(cfg.P2P.TURNServers) != 1 || cfg.P2P.TURNServers[0].CredentialEnv != "JOKATEKO_TURN_SECRET" {
			t.Errorf("unexpected TURN config: %+v", cfg.P2P.TURNServers)
		}
	})

	t.Run("CFG-013 rejects invalid STUN URLs", func(t *testing.T) {
		root := t.TempDir()
		for _, bad := range []string{"", "http://stun.example.com", "turn:turn.example.com", "stun:"} {
			cfg := config.Default(root)
			cfg.P2P.STUNServers = []string{bad}
			if err := config.Validate(cfg, root); err == nil || !strings.Contains(err.Error(), "CFG-013") {
				t.Errorf("stun %q: expected CFG-013, got %v", bad, err)
			}
		}
	})

	t.Run("CFG-013 rejects invalid TURN entries", func(t *testing.T) {
		root := t.TempDir()
		cases := []config.TURNServerConfig{
			{URLs: nil, Username: "u", CredentialEnv: "VALID_ENV"},
			{URLs: []string{"stun:bad.example"}, Username: "u", CredentialEnv: "VALID_ENV"},
			{URLs: []string{"turn:ok.example"}, Username: "", CredentialEnv: "VALID_ENV"},
			{URLs: []string{"turn:ok.example"}, Username: "u", CredentialEnv: ""},
			{URLs: []string{"turn:ok.example"}, Username: "u", CredentialEnv: "123BAD"},
			{URLs: []string{"turn:ok.example"}, Username: "u", CredentialEnv: "has-dash"},
		}
		for i, tc := range cases {
			cfg := config.Default(root)
			cfg.P2P.TURNServers = []config.TURNServerConfig{tc}
			if err := config.Validate(cfg, root); err == nil || !strings.Contains(err.Error(), "CFG-013") {
				t.Errorf("case %d (%+v): expected CFG-013, got %v", i, tc, err)
			}
		}
	})

	t.Run("CFG-013 validates signaling_url scheme and loopback restriction", func(t *testing.T) {
		root := t.TempDir()
		for _, okURL := range []string{
			"",
			"https://signal.jokateko.dev",
			"http://127.0.0.1:8090",
			"http://localhost:8090",
			"http://[::1]:8090",
		} {
			cfg := config.Default(root)
			cfg.P2P.SignalingURL = okURL
			if err := config.Validate(cfg, root); err != nil {
				t.Errorf("valid signaling_url %q rejected: %v", okURL, err)
			}
		}
		for _, badURL := range []string{
			"http://signal.example.com",
			"http://192.168.1.5:8090",
			"ws://localhost:8090",
			"://broken",
		} {
			cfg := config.Default(root)
			cfg.P2P.SignalingURL = badURL
			if err := config.Validate(cfg, root); err == nil || !strings.Contains(err.Error(), "CFG-013") {
				t.Errorf("bad signaling_url %q: expected CFG-013, got %v", badURL, err)
			}
		}
	})

	t.Run("CFG-013 validates push_subject", func(t *testing.T) {
		root := t.TempDir()
		for _, okSubj := range []string{"", "mailto:ops@example.com", "https://jokateko.dev"} {
			cfg := config.Default(root)
			cfg.P2P.PushSubject = okSubj
			if err := config.Validate(cfg, root); err != nil {
				t.Errorf("valid push_subject %q rejected: %v", okSubj, err)
			}
		}
		for _, badSubj := range []string{"http://jokateko.dev", "ops@example.com", "mailto:", "https://"} {
			cfg := config.Default(root)
			cfg.P2P.PushSubject = badSubj
			if err := config.Validate(cfg, root); err == nil || !strings.Contains(err.Error(), "CFG-013") {
				t.Errorf("bad push_subject %q: expected CFG-013, got %v", badSubj, err)
			}
		}
	})
}
