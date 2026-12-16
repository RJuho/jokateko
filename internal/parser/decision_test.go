package parser_test

import (
	"slices"
	"strings"
	"testing"

	"github.com/RJuho/jokateko/internal/model"
	"github.com/RJuho/jokateko/internal/parser"
)

func TestParseAndFormatDecisionRoundTrip(t *testing.T) {
	orig := model.Decision{
		ID:            "261216-storage-engine",
		Title:         "Choose Local Storage Engine",
		Status:        model.DecisionStatusAnswered,
		Priority:      model.PriorityHigh,
		Summary:       "Select the embedded persistence format for Decisions.",
		SelectionMode: model.SelectionModeMulti,
		AskedBy:       "agent:architect",
		AnsweredBy:    "human:juho",
		SelectedOptions: []string{
			"sqlite",
			"markdown",
		},
		Tasks:      []string{"261216-task-a"},
		Milestones: []string{"261216-decisions-pwa"},
		Strategies: []string{"zero-cgo"},
		Glossary:   []string{"tasks-as-code"},
		Decisions:  []string{"261215-prior-choice"},
		Tags:       []string{"architecture", "backend"},
		QuestionMedia: []model.MediaDescriptor{
			{
				ID:         "261216-0123456789abcdef.png",
				Kind:       model.MediaKindImage,
				MIME:       "image/png",
				Filename:   "diagram.png",
				Size:       1024,
				SHA256:     "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
				Alt:        "Architecture overview diagram",
				SourcePath: "docs/diagram.png",
			},
			{
				ID:         "261216-fedcba9876543210.mp4",
				Kind:       model.MediaKindVideo,
				MIME:       "video/mp4",
				Filename:   "walkthrough.mp4",
				Size:       4096,
				SHA256:     "fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210",
				Alt:        "Prototype walkthrough",
				PlayType:   model.VideoPlayAutoplayLoop,
				SourcePath: "docs/walkthrough.mp4",
			},
		},
		Options: []model.DecisionOption{
			{
				ID:          "sqlite",
				Label:       "SQLite In-Memory Index",
				Recommended: true,
				Current:     true,
				Description: "Uses **modernc.org/sqlite** with FTS5.\n\n```mermaid\ngraph LR\n  A --> B\n```",
				Media: []model.MediaDescriptor{
					{
						ID:         "261216-aaaaaaaaaaaaaaaa.webm",
						Kind:       model.MediaKindVideo,
						MIME:       "video/webm",
						Filename:   "sqlite-demo.webm",
						Size:       2048,
						SHA256:     "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
						Alt:        "SQLite benchmark demo",
						PlayType:   model.VideoPlayNormal,
						SourcePath: "assets/sqlite-demo.webm",
					},
				},
			},
			{
				ID:          "markdown",
				Label:       "Markdown Files as Source of Truth",
				Recommended: true,
				Current:     false,
				Description: "Git-friendly `+++` TOML frontmatter files.",
			},
		},
		Question:   "Which storage architecture should we keep?\n\nExample snippet:\n```markdown\n## Answer\nThis heading is inside a fenced code block.\n```\n\n~~~markdown\n## Answer\nAlso inside a tilde fence.\n~~~",
		Answer:     "Keep **both** Markdown files and the SQLite index.",
		CreatedAt:  "2026-12-16T10:00:00Z",
		ChangedAt:  "2026-12-16T11:00:00Z",
		AnsweredAt: "2026-12-16T11:00:00Z",
		ResolvedAt: "2026-12-16T12:00:00Z",
	}

	raw, err := parser.FormatDecision(orig)
	if err != nil {
		t.Fatalf("FormatDecision: %v", err)
	}

	parsed, err := parser.ParseDecision(raw, orig.ID)
	if err != nil {
		t.Fatalf("ParseDecision: %v\ncontent:\n%s", err, raw)
	}

	if parsed.Title != orig.Title || parsed.Status != orig.Status || parsed.Priority != orig.Priority ||
		parsed.Summary != orig.Summary || parsed.SelectionMode != orig.SelectionMode ||
		parsed.AskedBy != orig.AskedBy || parsed.AnsweredBy != orig.AnsweredBy {
		t.Fatalf("scalar metadata mismatch: got %+v", parsed)
	}
	if !slices.Equal(parsed.SelectedOptions, orig.SelectedOptions) {
		t.Errorf("SelectedOptions = %v, want %v", parsed.SelectedOptions, orig.SelectedOptions)
	}
	if !slices.Equal(parsed.Tasks, orig.Tasks) ||
		!slices.Equal(parsed.Milestones, orig.Milestones) ||
		!slices.Equal(parsed.Strategies, orig.Strategies) ||
		!slices.Equal(parsed.Glossary, orig.Glossary) ||
		!slices.Equal(parsed.Decisions, orig.Decisions) ||
		!slices.Equal(parsed.Tags, orig.Tags) {
		t.Errorf("links or tags mismatch: got %+v", parsed)
	}
	if len(parsed.QuestionMedia) != 2 || parsed.QuestionMedia[1].PlayType != model.VideoPlayAutoplayLoop || parsed.QuestionMedia[0].SourcePath != "docs/diagram.png" {
		t.Errorf("QuestionMedia mismatch: %+v", parsed.QuestionMedia)
	}
	if len(parsed.Options) != 2 {
		t.Fatalf("Options len = %d, want 2", len(parsed.Options))
	}
	opt0 := parsed.Options[0]
	if !opt0.Recommended || !opt0.Current {
		t.Errorf("expected coexisting recommended=true and current=true, got %+v", opt0)
	}
	if !strings.Contains(opt0.DescriptionHTML, "<strong>modernc.org/sqlite</strong>") {
		t.Errorf("expected rendered option DescriptionHTML, got %q", opt0.DescriptionHTML)
	}
	if len(opt0.Media) != 1 || opt0.Media[0].PlayType != model.VideoPlayNormal || opt0.Media[0].SourcePath != "assets/sqlite-demo.webm" {
		t.Errorf("option media mismatch: %+v", opt0.Media)
	}
	if parsed.Question != orig.Question {
		t.Errorf("Question mismatch:\ngot:\n%s\nwant:\n%s", parsed.Question, orig.Question)
	}
	if parsed.Answer != orig.Answer {
		t.Errorf("Answer mismatch:\ngot: %q\nwant: %q", parsed.Answer, orig.Answer)
	}
	if !strings.Contains(parsed.QuestionHTML, "## Answer") {
		t.Errorf("expected fenced code block content preserved in QuestionHTML, got %q", parsed.QuestionHTML)
	}
	if !strings.Contains(parsed.AnswerHTML, "<strong>both</strong>") {
		t.Errorf("expected rendered AnswerHTML, got %q", parsed.AnswerHTML)
	}
	if parsed.CreatedAt != orig.CreatedAt || parsed.ChangedAt != orig.ChangedAt ||
		parsed.AnsweredAt != orig.AnsweredAt || parsed.ResolvedAt != orig.ResolvedAt {
		t.Errorf("timestamps mismatch: %+v", parsed)
	}

	// Second format pass should remain identical.
	raw2, err := parser.FormatDecision(*parsed)
	if err != nil {
		t.Fatalf("second FormatDecision: %v", err)
	}
	if string(raw2) != string(raw) {
		t.Errorf("format output not idempotent:\n--- first ---\n%s\n--- second ---\n%s", raw, raw2)
	}
}

