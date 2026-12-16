package exporter_test

import (
	"bytes"
	"crypto/sha512"
	"encoding/base64"
	"encoding/json"
	"html"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"testing"

	"github.com/RJuho/jokateko/internal/config"
	"github.com/RJuho/jokateko/internal/exporter"
	"github.com/RJuho/jokateko/internal/model"
	"github.com/RJuho/jokateko/internal/store"
	"github.com/RJuho/jokateko/internal/watcher"
	"github.com/RJuho/jokateko/web"
)

func TestBuildSnapshot(t *testing.T) {
	st, err := store.OpenMemory()
	if err != nil {
		t.Fatalf("failed to open store: %v", err)
	}
	defer st.Close()

	ctx := t.Context()
	cfg := config.Default(t.TempDir())
	cfg.Project.Name = "Test Project"
	cfg.Project.Locale = "fi-FI"

	// Seed task
	_ = st.UpsertTask(ctx, model.Task{
		ID:       "task-1",
		Title:    "First Task",
		Status:   "ready",
		Priority: model.PriorityHigh,
		Summary:  "Summary 1",
	})

	// Seed milestone
	_ = st.UpsertMilestone(ctx, model.Milestone{
		ID:    "ms-1",
		Title: "Milestone 1",
	})

	// Seed strategy
	_ = st.UpsertStrategy(ctx, model.Strategy{
		ID:    "strat-1",
		Title: "Strategy 1",
		Tier:  model.TierCore,
	})

	// Seed glossary
	_ = st.UpsertGlossaryTerm(ctx, model.GlossaryTerm{
		ID:    "term-1",
		Title: "Term 1",
	})

	snap, err := exporter.BuildSnapshot(ctx, cfg, st)
	if err != nil {
		t.Fatalf("BuildSnapshot failed: %v", err)
	}

	if snap.Config.Project.Name != "Test Project" {
		t.Errorf("expected project name 'Test Project', got %q", snap.Config.Project.Name)
	}
	if snap.Config.Project.Locale != "fi-FI" {
		t.Errorf("expected project locale 'fi-FI', got %q", snap.Config.Project.Locale)
	}
	if len(snap.Tasks) != 1 || snap.Tasks[0].ID != "task-1" {
		t.Errorf("expected 1 task, got %+v", snap.Tasks)
	}
	if len(snap.Milestones) != 1 || snap.Milestones[0].ID != "ms-1" {
		t.Errorf("expected 1 milestone, got %+v", snap.Milestones)
	}
	if len(snap.Strategies) != 1 || snap.Strategies[0].ID != "strat-1" {
		t.Errorf("expected 1 strategy, got %+v", snap.Strategies)
	}
	if len(snap.Glossary) != 1 || snap.Glossary[0].ID != "term-1" {
		t.Errorf("expected 1 glossary term, got %+v", snap.Glossary)
	}
}

func TestSerializeSnapshot_HTMLSafe(t *testing.T) {
	snap := &model.Snapshot{
		Tasks: []model.Task{
			{
				ID:      "dangerous-task",
				Title:   "<script>alert('xss')</script>",
				Summary: "Tags like <b> & <i> must be escaped",
			},
		},
	}

	data, err := exporter.SerializeSnapshot(snap)
	if err != nil {
		t.Fatalf("SerializeSnapshot failed: %v", err)
	}

	raw := string(data)
	// Must not contain literal </script>
	if strings.Contains(raw, "</script>") {
		t.Errorf("JSON output contains unescaped </script>: %s", raw)
	}
	if !strings.Contains(raw, `\u003cscript\u003e`) {
		t.Errorf("expected HTML-escaped opening script tag, got %s", raw)
	}

	// Must unmarshal cleanly back to original struct
	var roundTrip model.Snapshot
	if err := json.Unmarshal(data, &roundTrip); err != nil {
		t.Fatalf("failed to unmarshal JSON: %v", err)
	}
	if roundTrip.Tasks[0].Title != "<script>alert('xss')</script>" {
		t.Errorf("round-trip title mismatch: %q", roundTrip.Tasks[0].Title)
	}
}

