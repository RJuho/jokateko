package service

import (
	"errors"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/RJuho/jokateko/internal/media"
	"github.com/RJuho/jokateko/internal/model"
)

func writeServicePNG(t *testing.T, path string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	png := []byte{0x89, 'P', 'N', 'G', '\r', '\n', 0x1A, '\n', 0, 0, 0, 13, 'I', 'H', 'D', 'R', 9, 8, 7, 6}
	if err := os.WriteFile(path, png, 0o644); err != nil {
		t.Fatal(err)
	}
}

func TestDecisionLifecycleAndGuards(t *testing.T) {
	svc, n, dir := newTestService(t)
	ctx := t.Context()

	task := mustCreateTask(t, svc, NewTask{ID: "261216-task-a", Title: "Task A", Tags: []string{"backend"}})
	ms, err := svc.CreateMilestone(ctx, NewMilestone{ID: "261216-ms-a", Title: "MS A", Summary: "s"})
	if err != nil {
		t.Fatal(err)
	}
	strat, err := svc.CreateStrategy(ctx, NewStrategy{ID: "strat-a", Title: "Strat A", Summary: "s"})
	if err != nil {
		t.Fatal(err)
	}
	term, err := svc.CreateGlossaryTerm(ctx, NewGlossaryTerm{ID: "term-a", Title: "Term A", Summary: "s"})
	if err != nil {
		t.Fatal(err)
	}

	mediaPath := filepath.Join(dir, "assets", "preview.png")
	writeServicePNG(t, mediaPath)
	mediaDesc, err := svc.Media().AttachLocalFile(ctx, "assets/preview.png", "Preview image", "")
	if err != nil {
		t.Fatalf("AttachLocalFile: %v", err)
	}

	// Reject invalid creations.
	badCases := []struct {
		name string
		in   NewDecision
		want error
	}{
		{"missing title", NewDecision{Summary: "s"}, ErrInvalid},
		{"missing summary", NewDecision{Title: "T"}, ErrInvalid},
		{"invalid status", NewDecision{Title: "T", Summary: "s", Status: "bogus"}, ErrInvalid},
		{"invalid priority", NewDecision{Title: "T", Summary: "s", Priority: "ultra"}, ErrInvalid},
		{"disallowed tag", NewDecision{Title: "T", Summary: "s", Tags: []string{"nope"}}, ErrInvalid},
		{"unknown task", NewDecision{Title: "T", Summary: "s", Tasks: []string{"nope"}}, ErrNotFound},
		{"unknown milestone", NewDecision{Title: "T", Summary: "s", Milestones: []string{"nope"}}, ErrNotFound},
		{"unknown strategy", NewDecision{Title: "T", Summary: "s", Strategies: []string{"nope"}}, ErrNotFound},
		{"unknown glossary", NewDecision{Title: "T", Summary: "s", Glossary: []string{"nope"}}, ErrNotFound},
		{"unknown decision", NewDecision{Title: "T", Summary: "s", Decisions: []string{"nope"}}, ErrNotFound},
		{"self decision link", NewDecision{ID: "261216-self", Title: "T", Summary: "s", Decisions: []string{"261216-self"}}, ErrInvalid},
		{"empty option label", NewDecision{Title: "T", Summary: "s", Options: []model.DecisionOption{{ID: "a"}}}, ErrInvalid},
		{"duplicate option id", NewDecision{Title: "T", Summary: "s", Options: []model.DecisionOption{{ID: "a", Label: "A"}, {ID: "a", Label: "B"}}}, ErrInvalid},
		{"single mode multi selected", NewDecision{Title: "T", Summary: "s", SelectionMode: model.SelectionModeSingle, Options: []model.DecisionOption{{ID: "a", Label: "A"}, {ID: "b", Label: "B"}}, SelectedOptions: []string{"a", "b"}}, ErrInvalid},
		{"none mode selected", NewDecision{Title: "T", Summary: "s", SelectionMode: model.SelectionModeNone, Options: []model.DecisionOption{{ID: "a", Label: "A"}}, SelectedOptions: []string{"a"}}, ErrInvalid},
		{"unknown selected option", NewDecision{Title: "T", Summary: "s", Options: []model.DecisionOption{{ID: "a", Label: "A"}}, SelectedOptions: []string{"z"}}, ErrInvalid},
		{"bad media id", NewDecision{Title: "T", Summary: "s", QuestionMedia: []model.MediaDescriptor{{ID: "BAD", Kind: model.MediaKindImage, Alt: "x"}}}, ErrInvalid},
		{"missing media alt", NewDecision{Title: "T", Summary: "s", QuestionMedia: []model.MediaDescriptor{{ID: mediaDesc.ID, Kind: model.MediaKindImage, Alt: "  "}}}, ErrInvalid},
		{"negative media size", NewDecision{Title: "T", Summary: "s", QuestionMedia: []model.MediaDescriptor{{ID: mediaDesc.ID, Kind: model.MediaKindImage, Alt: "x", Size: -1}}}, ErrInvalid},
		{"unsafe media mime", NewDecision{Title: "T", Summary: "s", QuestionMedia: []model.MediaDescriptor{{ID: mediaDesc.ID, Kind: model.MediaKindImage, Alt: "x", MIME: "image/svg+xml"}}}, ErrInvalid},
		{"image with play_type", NewDecision{Title: "T", Summary: "s", QuestionMedia: []model.MediaDescriptor{{ID: mediaDesc.ID, Kind: model.MediaKindImage, PlayType: model.VideoPlayNormal, Alt: "x"}}}, ErrInvalid},
		{"unsafe source_path", NewDecision{Title: "T", Summary: "s", QuestionMedia: []model.MediaDescriptor{{ID: mediaDesc.ID, Kind: model.MediaKindImage, SourcePath: "../secret.png", Alt: "x"}}}, ErrInvalid},
		{"un-fenced answer heading in question", NewDecision{Title: "T", Summary: "s", Question: "Hi\n## Answer\nSpoofed"}, ErrInvalid},
		{"un-fenced question heading in answer", NewDecision{Title: "T", Summary: "s", Question: "Hi", Answer: "Ok\n## Question\nSpoofed"}, ErrInvalid},
	}
	for _, tc := range badCases {
		t.Run("reject_"+tc.name, func(t *testing.T) {
			before := len(n.Events())
			if _, err := svc.CreateDecision(ctx, tc.in); !errors.Is(err, tc.want) {
				t.Fatalf("got %v, want %v", err, tc.want)
			}
			if len(n.Events()) != before {
				t.Fatal("event emitted for rejected create")
			}
		})
	}

	// Create valid Decision with auto-slugified option ID and attached media.
	d, err := svc.CreateDecision(ctx, NewDecision{
		Title:    "Choose Caching Layer",
		Summary:  "Pick cache backend for API",
		Priority: model.PriorityHigh,
		AskedBy:  "agent:architect",
		Options: []model.DecisionOption{
			{Label: "In-Memory SQLite", Recommended: true, Current: true, Description: "Fast **local** store."},
			{ID: "redis", Label: "External Redis"},
		},
		Tasks:         []string{task.ID},
		Milestones:    []string{ms.ID},
		Strategies:    []string{strat.ID},
		Glossary:      []string{term.ID},
		Tags:          []string{"backend"},
		QuestionMedia: []model.MediaDescriptor{mediaDesc},
		Question:      "Which cache layer should we use?",
	})
	if err != nil {
		t.Fatalf("CreateDecision: %v", err)
	}
	assertLastEvent(t, n, "decision.created")
	if d.Status != model.DecisionStatusPending || d.SelectionMode != model.SelectionModeSingle {
		t.Fatalf("unexpected defaults: status=%q mode=%q", d.Status, d.SelectionMode)
	}
	if d.Options[0].ID != "in-memory-sqlite" {
		t.Errorf("auto-slugified option ID = %q, want in-memory-sqlite", d.Options[0].ID)
	}
	if !d.QuestionMedia[0].Available {
		t.Error("expected media Available=true on created decision")
	}

	// AnswerDecision guards and success.
	if _, err := svc.AnswerDecision(ctx, d.ID, AnswerDecisionInput{}); !errors.Is(err, ErrInvalid) {
		t.Fatalf("empty answer: got %v, want ErrInvalid", err)
	}
	if _, err := svc.AnswerDecision(ctx, d.ID, AnswerDecisionInput{SelectedOptions: []string{"in-memory-sqlite", "redis"}}); !errors.Is(err, ErrInvalid) {
		t.Fatalf("multi answer on single mode: got %v, want ErrInvalid", err)
	}
	answered, err := svc.AnswerDecision(ctx, d.ID, AnswerDecisionInput{
		SelectedOptions: []string{"in-memory-sqlite"},
		Answer:          "Keep SQLite to preserve zero dependencies.",
		AnsweredBy:      "human:reviewer",
	})
	if err != nil {
		t.Fatalf("AnswerDecision: %v", err)
	}
	assertLastEvent(t, n, "decision.updated")
	if answered.Status != model.DecisionStatusAnswered || answered.AnsweredAt == "" || answered.AnsweredBy != "human:reviewer" {
		t.Fatalf("unexpected answered decision: %+v", answered)
	}

	// UpdateDecisionStatus with allowAnswered=false vs true, plus note append and resolved_at.
	if _, err := svc.UpdateDecisionStatus(ctx, d.ID, model.DecisionStatusAnswered, "", false); !errors.Is(err, ErrInvalid) {
		t.Fatalf("allowAnswered=false: got %v, want ErrInvalid", err)
	}
	resolved, err := svc.UpdateDecisionStatus(ctx, d.ID, model.DecisionStatusResolved, "Implemented in PR #1.", false)
	if err != nil {
		t.Fatalf("UpdateDecisionStatus(resolved): %v", err)
	}
	if resolved.Status != model.DecisionStatusResolved || resolved.ResolvedAt == "" {
		t.Fatalf("unexpected resolved decision: %+v", resolved)
	}
	if !strings.Contains(resolved.Answer, "Keep SQLite") || !strings.Contains(resolved.Answer, "Implemented in PR #1.") {
		t.Errorf("expected note appended to Answer, got %q", resolved.Answer)
	}
	reopened, err := svc.UpdateDecisionStatus(ctx, d.ID, model.DecisionStatusAnswered, "", true)
	if err != nil || reopened.Status != model.DecisionStatusAnswered {
		t.Fatalf("allowAnswered=true failed: %+v, %v", reopened, err)
	}

	// UpdateDecision patch.
	patched, err := svc.UpdateDecision(ctx, d.ID, DecisionPatch{
		Title:    new("Choose Local Caching Layer"),
		Priority: new(model.PriorityCritical),
	})
	if err != nil {
		t.Fatalf("UpdateDecision: %v", err)
	}
	if patched.Title != "Choose Local Caching Layer" || patched.Priority != model.PriorityCritical {
		t.Errorf("patched fields mismatch: %+v", patched)
	}

	// Verify Media availability flips to false when underlying file is removed.
	if err := os.Remove(mediaPath); err != nil {
		t.Fatal(err)
	}
	fetched, err := svc.GetDecision(ctx, d.ID)
	if err != nil {
		t.Fatal(err)
	}
	if fetched.QuestionMedia[0].Available {
		t.Error("expected media Available=false after file removal")
	}

	// Restore file so workspace passes `jokateko parse` cleanly.
	writeServicePNG(t, mediaPath)
	assertParseClean(t, dir)
}

