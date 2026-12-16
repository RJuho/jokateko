package validator_test

import (
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/RJuho/jokateko/internal/config"
	"github.com/RJuho/jokateko/internal/media"
	"github.com/RJuho/jokateko/internal/validator"
)

func writeSamplePNG(t *testing.T, path string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	png := []byte{0x89, 'P', 'N', 'G', '\r', '\n', 0x1A, '\n', 0, 0, 0, 13, 'I', 'H', 'D', 'R', 1, 2, 3, 4}
	if err := os.WriteFile(path, png, 0o644); err != nil {
		t.Fatal(err)
	}
}

func TestValidateWorkspace_ValidDecisions(t *testing.T) {
	wsDir := createValidWorkspace(t)
	decisionsDir := filepath.Join(wsDir, ".jokateko", "decisions")
	if err := os.MkdirAll(decisionsDir, 0o755); err != nil {
		t.Fatal(err)
	}
	writeSamplePNG(t, filepath.Join(wsDir, "assets", "diagram.png"))

	dec1 := `+++
title = "Base Decision"
status = "answered"
priority = "high"
summary = "Foundational choice"
selection_mode = "single"
selected_options = ["opt-a"]
tags = ["backend"]

[[options]]
id = "opt-a"
label = "Option A"
recommended = true
current = true
+++

## Question

Should we keep Option A?

## Answer

Yes, keep it.
`
	dec2 := `+++
title = "Linked Decision"
status = "pending"
priority = "medium"
summary = "Links to all entities"
selection_mode = "multi"
tasks = ["260901-task-one"]
milestones = ["260915-mvp"]
strategies = ["zero-cgo"]
glossary = ["tac"]
decisions = ["261215-base-decision"]
tags = ["core"]

[[question_media]]
id = "261216-0123456789abcdef.png"
kind = "image"
mime = "image/png"
filename = "diagram.png"
size = 20
sha256 = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
alt = "System diagram"
source_path = "assets/diagram.png"

[[options]]
id = "x"
label = "Choice X"
+++

## Question

Review attached diagram.
`
	if err := os.WriteFile(filepath.Join(decisionsDir, "261215-base-decision.md"), []byte(dec1), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(decisionsDir, "261216-linked-decision.md"), []byte(dec2), 0o644); err != nil {
		t.Fatal(err)
	}

	res, err := validator.ValidateWorkspace(wsDir)
	if err != nil {
		t.Fatalf("ValidateWorkspace: %v", err)
	}
	if res.HasErrors() || res.WarningCount() > 0 {
		t.Fatalf("expected clean validation, got:\n%s", res.FormatReport())
	}
	if res.DecisionCount != 2 {
		t.Errorf("DecisionCount = %d, want 2", res.DecisionCount)
	}
	if report := res.FormatReport(); !strings.Contains(report, "Decisions: 2 files parsed") {
		t.Errorf("report missing Decisions count:\n%s", report)
	}
}