func TestInjectSnapshot(t *testing.T) {
	template := []byte(`<html><head><script id="jokateko-data">/* JOKATEKO_PAYLOAD_PLACEHOLDER */</script></head><body></body></html>`)
	payload := []byte(`{"project":"jokateko"}`)

	// 1. Success case
	injected, err := exporter.InjectSnapshot(template, payload)
	if err != nil {
		t.Fatalf("InjectSnapshot failed: %v", err)
	}
	expected := `<html><head><script id="jokateko-data">{"project":"jokateko"}</script></head><body></body></html>`
	if string(injected) != expected {
		t.Errorf("unexpected injected HTML:\n%s", string(injected))
	}

	// 2. Missing placeholder
	noPlaceholder := []byte(`<html><head></head><body>No placeholder here</body></html>`)
	_, err = exporter.InjectSnapshot(noPlaceholder, payload)
	if err == nil {
		t.Fatal("expected error when placeholder is missing")
	}
}

func TestExport_EndToEnd(t *testing.T) {
	dir := t.TempDir()
	outPath := filepath.Join(dir, "dist", "index.html")

	st, err := store.OpenMemory()
	if err != nil {
		t.Fatalf("failed to open store: %v", err)
	}
	defer st.Close()

	ctx := t.Context()
	cfg := config.Default(dir)
	cfg.Project.Name = "Offline Board"

	_ = st.UpsertTask(ctx, model.Task{
		ID:       "task-offline",
		Title:    "Offline Task",
		Status:   "done",
		Priority: model.PriorityMedium,
		Summary:  "Snapshot exported task",
	})

	bytesWritten, err := exporter.Export(ctx, cfg, st, outPath, exporter.MermaidCDN)
	if err != nil {
		t.Fatalf("Export failed: %v", err)
	}
	if bytesWritten <= 0 {
		t.Errorf("expected positive bytes written, got %d", bytesWritten)
	}

	// Verify file on disk
	fileContent, err := os.ReadFile(outPath)
	if err != nil {
		t.Fatalf("failed to read exported file: %v", err)
	}

	if !bytes.Contains(fileContent, []byte("task-offline")) {
		t.Errorf("expected exported file to contain task-offline")
	}
	if bytes.Contains(fileContent, []byte(exporter.PayloadPlaceholder)) {
		t.Errorf("exported file should no longer contain placeholder")
	}
}

func TestParseMermaidMode(t *testing.T) {
	for in, want := range map[string]exporter.MermaidMode{
		"cdn":     exporter.MermaidCDN,
		"bundled": exporter.MermaidBundled,
		" NONE ":  exporter.MermaidNone,
	} {
		got, err := exporter.ParseMermaidMode(in)
		if err != nil || got != want {
			t.Errorf("ParseMermaidMode(%q) = %q, %v; want %q", in, got, err, want)
		}
	}
	if _, err := exporter.ParseMermaidMode("inline"); err == nil {
		t.Error("expected error for unknown mode")
	}
}

func TestInjectMermaid(t *testing.T) {
	template := []byte("<html><head><title>x</title></head><body><div id=\"app\"></div></body></html>")
	runtime := []byte("globalThis.mermaid={};")

	for _, mode := range []exporter.MermaidMode{exporter.MermaidCDN, exporter.MermaidNone} {
		out, err := exporter.InjectMermaid(template, mode, runtime)
		if err != nil {
			t.Fatalf("%s: %v", mode, err)
		}
		if !bytes.Contains(out, []byte(`<meta name="jokateko-mermaid" content="`+string(mode)+`" />`+"\n</head>")) {
			t.Errorf("%s: expected mode meta before </head>, got %s", mode, out)
		}
		if bytes.Contains(out, runtime) {
			t.Errorf("%s: runtime must not be inlined", mode)
		}
	}

	out, err := exporter.InjectMermaid(template, exporter.MermaidBundled, runtime)
	if err != nil {
		t.Fatalf("bundled: %v", err)
	}
	wantBlock := `<script type="text/plain" id="jokateko-mermaid-src">globalThis.mermaid={};</script>` + "\n</body>"
	if !bytes.Contains(out, []byte(wantBlock)) {
		t.Errorf("bundled: expected inert runtime block before </body>, got %s", out)
	}

	// A runtime that would terminate the inert block early must be rejected
	if _, err := exporter.InjectMermaid(template, exporter.MermaidBundled, []byte("a='</SCRIPT>'")); err == nil {
		t.Error("expected error for runtime containing </script")
	}
}