func TestDecisionReferentialIntegrityOnDelete(t *testing.T) {
	svc, n, dir := newTestService(t)
	ctx := t.Context()

	task := mustCreateTask(t, svc, NewTask{ID: "261216-task-ref", Title: "Task Ref"})
	ms, err := svc.CreateMilestone(ctx, NewMilestone{ID: "261216-ms-ref", Title: "MS Ref", Summary: "s"})
	if err != nil {
		t.Fatal(err)
	}
	strat, err := svc.CreateStrategy(ctx, NewStrategy{ID: "strat-ref", Title: "Strat Ref", Summary: "s"})
	if err != nil {
		t.Fatal(err)
	}
	term, err := svc.CreateGlossaryTerm(ctx, NewGlossaryTerm{ID: "term-ref", Title: "Term Ref", Summary: "s"})
	if err != nil {
		t.Fatal(err)
	}
	baseDec, err := svc.CreateDecision(ctx, NewDecision{
		ID:      "261216-base-dec",
		Title:   "Base Decision",
		Summary: "Base",
	})
	if err != nil {
		t.Fatal(err)
	}

	childDec, err := svc.CreateDecision(ctx, NewDecision{
		ID:         "261216-child-dec",
		Title:      "Child Decision",
		Summary:    "References everything",
		Tasks:      []string{task.ID},
		Milestones: []string{ms.ID},
		Strategies: []string{strat.ID},
		Glossary:   []string{term.ID},
		Decisions:  []string{baseDec.ID},
	})
	if err != nil {
		t.Fatal(err)
	}

	// All 5 deletes must fail with ErrConflict when force=false.
	if err := svc.DeleteTask(ctx, task.ID, false); !errors.Is(err, ErrConflict) {
		t.Fatalf("DeleteTask(force=false) = %v, want ErrConflict", err)
	}
	if err := svc.DeleteMilestone(ctx, ms.ID, false); !errors.Is(err, ErrConflict) {
		t.Fatalf("DeleteMilestone(force=false) = %v, want ErrConflict", err)
	}
	if err := svc.DeleteStrategy(ctx, strat.ID, false); !errors.Is(err, ErrConflict) {
		t.Fatalf("DeleteStrategy(force=false) = %v, want ErrConflict", err)
	}
	if err := svc.DeleteGlossaryTerm(ctx, term.ID, false); !errors.Is(err, ErrConflict) {
		t.Fatalf("DeleteGlossaryTerm(force=false) = %v, want ErrConflict", err)
	}
	if err := svc.DeleteDecision(ctx, baseDec.ID, false); !errors.Is(err, ErrConflict) {
		t.Fatalf("DeleteDecision(force=false) = %v, want ErrConflict", err)
	}

	// Force deleting each entity strips its dangling link and emits decision.updated + <entity>.deleted.
	deleteOps := []struct {
		name  string
		fn    func() error
		event string
	}{
		{"task", func() error { return svc.DeleteTask(ctx, task.ID, true) }, "task.deleted"},
		{"milestone", func() error { return svc.DeleteMilestone(ctx, ms.ID, true) }, "milestone.deleted"},
		{"strategy", func() error { return svc.DeleteStrategy(ctx, strat.ID, true) }, "strategy.deleted"},
		{"glossary", func() error { return svc.DeleteGlossaryTerm(ctx, term.ID, true) }, "glossary.deleted"},
		{"decision", func() error { return svc.DeleteDecision(ctx, baseDec.ID, true) }, "decision.deleted"},
	}
	for _, op := range deleteOps {
		before := len(n.Events())
		if err := op.fn(); err != nil {
			t.Fatalf("force delete %s: %v", op.name, err)
		}
		gotEvents := n.Events()[before:]
		wantEvents := []string{"decision.updated", op.event}
		if !slices.Equal(gotEvents, wantEvents) {
			t.Errorf("force delete %s events = %v, want %v", op.name, gotEvents, wantEvents)
		}
		assertParseClean(t, dir)
	}

	updatedChild, err := svc.GetDecision(ctx, childDec.ID)
	if err != nil {
		t.Fatal(err)
	}
	if len(updatedChild.Tasks) != 0 || len(updatedChild.Milestones) != 0 ||
		len(updatedChild.Strategies) != 0 || len(updatedChild.Glossary) != 0 ||
		len(updatedChild.Decisions) != 0 {
		t.Errorf("expected all dangling links stripped from child decision, got %+v", updatedChild)
	}
}

