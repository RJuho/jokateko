package store_test

import (
	"errors"
	"slices"
	"strings"
	"testing"

	"github.com/RJuho/jokateko/internal/model"
	"github.com/RJuho/jokateko/internal/store"
)

func TestStoreDecisionsCRUDLinksMediaAndSearch(t *testing.T) {
	st, err := store.OpenMemory()
	if err != nil {
		t.Fatalf("OpenMemory: %v", err)
	}
	defer func() { _ = st.Close() }()

	ctx := t.Context()

	qMedia := model.MediaDescriptor{
		ID:         "261216-1111111111111111.png",
		Kind:       model.MediaKindImage,
		MIME:       "image/png",
		Filename:   "q.png",
		Size:       100,
		SHA256:     "1111111111111111111111111111111111111111111111111111111111111111",
		Alt:        "Question image",
		SourcePath: "assets/q.png",
	}
	optMedia := model.MediaDescriptor{
		ID:         "261216-2222222222222222.mp4",
		Kind:       model.MediaKindVideo,
		MIME:       "video/mp4",
		Filename:   "opt.mp4",
		Size:       200,
		SHA256:     "2222222222222222222222222222222222222222222222222222222222222222",
		Alt:        "Option video",
		PlayType:   model.VideoPlayAutoplayLoop,
		SourcePath: "assets/opt.mp4",
	}

	d1 := model.Decision{
		ID:            "261216-base-decision",
		Title:         "Base Architecture Decision",
		Status:        model.DecisionStatusAnswered,
		Priority:      model.PriorityLow,
		Summary:       "Foundational decision.",
		SelectionMode: model.SelectionModeSingle,
		Options: []model.DecisionOption{
			{ID: "opt-a", Label: "Alpha Option", Description: "Uses **quantum** caching.", Recommended: true, Media: []model.MediaDescriptor{optMedia}},
		},
		SelectedOptions: []string{"opt-a"},
		Tags:            []string{"architecture"},
		Question:        "How should we cache?",
		Answer:          "Use Alpha Option.",
		CreatedAt:       "2026-12-16T08:00:00Z",
		ChangedAt:       "2026-12-16T09:00:00Z",
		AnsweredAt:      "2026-12-16T09:00:00Z",
	}
	d2 := model.Decision{
		ID:            "261216-follow-up",
		Title:         "Follow-up UI Decision",
		Status:        model.DecisionStatusPending,
		Priority:      model.PriorityCritical,
		Summary:       "Pick layout for Decisions view.",
		SelectionMode: model.SelectionModeNone,
		Tasks:         []string{"261216-task-1"},
		Milestones:    []string{"261216-ms-1"},
		Strategies:    []string{"architecture"},
		Glossary:      []string{"tasks-as-code"},
		Decisions:     []string{d1.ID},
		Tags:          []string{"architecture", "ui"},
		QuestionMedia: []model.MediaDescriptor{qMedia},
		Question:      "Should the list be split-pane?",
		CreatedAt:     "2026-12-16T10:00:00Z",
		ChangedAt:     "2026-12-16T10:00:00Z",
	}
	d3 := model.Decision{
		ID:            "261216-high-pending",
		Title:         "High Priority Pending",
		Status:        model.DecisionStatusPending,
		Priority:      model.PriorityHigh,
		Summary:       "Secondary pending item.",
		SelectionMode: model.SelectionModeNone,
		ChangedAt:     "2026-12-16T12:00:00Z",
	}
	d4 := model.Decision{
		ID:            "261216-resolved-item",
		Title:         "Resolved Decision",
		Status:        model.DecisionStatusResolved,
		Priority:      model.PriorityCritical,
		Summary:       "Already done.",
		SelectionMode: model.SelectionModeNone,
		ChangedAt:     "2026-12-16T13:00:00Z",
	}

	for _, d := range []model.Decision{d1, d2, d3, d4} {
		if err := st.UpsertDecision(ctx, d); err != nil {
			t.Fatalf("UpsertDecision(%s): %v", d.ID, err)
		}
	}

	// GetDecision hydrates reverse LinkedByDecisions, links, tags, and HTML.
	got1, err := st.GetDecision(ctx, d1.ID)
	if err != nil {
		t.Fatalf("GetDecision(%s): %v", d1.ID, err)
	}
	if !slices.Equal(got1.LinkedByDecisions, []string{d2.ID}) {
		t.Errorf("LinkedByDecisions = %v, want [%s]", got1.LinkedByDecisions, d2.ID)
	}
	if !strings.Contains(got1.Options[0].DescriptionHTML, "<strong>quantum</strong>") {
		t.Errorf("expected rendered option HTML, got %q", got1.Options[0].DescriptionHTML)
	}

	got2, err := st.GetDecision(ctx, d2.ID)
	if err != nil {
		t.Fatalf("GetDecision(%s): %v", d2.ID, err)
	}
	if !slices.Equal(got2.Tasks, []string{"261216-task-1"}) ||
		!slices.Equal(got2.Milestones, []string{"261216-ms-1"}) ||
		!slices.Equal(got2.Strategies, []string{"architecture"}) ||
		!slices.Equal(got2.Glossary, []string{"tasks-as-code"}) ||
		!slices.Equal(got2.Decisions, []string{d1.ID}) {
		t.Errorf("hydrated links mismatch: %+v", got2)
	}

	// Deterministic sort: pending first (critical before high), then answered, then resolved.
	all, err := st.ListDecisions(ctx)
	if err != nil {
		t.Fatalf("ListDecisions: %v", err)
	}
	gotIDs := make([]string, len(all))
	for i, d := range all {
		gotIDs[i] = d.ID
	}
	wantIDs := []string{d2.ID, d3.ID, d1.ID, d4.ID}
	if !slices.Equal(gotIDs, wantIDs) {
		t.Errorf("sorted IDs = %v, want %v", gotIDs, wantIDs)
	}

	// Filters across all dimensions.
	filters := []struct {
		name string
		f    model.DecisionFilter
		want []string
	}{
		{"status", model.DecisionFilter{Status: model.DecisionStatusPending}, []string{d2.ID, d3.ID}},
		{"task", model.DecisionFilter{Task: "261216-task-1"}, []string{d2.ID}},
		{"milestone", model.DecisionFilter{Milestone: "261216-ms-1"}, []string{d2.ID}},
		{"strategy", model.DecisionFilter{Strategy: "architecture"}, []string{d2.ID}},
		{"glossary", model.DecisionFilter{Glossary: "tasks-as-code"}, []string{d2.ID}},
		{"decision", model.DecisionFilter{Decision: d1.ID}, []string{d2.ID}},
		{"tag", model.DecisionFilter{Tag: "architecture"}, []string{d2.ID, d1.ID}},
		{"priority", model.DecisionFilter{Priority: model.PriorityCritical}, []string{d2.ID, d4.ID}},
	}
	for _, tc := range filters {
		t.Run("filter_"+tc.name, func(t *testing.T) {
			res, err := st.ListDecisions(ctx, tc.f)
			if err != nil {
				t.Fatalf("ListDecisions: %v", err)
			}
			ids := make([]string, len(res))
			for i, d := range res {
				ids[i] = d.ID
			}
			if !slices.Equal(ids, tc.want) {
				t.Errorf("got %v, want %v", ids, tc.want)
			}
		})
	}

	// FindDecisionMedia resolves both question_media and option media, rejecting unreferenced IDs.
	if got, ok := st.FindDecisionMedia(ctx, qMedia.ID); !ok || got.SourcePath != "assets/q.png" {
		t.Errorf("FindDecisionMedia(question) = (%+v, %v)", got, ok)
	}
	if got, ok := st.FindDecisionMedia(ctx, optMedia.ID); !ok || got.PlayType != model.VideoPlayAutoplayLoop {
		t.Errorf("FindDecisionMedia(option) = (%+v, %v)", got, ok)
	}
	if _, ok := st.FindDecisionMedia(ctx, "261216-9999999999999999.png"); ok {
		t.Error("expected unknown media ID to return false")
	}

	// CountDecisionsByStatus.
	counts, err := st.CountDecisionsByStatus(ctx)
	if err != nil {
		t.Fatalf("CountDecisionsByStatus: %v", err)
	}
	if counts[model.DecisionStatusPending] != 2 || counts[model.DecisionStatusAnswered] != 1 || counts[model.DecisionStatusResolved] != 1 {
		t.Errorf("unexpected status counts: %+v", counts)
	}

	// Tag counts include DecisionCount.
	tagCounts, err := st.GetTagCounts(ctx)
	if err != nil {
		t.Fatalf("GetTagCounts: %v", err)
	}
	foundArch := false
	for _, tc := range tagCounts {
		if tc.Tag == "architecture" {
			foundArch = true
			if tc.DecisionCount != 2 {
				t.Errorf("architecture DecisionCount = %d, want 2", tc.DecisionCount)
			}
		}
	}
	if !foundArch {
		t.Error("expected 'architecture' tag in GetTagCounts")
	}

	// FTS5 search matches option description ("quantum") and SearchAll includes decisions.
	decSearch, err := st.SearchDecisions(ctx, "quantum", "architecture", 10)
	if err != nil {
		t.Fatalf("SearchDecisions: %v", err)
	}
	if len(decSearch) != 1 || decSearch[0].ID != d1.ID || decSearch[0].Type != "decision" {
		t.Errorf("SearchDecisions(quantum) = %+v", decSearch)
	}
	allSearch, err := st.SearchAll(ctx, "split", "", 10)
	if err != nil {
		t.Fatalf("SearchAll: %v", err)
	}
	if len(allSearch) != 1 || allSearch[0].ID != d2.ID || allSearch[0].Type != "decision" {
		t.Errorf("SearchAll(split) = %+v", allSearch)
	}

	// DeleteDecision cleans up links, tags, and FTS.
	if err := st.DeleteDecision(ctx, d2.ID); err != nil {
		t.Fatalf("DeleteDecision: %v", err)
	}
	if _, err := st.GetDecision(ctx, d2.ID); !errors.Is(err, store.ErrNotFound) {
		t.Errorf("expected ErrNotFound after delete, got %v", err)
	}
	refs, err := st.ListDecisionsLinkingTo(ctx, "decision", d1.ID)
	if err != nil || len(refs) != 0 {
		t.Errorf("expected reverse links cleared after delete, got %v (%v)", refs, err)
	}
	if _, ok := st.FindDecisionMedia(ctx, qMedia.ID); ok {
		t.Error("expected media of deleted decision to no longer be found")
	}
}