func TestExport_MermaidModes(t *testing.T) {
	dir := t.TempDir()
	st, err := store.OpenMemory()
	if err != nil {
		t.Fatalf("failed to open store: %v", err)
	}
	defer st.Close()
	cfg := config.Default(dir)

	runtime, err := web.GetMermaidRuntime()
	if err != nil {
		t.Fatalf("embedded mermaid runtime: %v", err)
	}
	runtimeJS, err := web.GetMermaidJS()
	if err != nil {
		t.Fatalf("embedded mermaid js: %v", err)
	}

	sizes := map[exporter.MermaidMode]int64{}
	for _, mode := range []exporter.MermaidMode{exporter.MermaidCDN, exporter.MermaidBundled, exporter.MermaidNone} {
		outPath := filepath.Join(dir, string(mode)+".html")
		size, err := exporter.Export(t.Context(), cfg, st, outPath, mode)
		if err != nil {
			t.Fatalf("%s: Export failed: %v", mode, err)
		}
		sizes[mode] = size

		content, err := os.ReadFile(outPath)
		if err != nil {
			t.Fatalf("%s: %v", mode, err)
		}
		if !bytes.Contains(content, []byte(`content="`+string(mode)+`"`)) {
			t.Errorf("%s: missing jokateko-mermaid meta", mode)
		}
		if got := bytes.Contains(content, runtimeJS); got != (mode == exporter.MermaidBundled) {
			t.Errorf("%s: runtime inlined = %v", mode, got)
		}
	}

	if sizes[exporter.MermaidBundled] < sizes[exporter.MermaidCDN]+int64(len(runtimeJS)) {
		t.Errorf("bundled export (%d) should be larger than cdn export (%d) by the runtime", sizes[exporter.MermaidBundled], sizes[exporter.MermaidCDN])
	}
	if !strings.Contains(runtime.CDNURL(), "mermaid@"+runtime.Version+"/dist/mermaid.min.js") {
		t.Errorf("unexpected CDN URL %q", runtime.CDNURL())
	}
}

func TestInjectCSP(t *testing.T) {
	tmpl := []byte("<html><head>\n  <meta charset=\"UTF-8\" />\n  <style>a{}</style>\n</head><body><script>x</script></body></html>")

	out, err := exporter.InjectCSP(tmpl, "default-src 'self'; script-src 'self' 'sha256-a+b/c=' https://cdn.example/x.js")
	if err != nil {
		t.Fatalf("InjectCSP: %v", err)
	}
	meta := `<meta http-equiv="Content-Security-Policy" content="default-src &#39;self&#39;; script-src &#39;self&#39; &#39;sha256-a+b/c=&#39; https://cdn.example/x.js" />`
	metaAt := bytes.Index(out, []byte(meta))
	if metaAt == -1 {
		t.Fatalf("missing CSP meta in %s", out)
	}
	if charsetAt := bytes.Index(out, []byte("<meta charset")); charsetAt > metaAt {
		t.Errorf("CSP meta should follow the charset declaration: %s", out)
	}
	if styleAt := bytes.Index(out, []byte("<style>")); styleAt < metaAt {
		t.Errorf("CSP meta must precede the inline style it covers: %s", out)
	}

	if out, err := exporter.InjectCSP(tmpl, ""); err != nil || !bytes.Equal(out, tmpl) {
		t.Errorf("empty policy should leave template unchanged, got %s, %v", out, err)
	}
	if _, err := exporter.InjectCSP([]byte("<html></html>"), "default-src 'none'"); err == nil {
		t.Error("expected error for template without <head>")
	}
}

