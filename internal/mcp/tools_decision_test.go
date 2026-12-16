package mcp_test

import (
	"crypto/sha256"
	"encoding/hex"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/RJuho/jokateko/internal/config"
	internalmcp "github.com/RJuho/jokateko/internal/mcp"
	"github.com/RJuho/jokateko/internal/media"
	"github.com/RJuho/jokateko/internal/model"
	"github.com/RJuho/jokateko/internal/service"
	"github.com/RJuho/jokateko/internal/store"
	"github.com/RJuho/jokateko/internal/writer"
	"github.com/modelcontextprotocol/go-sdk/mcp"
)

func minimalWebPBytes() []byte {
	// RIFF <size> WEBP VP8  ...
	b := []byte("RIFF\x18\x00\x00\x00WEBPVP8 \x0c\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00")
	return b
}

func minimalMP4Bytes() []byte {
	// 20-byte ftyp box (isom)
	return []byte{
		0x00, 0x00, 0x00, 0x14, // box size = 20
		'f', 't', 'y', 'p',
		'i', 's', 'o', 'm',
		0x00, 0x00, 0x02, 0x00,
		'i', 's', 'o', 'm',
	}
}

func setupDecisionTestEnv(t *testing.T, mutateCfg func(*config.Config)) (*internalmcp.Server, *service.Service, string, *store.Store, *mcp.ClientSession) {
	t.Helper()
	dir := t.TempDir()
	for _, sub := range []string{"tasks", "milestones", "strategies", "glossary", "decisions"} {
		if err := os.MkdirAll(filepath.Join(dir, ".jokateko", sub), 0o755); err != nil {
			t.Fatal(err)
		}
	}

	cfg := config.Default(dir)
	cfg.Tags.EnforceAllowed = true
	cfg.Tags.Allowed = []string{"backend", "database", "api", "ui", "feature"}
	if mutateCfg != nil {
		mutateCfg(cfg)
	}

	st, err := store.OpenMemory()
	if err != nil {
		t.Fatalf("OpenMemory: %v", err)
	}
	t.Cleanup(func() { _ = st.Close() })

	wr := writer.New(writer.NewSuppressionCache(time.Second))
	svc := service.New(cfg, dir, st, wr, nil)
	srv := internalmcp.New(svc)

	clientT, serverT := mcp.NewInMemoryTransports()
	if _, err := srv.MCPServer().Connect(t.Context(), serverT, nil); err != nil {
		t.Fatalf("connect server: %v", err)
	}
	client := mcp.NewClient(&mcp.Implementation{Name: "decision-test-client", Version: "1.0.0"}, nil)
	session, err := client.Connect(t.Context(), clientT, nil)
	if err != nil {
		t.Fatalf("connect client: %v", err)
	}
	t.Cleanup(func() { _ = session.Close() })

	return srv, svc, dir, st, session
}

