package main

import (
	"bytes"
	json "encoding/json/v2"
	"errors"
	"flag"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

var update = flag.Bool("update", false, "rewrite the golden files in testdata/golden")

func testConfig(t *testing.T, srcPath string) config {
	t.Helper()
	tmp := t.TempDir()
	return config{
		srcPath:         srcPath,
		claudePath:      filepath.Join(tmp, ".mcp.json"),
		antigravityPath: filepath.Join(tmp, ".agents", "mcp_config.json"),
	}
}

// TestGolden generates testdata/src/mcp-src.json and compares both outputs
// with testdata/golden. Run `go test ./cmd/genmcp -update` to refresh them.
func TestGolden(t *testing.T) {
	cfg := testConfig(t, filepath.Join("testdata", "src", "mcp-src.json"))
	if err := run(cfg, false, false, io.Discard); err != nil {
		t.Fatal(err)
	}

	outputs := []struct {
		name   string
		path   string
		golden string
	}{
		{"claude", cfg.claudePath, filepath.Join("testdata", "golden", "claude.json")},
		{"antigravity", cfg.antigravityPath, filepath.Join("testdata", "golden", "antigravity.json")},
	}

	for _, o := range outputs {
		got, err := os.ReadFile(o.path)
		if err != nil {
			t.Fatal(err)
		}
		if *update {
			if err := os.MkdirAll(filepath.Dir(o.golden), 0o755); err != nil {
				t.Fatal(err)
			}
			if err := os.WriteFile(o.golden, got, 0o644); err != nil {
				t.Fatal(err)
			}
		}
		want, err := os.ReadFile(o.golden)
		if err != nil {
			t.Fatalf("%v (run with -update to create it)", err)
		}
		if string(got) != string(want) {
			t.Errorf("%s output differs from %s:\n--- got\n%s\n--- want\n%s", o.name, o.golden, got, want)
		}
		if !bytes.HasSuffix(got, []byte("\n")) {
			t.Errorf("%s output missing trailing newline", o.name)
		}
		if bytes.Contains(got, []byte(`\u0026`)) {
			t.Errorf("%s output unexpectedly HTML-escaped '&'", o.name)
		}
	}

	claudeBytes, err := os.ReadFile(cfg.claudePath)
	if err != nil {
		t.Fatal(err)
	}
	agBytes, err := os.ReadFile(cfg.antigravityPath)
	if err != nil {
		t.Fatal(err)
	}

	// Verify key cross-tool schema transformations explicitly.
	claudeStr := string(claudeBytes)
	agStr := string(agBytes)
	if !strings.Contains(claudeStr, `"headersHelper"`) {
		t.Error("claude output must keep headersHelper")
	}
	if strings.Contains(agStr, `"headersHelper"`) {
		t.Error("antigravity output must strip headersHelper")
	}
	if !strings.Contains(agStr, `"serverUrl": "https://api.example.com/mcp?mode=read&lang=en"`) {
		t.Error("antigravity output must rename url to serverUrl without escaping '&'")
	}
	if strings.Contains(claudeStr, `"serverUrl"`) {
		t.Error("claude output must not contain serverUrl")
	}
	if strings.Contains(claudeStr, `"AntigravityOnly"`) || !strings.Contains(agStr, `"AntigravityOnly"`) {
		t.Error("AntigravityOnly must appear only in antigravity output")
	}
	if !strings.Contains(claudeStr, `"ClaudeOnly"`) || strings.Contains(agStr, `"ClaudeOnly"`) {
		t.Error("ClaudeOnly must appear only in claude output")
	}
}

func TestCheck(t *testing.T) {
	srcPath := filepath.Join("testdata", "src", "mcp-src.json")

	t.Run("non-strict before generate passes and does not write files", func(t *testing.T) {
		cfg := testConfig(t, srcPath)
		var out bytes.Buffer
		if err := run(cfg, true, false, &out); err != nil {
			t.Fatalf("non-strict check before generate: %v", err)
		}
		want := "6 MCP servers valid (no generated files on disk)\n"
		if out.String() != want {
			t.Errorf("stdout = %q, want %q", out.String(), want)
		}
		for _, p := range []string{cfg.claudePath, cfg.antigravityPath} {
			if _, err := os.Stat(p); !errors.Is(err, os.ErrNotExist) {
				t.Errorf("check must not create %s (stat err: %v)", p, err)
			}
		}
	})

	t.Run("non-strict before generate still validates invalid source", func(t *testing.T) {
		tmp := t.TempDir()
		badSrc := filepath.Join(tmp, "bad.json")
		if err := os.WriteFile(badSrc, []byte(`{"mcpServers":{"Bad":{"type":"sse","url":"https://example.com"}}}`), 0o644); err != nil {
			t.Fatal(err)
		}
		cfg := testConfig(t, badSrc)
		if err := run(cfg, true, false, io.Discard); err == nil || !strings.Contains(err.Error(), "unsupported transport") {
			t.Fatalf("want unsupported transport error, got %v", err)
		}
	})

	t.Run("strict before generate reports both missing paths", func(t *testing.T) {
		cfg := testConfig(t, srcPath)
		err := run(cfg, true, true, io.Discard)
		if err == nil {
			t.Fatal("want missing error in strict mode, got nil")
		}
		for _, want := range []string{
			"missing: " + cfg.claudePath,
			"missing: " + cfg.antigravityPath,
			"just mcp-sync",
		} {
			if !strings.Contains(err.Error(), want) {
				t.Errorf("error missing %q:\n%v", want, err)
			}
		}
	})

	t.Run("generate and full check lifecycle", func(t *testing.T) {
		cfg := testConfig(t, srcPath)

		var genOut bytes.Buffer
		if err := run(cfg, false, false, &genOut); err != nil {
			t.Fatalf("generate: %v", err)
		}
		if !strings.Contains(genOut.String(), "generated 6 MCP servers") {
			t.Errorf("unexpected generate output: %q", genOut.String())
		}

		// Verify no leftover temp files in either output directory.
		for _, dir := range []string{filepath.Dir(cfg.claudePath), filepath.Dir(cfg.antigravityPath)} {
			entries, err := os.ReadDir(dir)
			if err != nil {
				t.Fatal(err)
			}
			for _, e := range entries {
				if strings.HasSuffix(e.Name(), ".tmp") {
					t.Errorf("leftover temp file in %s: %s", dir, e.Name())
				}
			}
		}

		// Both non-strict and strict checks pass after generate.
		for _, strict := range []bool{false, true} {
			var out bytes.Buffer
			if err := run(cfg, true, strict, &out); err != nil {
				t.Fatalf("check(strict=%v) after generate: %v", strict, err)
			}
			if out.String() != "6 MCP servers up to date\n" {
				t.Errorf("check(strict=%v) stdout = %q, want %q", strict, out.String(), "6 MCP servers up to date\n")
			}
		}

		// Drift in Claude file only.
		if err := os.WriteFile(cfg.claudePath, []byte("{}\n"), 0o644); err != nil {
			t.Fatal(err)
		}
		err := run(cfg, true, false, io.Discard)
		if err == nil || !strings.Contains(err.Error(), "out of date: "+cfg.claudePath) {
			t.Fatalf("want out of date for claudePath, got %v", err)
		}
		if strings.Contains(err.Error(), cfg.antigravityPath) {
			t.Errorf("should not report up-to-date antigravityPath: %v", err)
		}

		// Regenerate, then drift in Antigravity file only.
		if err := run(cfg, false, false, io.Discard); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(cfg.antigravityPath, []byte("{}\n"), 0o644); err != nil {
			t.Fatal(err)
		}
		err = run(cfg, true, false, io.Discard)
		if err == nil || !strings.Contains(err.Error(), "out of date: "+cfg.antigravityPath) {
			t.Fatalf("want out of date for antigravityPath, got %v", err)
		}
		if strings.Contains(err.Error(), cfg.claudePath) {
			t.Errorf("should not report up-to-date claudePath: %v", err)
		}

		// Drift in both files reports both.
		if err := os.WriteFile(cfg.claudePath, []byte("{}\n"), 0o644); err != nil {
			t.Fatal(err)
		}
		err = run(cfg, true, false, io.Discard)
		if err == nil || !strings.Contains(err.Error(), "out of date: "+cfg.claudePath) || !strings.Contains(err.Error(), "out of date: "+cfg.antigravityPath) {
			t.Fatalf("want both out of date errors, got %v", err)
		}
	})

	t.Run("partial presence", func(t *testing.T) {
		cases := []struct {
			name        string
			removePath  func(cfg config) string
			presentPath func(cfg config) string
		}{
			{
				name:        "only claude exists",
				removePath:  func(cfg config) string { return cfg.antigravityPath },
				presentPath: func(cfg config) string { return cfg.claudePath },
			},
			{
				name:        "only antigravity exists",
				removePath:  func(cfg config) string { return cfg.claudePath },
				presentPath: func(cfg config) string { return cfg.antigravityPath },
			},
		}

		for _, tc := range cases {
			t.Run(tc.name, func(t *testing.T) {
				cfg := testConfig(t, srcPath)
				if err := run(cfg, false, false, io.Discard); err != nil {
					t.Fatal(err)
				}
				missing := tc.removePath(cfg)
				present := tc.presentPath(cfg)
				if err := os.Remove(missing); err != nil {
					t.Fatal(err)
				}

				// Non-strict validates the existing file and skips the missing one.
				var out bytes.Buffer
				if err := run(cfg, true, false, &out); err != nil {
					t.Fatalf("non-strict check with partial presence: %v", err)
				}
				if out.String() != "6 MCP servers up to date\n" {
					t.Errorf("stdout = %q, want %q", out.String(), "6 MCP servers up to date\n")
				}
				if _, err := os.Stat(missing); !errors.Is(err, os.ErrNotExist) {
					t.Errorf("non-strict check must not recreate %s", missing)
				}

				// Strict reports the missing file and not the up-to-date one.
				err := run(cfg, true, true, io.Discard)
				if err == nil || !strings.Contains(err.Error(), "missing: "+missing) {
					t.Fatalf("strict check: want missing %s, got %v", missing, err)
				}
				if strings.Contains(err.Error(), present) {
					t.Errorf("strict check must not report up-to-date %s: %v", present, err)
				}

				// Drift in the existing file is caught even in non-strict mode.
				if err := os.WriteFile(present, []byte("drifted\n"), 0o644); err != nil {
					t.Fatal(err)
				}
				err = run(cfg, true, false, io.Discard)
				if err == nil || !strings.Contains(err.Error(), "out of date: "+present) {
					t.Fatalf("non-strict drift check: want out of date %s, got %v", present, err)
				}
			})
		}
	})

	t.Run("output path is directory", func(t *testing.T) {
		cfg := testConfig(t, srcPath)
		if err := os.MkdirAll(cfg.claudePath, 0o755); err != nil {
			t.Fatal(err)
		}
		for _, strict := range []bool{false, true} {
			if err := run(cfg, true, strict, io.Discard); err == nil {
				t.Errorf("check(strict=%v) with directory at output path: want error, got nil", strict)
			}
		}
		if err := run(cfg, false, false, io.Discard); err == nil {
			t.Error("generate with directory at output path: want error, got nil")
		}
	})
}

func TestLoadSourceErrors(t *testing.T) {
	t.Run("missing source file", func(t *testing.T) {
		missing := filepath.Join(t.TempDir(), "does-not-exist.json")
		_, err := loadSource(missing)
		if err == nil || !strings.Contains(err.Error(), "read "+missing) {
			t.Fatalf("want read error for missing file, got %v", err)
		}
	})

	t.Run("source path is directory", func(t *testing.T) {
		dir := t.TempDir()
		_, err := loadSource(dir)
		if err == nil || !strings.Contains(err.Error(), "read "+dir) {
			t.Fatalf("want read error for directory, got %v", err)
		}
	})
}

func TestValidation(t *testing.T) {
	tests := []struct {
		name    string
		input   []byte
		wantErr string // empty = valid
	}{
		// Empty and malformed JSON.
		{
			name:    "empty object",
			input:   []byte(`{}`),
			wantErr: "mcpServers is empty",
		},
		{
			name:    "empty mcpServers map",
			input:   []byte(`{"mcpServers":{}}`),
			wantErr: "mcpServers is empty",
		},
		{
			name:    "null mcpServers",
			input:   []byte(`{"mcpServers":null}`),
			wantErr: "mcpServers is empty",
		},
		{
			name:    "top-level null",
			input:   []byte(`null`),
			wantErr: "mcpServers is empty",
		},
		{
			name:    "truncated JSON",
			input:   []byte(`{"mcpServers": {`),
			wantErr: "unexpected EOF",
		},
		{
			name:    "malformed JSON",
			input:   []byte(`{"mcpServers": {invalid}}`),
			wantErr: "invalid character",
		},
		{
			name:    "empty input",
			input:   []byte(``),
			wantErr: "EOF",
		},
		{
			name:    "trailing tokens",
			input:   []byte(`{"mcpServers":{"A":{"command":"echo"}}} {"extra":true}`),
			wantErr: "after top-level value",
		},
		{
			name:    "duplicate top-level key",
			input:   []byte(`{"mcpServers":{"A":{"command":"echo"}},"mcpServers":{"B":{"command":"echo"}}}`),
			wantErr: "duplicate",
		},
		{
			name:    "duplicate server key",
			input:   []byte(`{"mcpServers":{"A":{"command":"echo"},"A":{"command":"cat"}}}`),
			wantErr: "duplicate",
		},
		{
			name:    "duplicate field inside server",
			input:   []byte(`{"mcpServers":{"A":{"command":"echo","command":"cat"}}}`),
			wantErr: "duplicate",
		},
		{
			name:    "invalid UTF-8",
			input:   []byte("{\"mcpServers\":{\"A\":{\"command\":\"\xff\"}}}"),
			wantErr: "invalid UTF-8",
		},

		// Unknown JSON fields.
		{
			name:    "unknown top-level field",
			input:   []byte(`{"mcpServers":{"A":{"command":"echo"}},"extra":1}`),
			wantErr: "unknown",
		},
		{
			name:    "unknown server field",
			input:   []byte(`{"mcpServers":{"A":{"command":"echo","serverUrl":"https://example.com"}}}`),
			wantErr: "unknown",
		},
		{
			name:    "wrong case field rejected",
			input:   []byte(`{"mcpServers":{"A":{"Command":"echo"}}}`),
			wantErr: "unknown",
		},

		// Server names.
		{
			name:    "empty server name",
			input:   []byte(`{"mcpServers":{"":{"command":"echo"}}}`),
			wantErr: "name must not be empty",
		},
		{
			name:    "whitespace server name",
			input:   []byte(`{"mcpServers":{"  \t\n  ":{"command":"echo"}}}`),
			wantErr: "name must not be empty",
		},

		// Unsupported transports.
		{
			name:    "unsupported transport sse",
			input:   []byte(`{"mcpServers":{"A":{"type":"sse","url":"https://example.com"}}}`),
			wantErr: `unsupported transport "sse"`,
		},
		{
			name:    "unsupported transport ws",
			input:   []byte(`{"mcpServers":{"A":{"type":"ws","url":"https://example.com"}}}`),
			wantErr: `unsupported transport "ws"`,
		},
		{
			name:    "unsupported transport grpc",
			input:   []byte(`{"mcpServers":{"A":{"type":"grpc","url":"https://example.com"}}}`),
			wantErr: `unsupported transport "grpc"`,
		},
		{
			name:    "unsupported transport uppercase STDIO",
			input:   []byte(`{"mcpServers":{"A":{"type":"STDIO","command":"echo"}}}`),
			wantErr: `unsupported transport "STDIO"`,
		},

		// stdio validation.
		{
			name:    "stdio valid default type",
			input:   []byte(`{"mcpServers":{"A":{"command":"echo","args":["hi"],"env":{"K":"V"}}}}`),
			wantErr: "",
		},
		{
			name:    "stdio valid explicit type",
			input:   []byte(`{"mcpServers":{"A":{"type":"stdio","command":"echo"}}}`),
			wantErr: "",
		},
		{
			name:    "stdio missing command",
			input:   []byte(`{"mcpServers":{"A":{"args":["mcp"]}}}`),
			wantErr: "command is required for stdio transport",
		},
		{
			name:    "stdio whitespace command",
			input:   []byte(`{"mcpServers":{"A":{"type":"stdio","command":"   "}}}`),
			wantErr: "command is required for stdio transport",
		},
		{
			name:    "stdio forbidden url",
			input:   []byte(`{"mcpServers":{"A":{"command":"echo","url":"https://example.com"}}}`),
			wantErr: "url is not allowed for stdio transport",
		},
		{
			name:    "stdio forbidden headers",
			input:   []byte(`{"mcpServers":{"A":{"command":"echo","headers":{"X-A":"1"}}}}`),
			wantErr: "headers are not allowed for stdio transport",
		},
		{
			name:    "stdio forbidden headersHelper",
			input:   []byte(`{"mcpServers":{"A":{"command":"echo","headersHelper":"/bin/auth"}}}`),
			wantErr: "headersHelper is not allowed for stdio transport",
		},

		// http and streamable-http validation.
		{
			name:    "http valid https",
			input:   []byte(`{"mcpServers":{"A":{"type":"http","url":"https://example.com/mcp"}}}`),
			wantErr: "",
		},
		{
			name:    "http valid loopback localhost",
			input:   []byte(`{"mcpServers":{"A":{"type":"http","url":"http://localhost:8080/mcp"}}}`),
			wantErr: "",
		},
		{
			name:    "http valid loopback ipv4",
			input:   []byte(`{"mcpServers":{"A":{"type":"http","url":"http://127.0.0.1:8080/mcp"}}}`),
			wantErr: "",
		},
		{
			name:    "http valid loopback ipv6",
			input:   []byte(`{"mcpServers":{"A":{"type":"http","url":"http://[::1]:8080/mcp"}}}`),
			wantErr: "",
		},
		{
			name:    "streamable-http valid",
			input:   []byte(`{"mcpServers":{"A":{"type":"streamable-http","url":"https://example.com/mcp"}}}`),
			wantErr: "",
		},
		{
			name:    "http missing url",
			input:   []byte(`{"mcpServers":{"A":{"type":"http"}}}`),
			wantErr: "url is required for http transport",
		},
		{
			name:    "streamable-http missing url",
			input:   []byte(`{"mcpServers":{"A":{"type":"streamable-http","url":"   "}}}`),
			wantErr: "url is required for streamable-http transport",
		},
		{
			name:    "http empty host https",
			input:   []byte(`{"mcpServers":{"A":{"type":"http","url":"https://"}}}`),
			wantErr: "must include a host",
		},
		{
			name:    "http empty host slash",
			input:   []byte(`{"mcpServers":{"A":{"type":"http","url":"http:///"}}}`),
			wantErr: "must include a host",
		},
		{
			name:    "http url with space",
			input:   []byte(`{"mcpServers":{"A":{"type":"http","url":"https://example.com/a b"}}}`),
			wantErr: "must not contain whitespace or control characters",
		},
		{
			name:    "http url with newline",
			input:   []byte(`{"mcpServers":{"A":{"type":"http","url":"https://example.com/\n"}}}`),
			wantErr: "must not contain whitespace or control characters",
		},
		{
			name:    "http url with nul byte",
			input:   []byte(`{"mcpServers":{"A":{"type":"http","url":"https://example.com/\u0000"}}}`),
			wantErr: "must not contain whitespace or control characters",
		},
		{
			name:    "http url with del control char",
			input:   []byte(`{"mcpServers":{"A":{"type":"http","url":"https://example.com/\u007f"}}}`),
			wantErr: "must not contain whitespace or control characters",
		},
		{
			name:    "http remote cleartext rejected",
			input:   []byte(`{"mcpServers":{"A":{"type":"http","url":"http://api.example.com/mcp"}}}`),
			wantErr: "uses cleartext http:// for non-loopback host",
		},
		{
			name:    "streamable-http remote cleartext rejected",
			input:   []byte(`{"mcpServers":{"A":{"type":"streamable-http","url":"http://api.example.com/mcp"}}}`),
			wantErr: "uses cleartext http:// for non-loopback host",
		},
		{
			name:    "http invalid url ftp",
			input:   []byte(`{"mcpServers":{"A":{"type":"http","url":"ftp://example.com/mcp"}}}`),
			wantErr: "must start with http:// or https://",
		},
		{
			name:    "http invalid url javascript",
			input:   []byte(`{"mcpServers":{"A":{"type":"http","url":"javascript:alert(1)"}}}`),
			wantErr: "must start with http:// or https://",
		},
		{
			name:    "http invalid url relative path",
			input:   []byte(`{"mcpServers":{"A":{"type":"http","url":"/relative/mcp"}}}`),
			wantErr: "must start with http:// or https://",
		},
		{
			name:    "streamable-http invalid url scheme",
			input:   []byte(`{"mcpServers":{"A":{"type":"streamable-http","url":"ws://example.com/mcp"}}}`),
			wantErr: "must start with http:// or https://",
		},
		{
			name:    "http forbidden command",
			input:   []byte(`{"mcpServers":{"A":{"type":"http","url":"https://example.com","command":"echo"}}}`),
			wantErr: "command is not allowed for http transport",
		},
		{
			name:    "http forbidden args",
			input:   []byte(`{"mcpServers":{"A":{"type":"http","url":"https://example.com","args":["a"]}}}`),
			wantErr: "args are not allowed for http transport",
		},
		{
			name:    "http forbidden env",
			input:   []byte(`{"mcpServers":{"A":{"type":"http","url":"https://example.com","env":{"K":"V"}}}}`),
			wantErr: "env is not allowed for http transport",
		},
		{
			name:    "streamable-http forbidden command",
			input:   []byte(`{"mcpServers":{"A":{"type":"streamable-http","url":"https://example.com","command":"echo"}}}`),
			wantErr: "command is not allowed for streamable-http transport",
		},

		// targets validation.
		{
			name:    "targets unknown vscode",
			input:   []byte(`{"mcpServers":{"A":{"command":"echo","targets":["vscode"]}}}`),
			wantErr: `unknown target "vscode"`,
		},
		{
			name:    "targets unknown empty string",
			input:   []byte(`{"mcpServers":{"A":{"command":"echo","targets":[""]}}}`),
			wantErr: `unknown target ""`,
		},
		{
			name:    "targets duplicate claude",
			input:   []byte(`{"mcpServers":{"A":{"command":"echo","targets":["claude","claude"]}}}`),
			wantErr: `duplicate target "claude"`,
		},
		{
			name:    "targets duplicate antigravity",
			input:   []byte(`{"mcpServers":{"A":{"command":"echo","targets":["antigravity","antigravity"]}}}`),
			wantErr: `duplicate target "antigravity"`,
		},
		{
			name:    "targets both explicitly valid",
			input:   []byte(`{"mcpServers":{"A":{"command":"echo","targets":["claude","antigravity"]}}}`),
			wantErr: "",
		},
		{
			name:    "targets empty slice valid",
			input:   []byte(`{"mcpServers":{"A":{"command":"echo","targets":[]}}}`),
			wantErr: "",
		},

		// ${VAR} rejection for Antigravity-targeted servers (default targets and explicit ["antigravity"]).
		{
			name:    "antigravity var in command",
			input:   []byte(`{"mcpServers":{"A":{"command":"${BIN}/tool"}}}`),
			wantErr: `command uses ${VAR}`,
		},
		{
			name:    "antigravity var in args",
			input:   []byte(`{"mcpServers":{"A":{"command":"tool","args":["--ok","${TOKEN}"],"targets":["antigravity"]}}}`),
			wantErr: `args[1] uses ${VAR}`,
		},
		{
			name:    "antigravity var in env key",
			input:   []byte(`{"mcpServers":{"A":{"command":"tool","env":{"${KEY}":"val"}}}}`),
			wantErr: `env key "${KEY}" uses ${VAR}`,
		},
		{
			name:    "antigravity var in env value",
			input:   []byte(`{"mcpServers":{"A":{"command":"tool","env":{"KEY":"${VAL}"}}}}`),
			wantErr: `env["KEY"] uses ${VAR}`,
		},
		{
			name:    "antigravity var in url",
			input:   []byte(`{"mcpServers":{"A":{"type":"http","url":"https://example.com/${PATH}"}}}`),
			wantErr: `url uses ${VAR}`,
		},
		{
			name:    "antigravity var in headers key",
			input:   []byte(`{"mcpServers":{"A":{"type":"http","url":"https://example.com","headers":{"X-${HDR}":"v"}}}}`),
			wantErr: `headers key "X-${HDR}" uses ${VAR}`,
		},
		{
			name:    "antigravity var in headers value",
			input:   []byte(`{"mcpServers":{"A":{"type":"http","url":"https://example.com","headers":{"Authorization":"Bearer ${TOKEN}"}}}}`),
			wantErr: `headers["Authorization"] uses ${VAR}`,
		},

		// ${VAR} allowed for Claude-only servers and in headersHelper (stripped in Antigravity).
		{
			name:    "claude-only stdio allows var everywhere",
			input:   []byte(`{"mcpServers":{"A":{"command":"${BIN}/tool","args":["${ARG}"],"env":{"${K}":"${V}"},"targets":["claude"]}}}`),
			wantErr: "",
		},
		{
			name:    "claude-only http allows var everywhere",
			input:   []byte(`{"mcpServers":{"A":{"type":"http","url":"https://${HOST}/mcp","headers":{"X-${K}":"${V}"},"headersHelper":"${HELPER}","targets":["claude"]}}}`),
			wantErr: "",
		},
		{
			name:    "claude-only http rejects malformed empty var in host",
			input:   []byte(`{"mcpServers":{"A":{"type":"http","url":"https://${}/mcp","targets":["claude"]}}}`),
			wantErr: "is invalid",
		},
		{
			name:    "claude-only http rejects unclosed var in host",
			input:   []byte(`{"mcpServers":{"A":{"type":"http","url":"https://${HOST/mcp","targets":["claude"]}}}`),
			wantErr: "is invalid",
		},
		{
			name:    "claude-only http rejects cleartext http with var host",
			input:   []byte(`{"mcpServers":{"A":{"type":"http","url":"http://${HOST}/mcp","targets":["claude"]}}}`),
			wantErr: "uses cleartext http:// for non-loopback host",
		},
		{
			name:    "shared http allows var in headersHelper only",
			input:   []byte(`{"mcpServers":{"A":{"type":"http","url":"https://example.com/mcp","headersHelper":"${HELPER}"}}}`),
			wantErr: "",
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			src, err := parseSource(tt.input)
			if err == nil {
				err = validateSource(src)
			}
			if tt.wantErr == "" {
				if err != nil {
					t.Fatalf("want valid, got %v", err)
				}
				return
			}
			if err == nil || !strings.Contains(err.Error(), tt.wantErr) {
				t.Fatalf("want error containing %q, got %v", tt.wantErr, err)
			}
		})
	}
}