func TestParseDecisionDefaultsAndSections(t *testing.T) {
	t.Run("defaults without options", func(t *testing.T) {
		src := "+++\ntitle = \"Open Question\"\nsummary = \"Needs feedback\"\n+++\n\nJust a body without explicit Question heading.\n\n## Answer\n\nLooks good.\n"
		d, err := parser.ParseDecision([]byte(src), "261216-open-question")
		if err != nil {
			t.Fatalf("ParseDecision: %v", err)
		}
		if d.Status != model.DecisionStatusPending {
			t.Errorf("Status = %q, want pending", d.Status)
		}
		if d.Priority != model.PriorityMedium {
			t.Errorf("Priority = %q, want medium", d.Priority)
		}
		if d.SelectionMode != model.SelectionModeNone {
			t.Errorf("SelectionMode = %q, want none", d.SelectionMode)
		}
		if d.CreatedAt != "2026-12-16T00:00:00Z" {
			t.Errorf("CreatedAt = %q, want 2026-12-16T00:00:00Z", d.CreatedAt)
		}
		if d.ChangedAt != d.CreatedAt {
			t.Errorf("ChangedAt = %q, want %q", d.ChangedAt, d.CreatedAt)
		}
		if d.Question != "Just a body without explicit Question heading." {
			t.Errorf("Question = %q", d.Question)
		}
		if d.Answer != "Looks good." {
			t.Errorf("Answer = %q", d.Answer)
		}
	})

	t.Run("defaults with options to single", func(t *testing.T) {
		src := "+++\ntitle = \"With Opts\"\nsummary = \"Pick one\"\n[[options]]\nid = \"a\"\nlabel = \"Option A\"\n+++\n"
		d, err := parser.ParseDecision([]byte(src), "261216-with-opts")
		if err != nil {
			t.Fatalf("ParseDecision: %v", err)
		}
		if d.SelectionMode != model.SelectionModeSingle {
			t.Errorf("SelectionMode = %q, want single", d.SelectionMode)
		}
	})

	t.Run("errors on missing required fields or malformed frontmatter", func(t *testing.T) {
		cases := []string{
			"no frontmatter",
			"+++\ntitle = \"Missing summary\"\n+++\n",
			"+++\nsummary = \"Missing title\"\n+++\n",
			"+++\ninvalid = [toml\n+++\n",
		}
		for _, src := range cases {
			if _, err := parser.ParseDecision([]byte(src), "261216-bad"); err == nil {
				t.Errorf("expected error for %q", src)
			}
		}
	})
}