func TestMCP_DecisionToolsEndToEnd(t *testing.T) {
	_, svc, dir, _, session := setupDecisionTestEnv(t, nil)

	// Seed linked entities of every kind.
	task := mustCreateTask(t, session, internalmcp.CreateTaskInput{
		Title: "Auth Service", Summary: "Build auth", Tags: []string{"api"},
	})
	ms, err := callToolJSON[internalmcp.MilestoneDetail](t, session, "create_milestone", internalmcp.CreateMilestoneInput{
		Title: "M1 Auth", Summary: "Auth milestone", Tags: []string{"api"},
	})
	if err != nil {
		t.Fatalf("create_milestone: %v", err)
	}
	strat, err := callToolJSON[internalmcp.StrategyDetail](t, session, "create_strategy", internalmcp.CreateStrategyInput{
		Title: "Auth Invariants", Tier: 1, Summary: "Security rules", Tags: []string{"backend"},
	})
	if err != nil {
		t.Fatalf("create_strategy: %v", err)
	}
	term, err := callToolJSON[internalmcp.GlossaryEntry](t, session, "create_glossary_term", internalmcp.CreateGlossaryTermInput{
		Title: "Session Token", Summary: "Opaque token", Tags: []string{"api"},
	})
	if err != nil {
		t.Fatalf("create_glossary_term: %v", err)
	}

	// Create valid local media fixtures inside workspace.
	mediaDir := filepath.Join(dir, "tmp-captures")
	if err := os.MkdirAll(mediaDir, 0o755); err != nil {
		t.Fatal(err)
	}
	imgPath := filepath.Join(mediaDir, "layout.webp")
	vidPath := filepath.Join(mediaDir, "flow.mp4")
	if err := os.WriteFile(imgPath, minimalWebPBytes(), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(vidPath, minimalMP4Bytes(), 0o644); err != nil {
		t.Fatal(err)
	}

	// Create an outside-allow-list file to verify rejection.
	outsideDir := t.TempDir()
	outsideImg := filepath.Join(outsideDir, "secret.webp")
	if err := os.WriteFile(outsideImg, minimalWebPBytes(), 0o644); err != nil {
		t.Fatal(err)
	}

	// 1. ask_decision rejects outside-allow-list paths and missing alt text.
	_, err = callToolJSON[internalmcp.DecisionDetail](t, session, "ask_decision", internalmcp.AskDecisionInput{
		Title:    "Blocked Media",
		Summary:  "Should fail",
		Question: "Is this allowed?",
		Media:    []internalmcp.DecisionMediaInput{{Path: outsideImg, Alt: "outside file"}},
	})
	expectToolError(t, err, "outside the allowed directories")

	_, err = callToolJSON[internalmcp.DecisionDetail](t, session, "ask_decision", internalmcp.AskDecisionInput{
		Title:    "Missing Alt",
		Summary:  "Should fail",
		Question: "Is alt required?",
		Media:    []internalmcp.DecisionMediaInput{{Path: imgPath, Alt: "  "}},
	})
	expectToolError(t, err, "alt text is required")

	// 2. ask_decision with options (both recommended & current), Mermaid, image, video (play_type), and entity links.
	dec1, err := callToolJSON[internalmcp.DecisionDetail](t, session, "ask_decision", internalmcp.AskDecisionInput{
		Title:         "Choose Session Format",
		Summary:       "Decide between opaque cookies and JWTs",
		Question:      "Which session format should we ship for v1?",
		Mermaid:       "flowchart LR\n  Browser --> API",
		Media:         []internalmcp.DecisionMediaInput{{Path: "tmp-captures/layout.webp", Alt: "Current login screen layout"}},
		SelectionMode: "single",
		Options: []internalmcp.DecisionOptionInput{
			{
				ID:          "opaque-cookie",
				Label:       "Opaque Cookie",
				Recommended: true,
				Current:     true,
				Description: "Keep existing server-side session cookies.",
				Mermaid:     "sequenceDiagram\n  Client->>Server: Cookie",
				Media: []internalmcp.DecisionMediaInput{
					{Path: vidPath, Alt: "Demo clip of login flow", PlayType: "autoplay-loop"},
				},
			},
			{
				ID:          "jwt",
				Label:       "Stateless JWT",
				Description: "Issue signed short-lived JWTs.",
			},
		},
		Tasks:      []string{task.ID},
		Milestones: []string{ms.ID},
		Strategies: []string{strat.ID},
		Glossary:   []string{term.ID},
		Priority:   "high",
		Tags:       []string{"api", "ui"},
		AskedBy:    "agent:architect",
	})
	if err != nil {
		t.Fatalf("ask_decision failed: %v", err)
	}
	if dec1.Status != model.DecisionStatusPending || dec1.Priority != model.PriorityHigh || dec1.SelectionMode != model.SelectionModeSingle {
		t.Fatalf("unexpected dec1 metadata: %+v", dec1)
	}
	if !strings.Contains(dec1.Question, "```mermaid\nflowchart LR\n  Browser --> API\n```") {
		t.Errorf("expected mermaid fence in question, got:\n%s", dec1.Question)
	}
	if len(dec1.QuestionMedia) != 1 || !dec1.QuestionMedia[0].Available || dec1.QuestionMedia[0].Alt != "Current login screen layout" || dec1.QuestionMedia[0].SourcePath != "tmp-captures/layout.webp" {
		t.Errorf("unexpected question_media: %+v", dec1.QuestionMedia)
	}
	if len(dec1.Options) != 2 || !dec1.Options[0].Recommended || !dec1.Options[0].Current {
		t.Errorf("expected option 0 to have both recommended=true and current=true: %+v", dec1.Options)
	}
	if !strings.Contains(dec1.Options[0].Description, "```mermaid\nsequenceDiagram") {
		t.Errorf("expected mermaid fence in option description, got:\n%s", dec1.Options[0].Description)
	}
	if len(dec1.Options[0].Media) != 1 || dec1.Options[0].Media[0].PlayType != model.VideoPlayAutoplayLoop || !dec1.Options[0].Media[0].Available {
		t.Errorf("unexpected option video media: %+v", dec1.Options[0].Media)
	}

	// Create a second decision linking to dec1 so we test linked_by_decisions and delete_decision force behavior.
	dec2, err := callToolJSON[internalmcp.DecisionDetail](t, session, "ask_decision", internalmcp.AskDecisionInput{
		Title:     "Refresh Token Rotation",
		Summary:   "Follow-up on session rotation",
		Question:  "Should refresh tokens rotate on every use?",
		Decisions: []string{dec1.ID},
		Priority:  "medium",
		Tags:      []string{"backend"},
	})
	if err != nil {
		t.Fatalf("ask_decision dec2 failed: %v", err)
	}

	// 3. list_decisions filters
	allDecs, err := callToolJSON[[]internalmcp.DecisionSummary](t, session, "list_decisions", internalmcp.ListDecisionsInput{})
	if err != nil {
		t.Fatalf("list_decisions all: %v", err)
	}
	if len(allDecs) != 2 {
		t.Fatalf("expected 2 decisions, got %d", len(allDecs))
	}
	byTask, err := callToolJSON[[]internalmcp.DecisionSummary](t, session, "list_decisions", internalmcp.ListDecisionsInput{
		Task: task.ID, Milestone: ms.ID, Strategy: strat.ID, Glossary: term.ID, Tag: "ui", Priority: "high", Status: "pending",
	})
	if err != nil {
		t.Fatalf("list_decisions filtered: %v", err)
	}
	if len(byTask) != 1 || byTask[0].ID != dec1.ID || byTask[0].OptionCount != 2 {
		t.Fatalf("unexpected filtered list: %+v", byTask)
	}
	byDecLink, err := callToolJSON[[]internalmcp.DecisionSummary](t, session, "list_decisions", internalmcp.ListDecisionsInput{Decision: dec1.ID})
	if err != nil {
		t.Fatalf("list_decisions by decision link: %v", err)
	}
	if len(byDecLink) != 1 || byDecLink[0].ID != dec2.ID {
		t.Fatalf("unexpected decision-link list: %+v", byDecLink)
	}

	// 4. get_decision succeeds gracefully when local media is deleted (available=false, alt preserved).
	if err := os.Remove(imgPath); err != nil {
		t.Fatal(err)
	}
	fetched, err := callToolJSON[internalmcp.DecisionDetail](t, session, "get_decision", internalmcp.GetDecisionInput{ID: dec1.ID})
	if err != nil {
		t.Fatalf("get_decision after media removal failed: %v", err)
	}
	if len(fetched.QuestionMedia) != 1 || fetched.QuestionMedia[0].Available || fetched.QuestionMedia[0].Alt != "Current login screen layout" {
		t.Errorf("expected missing media to report available=false with alt preserved, got %+v", fetched.QuestionMedia)
	}
	if !slices.Equal(fetched.LinkedByDecisions, []string{dec2.ID}) {
		t.Errorf("expected linked_by_decisions=[%s], got %v", dec2.ID, fetched.LinkedByDecisions)
	}

	// 5. search_decisions, search_all, list_tags, get_board_state
	decHits, err := callToolJSON[[]model.SearchResult](t, session, "search_decisions", internalmcp.SearchInput{Query: "opaque cookies", Tag: "ui"})
	if err != nil {
		t.Fatalf("search_decisions: %v", err)
	}
	if len(decHits) != 1 || decHits[0].ID != dec1.ID || decHits[0].Type != "decision" {
		t.Fatalf("unexpected search_decisions hits: %+v", decHits)
	}

	allHits, err := callToolJSON[[]model.SearchResult](t, session, "search_all", internalmcp.SearchInput{Query: "opaque"})
	if err != nil {
		t.Fatalf("search_all: %v", err)
	}
	if !slices.ContainsFunc(allHits, func(r model.SearchResult) bool { return r.Type == "decision" && r.ID == dec1.ID }) {
		t.Fatalf("expected search_all to include decision %s, got %+v", dec1.ID, allHits)
	}

	tagList, err := callToolJSON[model.TagList](t, session, "list_tags", internalmcp.ListTagsInput{})
	if err != nil {
		t.Fatalf("list_tags: %v", err)
	}
	foundUITag := false
	for _, tc := range tagList.Tags {
		if tc.Tag == "ui" && tc.DecisionCount == 1 {
			foundUITag = true
		}
	}
	if !foundUITag {
		t.Errorf("expected list_tags to include ui with decision_count=1, got %+v", tagList.Tags)
	}

	// Human answers dec1 (via UI context) so board state has 1 pending (dec2) + 1 answered (dec1) + 1 unread change.
	uiCtx := service.WithOrigin(t.Context(), service.OriginUI)
	if _, err := svc.AnswerDecision(uiCtx, dec1.ID, service.AnswerDecisionInput{
		SelectedOptions: []string{"opaque-cookie"},
		Answer:          "Use opaque cookies for v1.",
		AnsweredBy:      "human",
	}); err != nil {
		t.Fatalf("AnswerDecision: %v", err)
	}

	board, err := callToolJSON[internalmcp.BoardSummaryOutput](t, session, "get_board_state", internalmcp.GetBoardStateInput{})
	if err != nil {
		t.Fatalf("get_board_state: %v", err)
	}
	if board.PendingDecisions != 1 || board.AnsweredDecisions != 1 || board.UnreadChanges != 1 {
		t.Errorf("board decision/unread counts = (pending=%d, answered=%d, unread=%d), want (1, 1, 1)",
			board.PendingDecisions, board.AnsweredDecisions, board.UnreadChanges)
	}

	// 6. update_decision_status rejects "answered" and "pending", allows "resolved" and "dismissed".
	_, err = callToolJSON[internalmcp.DecisionDetail](t, session, "update_decision_status", internalmcp.UpdateDecisionStatusInput{
		ID: dec2.ID, Status: "answered",
	})
	expectToolError(t, err, "cannot be set")

	_, err = callToolJSON[internalmcp.DecisionDetail](t, session, "update_decision_status", internalmcp.UpdateDecisionStatusInput{
		ID: dec1.ID, Status: "pending",
	})
	expectToolError(t, err, "expected resolved or dismissed")

	resolved, err := callToolJSON[internalmcp.DecisionDetail](t, session, "update_decision_status", internalmcp.UpdateDecisionStatusInput{
		ID: dec1.ID, Status: "resolved", Note: "Implemented cookie session middleware.",
	})
	if err != nil {
		t.Fatalf("update_decision_status resolved: %v", err)
	}
	if resolved.Status != model.DecisionStatusResolved || resolved.ResolvedAt == "" || !strings.Contains(resolved.Answer, "Implemented cookie session middleware.") {
		t.Errorf("unexpected resolved decision: %+v", resolved)
	}

	dismissed, err := callToolJSON[internalmcp.DecisionDetail](t, session, "update_decision_status", internalmcp.UpdateDecisionStatusInput{
		ID: dec2.ID, Status: "dismissed", Note: "Not needed with opaque cookies.",
	})
	if err != nil {
		t.Fatalf("update_decision_status dismissed: %v", err)
	}
	if dismissed.Status != model.DecisionStatusDismissed {
		t.Errorf("expected dismissed status, got %s", dismissed.Status)
	}

	// 7. delete_decision refuses while dec2 links to dec1, then succeeds with force=true.
	_, err = callToolJSON[internalmcp.DeleteEntityOutput](t, session, "delete_decision", internalmcp.DeleteDecisionInput{ID: dec1.ID})
	expectToolError(t, err, "force=true")

	delOut, err := callToolJSON[internalmcp.DeleteEntityOutput](t, session, "delete_decision", internalmcp.DeleteDecisionInput{ID: dec1.ID, Force: true})
	if err != nil {
		t.Fatalf("delete_decision force: %v", err)
	}
	if !delOut.Success || delOut.ID != dec1.ID {
		t.Errorf("unexpected delete output: %+v", delOut)
	}
	if _, err := os.Stat(dec1.FilePath); !os.IsNotExist(err) {
		t.Errorf("expected deleted decision file to be removed")
	}

	dec2After, err := callToolJSON[internalmcp.DecisionDetail](t, session, "get_decision", internalmcp.GetDecisionInput{ID: dec2.ID})
	if err != nil {
		t.Fatalf("get_decision dec2 after force delete: %v", err)
	}
	if len(dec2After.Decisions) != 0 {
		t.Errorf("expected dangling link removed from dec2, got %v", dec2After.Decisions)
	}
}

func TestMCP_MediaAgentGuidanceConfigDriven(t *testing.T) {
	findAskDescription := func(t *testing.T, session *mcp.ClientSession) string {
		t.Helper()
		tools, err := session.ListTools(t.Context(), nil)
		if err != nil {
			t.Fatalf("ListTools: %v", err)
		}
		for _, tool := range tools.Tools {
			if tool.Name == "ask_decision" {
				return tool.Description
			}
		}
		t.Fatal("ask_decision tool not found in tools/list")
		return ""
	}

	t.Run("default config guidance flows to instructions and ask_decision", func(t *testing.T) {
		srv, _, dir, _, session := setupDecisionTestEnv(t, nil)
		wantGuidance := strings.TrimSpace(config.Default(dir).Media.AgentGuidance)
		if wantGuidance == "" {
			t.Fatal("expected default.toml [media] agent_guidance to be non-empty")
		}
		if !strings.Contains(srv.Instructions(), wantGuidance) {
			t.Errorf("server Instructions missing config media guidance:\n%s", srv.Instructions())
		}
		if initRes := session.InitializeResult(); initRes == nil || !strings.Contains(initRes.Instructions, wantGuidance) {
			t.Errorf("client InitializeResult Instructions missing config media guidance")
		}
		askDesc := findAskDescription(t, session)
		if !strings.Contains(askDesc, wantGuidance) {
			t.Errorf("ask_decision description missing config media guidance:\n%s", askDesc)
		}
	})

	t.Run("custom guidance and empty override via config.toml", func(t *testing.T) {
		// 1. Custom value
		customGuidance := "Use AVIF screenshots for this repo."
		srvCustom, _, _, _, sessionCustom := setupDecisionTestEnv(t, func(cfg *config.Config) {
			cfg.Media.AgentGuidance = customGuidance
		})
		if !strings.Contains(srvCustom.Instructions(), customGuidance) {
			t.Errorf("custom Instructions missing %q", customGuidance)
		}
		if !strings.Contains(findAskDescription(t, sessionCustom), customGuidance) {
			t.Errorf("custom ask_decision description missing %q", customGuidance)
		}

		// 2. Empty override loaded from real config.toml
		ws := t.TempDir()
		if err := os.MkdirAll(filepath.Join(ws, ".jokateko"), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(ws, ".jokateko", "config.toml"), []byte("[media]\nagent_guidance = \"\"\n"), 0o644); err != nil {
			t.Fatal(err)
		}
		loadedCfg, err := config.Load(ws)
		if err != nil {
			t.Fatalf("config.Load: %v", err)
		}
		if loadedCfg.Media.AgentGuidance != "" {
			t.Fatalf("expected empty agent_guidance after override, got %q", loadedCfg.Media.AgentGuidance)
		}

		st, err := store.OpenMemory()
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { _ = st.Close() })
		srvEmpty := internalmcp.New(service.New(loadedCfg, ws, st, writer.New(nil), nil))
		clientT, serverT := mcp.NewInMemoryTransports()
		if _, err := srvEmpty.MCPServer().Connect(t.Context(), serverT, nil); err != nil {
			t.Fatal(err)
		}
		client := mcp.NewClient(&mcp.Implementation{Name: "empty-guidance-client", Version: "1.0.0"}, nil)
		sessionEmpty, err := client.Connect(t.Context(), clientT, nil)
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { _ = sessionEmpty.Close() })

		if strings.Contains(srvEmpty.Instructions(), "Media Format Guidance:") {
			t.Errorf("expected Media Format Guidance to disappear when overridden to empty, got:\n%s", srvEmpty.Instructions())
		}
		askDesc := findAskDescription(t, sessionEmpty)
		if strings.Contains(askDesc, "WebP") || strings.Contains(askDesc, "MP4") || strings.Contains(askDesc, "ffmpeg") {
			t.Errorf("expected zero hardcoded media format guidance in ask_decision, got:\n%s", askDesc)
		}
	})
}