func TestValidateDecision_AllRules(t *testing.T) {
	wsDir := t.TempDir()
	cfg := config.Default(wsDir)
	cfg.Tags.EnforceAllowed = true
	cfg.Tags.Allowed = []string{"backend"}

	baseCtx := validator.DecisionContext{
		Config:           cfg,
		AllTaskSlugs:     map[string]bool{"261216-task-a": true},
		MilestoneSlugs:   map[string]bool{"261216-ms-a": true},
		StrategySlugs:    map[string]bool{"strat-a": true},
		GlossarySlugs:    map[string]bool{"term-a": true},
		AllDecisionSlugs: map[string]bool{"261216-dec-a": true, "261216-self": true},
		AllowedTags:      map[string]bool{"backend": true},
		MediaEngine:      media.New(wsDir, "", cfg.Media),
	}

	hasRule := func(diags []validator.Diagnostic, ruleID string, sev validator.Severity) bool {
		return slices.ContainsFunc(diags, func(d validator.Diagnostic) bool {
			return d.RuleID == ruleID && d.Severity == sev
		})
	}

	t.Run("DEC-001 filename warning", func(t *testing.T) {
		src := "+++\ntitle = \"T\"\nsummary = \"S\"\nstatus = \"pending\"\n+++\n"
		_, diags := validator.ValidateDecision("/tmp/no-date.md", []byte(src), baseCtx)
		if !hasRule(diags, "DEC-001", validator.SeverityWarning) {
			t.Fatalf("expected DEC-001 warning, got %+v", diags)
		}
	})

	t.Run("DEC-002 bad frontmatter", func(t *testing.T) {
		_, diags := validator.ValidateDecision("/tmp/261216-bad.md", []byte("no delimiter"), baseCtx)
		if !hasRule(diags, "DEC-002", validator.SeverityError) {
			t.Fatalf("expected DEC-002 error, got %+v", diags)
		}
		_, diags2 := validator.ValidateDecision("/tmp/261216-bad2.md", []byte("+++\ninvalid = [\n+++\n"), baseCtx)
		if !hasRule(diags2, "DEC-002", validator.SeverityError) {
			t.Fatalf("expected DEC-002 TOML error, got %+v", diags2)
		}
	})

	t.Run("DEC-003 DEC-004 DEC-005 DEC-006 DEC-007", func(t *testing.T) {
		src := `+++
status = "bogus"
priority = "ultra"
tasks = ["missing-task"]
milestones = ["missing-ms"]
strategies = ["missing-strat"]
glossary = ["missing-term"]
decisions = ["261216-self", "missing-dec"]
tags = ["forbidden"]
+++
`
		_, diags := validator.ValidateDecision("/tmp/261216-self.md", []byte(src), baseCtx)
		for _, want := range []struct {
			id  string
			sev validator.Severity
		}{
			{"DEC-003", validator.SeverityError},
			{"DEC-004", validator.SeverityError},
			{"DEC-005", validator.SeverityWarning},
			{"DEC-006", validator.SeverityError},
			{"DEC-007", validator.SeverityError},
		} {
			if !hasRule(diags, want.id, want.sev) {
				t.Errorf("missing %s (%s) in %+v", want.id, want.sev, diags)
			}
		}
	})

	t.Run("DEC-008 options and selection_mode", func(t *testing.T) {
		src := `+++
title = "T"
summary = "S"
status = "pending"
selection_mode = "single"
selected_options = ["dup", "dup", "unknown"]

[[options]]
id = "dup"
label = "First"

[[options]]
id = "dup"
label = ""
+++
`
		_, diags := validator.ValidateDecision("/tmp/261216-opts.md", []byte(src), baseCtx)
		if !hasRule(diags, "DEC-008", validator.SeverityError) {
			t.Fatalf("expected DEC-008 errors, got %+v", diags)
		}

		srcNone := `+++
title = "T"
summary = "S"
status = "pending"
selection_mode = "none"
selected_options = ["a"]

[[options]]
id = "a"
label = "A"
+++
`
		_, diagsNone := validator.ValidateDecision("/tmp/261216-none.md", []byte(srcNone), baseCtx)
		if !hasRule(diagsNone, "DEC-008", validator.SeverityError) {
			t.Fatalf("expected DEC-008 error for selection_mode=none with selected_options, got %+v", diagsNone)
		}
	})

	t.Run("DEC-009 malformed media and DEC-011 missing alt", func(t *testing.T) {
		src := `+++
title = "T"
summary = "S"
status = "pending"

[[question_media]]
id = "BAD_ID"
kind = "image"
play_type = "normal"
source_path = "../escape.png"
alt = ""

[[options]]
id = "a"
label = "A"

[[options.media]]
id = "261216-1234567890abcdef.mp4"
kind = "video"
play_type = "loop-forever"
alt = ""
+++
`
		_, diags := validator.ValidateDecision("/tmp/261216-media.md", []byte(src), baseCtx)
		if !hasRule(diags, "DEC-009", validator.SeverityError) {
			t.Errorf("expected DEC-009 error, got %+v", diags)
		}
		if !hasRule(diags, "DEC-011", validator.SeverityWarning) {
			t.Errorf("expected DEC-011 warning, got %+v", diags)
		}
	})

	t.Run("DEC-009 missing_media_severity modes", func(t *testing.T) {
		src := `+++
title = "T"
summary = "S"
status = "pending"

[[question_media]]
id = "261216-0123456789abcdef.png"
kind = "image"
alt = "Missing diagram"
source_path = "assets/missing.png"
+++
`
		for _, tc := range []struct {
			mode    string
			wantAny bool
			wantSev validator.Severity
		}{
			{"warning", true, validator.SeverityWarning},
			{"error", true, validator.SeverityError},
			{"ignore", false, ""},
		} {
			t.Run(tc.mode, func(t *testing.T) {
				c := *cfg
				c.Media.MissingMediaSeverity = tc.mode
				ctx := baseCtx
				ctx.Config = &c
				ctx.MediaEngine = media.New(wsDir, "", c.Media)
				_, diags := validator.ValidateDecision("/tmp/261216-missing.md", []byte(src), ctx)
				found := slices.ContainsFunc(diags, func(d validator.Diagnostic) bool { return d.RuleID == "DEC-009" })
				if found != tc.wantAny {
					t.Fatalf("mode %q: found DEC-009 = %v, want %v (%+v)", tc.mode, found, tc.wantAny, diags)
				}
				if tc.wantAny && !hasRule(diags, "DEC-009", tc.wantSev) {
					t.Errorf("mode %q: expected severity %s, got %+v", tc.mode, tc.wantSev, diags)
				}
			})
		}
	})

	t.Run("DEC-010 answered without options or comment", func(t *testing.T) {
		src := "+++\ntitle = \"T\"\nsummary = \"S\"\nstatus = \"resolved\"\n+++\n\n## Question\n\nAny thoughts?\n"
		_, diags := validator.ValidateDecision("/tmp/261216-empty-ans.md", []byte(src), baseCtx)
		if !hasRule(diags, "DEC-010", validator.SeverityWarning) {
			t.Fatalf("expected DEC-010 warning, got %+v", diags)
		}
	})

	t.Run("DEC-009 unsafe MIME and negative size rejected even when missing_media_severity=ignore", func(t *testing.T) {
		c := *cfg
		c.Media.MissingMediaSeverity = "ignore"
		ctx := baseCtx
		ctx.Config = &c
		ctx.MediaEngine = media.New(wsDir, "", c.Media)

		srcUnsafeMIME := `+++
title = "T"
summary = "S"
status = "pending"

[[question_media]]
id = "261216-0123456789abcdef.png"
kind = "image"
mime = "image/svg+xml"
alt = "Unsafe vector"
+++
`
		_, diagsMIME := validator.ValidateDecision("/tmp/261216-svg.md", []byte(srcUnsafeMIME), ctx)
		if !hasRule(diagsMIME, "DEC-009", validator.SeverityError) {
			t.Fatalf("expected DEC-009 error for unsafe MIME under ignore mode, got %+v", diagsMIME)
		}

		srcNegSize := `+++
title = "T"
summary = "S"
status = "pending"

[[question_media]]
id = "261216-0123456789abcdef.png"
kind = "image"
mime = "image/png"
size = -1
alt = "Negative size"
+++
`
		_, diagsSize := validator.ValidateDecision("/tmp/261216-negsize.md", []byte(srcNegSize), ctx)
		if !hasRule(diagsSize, "DEC-009", validator.SeverityError) {
			t.Fatalf("expected DEC-009 error for negative size under ignore mode, got %+v", diagsSize)
		}
	})
}
