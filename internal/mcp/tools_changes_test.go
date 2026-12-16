package mcp_test

import (
	"bytes"
	"encoding/json/v2"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/RJuho/jokateko/internal/config"
	internalmcp "github.com/RJuho/jokateko/internal/mcp"
	"github.com/RJuho/jokateko/internal/model"
	"github.com/RJuho/jokateko/internal/server"
	"github.com/RJuho/jokateko/internal/store"
	"github.com/RJuho/jokateko/internal/watcher"
	"github.com/RJuho/jokateko/internal/writer"
	"github.com/modelcontextprotocol/go-sdk/mcp"
)

func TestMCP_HumanChangeFeedAndAmbientMiddleware(t *testing.T) {
	_, svc, _, _, session := setupDecisionTestEnv(t, nil)
	ctx := t.Context()

	// Mount REST API server against the same service to exercise OriginUI attribution end-to-end.
	restSrv := server.New(svc, nil)

	doREST := func(method, path string, body any) {
		t.Helper()
		var buf bytes.Buffer
		if body != nil {
			b, err := json.Marshal(body)
			if err != nil {
				t.Fatalf("marshal REST body: %v", err)
			}
			buf.Write(b)
		}
		req := httptest.NewRequest(method, path, &buf)
		if body != nil {
			req.Header.Set("Content-Type", "application/json")
		}
		rec := httptest.NewRecorder()
		restSrv.APIHandler().ServeHTTP(rec, req)
		if rec.Code >= 400 {
			t.Fatalf("REST %s %s failed (%d): %s", method, path, rec.Code, rec.Body.String())
		}
	}

	// 1. MCP mutations must NOT record unread human changes or trigger self-echo notices.
	task, err := callToolJSON[internalmcp.TaskDetail](t, session, "create_task", internalmcp.CreateTaskInput{
		Title: "API Endpoint", Summary: "Initial task", Body: "## Spec\n- [ ] Build",
	})
	if err != nil {
		t.Fatalf("create_task via MCP: %v", err)
	}
	if _, err := callToolJSON[internalmcp.AddTaskNoteOutput](t, session, "add_task_note", internalmcp.AddTaskNoteInput{
		ID: task.ID, Note: "Agent note",
	}); err != nil {
		t.Fatalf("add_task_note via MCP: %v", err)
	}
	dec, err := callToolJSON[internalmcp.DecisionDetail](t, session, "ask_decision", internalmcp.AskDecisionInput{
		Title:    "API Pagination",
		Summary:  "Cursor vs offset",
		Question: "Which pagination style should we use?",
		Options: []internalmcp.DecisionOptionInput{
			{ID: "cursor", Label: "Cursor", Recommended: true},
			{ID: "offset", Label: "Offset"},
		},
	})
	if err != nil {
		t.Fatalf("ask_decision via MCP: %v", err)
	}

	// Verify no ambient notice and zero unread changes after MCP-only mutations.
	rawBoardRes, err := session.CallTool(ctx, &mcp.CallToolParams{Name: "get_board_state", Arguments: map[string]any{}})
	if err != nil {
		t.Fatalf("get_board_state: %v", err)
	}
	if len(rawBoardRes.Content) != 1 {
		t.Fatalf("expected 1 content block (no self-echo notice) after MCP mutations, got %d: %+v", len(rawBoardRes.Content), rawBoardRes.Content)
	}

	unread, err := callToolJSON[internalmcp.UnreadChangesOutput](t, session, "get_unread_changes", internalmcp.GetUnreadChangesInput{})
	if err != nil {
		t.Fatalf("get_unread_changes: %v", err)
	}
	if unread.UnreadCount != 0 || unread.AnsweredDecisionsCount != 0 || unread.LatestSeq != 0 {
		t.Fatalf("expected empty change feed after MCP writes, got %+v", unread)
	}

	// 2. Human UI mutations through REST API record OriginUI events.
	doREST(http.MethodPut, "/api/tasks/"+task.ID+"/status", map[string]any{"status": "ready"})
	doREST(http.MethodPost, "/api/tasks/"+task.ID+"/notes", map[string]any{"note": "Human clarification"})
	doREST(http.MethodPost, "/api/decisions/"+dec.ID+"/answer", map[string]any{
		"selected_options": []string{"cursor"},
		"answer":           "Use cursor pagination.",
		"answered_by":      "human",
	})

	// 3. Subsequent unrelated MCP call receives a 1-line ambient notice WITHOUT modifying StructuredContent.
	rawListRes, err := session.CallTool(ctx, &mcp.CallToolParams{Name: "list_tasks", Arguments: map[string]any{}})
	if err != nil {
		t.Fatalf("list_tasks: %v", err)
	}
	if rawListRes.IsError {
		t.Fatalf("unexpected error result from list_tasks")
	}
	if len(rawListRes.Content) != 2 {
		t.Fatalf("expected 2 content blocks (JSON + ambient notice), got %d", len(rawListRes.Content))
	}
	noticeText, ok := rawListRes.Content[1].(*mcp.TextContent)
	if !ok {
		t.Fatalf("expected second content block to be *mcp.TextContent, got %T", rawListRes.Content[1])
	}
	if strings.Contains(noticeText.Text, "\n") {
		t.Errorf("ambient notice must be a single line, got %q", noticeText.Text)
	}
	if !strings.HasPrefix(noticeText.Text, "[Jokateko Notice]") ||
		!strings.Contains(noticeText.Text, "1 answered decision") ||
		!strings.Contains(noticeText.Text, dec.ID) ||
		!strings.Contains(noticeText.Text, "3 unread human changes") ||
		!strings.Contains(noticeText.Text, "get_unread_changes") {
		t.Errorf("unexpected ambient notice text: %q", noticeText.Text)
	}

	// Verify StructuredContent remained valid and unmodified by the middleware.
	if rawListRes.StructuredContent == nil {
		t.Fatal("expected StructuredContent to remain populated")
	}
	scBytes, err := json.Marshal(rawListRes.StructuredContent)
	if err != nil {
		t.Fatalf("marshal StructuredContent: %v", err)
	}
	var parsedTasks []internalmcp.TaskSummary
	if err := json.Unmarshal(scBytes, &parsedTasks); err != nil {
		t.Fatalf("StructuredContent failed to decode as []TaskSummary: %v (raw: %s)", err, scBytes)
	}
	if len(parsedTasks) != 1 || parsedTasks[0].ID != task.ID || parsedTasks[0].Status != "ready" {
		t.Fatalf("unexpected StructuredContent tasks: %+v", parsedTasks)
	}

	// 4. get_unread_changes itself must NOT receive an appended ambient notice.
	rawUnreadRes, err := session.CallTool(ctx, &mcp.CallToolParams{Name: "get_unread_changes", Arguments: map[string]any{}})
	if err != nil {
		t.Fatalf("get_unread_changes raw: %v", err)
	}
	if len(rawUnreadRes.Content) != 1 {
		t.Fatalf("get_unread_changes should not get ambient notice, got %d content blocks", len(rawUnreadRes.Content))
	}

	unread, err = callToolJSON[internalmcp.UnreadChangesOutput](t, session, "get_unread_changes", internalmcp.GetUnreadChangesInput{})
	if err != nil {
		t.Fatalf("get_unread_changes: %v", err)
	}
	if unread.Consumer != "default" || unread.UnreadCount != 3 || unread.AnsweredDecisionsCount != 1 {
		t.Fatalf("unexpected unread output: %+v", unread)
	}
	if unread.AnsweredDecisions[0].ID != dec.ID || len(unread.AnsweredDecisions[0].SelectedOptions) != 1 || unread.AnsweredDecisions[0].SelectedOptions[0] != "cursor" {
		t.Errorf("unexpected answered decision summary: %+v", unread.AnsweredDecisions[0])
	}
	wantEvents := []string{"task.status_changed", "task.note_added", "decision.answered"}
	for i, want := range wantEvents {
		if unread.Changes[i].Event != want || unread.Changes[i].Source != "ui" {
			t.Errorf("change[%d] = (%s, %s), want (%s, ui)", i, unread.Changes[i].Event, unread.Changes[i].Source, want)
		}
	}

	// 5. Entity filter and consumer isolation.
	taskOnly, err := callToolJSON[internalmcp.UnreadChangesOutput](t, session, "get_unread_changes", internalmcp.GetUnreadChangesInput{
		EntityType: "task",
	})
	if err != nil {
		t.Fatalf("get_unread_changes entity_type=task: %v", err)
	}
	if taskOnly.UnreadCount != 2 {
		t.Fatalf("expected 2 task changes, got %d", taskOnly.UnreadCount)
	}

	// Ack consumer "default" with acknowledge_changes (and verify no notice attached to ack itself).
	rawAckRes, err := session.CallTool(ctx, &mcp.CallToolParams{Name: "acknowledge_changes", Arguments: map[string]any{}})
	if err != nil {
		t.Fatalf("acknowledge_changes raw: %v", err)
	}
	if len(rawAckRes.Content) != 1 {
		t.Fatalf("acknowledge_changes should not get ambient notice, got %d blocks", len(rawAckRes.Content))
	}

	// Consumer "other-agent" still has all 3 unread changes; ack via get_unread_changes(ack=true).
	otherUnread, err := callToolJSON[internalmcp.UnreadChangesOutput](t, session, "get_unread_changes", internalmcp.GetUnreadChangesInput{
		Consumer: "other-agent",
		Ack:      true,
	})
	if err != nil {
		t.Fatalf("get_unread_changes other-agent: %v", err)
	}
	if otherUnread.Consumer != "other-agent" || otherUnread.UnreadCount != 3 {
		t.Fatalf("unexpected other-agent unread: %+v", otherUnread)
	}
	otherAfterAck, err := callToolJSON[internalmcp.UnreadChangesOutput](t, session, "get_unread_changes", internalmcp.GetUnreadChangesInput{
		Consumer: "other-agent",
	})
	if err != nil {
		t.Fatalf("get_unread_changes other-agent after ack: %v", err)
	}
	if otherAfterAck.UnreadCount != 0 {
		t.Fatalf("expected 0 unread for other-agent after ack=true, got %d", otherAfterAck.UnreadCount)
	}

	// 6. Durable answered decisions remain visible and trigger notice even after change_log is acknowledged,
	// until the agent resolves the decision.
	afterAckRes, err := session.CallTool(ctx, &mcp.CallToolParams{Name: "list_tasks", Arguments: map[string]any{}})
	if err != nil {
		t.Fatalf("list_tasks after ack: %v", err)
	}
	if len(afterAckRes.Content) != 2 {
		t.Fatalf("expected ambient notice for still-answered decision after ack, got %d blocks", len(afterAckRes.Content))
	}
	if tc := afterAckRes.Content[1].(*mcp.TextContent); !strings.Contains(tc.Text, "1 answered decision") || strings.Contains(tc.Text, "unread human") {
		t.Errorf("expected notice to mention only answered decision, got %q", tc.Text)
	}

	// Resolve decision via MCP -> clears notice completely (and does not create an unread entry).
	if _, err := callToolJSON[internalmcp.DecisionDetail](t, session, "update_decision_status", internalmcp.UpdateDecisionStatusInput{
		ID: dec.ID, Status: "resolved",
	}); err != nil {
		t.Fatalf("resolve decision: %v", err)
	}
	cleanRes, err := session.CallTool(ctx, &mcp.CallToolParams{Name: "list_tasks", Arguments: map[string]any{}})
	if err != nil {
		t.Fatalf("list_tasks after resolve: %v", err)
	}
	if len(cleanRes.Content) != 1 {
		t.Fatalf("expected zero notices once changes acked and decision resolved, got %d blocks: %+v", len(cleanRes.Content), cleanRes.Content)
	}
}