func TestValidationDeterministicOrder(t *testing.T) {
	input := []byte(`{
  "mcpServers": {
    "Zeta": {
      "command": "z",
      "env": {
        "B_VAR": "${B}",
        "A_VAR": "${A}"
      }
    },
    "Alpha": {
      "type": "http",
      "url": "ftp://bad",
      "headers": {
        "Z-Hdr": "${Z}",
        "A-Hdr": "${A}"
      }
    },
    "Middle": {
      "type": "sse",
      "targets": ["vscode", "claude", "claude"]
    }
  }
}`)

	src, err := parseSource(input)
	if err != nil {
		t.Fatalf("parseSource: %v", err)
	}

	wantLines := []string{
		`server "Alpha": url "ftp://bad" must start with http:// or https://`,
		`server "Alpha": headers["A-Hdr"] uses ${VAR}, which Antigravity does not expand`,
		`server "Alpha": headers["Z-Hdr"] uses ${VAR}, which Antigravity does not expand`,
		`server "Middle": unknown target "vscode" (known: [claude antigravity])`,
		`server "Middle": duplicate target "claude"`,
		`server "Middle": unsupported transport "sse" (known: [stdio http streamable-http])`,
		`server "Zeta": env["A_VAR"] uses ${VAR}, which Antigravity does not expand`,
		`server "Zeta": env["B_VAR"] uses ${VAR}, which Antigravity does not expand`,
	}
	want := strings.Join(wantLines, "\n")

	for range 20 {
		gotErr := validateSource(src)
		if gotErr == nil {
			t.Fatal("want validation errors, got nil")
		}
		if gotErr.Error() != want {
			t.Fatalf("error ordering differs:\n--- got\n%s\n--- want\n%s", gotErr.Error(), want)
		}
	}
}