// Static exports are shared beyond the author's machine, so they must carry the
// live policy, with only the Mermaid sources the chosen mode needs.
func TestExport_ContentSecurityPolicy(t *testing.T) {
	dir := t.TempDir()
	st, err := store.OpenMemory()
	if err != nil {
		t.Fatalf("failed to open store: %v", err)
	}
	defer st.Close()

	runtime, err := web.GetMermaidRuntime()
	if err != nil {
		t.Fatalf("embedded mermaid runtime: %v", err)
	}
	runtimeJS, err := web.GetMermaidJS()
	if err != nil {
		t.Fatalf("embedded mermaid js: %v", err)
	}
	// The bundled block runs as an inline script, so its CSP hash is the SRI hash.
	sum := sha512.Sum384(runtimeJS)
	if got := "sha384-" + base64.StdEncoding.EncodeToString(sum[:]); got != runtime.Integrity {
		t.Fatalf("bundled runtime hash %s != integrity %s", got, runtime.Integrity)
	}
	integrity := "'" + runtime.Integrity + "'"

	cspMeta := regexp.MustCompile(`<meta http-equiv="Content-Security-Policy" content="([^"]*)" />`)
	for _, tc := range []struct {
		mode        exporter.MermaidMode
		want, avoid []string
	}{
		{exporter.MermaidCDN, []string{runtime.CDNURL(), integrity}, nil},
		{exporter.MermaidBundled, []string{integrity}, []string{"cdn.jsdelivr.net"}},
		{exporter.MermaidNone, nil, []string{integrity, "cdn.jsdelivr.net"}},
	} {
		t.Run(string(tc.mode), func(t *testing.T) {
			cfg := config.Default(dir)
			outPath := filepath.Join(dir, string(tc.mode)+".html")
			if _, err := exporter.Export(t.Context(), cfg, st, outPath, tc.mode); err != nil {
				t.Fatalf("Export: %v", err)
			}
			content, err := os.ReadFile(outPath)
			if err != nil {
				t.Fatal(err)
			}
			m := cspMeta.FindSubmatch(content)
			if m == nil {
				t.Fatal("export has no CSP meta")
			}
			policy := html.UnescapeString(string(m[1]))
			scriptSrc := ""
			for directive := range strings.SplitSeq(policy, "; ") {
				if rest, ok := strings.CutPrefix(directive, "script-src "); ok {
					scriptSrc = rest
				}
			}
			if !strings.HasPrefix(scriptSrc, "'self' 'sha256-") {
				t.Errorf("script-src should allow self and the app script hash, got %q", scriptSrc)
			}
			if strings.Contains(scriptSrc, "unsafe-inline") {
				t.Errorf("script-src must not allow inline script: %q", scriptSrc)
			}
			for _, w := range tc.want {
				if !strings.Contains(scriptSrc, w) {
					t.Errorf("script-src missing %q: %q", w, scriptSrc)
				}
			}
			for _, a := range tc.avoid {
				if strings.Contains(policy, a) {
					t.Errorf("policy should not contain %q: %q", a, policy)
				}
			}
			if styleAt := bytes.Index(content, []byte("<style>")); styleAt < bytes.Index(content, m[0]) {
				t.Error("CSP meta must precede the inline style")
			}
		})
	}

	t.Run("disabled policy", func(t *testing.T) {
		cfg := config.Default(dir)
		cfg.Server.Security.CSP.Enabled = false
		outPath := filepath.Join(dir, "no-csp.html")
		if _, err := exporter.Export(t.Context(), cfg, st, outPath, exporter.MermaidNone); err != nil {
			t.Fatalf("Export: %v", err)
		}
		content, err := os.ReadFile(outPath)
		if err != nil {
			t.Fatal(err)
		}
		if bytes.Contains(content, []byte("Content-Security-Policy")) {
			t.Error("disabled CSP should not be emitted")
		}
	})
}

func extractEmbeddedSnapshot(t *testing.T, htmlContent []byte) (model.Snapshot, []byte) {
	t.Helper()
	re := regexp.MustCompile(`(?s)<script id="jokateko-data" type="application/json">\s*(.*?)\s*</script>`)
	m := re.FindSubmatch(htmlContent)
	if m == nil {
		t.Fatal("exported HTML does not contain jokateko-data script tag")
	}
	var snap model.Snapshot
	if err := json.Unmarshal(m[1], &snap); err != nil {
		t.Fatalf("failed to unmarshal embedded snapshot JSON: %v", err)
	}
	return snap, m[1]
}