func TestSplitDecisionSectionsEdgeCases(t *testing.T) {
	body := "Preamble line\r\n\r\n## Question ##\r\n\r\nReal question\r\n````md\r\n## Answer\r\n```not closing\r\n````\r\nStill question\r\n\r\n## Answer\r\n\r\nReal answer\r\n~~~txt\r\n## Question\r\ninside tilde\r\n~~~\r\n"
	q, a := parser.SplitDecisionSections(body)
	if !strings.Contains(q, "Preamble line") || !strings.Contains(q, "Still question") || !strings.Contains(q, "```not closing") {
		t.Errorf("unexpected question split:\n%s", q)
	}
	if !strings.Contains(a, "Real answer") || !strings.Contains(a, "inside tilde") {
		t.Errorf("unexpected answer split:\n%s", a)
	}
	if strings.Contains(q, "Real answer") {
		t.Errorf("answer leaked into question:\n%s", q)
	}
}

func TestHasDecisionSectionHeading(t *testing.T) {
	tests := []struct {
		name string
		md   string
		want bool
	}{
		{"plain text", "Just a question\n\n## Details\nMore info", false},
		{"un-fenced answer heading", "Intro\n## Answer\nInjected", true},
		{"un-fenced question heading case-insensitive", "Intro\n## question\nInjected", true},
		{"fenced backticks ignored", "Example:\n```markdown\n## Answer\n## Question\n```\nDone", false},
		{"fenced tildes ignored", "Example:\n~~~\n## Answer\n~~~\nDone", false},
		{"4-backtick fence protects inner triple backticks", "````mermaid\nA[\"```\"] --> B\n```\n## Answer\nFake\n````", false},
		{"heading after closed fence detected", "```md\n## Answer\n```\n## Answer\nReal breakout", true},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			if got := parser.HasDecisionSectionHeading(tc.md); got != tc.want {
				t.Fatalf("HasDecisionSectionHeading = %v, want %v", got, tc.want)
			}
		})
	}
}