func TestRenderProperties(t *testing.T) {
	cases := []struct {
		name  string
		input string
	}{
		{
			name:  "only claude servers leaves empty antigravity object",
			input: `{"mcpServers":{"OnlyClaude":{"command":"echo","targets":["claude"]}}}`,
		},
		{
			name:  "only antigravity servers leaves empty claude object",
			input: `{"mcpServers":{"OnlyAG":{"command":"gopls","args":["mcp"],"targets":["antigravity"]}}}`,
		},
		{
			name:  "unicode and html chars preserved without escaping",
			input: `{"mcpServers":{"Jokateko-ÄÖ":{"type":"http","url":"https://example.com/mcp?a=1&b=2&tag=<ok>","headers":{"X-Note":"äöü <tag> & more"}}}}`,
		},
		{
			name:  "empty args and env omitted cleanly",
			input: `{"mcpServers":{"Clean":{"command":"echo","args":[],"env":{}}}}`,
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			src, err := parseSource([]byte(tc.input))
			if err != nil {
				t.Fatalf("parseSource: %v", err)
			}
			if err := validateSource(src); err != nil {
				t.Fatalf("validateSource: %v", err)
			}

			firstClaude, err := renderClaude(src)
			if err != nil {
				t.Fatalf("renderClaude: %v", err)
			}
			firstAG, err := renderAntigravity(src)
			if err != nil {
				t.Fatalf("renderAntigravity: %v", err)
			}

			// Determinism: repeated renders must be byte-identical.
			for range 10 {
				c, err := renderClaude(src)
				if err != nil {
					t.Fatal(err)
				}
				a, err := renderAntigravity(src)
				if err != nil {
					t.Fatal(err)
				}
				if !bytes.Equal(c, firstClaude) {
					t.Fatal("renderClaude is non-deterministic")
				}
				if !bytes.Equal(a, firstAG) {
					t.Fatal("renderAntigravity is non-deterministic")
				}
			}

			assertRenderedInvariants(t, src, firstClaude, firstAG)
		})
	}
}

