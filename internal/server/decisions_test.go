package server_test

import (
	"bytes"
	"encoding/json/v2"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/RJuho/jokateko/internal/config"
	"github.com/RJuho/jokateko/internal/model"
	"github.com/RJuho/jokateko/internal/server"
	"github.com/RJuho/jokateko/internal/service"
	"github.com/RJuho/jokateko/internal/store"
	"github.com/RJuho/jokateko/internal/writer"
)

func setupDecisionsServer(t *testing.T) (*server.Server, *service.Service, string) {
	t.Helper()
	dir := t.TempDir()
	cfg := config.Default(dir)
	cfg.Project.Name = "Decisions Test"
	for _, d := range cfg.ResolveDirs(dir).All() {
		if err := os.MkdirAll(d, 0o755); err != nil {
			t.Fatal(err)
		}
	}

	st, err := store.OpenMemory()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = st.Close() })

	sc := writer.NewSuppressionCache(time.Second)
	wr := writer.New(sc)
	sse := server.NewSSEHub()
	sse.Start()
	t.Cleanup(sse.Stop)

	svc := service.New(cfg, dir, st, wr, sse)
	srv := server.New(svc, sse)
	return srv, svc, dir
}

func doJSONRequest(t *testing.T, h http.Handler, method, target string, payload any) *httptest.ResponseRecorder {
	t.Helper()
	var body bytes.Reader
	if payload != nil {
		raw, err := json.Marshal(payload)
		if err != nil {
			t.Fatalf("marshal payload: %v", err)
		}
		body = *bytes.NewReader(raw)
	}
	req := httptest.NewRequest(method, target, &body)
	if payload != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec
}