func TestMCP_WatcherInitialScanZeroUnreadAndLiveFSRecorded(t *testing.T) {
	dir := t.TempDir()
	cfg := config.Default(dir)
	dirs := cfg.ResolveDirs(dir)
	for _, d := range dirs.All() {
		if err := os.MkdirAll(d, 0o755); err != nil {
			t.Fatal(err)
		}
	}

	// Pre-populate files BEFORE startup scan (ProcessAll).
	preTaskPath := filepath.Join(dirs.Tasks, "261216-preexisting.md")
	preTaskMD := "+++\ntitle = \"Preexisting\"\nstatus = \"backlog\"\nsummary = \"Loaded on startup\"\n+++\n\nBody\n"
	if err := os.WriteFile(preTaskPath, []byte(preTaskMD), 0o644); err != nil {
		t.Fatal(err)
	}

	st, err := store.OpenMemory()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = st.Close() })

	sc := writer.NewSuppressionCache(time.Second)
	stop, err := watcher.StartPipeline(t.Context(), st, sc, dirs, func(e watcher.IngestEvent) {
		watcher.RecordFSChange(t.Context(), st, e)
	}, func(string, ...any) {})
	if err != nil {
		t.Fatalf("StartPipeline: %v", err)
	}
	t.Cleanup(stop)

	// Startup scan MUST produce zero unread entries!
	entries, latest, err := st.ListUnreadChanges(t.Context(), "default", nil, "")
	if err != nil {
		t.Fatalf("ListUnreadChanges after startup: %v", err)
	}
	if len(entries) != 0 || latest != 0 {
		t.Fatalf("startup ProcessAll produced false unread entries: %+v (latest=%d)", entries, latest)
	}

	// Live external edit on disk MUST produce an OriginFS unread entry.
	livePath := filepath.Join(dirs.Tasks, "261216-live-edit.md")
	liveTmp := filepath.Join(dirs.Tasks, ".261216-live-edit.md.tmp")
	liveMD := "+++\ntitle = \"Live Human Edit\"\nstatus = \"ready\"\nsummary = \"Edited in IDE\"\n+++\n\nBody\n"
	if err := os.WriteFile(liveTmp, []byte(liveMD), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.Rename(liveTmp, livePath); err != nil {
		t.Fatal(err)
	}

	deadline := time.Now().Add(5 * time.Second)
	for {
		entries, _, err = st.ListUnreadChanges(t.Context(), "default", nil, "")
		if err != nil {
			t.Fatalf("ListUnreadChanges live: %v", err)
		}
		if len(entries) > 0 {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("timed out waiting for live FS change entry")
		}
		time.Sleep(15 * time.Millisecond)
	}

	if entries[0].Source != "fs" || entries[0].Event != "task.updated" || entries[0].EntityID != "261216-live-edit" || entries[0].Title != "Live Human Edit" {
		t.Fatalf("unexpected live FS change entry: %+v", entries[0])
	}
}