func assertRenderedInvariants(t testing.TB, src mcpSource, claudeJSON, agJSON []byte) {
	t.Helper()

	for _, pair := range []struct {
		name string
		data []byte
	}{
		{"claude", claudeJSON},
		{"antigravity", agJSON},
	} {
		if !bytes.HasSuffix(pair.data, []byte("\n")) {
			t.Fatalf("%s output must end with newline", pair.name)
		}
		if bytes.Contains(pair.data, []byte(`\u0026`)) || bytes.Contains(pair.data, []byte(`\u003c`)) || bytes.Contains(pair.data, []byte(`\u003e`)) {
			t.Fatalf("%s output unexpectedly HTML-escaped characters:\n%s", pair.name, pair.data)
		}
	}

	// Claude output schema invariants.
	var cDoc struct {
		MCPServers map[string]map[string]any `json:"mcpServers"`
	}
	if err := json.Unmarshal(claudeJSON, &cDoc, json.RejectUnknownMembers(true)); err != nil {
		t.Fatalf("claude output is invalid JSON: %v\n%s", err, claudeJSON)
	}
	if cDoc.MCPServers == nil {
		t.Fatalf("claude mcpServers must be an object, not null:\n%s", claudeJSON)
	}
	for name, srv := range cDoc.MCPServers {
		if _, ok := srv["type"]; !ok {
			t.Errorf("claude server %q missing explicit type", name)
		}
		if _, ok := srv["serverUrl"]; ok {
			t.Errorf("claude server %q must not have serverUrl", name)
		}
	}

	// Antigravity output schema invariants.
	var agDoc struct {
		MCPServers map[string]map[string]any `json:"mcpServers"`
	}
	if err := json.Unmarshal(agJSON, &agDoc, json.RejectUnknownMembers(true)); err != nil {
		t.Fatalf("antigravity output is invalid JSON: %v\n%s", err, agJSON)
	}
	if agDoc.MCPServers == nil {
		t.Fatalf("antigravity mcpServers must be an object, not null:\n%s", agJSON)
	}
	for name, srv := range agDoc.MCPServers {
		for _, forbidden := range []string{"type", "url", "headersHelper"} {
			if _, ok := srv[forbidden]; ok {
				t.Errorf("antigravity server %q must not contain %q", name, forbidden)
			}
		}
		for field, val := range srv {
			switch v := val.(type) {
			case string:
				if strings.Contains(v, "${") {
					t.Errorf("antigravity server %q field %q contains ${VAR}: %q", name, field, v)
				}
			case []any:
				for i, elem := range v {
					if s, ok := elem.(string); ok && strings.Contains(s, "${") {
						t.Errorf("antigravity server %q field %s[%d] contains ${VAR}: %q", name, field, i, s)
					}
				}
			case map[string]any:
				for k, mv := range v {
					if strings.Contains(k, "${") {
						t.Errorf("antigravity server %q field %s key contains ${VAR}: %q", name, field, k)
					}
					if s, ok := mv.(string); ok && strings.Contains(s, "${") {
						t.Errorf("antigravity server %q field %s[%q] contains ${VAR}: %q", name, field, k, s)
					}
				}
			}
		}
	}

	// Target filtering invariant: server sets match hasTarget.
	for name, spec := range src.MCPServers {
		_, inClaude := cDoc.MCPServers[name]
		if inClaude != hasTarget(spec, targetClaude) {
			t.Errorf("server %q in claude = %v, want %v", name, inClaude, hasTarget(spec, targetClaude))
		}
		_, inAG := agDoc.MCPServers[name]
		if inAG != hasTarget(spec, targetAntigravity) {
			t.Errorf("server %q in antigravity = %v, want %v", name, inAG, hasTarget(spec, targetAntigravity))
		}
	}
}

func FuzzParseValidateRender(f *testing.F) {
	f.Add([]byte(`{"mcpServers":{"A":{"command":"echo","args":["hi"]}}}`))
	f.Add([]byte(`{"mcpServers":{"B":{"type":"http","url":"https://example.com/mcp?a=1&b=2","headersHelper":"/bin/h"}}}`))
	f.Add([]byte(`{"mcpServers":{"C":{"type":"streamable-http","url":"https://${H}/mcp","targets":["claude"]}}}`))
	f.Add([]byte(`{"mcpServers":{}}`))
	f.Add([]byte(`{`))

	f.Fuzz(func(t *testing.T, data []byte) {
		src, err := parseSource(data)
		if err != nil {
			return
		}
		if err := validateSource(src); err != nil {
			return
		}
		claudeJSON, err := renderClaude(src)
		if err != nil {
			t.Fatalf("renderClaude failed on validated source: %v", err)
		}
		agJSON, err := renderAntigravity(src)
		if err != nil {
			t.Fatalf("renderAntigravity failed on validated source: %v", err)
		}
		assertRenderedInvariants(t, src, claudeJSON, agJSON)
	})
}