func TestDecisionsRESTEndpointsAndMediaLookupBothHandlers(t *testing.T) {
	for _, target := range []struct {
		name   string
		picker func(*server.Server) http.Handler
	}{
		{"Handler", func(s *server.Server) http.Handler { return s.Handler() }},
		{"APIHandler", func(s *server.Server) http.Handler { return s.APIHandler() }},
	} {
		t.Run(target.name, func(t *testing.T) {
			srv, svc, dir := setupDecisionsServer(t)
			h := target.picker(srv)
			ctx := t.Context()

			// Prepare linked entities + a real local PNG file.
			task, err := svc.CreateTask(ctx, service.NewTask{ID: "261216-task-1", Title: "Task 1", Summary: "S"})
			if err != nil {
				t.Fatal(err)
			}
			strat, err := svc.CreateStrategy(ctx, service.NewStrategy{ID: "strat-1", Title: "Strategy 1", Summary: "S"})
			if err != nil {
				t.Fatal(err)
			}
			term, err := svc.CreateGlossaryTerm(ctx, service.NewGlossaryTerm{ID: "term-1", Title: "Glossary 1", Summary: "S"})
			if err != nil {
				t.Fatal(err)
			}

			rawPNG := sampleMediaPNG(64)
			imgPath := filepath.Join(dir, "assets", "choice.png")
			if err := os.MkdirAll(filepath.Dir(imgPath), 0o755); err != nil {
				t.Fatal(err)
			}
			if err := os.WriteFile(imgPath, rawPNG, 0o644); err != nil {
				t.Fatal(err)
			}
			desc, err := svc.Media().AttachLocalFile(ctx, "assets/choice.png", "Choice preview", "")
			if err != nil {
				t.Fatalf("AttachLocalFile: %v", err)
			}

			// 1. POST /api/decisions
			createRec := doJSONRequest(t, h, http.MethodPost, "/api/decisions", map[string]any{
				"id":             "261216-api-choice",
				"title":          "Choose API Style",
				"summary":        "Pick REST response shape",
				"priority":       "high",
				"selection_mode": "single",
				"asked_by":       "agent:go-coder",
				"tasks":          []string{task.ID},
				"strategies":     []string{strat.ID},
				"glossary":       []string{term.ID},
				"tags":           []string{"api"},
				"question_media": []model.MediaDescriptor{desc},
				"options": []map[string]any{
					{"id": "flat", "label": "Flat JSON", "recommended": true, "current": true, "description": "Simple **flat** objects."},
					{"id": "wrapped", "label": "Wrapped JSON"},
				},
				"question": "Which payload structure should we standardize on?",
			})
			if createRec.Code != http.StatusCreated {
				t.Fatalf("POST /api/decisions: got %d, want 201 (%s)", createRec.Code, createRec.Body.String())
			}
			var created model.Decision
			if err := json.Unmarshal(createRec.Body.Bytes(), &created); err != nil {
				t.Fatalf("unmarshal created: %v", err)
			}
			if len(created.QuestionMedia) != 1 || !created.QuestionMedia[0].Available {
				t.Fatalf("expected runtime Available=true on created decision media: %+v", created.QuestionMedia)
			}

			// 2. GET /api/media/{id} works directly through default store FindDecisionMedia lookup!
			mediaRec := httptest.NewRecorder()
			h.ServeHTTP(mediaRec, httptest.NewRequest(http.MethodGet, "/api/media/"+desc.ID, nil))
			if mediaRec.Code != http.StatusOK {
				t.Fatalf("GET /api/media/%s: got %d, want 200 (%s)", desc.ID, mediaRec.Code, mediaRec.Body.String())
			}
			if !bytes.Equal(mediaRec.Body.Bytes(), rawPNG) {
				t.Fatalf("served media bytes mismatch")
			}

			// 3. GET /api/decisions with filters
			listRec := doJSONRequest(t, h, http.MethodGet, "/api/decisions?status=pending&task="+task.ID+"&tag=api&priority=high", nil)
			if listRec.Code != http.StatusOK {
				t.Fatalf("GET /api/decisions: got %d (%s)", listRec.Code, listRec.Body.String())
			}
			var list []model.Decision
			if err := json.Unmarshal(listRec.Body.Bytes(), &list); err != nil {
				t.Fatalf("unmarshal list: %v", err)
			}
			if len(list) != 1 || list[0].ID != created.ID || !list[0].QuestionMedia[0].Available {
				t.Fatalf("unexpected list result: %+v", list)
			}

			// 4. GET /api/decisions/{id}
			getRec := doJSONRequest(t, h, http.MethodGet, "/api/decisions/"+created.ID, nil)
			if getRec.Code != http.StatusOK {
				t.Fatalf("GET /api/decisions/{id}: got %d", getRec.Code)
			}

			// 5. PUT /api/decisions/{id}
			updRec := doJSONRequest(t, h, http.MethodPut, "/api/decisions/"+created.ID, map[string]any{
				"title": "Choose REST API Style",
			})
			if updRec.Code != http.StatusOK {
				t.Fatalf("PUT /api/decisions/{id}: got %d (%s)", updRec.Code, updRec.Body.String())
			}
			var updated model.Decision
			if err := json.Unmarshal(updRec.Body.Bytes(), &updated); err != nil {
				t.Fatal(err)
			}
			if updated.Title != "Choose REST API Style" {
				t.Errorf("Title = %q, want Choose REST API Style", updated.Title)
			}

			// 6. POST /api/decisions/{id}/answer
			ansRec := doJSONRequest(t, h, http.MethodPost, "/api/decisions/"+created.ID+"/answer", map[string]any{
				"selected_options": []string{"flat"},
				"answer":           "Flat JSON is easier to consume.",
				"answered_by":      "human:owner",
			})
			if ansRec.Code != http.StatusOK {
				t.Fatalf("POST /api/decisions/{id}/answer: got %d (%s)", ansRec.Code, ansRec.Body.String())
			}
			var answered model.Decision
			if err := json.Unmarshal(ansRec.Body.Bytes(), &answered); err != nil {
				t.Fatal(err)
			}
			if answered.Status != model.DecisionStatusAnswered || !slices.Equal(answered.SelectedOptions, []string{"flat"}) {
				t.Errorf("unexpected answered response: %+v", answered)
			}

			// 7. PUT /api/decisions/{id}/status
			statusRec := doJSONRequest(t, h, http.MethodPut, "/api/decisions/"+created.ID+"/status", map[string]any{
				"status": "resolved",
				"note":   "Applied to handlers.",
			})
			if statusRec.Code != http.StatusOK {
				t.Fatalf("PUT /api/decisions/{id}/status: got %d (%s)", statusRec.Code, statusRec.Body.String())
			}
			var resolved model.Decision
			if err := json.Unmarshal(statusRec.Body.Bytes(), &resolved); err != nil {
				t.Fatal(err)
			}
			if resolved.Status != model.DecisionStatusResolved || resolved.ResolvedAt == "" || !strings.Contains(resolved.Answer, "Applied to handlers.") {
				t.Errorf("unexpected resolved response: %+v", resolved)
			}

			// 8. Search and Tags endpoints include Decisions
			searchRec := doJSONRequest(t, h, http.MethodGet, "/api/search?type=decision&q=standardize", nil)
			if searchRec.Code != http.StatusOK {
				t.Fatalf("GET /api/search?type=decision: got %d", searchRec.Code)
			}
			var searchRes []model.SearchResult
			if err := json.Unmarshal(searchRec.Body.Bytes(), &searchRes); err != nil {
				t.Fatal(err)
			}
			if len(searchRes) != 1 || searchRes[0].ID != created.ID || searchRes[0].Type != "decision" {
				t.Errorf("unexpected search result: %+v", searchRes)
			}

			tagsRec := doJSONRequest(t, h, http.MethodGet, "/api/tags", nil)
			if tagsRec.Code != http.StatusOK {
				t.Fatalf("GET /api/tags: got %d", tagsRec.Code)
			}
			var tagList model.TagList
			if err := json.Unmarshal(tagsRec.Body.Bytes(), &tagList); err != nil {
				t.Fatal(err)
			}
			if !slices.ContainsFunc(tagList.Tags, func(tc model.TagCount) bool { return tc.Tag == "api" && tc.DecisionCount == 1 }) {
				t.Errorf("expected api tag with decision_count=1, got %+v", tagList.Tags)
			}

			// 9. DELETE /api/strategies/{id} and /api/glossary/{id} enforce referential integrity
			stratDel409 := doJSONRequest(t, h, http.MethodDelete, "/api/strategies/"+strat.ID, nil)
			if stratDel409.Code != http.StatusConflict {
				t.Fatalf("DELETE linked strategy without force: got %d, want 409", stratDel409.Code)
			}
			stratDelOK := doJSONRequest(t, h, http.MethodDelete, "/api/strategies/"+strat.ID+"?force=true", nil)
			if stratDelOK.Code != http.StatusOK {
				t.Fatalf("DELETE linked strategy with force=true: got %d (%s)", stratDelOK.Code, stratDelOK.Body.String())
			}

			glossDel409 := doJSONRequest(t, h, http.MethodDelete, "/api/glossary/"+term.ID, nil)
			if glossDel409.Code != http.StatusConflict {
				t.Fatalf("DELETE linked glossary without force: got %d, want 409", glossDel409.Code)
			}
			glossDelOK := doJSONRequest(t, h, http.MethodDelete, "/api/glossary/"+term.ID+"?force=true", nil)
			if glossDelOK.Code != http.StatusOK {
				t.Fatalf("DELETE linked glossary with force=true: got %d", glossDelOK.Code)
			}

			// 10. DELETE /api/decisions/{id} with child reference
			childRec := doJSONRequest(t, h, http.MethodPost, "/api/decisions", map[string]any{
				"id":        "261216-child",
				"title":     "Child",
				"summary":   "Links to api-choice",
				"decisions": []string{created.ID},
			})
			if childRec.Code != http.StatusCreated {
				t.Fatalf("create child decision: got %d (%s)", childRec.Code, childRec.Body.String())
			}

			del409 := doJSONRequest(t, h, http.MethodDelete, "/api/decisions/"+created.ID, nil)
			if del409.Code != http.StatusConflict {
				t.Fatalf("DELETE linked decision without force: got %d, want 409", del409.Code)
			}
			delOK := doJSONRequest(t, h, http.MethodDelete, "/api/decisions/"+created.ID+"?force=true", nil)
			if delOK.Code != http.StatusOK {
				t.Fatalf("DELETE linked decision with force=true: got %d (%s)", delOK.Code, delOK.Body.String())
			}

			// Once decision referencing media is deleted, GET /api/media/{id} returns 404 media_missing.
			mediaGone := httptest.NewRecorder()
			h.ServeHTTP(mediaGone, httptest.NewRequest(http.MethodGet, "/api/media/"+desc.ID, nil))
			if mediaGone.Code != http.StatusNotFound {
				t.Fatalf("GET /api/media/%s after decision delete: got %d, want 404", desc.ID, mediaGone.Code)
			}
		})
	}
}