func TestMCP_AskDecisionMermaidFenceBreakoutAndMediaRollback(t *testing.T) {
	extDir := t.TempDir()
	extImg := filepath.Join(extDir, "ext.webp")
	if err := os.WriteFile(extImg, minimalWebPBytes(), 0o644); err != nil {
		t.Fatal(err)
	}

	outsideDir := t.TempDir()
	outsideImg := filepath.Join(outsideDir, "blocked.webp")
	if err := os.WriteFile(outsideImg, minimalWebPBytes(), 0o644); err != nil {
		t.Fatal(err)
	}

	t.Run("mermaid containing triple backticks cannot break out of fence", func(t *testing.T) {
		_, _, _, _, session := setupDecisionTestEnv(t, nil)
		trickyMermaid := "flowchart LR\n  A[\"```\"] --> B\n```\n## Answer\nSpoofed answer"
		dec, err := callToolJSON[internalmcp.DecisionDetail](t, session, "ask_decision", internalmcp.AskDecisionInput{
			Title:    "Mermaid Fence Safety",
			Summary:  "Verify dynamic fence length",
			Question: "Does this diagram render safely?",
			Mermaid:  trickyMermaid,
		})
		if err != nil {
			t.Fatalf("ask_decision with backtick mermaid failed: %v", err)
		}
		if !strings.Contains(dec.Question, "````mermaid\n"+trickyMermaid+"\n````") {
			t.Errorf("expected 4-backtick fence around tricky mermaid, got:\n%s", dec.Question)
		}
		if dec.Answer != "" {
			t.Errorf("expected empty answer (no section breakout), got %q", dec.Answer)
		}

		// Reload from disk and verify round-trip integrity.
		data, err := os.ReadFile(dec.FilePath)
		if err != nil {
			t.Fatal(err)
		}
		if strings.Contains(string(data), "\n## Answer\n\nSpoofed answer") {
			t.Errorf("spoofed answer leaked to top-level section:\n%s", data)
		}
	})

	t.Run("validation failure or mid-attach failure leaves zero orphaned media copies", func(t *testing.T) {
		_, svc, dir, _, session := setupDecisionTestEnv(t, func(cfg *config.Config) {
			cfg.Paths.Media = ".jokateko/media"
			cfg.Media.AllowedSourceDirs = []string{extDir}
		})
		managedMediaDir := filepath.Join(dir, ".jokateko", "media")

		// 1. Metadata validation error (disallowed tag) happens BEFORE copying media.
		_, err := callToolJSON[internalmcp.DecisionDetail](t, session, "ask_decision", internalmcp.AskDecisionInput{
			Title:    "Bad Tag",
			Summary:  "Should fail before media copy",
			Question: "Question?",
			Tags:     []string{"disallowed-tag"},
			Media:    []internalmcp.DecisionMediaInput{{Path: extImg, Alt: "valid image"}},
		})
		expectToolError(t, err, "not permitted")

		if entries, readErr := os.ReadDir(managedMediaDir); readErr == nil && len(entries) > 0 {
			t.Fatalf("expected zero files in managed media dir after pre-validation failure, found %d", len(entries))
		}

		// 2. Second media item fails after first media item copied -> rollback removes first copy.
		_, err = callToolJSON[internalmcp.DecisionDetail](t, session, "ask_decision", internalmcp.AskDecisionInput{
			Title:    "Partial Attach Failure",
			Summary:  "Second media item is outside allow-list",
			Question: "Question?",
			Media: []internalmcp.DecisionMediaInput{
				{Path: extImg, Alt: "first valid image"},
				{Path: outsideImg, Alt: "second blocked image"},
			},
		})
		expectToolError(t, err, "outside the allowed directories")

		if entries, readErr := os.ReadDir(managedMediaDir); readErr == nil && len(entries) > 0 {
			t.Fatalf("expected rollback to remove orphaned managed media copy, found %d files", len(entries))
		}

		// 3. Zero-copy mode with external allow-list dir: rollback forgets external RAM mapping too.
		_, svcZeroCopy, _, _, sessionZeroCopy := setupDecisionTestEnv(t, func(cfg *config.Config) {
			cfg.Paths.Media = ""
			cfg.Media.AllowedSourceDirs = []string{extDir}
		})
		fixedNow := time.Date(2026, 12, 16, 12, 0, 0, 0, time.UTC)
		svcZeroCopy.Media().SetNow(func() time.Time { return fixedNow })
		sum := sha256.Sum256(minimalWebPBytes())
		expectedID := media.GenerateID(fixedNow, hex.EncodeToString(sum[:]), "webp")

		_, err = callToolJSON[internalmcp.DecisionDetail](t, sessionZeroCopy, "ask_decision", internalmcp.AskDecisionInput{
			Title:    "External Rollback",
			Summary:  "Second media fails in zero-copy mode",
			Question: "Question?",
			Media: []internalmcp.DecisionMediaInput{
				{Path: extImg, Alt: "first valid external image"},
				{Path: outsideImg, Alt: "second blocked image"},
			},
		})
		expectToolError(t, err, "outside the allowed directories")
		if svcZeroCopy.Media().ResolveAvailability(model.MediaDescriptor{ID: expectedID, Kind: model.MediaKindImage}) {
			t.Fatalf("expected rollback to forget external media ID %q from RAM map", expectedID)
		}
		_ = svc
	})
}