func TestBuildSnapshot_Decisions(t *testing.T) {
	st, err := store.OpenMemory()
	if err != nil {
		t.Fatalf("failed to open store: %v", err)
	}
	defer func() { _ = st.Close() }()

	ctx := t.Context()
	cfg := config.Default(t.TempDir())

	if err := st.UpsertDecision(ctx, model.Decision{
		ID:            "261216-dec-answered",
		Title:         "Earlier Decision",
		Status:        model.DecisionStatusAnswered,
		Priority:      model.PriorityMedium,
		Summary:       "Already answered",
		SelectionMode: model.SelectionModeNone,
		AnsweredBy:    "human",
		Question:      "Should we ship v1?",
		Answer:        "Yes.",
	}); err != nil {
		t.Fatalf("UpsertDecision(answered): %v", err)
	}

	if err := st.UpsertDecision(ctx, model.Decision{
		ID:              "261216-dec-pending",
		Title:           "Choose Layout",
		Status:          model.DecisionStatusPending,
		Priority:        model.PriorityHigh,
		Summary:         "Pick a layout for static exports",
		SelectionMode:   model.SelectionModeSingle,
		AskedBy:         "agent",
		SelectedOptions: []string{"opt-a"},
		Tasks:           []string{"task-1"},
		Milestones:      []string{"ms-1"},
		Strategies:      []string{"strat-1"},
		Glossary:        []string{"term-1"},
		Decisions:       []string{"261216-dec-answered"},
		Tags:            []string{"frontend", "build"},
		Question:        "Which layout fits best?",
		QuestionMedia: []model.MediaDescriptor{
			{
				ID:        "q-img-1",
				Kind:      model.MediaKindImage,
				MIME:      "image/png",
				Filename:  "overview.png",
				Size:      1024,
				SHA256:    "abc123",
				Alt:       "Board overview screenshot",
				Available: true,
			},
		},
		Options: []model.DecisionOption{
			{
				ID:          "opt-a",
				Label:       "Compact Cards",
				Recommended: true,
				Current:     true,
				Description: "Keep cards compact.",
				Media: []model.MediaDescriptor{
					{
						ID:        "opt-a-img",
						Kind:      model.MediaKindImage,
						MIME:      "image/webp",
						Filename:  "compact.webp",
						Size:      2048,
						SHA256:    "def456",
						Alt:       "Compact layout mockup",
						Available: true,
					},
				},
			},
			{
				ID:          "opt-b",
				Label:       "Expanded Cards",
				Description: "Show expanded previews.",
				Media: []model.MediaDescriptor{
					{
						ID:        "opt-b-vid",
						Kind:      model.MediaKindVideo,
						MIME:      "video/mp4",
						Filename:  "expanded.mp4",
						Size:      4096,
						SHA256:    "ghi789",
						Alt:       "Expanded layout walkthrough",
						PlayType:  model.VideoPlayNormal,
						Available: true,
					},
				},
			},
		},
	}); err != nil {
		t.Fatalf("UpsertDecision(pending): %v", err)
	}

	snap, err := exporter.BuildSnapshot(ctx, cfg, st)
	if err != nil {
		t.Fatalf("BuildSnapshot failed: %v", err)
	}

	if len(snap.Decisions) != 2 {
		t.Fatalf("expected 2 decisions, got %d", len(snap.Decisions))
	}

	pending := snap.Decisions[0]
	answered := snap.Decisions[1]
	if pending.ID != "261216-dec-pending" || answered.ID != "261216-dec-answered" {
		t.Fatalf("unexpected decision order: %q, %q", pending.ID, answered.ID)
	}

	if !slices.Equal(pending.Tasks, []string{"task-1"}) ||
		!slices.Equal(pending.Milestones, []string{"ms-1"}) ||
		!slices.Equal(pending.Strategies, []string{"strat-1"}) ||
		!slices.Equal(pending.Glossary, []string{"term-1"}) ||
		!slices.Equal(pending.Decisions, []string{"261216-dec-answered"}) {
		t.Errorf("unexpected cross-links on pending decision: %+v", pending)
	}
	if !slices.Equal(answered.LinkedByDecisions, []string{"261216-dec-pending"}) {
		t.Errorf("expected reverse link on answered decision, got %+v", answered.LinkedByDecisions)
	}
	if len(pending.Options) != 2 || !pending.Options[0].Recommended || !pending.Options[0].Current {
		t.Errorf("unexpected options on pending decision: %+v", pending.Options)
	}

	if len(pending.QuestionMedia) != 1 || pending.QuestionMedia[0].Available {
		t.Errorf("expected QuestionMedia[0].Available == false, got %+v", pending.QuestionMedia)
	}
	for _, opt := range pending.Options {
		if len(opt.Media) != 1 {
			t.Fatalf("expected 1 media item on option %q, got %d", opt.ID, len(opt.Media))
		}
		if opt.Media[0].Available {
			t.Errorf("expected option %q media Available == false, got true", opt.ID)
		}
	}

	raw, err := exporter.SerializeSnapshot(snap)
	if err != nil {
		t.Fatalf("SerializeSnapshot failed: %v", err)
	}
	var roundTrip model.Snapshot
	if err := json.Unmarshal(raw, &roundTrip); err != nil {
		t.Fatalf("json.Unmarshal failed: %v", err)
	}
	if len(roundTrip.Decisions) != 2 || roundTrip.Decisions[0].QuestionMedia[0].Available {
		t.Errorf("unexpected round-trip decisions: %+v", roundTrip.Decisions)
	}
}

