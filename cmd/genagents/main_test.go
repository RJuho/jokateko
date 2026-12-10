package main

import (
	"bytes"
	"errors"
	"flag"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

var update = flag.Bool("update", false, "rewrite the golden files in testdata/golden")

// testConfig returns a config that reads srcDir and writes into a temp dir.
// The skills lock file lists one skill, example-skill.
func testConfig(t *testing.T, srcDir string) config {
	t.Helper()
	tmp := t.TempDir()
	cfg := config{
		srcDir:         srcDir,
		claudeDir:      filepath.Join(tmp, "claude"),
		antigravityDir: filepath.Join(tmp, "antigravity"),
		skillsLock:     filepath.Join(tmp, "skills-lock.json"),
	}
	lock := `{"skills":{"example-skill":{}},"version":2}` + "\n"
	if err := os.WriteFile(cfg.skillsLock, []byte(lock), 0o644); err != nil {
		t.Fatal(err)
	}
	return cfg
}

// TestGolden generates testdata/src/example.md and compares the output with
// testdata/golden. Run `go test ./cmd/genagents -update` to refresh it.
func TestGolden(t *testing.T) {
	cfg := testConfig(t, filepath.Join("testdata", "src"))
	if err := run(cfg, false, false, io.Discard); err != nil {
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

	if err := run(cfg, true, true, io.Discard); err == nil || !strings.Contains(err.Error(), "missing:") {
		t.Fatalf("check before generate: want a missing error, got %v", err)
	}
	if err := run(cfg, false, false, io.Discard); err != nil {
		t.Fatal(err)
	}
	if err := run(cfg, true, false, io.Discard); err != nil {
		t.Fatalf("check after generate: %v", err)
	}

	// A hand-written agent (no marker) is not touched and not reported.
	manual := filepath.Join(cfg.claudeDir, "manual.md")
	if err := os.WriteFile(manual, []byte("---\nname: manual\ndescription: x\n---\nbody\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := run(cfg, true, false, io.Discard); err != nil {
		t.Fatalf("hand-written file must be ignored: %v", err)
	}

	// An edited generated file is out of date.
	gen := filepath.Join(cfg.antigravityDir, "example.md")
	if err := os.WriteFile(gen, []byte("edited\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := run(cfg, true, false, io.Discard); err == nil || !strings.Contains(err.Error(), "out of date: "+gen) {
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
	if err := run(cfg, true, false, io.Discard); err == nil || !strings.Contains(err.Error(), "no source: "+stale) {
		t.Fatalf("want no source error, got %v", err)
	}
	if err := run(cfg, false, false, io.Discard); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(stale); !os.IsNotExist(err) {
		t.Errorf("stale file %s was not removed", stale)
	}
	if _, err := os.Stat(manual); err != nil {
		t.Errorf("hand-written file was removed: %v", err)
	}
	if err := run(cfg, true, false, io.Discard); err != nil {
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
		{"name with dot rejected", "probe.1.md", "+++\n" + strings.Replace(validFront, `"probe"`, `"probe.1"`, 1) + "+++\nBody.\n", "kebab-case"},
		{"empty body", "probe.md", "+++\n" + validFront + "+++\n\n", "body (system prompt) is empty"},
		{"claude model from antigravity", "probe.md", "+++\n" + strings.Replace(validFront, "[claude]\nmodel = \"inherit\"", "[claude]\nmodel = \"flash\"", 1) + "+++\nBody.\n", "claude.model"},
		{"antigravity model from claude", "probe.md", "+++\n" + strings.Replace(validFront, "[antigravity]\nmodel = \"inherit\"", "[antigravity]\nmodel = \"sonnet\"", 1) + "+++\nBody.\n", "antigravity.model"},
		{"claude tool name in antigravity", "probe.md", "+++\n" + validFront + "tools = [\"Read\"]\n+++\nBody.\n", `antigravity tool "Read" is unknown`},
		{"antigravity tool name in claude", "probe.md", "+++\n" + strings.Replace(validFront, "[antigravity]", "tools = [\"read_file\"]\n[antigravity]", 1) + "+++\nBody.\n", `claude tool "read_file" is unknown`},
		{"mcp tool in claude", "probe.md", "+++\n" + strings.Replace(validFront, "[antigravity]", "tools = [\"Read\", \"mcp__Jokateko__get_task\"]\n[antigravity]", 1) + "+++\nBody.\n", ""},
		{"tools and disallowedTools", "probe.md", "+++\n" + strings.Replace(validFront, "[antigravity]", "tools = [\"Read\"]\ndisallowedTools = [\"Edit\"]\n[antigravity]", 1) + "+++\nBody.\n", "not both"},
		{"missing skill", "probe.md", "+++\n" + strings.Replace(validFront, "[antigravity]", "skills = [\"no-such-skill\"]\n[antigravity]", 1) + "+++\nBody.\n", `skill "no-such-skill" is not in`},
		{"skill with consecutive dots", "probe.md", "+++\n" + strings.Replace(validFront, "[antigravity]", "skills = [\"a..b\"]\n[antigravity]", 1) + "+++\nBody.\n", `claude skill "a..b" must be kebab-case`},
		{"skill with leading dot", "probe.md", "+++\n" + strings.Replace(validFront, "[antigravity]", "skills = [\".solid\"]\n[antigravity]", 1) + "+++\nBody.\n", `claude skill ".solid" must be kebab-case`},
		{"skill with trailing dot", "probe.md", "+++\n" + strings.Replace(validFront, "[antigravity]", "skills = [\"solid.\"]\n[antigravity]", 1) + "+++\nBody.\n", `claude skill "solid." must be kebab-case`},
		{"skill with path traversal", "probe.md", "+++\n" + strings.Replace(validFront, "[antigravity]", "skills = [\"../settings.json\"]\n[antigravity]", 1) + "+++\nBody.\n", `claude skill "../settings.json" must be kebab-case`},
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
	if err := run(cfg, false, false, io.Discard); err == nil || !strings.Contains(err.Error(), "no agent sources") {
		t.Fatalf("want no sources error, got %v", err)
	}
}

func TestCheckCleanAndPartial(t *testing.T) {
	t.Run("clean clone non-strict passes and prints message", func(t *testing.T) {
		cfg := testConfig(t, filepath.Join("testdata", "src"))
		var out bytes.Buffer
		if err := run(cfg, true, false, &out); err != nil {
			t.Fatalf("non-strict check with no output dirs: %v", err)
		}
		want := "1 agents valid (no generated directories on disk)\n"
		if out.String() != want {
			t.Errorf("stdout = %q, want %q", out.String(), want)
		}
		for _, dir := range []string{cfg.claudeDir, cfg.antigravityDir} {
			if _, err := os.Stat(dir); !errors.Is(err, os.ErrNotExist) {
				t.Errorf("check must not create %s (stat err: %v)", dir, err)
			}
		}
	})

	t.Run("clean clone non-strict still validates invalid source", func(t *testing.T) {
		src := t.TempDir()
		bad := "+++\n" + strings.Replace(validFront, `model = "inherit"`, `model = "bogus"`, 1) + "+++\nBody.\n"
		if err := os.WriteFile(filepath.Join(src, "probe.md"), []byte(bad), 0o644); err != nil {
			t.Fatal(err)
		}
		cfg := testConfig(t, src)
		if err := run(cfg, true, false, io.Discard); err == nil || !strings.Contains(err.Error(), "claude.model") {
			t.Fatalf("want claude.model validation error, got %v", err)
		}
	})

	t.Run("clean clone non-strict still validates missing skill in skills-lock", func(t *testing.T) {
		src := t.TempDir()
		bad := "+++\n" + strings.Replace(validFront, "[antigravity]", "skills = [\"missing-skill\"]\n[antigravity]", 1) + "+++\nBody.\n"
		if err := os.WriteFile(filepath.Join(src, "probe.md"), []byte(bad), 0o644); err != nil {
			t.Fatal(err)
		}
		cfg := testConfig(t, src)
		if err := run(cfg, true, false, io.Discard); err == nil || !strings.Contains(err.Error(), `claude skill "missing-skill" is not in`) {
			t.Fatalf("want missing skill error, got %v", err)
		}
	})

	t.Run("clean clone strict fails reporting both missing dirs", func(t *testing.T) {
		cfg := testConfig(t, filepath.Join("testdata", "src"))
		err := run(cfg, true, true, io.Discard)
		if err == nil {
			t.Fatal("want missing errors in strict mode, got nil")
		}
		wantClaude := "missing: " + filepath.Join(cfg.claudeDir, "example.md")
		wantAntigravity := "missing: " + filepath.Join(cfg.antigravityDir, "example.md")
		if !strings.Contains(err.Error(), wantClaude) || !strings.Contains(err.Error(), wantAntigravity) {
			t.Fatalf("want both %q and %q in error, got:\n%v", wantClaude, wantAntigravity, err)
		}
	})

	t.Run("only claude dir exists", func(t *testing.T) {
		cfg := testConfig(t, filepath.Join("testdata", "src"))
		if err := run(cfg, false, false, io.Discard); err != nil {
			t.Fatal(err)
		}
		if err := os.RemoveAll(cfg.antigravityDir); err != nil {
			t.Fatal(err)
		}

		// Non-strict passes and skips the missing Antigravity directory.
		var out bytes.Buffer
		if err := run(cfg, true, false, &out); err != nil {
			t.Fatalf("non-strict check with only claude dir: %v", err)
		}
		if out.String() != "1 agents up to date\n" {
			t.Errorf("stdout = %q, want %q", out.String(), "1 agents up to date\n")
		}

		// Strict fails reporting only the missing Antigravity file.
		err := run(cfg, true, true, io.Discard)
		wantMissing := "missing: " + filepath.Join(cfg.antigravityDir, "example.md")
		if err == nil || !strings.Contains(err.Error(), wantMissing) {
			t.Fatalf("strict check: want %q, got %v", wantMissing, err)
		}
		if strings.Contains(err.Error(), cfg.claudeDir) {
			t.Errorf("strict check should not report up-to-date claude dir: %v", err)
		}

		// Stale generated file inside the existing dir is caught in non-strict mode.
		claudeFile := filepath.Join(cfg.claudeDir, "example.md")
		orig, err := os.ReadFile(claudeFile)
		if err != nil {
			t.Fatal(err)
		}
		stale := filepath.Join(cfg.claudeDir, "stale.md")
		if err := os.WriteFile(stale, orig, 0o644); err != nil {
			t.Fatal(err)
		}
		if err := run(cfg, true, false, io.Discard); err == nil || !strings.Contains(err.Error(), "no source: "+stale) {
			t.Fatalf("want stale file error, got %v", err)
		}
		if err := os.Remove(stale); err != nil {
			t.Fatal(err)
		}

		// Edited file inside the existing dir is caught in non-strict mode.
		if err := os.WriteFile(claudeFile, []byte("drifted\n"), 0o644); err != nil {
			t.Fatal(err)
		}
		if err := run(cfg, true, false, io.Discard); err == nil || !strings.Contains(err.Error(), "out of date: "+claudeFile) {
			t.Fatalf("want out of date error, got %v", err)
		}

		// Missing file inside an existing dir is caught in non-strict mode.
		if err := os.Remove(claudeFile); err != nil {
			t.Fatal(err)
		}
		if err := run(cfg, true, false, io.Discard); err == nil || !strings.Contains(err.Error(), "missing: "+claudeFile) {
			t.Fatalf("want missing file error in existing dir, got %v", err)
		}
	})

	t.Run("only antigravity dir exists", func(t *testing.T) {
		cfg := testConfig(t, filepath.Join("testdata", "src"))
		if err := run(cfg, false, false, io.Discard); err != nil {
			t.Fatal(err)
		}
		if err := os.RemoveAll(cfg.claudeDir); err != nil {
			t.Fatal(err)
		}

		var out bytes.Buffer
		if err := run(cfg, true, false, &out); err != nil {
			t.Fatalf("non-strict check with only antigravity dir: %v", err)
		}
		if out.String() != "1 agents up to date\n" {
			t.Errorf("stdout = %q, want %q", out.String(), "1 agents up to date\n")
		}

		wantMissing := "missing: " + filepath.Join(cfg.claudeDir, "example.md")
		if err := run(cfg, true, true, io.Discard); err == nil || !strings.Contains(err.Error(), wantMissing) {
			t.Fatalf("strict check: want %q, got %v", wantMissing, err)
		}

		agFile := filepath.Join(cfg.antigravityDir, "example.md")
		if err := os.WriteFile(agFile, []byte("drifted\n"), 0o644); err != nil {
			t.Fatal(err)
		}
		if err := run(cfg, true, false, io.Discard); err == nil || !strings.Contains(err.Error(), "out of date: "+agFile) {
			t.Fatalf("want out of date error, got %v", err)
		}
	})
}

func TestOutputPathIsFile(t *testing.T) {
	tests := []struct {
		name string
		pick func(cfg config) string
	}{
		{"claude dir is regular file", func(cfg config) string { return cfg.claudeDir }},
		{"antigravity dir is regular file", func(cfg config) string { return cfg.antigravityDir }},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			cfg := testConfig(t, filepath.Join("testdata", "src"))
			path := tt.pick(cfg)
			if err := os.WriteFile(path, []byte("not a dir\n"), 0o644); err != nil {
				t.Fatal(err)
			}

			for _, strict := range []bool{false, true} {
				err := run(cfg, true, strict, io.Discard)
				if err == nil || !strings.Contains(err.Error(), path+" is not a directory") {
					t.Errorf("check(strict=%v): want %q, got %v", strict, path+" is not a directory", err)
				}
			}

			if err := run(cfg, false, false, io.Discard); err == nil {
				t.Errorf("generate with regular file at %s: want error, got nil", path)
			}
		})
	}
}

func TestSkillsLockErrors(t *testing.T) {
	tests := []struct {
		name      string
		setupLock func(t *testing.T, lockPath string)
		agentBody string // empty = use testdata/src (references example-skill)
		wantErr   string
	}{
		{
			name: "missing lock file",
			setupLock: func(t *testing.T, lockPath string) {
				t.Helper()
				if err := os.Remove(lockPath); err != nil {
					t.Fatal(err)
				}
			},
			wantErr: "read skills lock",
		},
		{
			name: "lock path is directory",
			setupLock: func(t *testing.T, lockPath string) {
				t.Helper()
				if err := os.Remove(lockPath); err != nil {
					t.Fatal(err)
				}
				if err := os.Mkdir(lockPath, 0o755); err != nil {
					t.Fatal(err)
				}
			},
			wantErr: "read skills lock",
		},
		{
			name: "invalid JSON",
			setupLock: func(t *testing.T, lockPath string) {
				t.Helper()
				if err := os.WriteFile(lockPath, []byte("{not json"), 0o644); err != nil {
					t.Fatal(err)
				}
			},
			wantErr: "decode skills lock",
		},
		{
			name: "missing skills field",
			setupLock: func(t *testing.T, lockPath string) {
				t.Helper()
				if err := os.WriteFile(lockPath, []byte(`{"version":2}`), 0o644); err != nil {
					t.Fatal(err)
				}
			},
			wantErr: `has no "skills" object`,
		},
		{
			name: "null skills field",
			setupLock: func(t *testing.T, lockPath string) {
				t.Helper()
				if err := os.WriteFile(lockPath, []byte(`{"skills":null,"version":2}`), 0o644); err != nil {
					t.Fatal(err)
				}
			},
			wantErr: `has no "skills" object`,
		},
		{
			name: "skills field is array instead of object",
			setupLock: func(t *testing.T, lockPath string) {
				t.Helper()
				if err := os.WriteFile(lockPath, []byte(`{"skills":["example-skill"]}`), 0o644); err != nil {
					t.Fatal(err)
				}
			},
			wantErr: "decode skills lock",
		},
		{
			name: "empty skills map with agent referencing skill",
			setupLock: func(t *testing.T, lockPath string) {
				t.Helper()
				if err := os.WriteFile(lockPath, []byte(`{"skills":{},"version":2}`), 0o644); err != nil {
					t.Fatal(err)
				}
			},
			wantErr: `claude skill "example-skill" is not in`,
		},
		{
			name: "empty skills map with agent referencing no skills",
			setupLock: func(t *testing.T, lockPath string) {
				t.Helper()
				if err := os.WriteFile(lockPath, []byte(`{"skills":{},"version":2}`), 0o644); err != nil {
					t.Fatal(err)
				}
			},
			agentBody: "+++\n" + validFront + "+++\nBody.\n",
			wantErr:   "",
		},
		{
			name: "path traversal skill key unreferenced by agent",
			setupLock: func(t *testing.T, lockPath string) {
				t.Helper()
				if err := os.WriteFile(lockPath, []byte(`{"skills":{"../settings.json":{}},"version":2}`), 0o644); err != nil {
					t.Fatal(err)
				}
			},
			agentBody: "+++\n" + validFront + "+++\nBody.\n",
			wantErr:   `skill "../settings.json" must be kebab-case`,
		},
		{
			name: "newline path traversal skill key with agent referencing only valid skill",
			setupLock: func(t *testing.T, lockPath string) {
				t.Helper()
				if err := os.WriteFile(lockPath, []byte(`{"skills":{"example-skill":{},"daisyui\n../x":{}},"version":2}`), 0o644); err != nil {
					t.Fatal(err)
				}
			},
			wantErr: `skill "daisyui\n../x" must be kebab-case`,
		},
		{
			name: "uppercase skill key unreferenced by agent",
			setupLock: func(t *testing.T, lockPath string) {
				t.Helper()
				if err := os.WriteFile(lockPath, []byte(`{"skills":{"UpperCase":{}},"version":2}`), 0o644); err != nil {
					t.Fatal(err)
				}
			},
			agentBody: "+++\n" + validFront + "+++\nBody.\n",
			wantErr:   `skill "UpperCase" must be kebab-case`,
		},
		{
			name: "empty skill key unreferenced by agent",
			setupLock: func(t *testing.T, lockPath string) {
				t.Helper()
				if err := os.WriteFile(lockPath, []byte(`{"skills":{"":{}},"version":2}`), 0o644); err != nil {
					t.Fatal(err)
				}
			},
			agentBody: "+++\n" + validFront + "+++\nBody.\n",
			wantErr:   `skill "" must be kebab-case`,
		},
		{
			name: "versioned skill names with single dots pass",
			setupLock: func(t *testing.T, lockPath string) {
				t.Helper()
				if err := os.WriteFile(lockPath, []byte(`{"skills":{"solid-2.0":{},"solid-2.0-cheatsheet":{}},"version":2}`), 0o644); err != nil {
					t.Fatal(err)
				}
			},
			agentBody: "+++\n" + strings.Replace(validFront, "[antigravity]", "skills = [\"solid-2.0\", \"solid-2.0-cheatsheet\"]\n[antigravity]", 1) + "+++\nBody.\n",
			wantErr:   "",
		},
		{
			name: "consecutive dots skill key rejected",
			setupLock: func(t *testing.T, lockPath string) {
				t.Helper()
				if err := os.WriteFile(lockPath, []byte(`{"skills":{"a..b":{}},"version":2}`), 0o644); err != nil {
					t.Fatal(err)
				}
			},
			agentBody: "+++\n" + validFront + "+++\nBody.\n",
			wantErr:   `skill "a..b" must be kebab-case`,
		},
		{
			name: "leading dot skill key rejected",
			setupLock: func(t *testing.T, lockPath string) {
				t.Helper()
				if err := os.WriteFile(lockPath, []byte(`{"skills":{".solid":{}},"version":2}`), 0o644); err != nil {
					t.Fatal(err)
				}
			},
			agentBody: "+++\n" + validFront + "+++\nBody.\n",
			wantErr:   `skill ".solid" must be kebab-case`,
		},
		{
			name: "trailing dot skill key rejected",
			setupLock: func(t *testing.T, lockPath string) {
				t.Helper()
				if err := os.WriteFile(lockPath, []byte(`{"skills":{"solid.":{}},"version":2}`), 0o644); err != nil {
					t.Fatal(err)
				}
			},
			agentBody: "+++\n" + validFront + "+++\nBody.\n",
			wantErr:   `skill "solid." must be kebab-case`,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			srcDir := filepath.Join("testdata", "src")
			if tt.agentBody != "" {
				srcDir = t.TempDir()
				if err := os.WriteFile(filepath.Join(srcDir, "probe.md"), []byte(tt.agentBody), 0o644); err != nil {
					t.Fatal(err)
				}
			}
			cfg := testConfig(t, srcDir)
			tt.setupLock(t, cfg.skillsLock)

			err := run(cfg, true, false, io.Discard)
			if tt.wantErr == "" {
				if err != nil {
					t.Fatalf("want nil error, got %v", err)
				}
				return
			}
			if err == nil || !strings.Contains(err.Error(), tt.wantErr) {
				t.Fatalf("want error containing %q, got %v", tt.wantErr, err)
			}
		})
	}
}

func TestRepoAgentSources(t *testing.T) {
	tmp := t.TempDir()
	cfg := config{
		srcDir:         filepath.Join("..", "..", ".agents", "agent-src"),
		claudeDir:      filepath.Join(tmp, "claude"),
		antigravityDir: filepath.Join(tmp, "antigravity"),
		skillsLock:     filepath.Join("..", "..", "skills-lock.json"),
	}

	var checkOut bytes.Buffer
	if err := run(cfg, true, false, &checkOut); err != nil {
		t.Fatalf("non-strict check of repo agent sources failed: %v", err)
	}
	if !strings.HasSuffix(checkOut.String(), " agents valid (no generated directories on disk)\n") {
		t.Errorf("unexpected check output: %q", checkOut.String())
	}

	if err := run(cfg, false, false, io.Discard); err != nil {
		t.Fatalf("generate from repo agent sources failed: %v", err)
	}
	var strictOut bytes.Buffer
	if err := run(cfg, true, true, &strictOut); err != nil {
		t.Fatalf("strict check after generating into temp dirs failed: %v", err)
	}
	if !strings.HasSuffix(strictOut.String(), " agents up to date\n") {
		t.Errorf("unexpected strict check output: %q", strictOut.String())
	}
}