func TestMCP_ChangeToolsWorkWhenMutationsDisabled(t *testing.T) {
	_, _, _, st, session := setupDecisionTestEnv(t, func(cfg *config.Config) {
		cfg.MCP.AllowMutations = false
	})

	// Seed an answered decision and a human change directly in store.
	if err := st.UpsertDecision(t.Context(), model.Decision{
		ID:      "261216-readonly-dec",
		Title:   "Read-Only Mode Decision",
		Status:  model.DecisionStatusAnswered,
		Summary: "Answered while mutations disabled",
		Answer:  "Proceed with read-only inspection",
	}); err != nil {
		t.Fatal(err)
	}
	seq, err := st.RecordHumanChange(t.Context(), store.ChangeEntry{
		Source:     "ui",
		Event:      "decision.answered",
		EntityType: "decision",
		EntityID:   "261216-readonly-dec",
		Title:      "Read-Only Mode Decision",
		Summary:    "Proceed with read-only inspection",
	})
	if err != nil {
		t.Fatal(err)
	}

	// Both get_unread_changes and acknowledge_changes succeed even when allow_mutations = false.
	unread, err := callToolJSON[internalmcp.UnreadChangesOutput](t, session, "get_unread_changes", internalmcp.GetUnreadChangesInput{})
	if err != nil {
		t.Fatalf("get_unread_changes should succeed with allow_mutations=false: %v", err)
	}
	if unread.UnreadCount != 1 || unread.AnsweredDecisionsCount != 1 || unread.LatestSeq != seq {
		t.Fatalf("unexpected unread output: %+v", unread)
	}

	ackOut, err := callToolJSON[internalmcp.AcknowledgeChangesOutput](t, session, "acknowledge_changes", internalmcp.AcknowledgeChangesInput{})
	if err != nil {
		t.Fatalf("acknowledge_changes should succeed with allow_mutations=false: %v", err)
	}
	if ackOut.Consumer != "default" || ackOut.AcknowledgedSeq != seq {
		t.Fatalf("unexpected ack output: %+v", ackOut)
	}
}