func TestExport_DecisionsNoEmbeddedMedia(t *testing.T) {
	dir := t.TempDir()
	decisionsDir := filepath.Join(dir, ".jokateko", "decisions")
	mediaDir := filepath.Join(dir, "assets")
	if err := os.MkdirAll(decisionsDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(mediaDir, 0o755); err != nil {
		t.Fatal(err)
	}

	// Write real binary media files on disk to verify static export never embeds them.
	pngBytes := []byte{0x89, 'P', 'N', 'G', '\r', '\n', 0x1a, '\n', 0xde, 0xad, 0xbe, 0xef, 0xca, 0xfe, 0xba, 0xbe}
	mp4Bytes := []byte{0x00, 0x00, 0x00, 0x18, 'f', 't', 'y', 'p', 'm', 'p', '4', '2', 0x11, 0x22, 0x33, 0x44}
	pngPath := filepath.Join(mediaDir, "screen.png")
	mp4Path := filepath.Join(mediaDir, "clip.mp4")
	if err := os.WriteFile(pngPath, pngBytes, 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(mp4Path, mp4Bytes, 0o644); err != nil {
		t.Fatal(err)
	}

	decisionMD := `+++
title = "Media Decision"
status = "pending"
priority = "high"
summary = "Decision referencing local image and video files"
selection_mode = "single"

[[question_media]]
id = "q-screen"
kind = "image"
mime = "image/png"
filename = "screen.png"
size = 16
sha256 = "0123456789abcdef"
alt = "Local screenshot alt description"
source_path = "assets/screen.png"

[[options]]
id = "opt-video"
label = "With video"
description = "Option with local video clip."

[[options.media]]
id = "opt-clip"
kind = "video"
mime = "video/mp4"
filename = "clip.mp4"
size = 16
sha256 = "fedcba9876543210"
alt = "Local walkthrough video alt description"
play_type = "normal"
source_path = "assets/clip.mp4"
+++

## Question

Review the attached local files.
`
	if err := os.WriteFile(filepath.Join(decisionsDir, "261216-media-check.md"), []byte(decisionMD), 0o644); err != nil {
		t.Fatal(err)
	}

	st, err := store.OpenMemory()
	if err != nil {
		t.Fatalf("failed to open store: %v", err)
	}
	defer func() { _ = st.Close() }()

	cfg := config.Default(dir)
	cfg.Paths.Media = "assets"
	ctx := t.Context()

	pipeline := watcher.NewPipeline(st, nil, cfg.ResolveDirs(dir))
	if err := pipeline.ProcessAll(ctx); err != nil {
		t.Fatalf("ProcessAll failed: %v", err)
	}

	outPath := filepath.Join(dir, "dist", "index.html")
	if _, err := exporter.Export(ctx, cfg, st, outPath, exporter.MermaidCDN); err != nil {
		t.Fatalf("Export failed: %v", err)
	}

	content, err := os.ReadFile(outPath)
	if err != nil {
		t.Fatalf("failed to read exported HTML: %v", err)
	}

	snap, rawPayload := extractEmbeddedSnapshot(t, content)
	lowerPayload := bytes.ToLower(rawPayload)
	if bytes.Contains(lowerPayload, []byte("data:image/")) {
		t.Error("serialized snapshot JSON must not contain data:image/ URIs")
	}
	if bytes.Contains(lowerPayload, []byte("data:video/")) {
		t.Error("serialized snapshot JSON must not contain data:video/ URIs")
	}

	lowerHTML := bytes.ToLower(content)
	if bytes.Contains(lowerHTML, []byte("data:image/png")) {
		t.Error("exported HTML must not contain data:image/png URIs")
	}
	if bytes.Contains(lowerHTML, []byte("data:video/")) {
		t.Error("exported HTML must not contain data:video/ URIs")
	}
	if bytes.Contains(content, []byte(base64.StdEncoding.EncodeToString(pngBytes))) {
		t.Error("exported HTML must not contain base64-encoded PNG bytes")
	}
	if bytes.Contains(content, []byte(base64.StdEncoding.EncodeToString(mp4Bytes))) {
		t.Error("exported HTML must not contain base64-encoded MP4 bytes")
	}

	if len(snap.Decisions) != 1 || snap.Decisions[0].ID != "261216-media-check" {
		t.Fatalf("expected exported decision 261216-media-check, got %+v", snap.Decisions)
	}
	dec := snap.Decisions[0]
	if len(dec.QuestionMedia) != 1 || dec.QuestionMedia[0].Available {
		t.Errorf("expected question_media[0].available == false, got %+v", dec.QuestionMedia)
	}
	if len(dec.Options) != 1 || len(dec.Options[0].Media) != 1 || dec.Options[0].Media[0].Available {
		t.Errorf("expected options[0].media[0].available == false, got %+v", dec.Options)
	}
}

func TestExport_DecisionsMermaidNone(t *testing.T) {
	dir := t.TempDir()
	st, err := store.OpenMemory()
	if err != nil {
		t.Fatalf("failed to open store: %v", err)
	}
	defer func() { _ = st.Close() }()

	ctx := t.Context()
	cfg := config.Default(dir)

	if err := st.UpsertDecision(ctx, model.Decision{
		ID:            "261216-mermaid-decision",
		Title:         "Diagram Decision",
		Status:        model.DecisionStatusPending,
		Priority:      model.PriorityMedium,
		Summary:       "Decision containing Mermaid diagrams",
		SelectionMode: model.SelectionModeSingle,
		Question:      "Compare the flow:\n\n```mermaid\ngraph TD\n  A[Static Export] --> B[Code Block]\n```\n",
		Options: []model.DecisionOption{
			{
				ID:          "opt-1",
				Label:       "Keep code block",
				Description: "```mermaid\nsequenceDiagram\n  User->>HTML: Open offline\n```",
			},
		},
	}); err != nil {
		t.Fatalf("UpsertDecision failed: %v", err)
	}

	outPath := filepath.Join(dir, "mermaid-none.html")
	if _, err := exporter.Export(ctx, cfg, st, outPath, exporter.MermaidNone); err != nil {
		t.Fatalf("Export failed: %v", err)
	}

	content, err := os.ReadFile(outPath)
	if err != nil {
		t.Fatalf("failed to read exported HTML: %v", err)
	}

	if !bytes.Contains(content, []byte(`<meta name="jokateko-mermaid" content="none" />`)) {
		t.Error("expected jokateko-mermaid meta with content=none")
	}
	cspMeta := regexp.MustCompile(`<meta http-equiv="Content-Security-Policy" content="([^"]*)" />`)
	if m := cspMeta.FindSubmatch(content); m == nil {
		t.Error("expected Content-Security-Policy meta tag")
	} else if strings.Contains(html.UnescapeString(string(m[1])), "cdn.jsdelivr.net") {
		t.Errorf("MermaidNone CSP must not allow cdn.jsdelivr.net: %s", m[1])
	}
	runtimeJS, err := web.GetMermaidJS()
	if err != nil {
		t.Fatalf("web.GetMermaidJS: %v", err)
	}
	if bytes.Contains(content, runtimeJS) {
		t.Error("MermaidNone export must not inline Mermaid runtime JS")
	}

	snap, _ := extractEmbeddedSnapshot(t, content)
	if len(snap.Decisions) != 1 || snap.Decisions[0].ID != "261216-mermaid-decision" {
		t.Fatalf("expected decision 261216-mermaid-decision in snapshot, got %+v", snap.Decisions)
	}
	if !strings.Contains(snap.Decisions[0].QuestionHTML, "language-mermaid") {
		t.Errorf("expected rendered QuestionHTML to keep language-mermaid code block, got %q", snap.Decisions[0].QuestionHTML)
	}
	if len(snap.Decisions[0].Options) != 1 || !strings.Contains(snap.Decisions[0].Options[0].DescriptionHTML, "language-mermaid") {
		t.Errorf("expected option DescriptionHTML to keep language-mermaid code block, got %+v", snap.Decisions[0].Options)
	}
}