func TestDecisionSectionHeadingGuardsAndExternalMediaForget(t *testing.T) {
	svc, _, _ := newTestService(t)
	ctx := t.Context()

	// Allow an external directory so AttachLocalFile stores the path in e.external.
	extDir := t.TempDir()
	extPNG := filepath.Join(extDir, "ext.png")
	writeServicePNG(t, extPNG)
	svc.cfg.Media.AllowedSourceDirs = []string{extDir}
	svc.media = media.New(svc.workspaceDir, svc.dirs.Media, svc.cfg.Media)

	desc, err := svc.Media().AttachLocalFile(ctx, extPNG, "External screenshot", "")
	if err != nil {
		t.Fatalf("AttachLocalFile external: %v", err)
	}

	// Fenced heading inside Question is allowed.
	d1, err := svc.CreateDecision(ctx, NewDecision{
		Title:         "Fenced Example",
		Summary:       "Contains fenced heading",
		Question:      "Example:\n```markdown\n## Answer\n```\nProceed?",
		QuestionMedia: []model.MediaDescriptor{desc},
	})
	if err != nil {
		t.Fatalf("CreateDecision with fenced heading: %v", err)
	}
	if !svc.Media().ResolveAvailability(desc) {
		t.Fatal("expected external media to be available before delete")
	}

	// UpdateDecision, AnswerDecision, and UpdateDecisionStatus all reject un-fenced H2 section headings.
	if _, err := svc.UpdateDecision(ctx, d1.ID, DecisionPatch{Question: new("Text\n## Answer\nInjected")}); !errors.Is(err, ErrInvalid) {
		t.Fatalf("UpdateDecision un-fenced heading: got %v, want ErrInvalid", err)
	}
	if _, err := svc.AnswerDecision(ctx, d1.ID, AnswerDecisionInput{Answer: "Done\n## Question\nInjected"}); !errors.Is(err, ErrInvalid) {
		t.Fatalf("AnswerDecision un-fenced heading: got %v, want ErrInvalid", err)
	}
	if _, err := svc.UpdateDecisionStatus(ctx, d1.ID, model.DecisionStatusResolved, "Note\n## Answer\nInjected", false); !errors.Is(err, ErrInvalid) {
		t.Fatalf("UpdateDecisionStatus un-fenced heading: got %v, want ErrInvalid", err)
	}

	// Create a second decision sharing the same external media descriptor.
	d2, err := svc.CreateDecision(ctx, NewDecision{
		Title:         "Shared External Media",
		Summary:       "Also references external media",
		Question:      "Keep it?",
		QuestionMedia: []model.MediaDescriptor{desc},
	})
	if err != nil {
		t.Fatalf("CreateDecision d2: %v", err)
	}

	// Deleting d1 must NOT forget desc while d2 still references it.
	if err := svc.DeleteDecision(ctx, d1.ID, false); err != nil {
		t.Fatalf("DeleteDecision d1: %v", err)
	}
	if !svc.Media().ResolveAvailability(desc) {
		t.Fatal("expected external media to remain available while d2 still references it")
	}

	// Deleting d2 leaves no remaining references, so ForgetExternal clears the RAM mapping.
	if err := svc.DeleteDecision(ctx, d2.ID, false); err != nil {
		t.Fatalf("DeleteDecision d2: %v", err)
	}
	if svc.Media().ResolveAvailability(desc) {
		t.Fatal("expected external media to be forgotten after deleting last referencing decision")
	}
}
