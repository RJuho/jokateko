package main

import (
	"flag"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

var update = flag.Bool("update", false, "rewrite the golden files in testdata/golden")

// testConfig returns a config that reads srcDir and writes into a temp dir.
// The skills dir has one entry, example-skill.
func testConfig(t *testing.T, srcDir string) config {
	t.Helper()
	tmp := t.TempDir()
	cfg := config{
		srcDir:         srcDir,
		claudeDir:      filepath.Join(tmp, "claude"),
		antigravityDir: filepath.Join(tmp, "antigravity"),
		skillsDir:      filepath.Join(tmp, "skills"),
	}
	if err := os.MkdirAll(filepath.Join(cfg.skillsDir, "example-skill"), 0o755); err != nil {
		t.Fatal(err)
	}
	return cfg
}

// TestGolden generates testdata/src/example.md and compares the output with
// testdata/golden. Run `go test ./cmd/genagents -update` to refresh it.
func TestGolden(t *testing.T) {
	cfg := testConfig(t, filepath.Join("testdata", "src"))
	if err := run(cfg, false, io.Discard); err != nil {
		t.Fatal(err)
	}
	for _, tool := range []string{"claude", "antigravity"} {
		dir := cfg.claudeDir
		if tool == "antigravity" {
			dir = cfg.antigravityDir
		}
		got, err := os.ReadFile(filepath.Join(dir, "example.md"))
		if err != nil {
			t.Fatal(err)
		}
		golden := filepath.Join("testdata", "golden", tool, "example.md")
		if *update {
			if err := os.MkdirAll(filepath.Dir(golden), 0o755); err != nil {
				t.Fatal(err)
			}
			if err := os.WriteFile(golden, got, 0o644); err != nil {
				t.Fatal(err)
			}
		}
		want, err := os.ReadFile(golden)
		if err != nil {
			t.Fatalf("%v (run with -update to create it)", err)
		}
		if string(got) != string(want) {
			t.Errorf("%s output differs from %s:\n--- got\n%s\n--- want\n%s", tool, golden, got, want)
		}
	}
}

func TestCheck(t *testing.T) {
	cfg := testConfig(t, filepath.Join("testdata", "src"))

	if err := run(cfg, true, io.Discard); err == nil || !strings.Contains(err.Error(), "missing:") {
		t.Fatalf("check before generate: want a missing error, got %v", err)
	}
	if err := run(cfg, false, io.Discard); err != nil {
		t.Fatal(err)
	}
	if err := run(cfg, true, io.Discard); err != nil {
		t.Fatalf("check after generate: %v", err)
	}

	// A hand-written agent (no marker) is not touched and not reported.
	manual := filepath.Join(cfg.claudeDir, "manual.md")
	if err := os.WriteFile(manual, []byte("---\nname: manual\ndescription: x\n---\nbody\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := run(cfg, true, io.Discard); err != nil {
		t.Fatalf("hand-written file must be ignored: %v", err)
	}

	// An edited generated file is out of date.
	gen := filepath.Join(cfg.antigravityDir, "example.md")
	if err := os.WriteFile(gen, []byte("edited\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := run(cfg, true, io.Discard); err == nil || !strings.Contains(err.Error(), "out of date: "+gen) {
		t.Fatalf("want out of date error, got %v", err)
	}

	// A generated file without a source is stale; generate removes it.
	stale := filepath.Join(cfg.claudeDir, "old.md")
	data, err := os.ReadFile(filepath.Join(cfg.claudeDir, "example.md"))
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(stale, data, 0o644); err != nil {
		t.Fatal(err)
	}
	if err := run(cfg, true, io.Discard); err == nil || !strings.Contains(err.Error(), "no source: "+stale) {
		t.Fatalf("want no source error, got %v", err)
	}
	if err := run(cfg, false, io.Discard); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(stale); !os.IsNotExist(err) {
		t.Errorf("stale file %s was not removed", stale)
	}
	if _, err := os.Stat(manual); err != nil {
		t.Errorf("hand-written file was removed: %v", err)
	}
	if err := run(cfg, true, io.Discard); err != nil {
		t.Fatalf("check after regenerate: %v", err)
	}
}

const validFront = `name = "probe"
description = "Probe agent."
[claude]
model = "inherit"
[antigravity]
model = "inherit"
`

func TestValidation(t *testing.T) {
	tests := []struct {
		name    string
		file    string // file name in the source dir
		content string
		wantErr string // "" = valid
	}{
		{"valid", "probe.md", "+++\n" + validFront + "+++\nBody.\n", ""},
		{"no frontmatter", "probe.md", "name = 'probe'\n", `must start with a "+++"`},
		{"no closing line", "probe.md", "+++\n" + validFront, `no closing "+++"`},
		{"name differs from file", "other.md", "+++\n" + validFront + "+++\nBody.\n", "must match the file name"},
		{"name not kebab-case", "Probe.md", "+++\n" + strings.Replace(validFront, `"probe"`, `"Probe"`, 1) + "+++\nBody.\n", "kebab-case"},
		{"empty body", "probe.md", "+++\n" + validFront + "+++\n\n", "body (system prompt) is empty"},
		{"claude model from antigravity", "probe.md", "+++\n" + strings.Replace(validFront, "[claude]\nmodel = \"inherit\"", "[claude]\nmodel = \"flash\"", 1) + "+++\nBody.\n", "claude.model"},
		{"antigravity model from claude", "probe.md", "+++\n" + strings.Replace(validFront, "[antigravity]\nmodel = \"inherit\"", "[antigravity]\nmodel = \"sonnet\"", 1) + "+++\nBody.\n", "antigravity.model"},
		{"claude tool name in antigravity", "probe.md", "+++\n" + validFront + "tools = [\"Read\"]\n+++\nBody.\n", `antigravity tool "Read" is unknown`},
		{"antigravity tool name in claude", "probe.md", "+++\n" + strings.Replace(validFront, "[antigravity]", "tools = [\"read_file\"]\n[antigravity]", 1) + "+++\nBody.\n", `claude tool "read_file" is unknown`},
		{"mcp tool in claude", "probe.md", "+++\n" + strings.Replace(validFront, "[antigravity]", "tools = [\"Read\", \"mcp__Jokateko__get_task\"]\n[antigravity]", 1) + "+++\nBody.\n", ""},
		{"tools and disallowedTools", "probe.md", "+++\n" + strings.Replace(validFront, "[antigravity]", "tools = [\"Read\"]\ndisallowedTools = [\"Edit\"]\n[antigravity]", 1) + "+++\nBody.\n", "not both"},
		{"missing skill", "probe.md", "+++\n" + strings.Replace(validFront, "[antigravity]", "skills = [\"no-such-skill\"]\n[antigravity]", 1) + "+++\nBody.\n", `skill "no-such-skill" is not in`},
		{"hooks for antigravity", "probe.md", "+++\n" + validFront + "hooks = \"x\"\n+++\nBody.\n", "unknown frontmatter key"},
		{"bad policy", "probe.md", "+++\n" + validFront + "commandExecutionPolicy = \"always\"\n+++\nBody.\n", "commandExecutionPolicy"},
		{"multi-line description", "probe.md", "+++\n" + strings.Replace(validFront, `"Probe agent."`, `"""Line one.
Line two."""`, 1) + "+++\nBody.\n", "one line"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			src := t.TempDir()
			if err := os.WriteFile(filepath.Join(src, tt.file), []byte(tt.content), 0o644); err != nil {
				t.Fatal(err)
			}
			cfg := testConfig(t, src)
			_, err := loadAgents(cfg)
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

func TestNoSources(t *testing.T) {
	cfg := testConfig(t, t.TempDir())
	if err := run(cfg, false, io.Discard); err == nil || !strings.Contains(err.Error(), "no agent sources") {
		t.Fatalf("want no sources error, got %v", err)
	}
}