func TestMCP_OriginUIRecordsAllEntityMutations(t *testing.T) {
	_, svc, _, st, session := setupDecisionTestEnv(t, nil)
	ctx := t.Context()
	restSrv := server.New(svc, nil)

	doREST := func(method, path string, body any) map[string]any {
		t.Helper()
		var buf bytes.Buffer
		if body != nil {
			b, err := json.Marshal(body)
			if err != nil {
				t.Fatalf("marshal REST body: %v", err)
			}
			buf.Write(b)
		}
		req := httptest.NewRequest(method, path, &buf)
		if body != nil {
			req.Header.Set("Content-Type", "application/json")
		}
		rec := httptest.NewRecorder()
		restSrv.Handler().ServeHTTP(rec, req)
		if rec.Code >= 400 {
			t.Fatalf("REST %s %s failed (%d): %s", method, path, rec.Code, rec.Body.String())
		}
		var out map[string]any
		_ = json.Unmarshal(rec.Body.Bytes(), &out)
		return out
	}

	// Exercise full UI handler middleware (wrapMiddleware) across milestone, strategy, glossary, decision, and task.
	ms := doREST(http.MethodPost, "/api/milestones", map[string]any{"title": "UI Milestone", "summary": "m"})
	msID := ms["id"].(string)
	doREST(http.MethodDelete, "/api/milestones/"+msID, nil)

	strat := doREST(http.MethodPost, "/api/strategies", map[string]any{"title": "UI Strategy", "tier": 1, "summary": "s"})
	stratID := strat["id"].(string)
	doREST(http.MethodDelete, "/api/strategies/"+stratID, nil)

	term := doREST(http.MethodPost, "/api/glossary", map[string]any{"title": "UI Term", "summary": "g"})
	termID := term["id"].(string)
	doREST(http.MethodDelete, "/api/glossary/"+termID, nil)

	dec := doREST(http.MethodPost, "/api/decisions", map[string]any{
		"title": "UI Decision", "summary": "d", "question": "Proceed?",
	})
	decID := dec["id"].(string)
	doREST(http.MethodPut, "/api/decisions/"+decID, map[string]any{"summary": "d2"})
	doREST(http.MethodPut, "/api/decisions/"+decID+"/status", map[string]any{"status": "dismissed"})
	doREST(http.MethodDelete, "/api/decisions/"+decID, nil)

	task := doREST(http.MethodPost, "/api/tasks", map[string]any{
		"title": "UI Task", "summary": "t", "body": "Spec",
	})
	taskID := task["id"].(string)
	doREST(http.MethodDelete, "/api/tasks/"+taskID, nil)

	unread, err := callToolJSON[internalmcp.UnreadChangesOutput](t, session, "get_unread_changes", internalmcp.GetUnreadChangesInput{})
	if err != nil {
		t.Fatalf("get_unread_changes: %v", err)
	}
	wantEvents := []string{
		"milestone.created", "milestone.deleted",
		"strategy.created", "strategy.deleted",
		"glossary.created", "glossary.deleted",
		"decision.created", "decision.updated", "decision.status_changed", "decision.deleted",
		"task.created", "task.deleted",
	}
	if len(unread.Changes) != len(wantEvents) {
		t.Fatalf("got %d changes (%+v), want %d (%v)", len(unread.Changes), unread.Changes, len(wantEvents), wantEvents)
	}
	for i, want := range wantEvents {
		if unread.Changes[i].Event != want || unread.Changes[i].Source != "ui" {
			t.Errorf("change[%d] = (%s, %s), want (%s, ui)", i, unread.Changes[i].Event, unread.Changes[i].Source, want)
		}
	}

	// Verify since_seq filters to only entries after a given watermark.
	after10, err := callToolJSON[internalmcp.UnreadChangesOutput](t, session, "get_unread_changes", internalmcp.GetUnreadChangesInput{
		SinceSeq: new(unread.Changes[9].Seq),
	})
	if err != nil {
		t.Fatalf("get_unread_changes since_seq: %v", err)
	}
	if after10.UnreadCount != 2 || after10.Changes[0].Event != "task.created" || after10.Changes[1].Event != "task.deleted" {
		t.Fatalf("unexpected since_seq filtered changes: %+v", after10.Changes)
	}

	// Verify RecordFSChange handles deletes cleanly too.
	watcher.RecordFSChange(ctx, st, watcher.IngestEvent{
		EntityType: "decision",
		EntityID:   "261216-deleted-on-disk",
		Op:         watcher.OpDelete,
		Initial:    false,
	})
	watcher.RecordFSChange(ctx, st, watcher.IngestEvent{
		EntityType: "decision",
		EntityID:   "261216-startup-ignored",
		Op:         watcher.OpWrite,
		Initial:    true,
	})

	fsDecChanges, err := callToolJSON[internalmcp.UnreadChangesOutput](t, session, "get_unread_changes", internalmcp.GetUnreadChangesInput{
		SinceSeq:   new(unread.LatestSeq),
		EntityType: "decision",
	})
	if err != nil {
		t.Fatalf("get_unread_changes fs delete: %v", err)
	}
	if fsDecChanges.UnreadCount != 1 || fsDecChanges.Changes[0].Source != "fs" || fsDecChanges.Changes[0].Event != "decision.deleted" {
		t.Fatalf("unexpected fs decision delete change: %+v", fsDecChanges.Changes)
	}

	// Verify invalid/oversized consumer names are rejected by both change tools.
	_, err = callToolJSON[internalmcp.UnreadChangesOutput](t, session, "get_unread_changes", internalmcp.GetUnreadChangesInput{
		Consumer: "../bad",
	})
	expectToolError(t, err, "invalid consumer")

	_, err = callToolJSON[internalmcp.AcknowledgeChangesOutput](t, session, "acknowledge_changes", internalmcp.AcknowledgeChangesInput{
		Consumer: strings.Repeat("x", 129),
	})
	expectToolError(t, err, "invalid consumer")
}
