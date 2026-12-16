package watcher_test

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/RJuho/jokateko/internal/config"
	"github.com/RJuho/jokateko/internal/model"
	"github.com/RJuho/jokateko/internal/store"
	"github.com/RJuho/jokateko/internal/watcher"
)

func TestPipelineDecisionsIngestAndDelete(t *testing.T) {
	dir := t.TempDir()
	decisionsDir := filepath.Join(dir, ".jokateko", "decisions")
	if err := os.MkdirAll(decisionsDir, 0o755); err != nil {
		t.Fatal(err)
	}

	st, err := store.OpenMemory()
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = st.Close() }()

	dirs := config.Default(dir).ResolveDirs(dir)
	p := watcher.NewPipeline(st, nil, dirs)

	var events []watcher.IngestEvent
	p.SetOnEntityChange(func(ev watcher.IngestEvent) {
		events = append(events, ev)
	})

	decPath := filepath.Join(decisionsDir, "261216-watch-me.md")
	content := `+++
title = "Watched Decision"
status = "pending"
priority = "high"
summary = "Loaded through watcher pipeline"
tags = ["backend"]
+++

## Question

Does the watcher index Decisions?
`
	if err := os.WriteFile(decPath, []byte(content), 0o644); err != nil {
		t.Fatal(err)
	}

	ctx := t.Context()
	if err := p.ProcessAll(ctx); err != nil {
		t.Fatalf("ProcessAll: %v", err)
	}

	got, err := st.GetDecision(ctx, "261216-watch-me")
	if err != nil {
		t.Fatalf("GetDecision: %v", err)
	}
	if got.Title != "Watched Decision" || got.Status != model.DecisionStatusPending {
		t.Fatalf("unexpected ingested decision: %+v", got)
	}
	if len(events) != 1 || events[0].EntityType != "decision" || events[0].EntityID != "261216-watch-me" || events[0].Op != watcher.OpWrite {
		t.Fatalf("unexpected write events: %+v", events)
	}

	// Delete event removes from store and emits OpDelete.
	if err := os.Remove(decPath); err != nil {
		t.Fatal(err)
	}
	if err := p.HandleEvent(ctx, watcher.FileEvent{Path: decPath, Op: watcher.OpDelete}); err != nil {
		t.Fatalf("HandleEvent(delete): %v", err)
	}
	if _, err := st.GetDecision(ctx, "261216-watch-me"); err == nil {
		t.Fatal("expected decision to be removed after delete event")
	}
	if len(events) != 2 || events[1].EntityType != "decision" || events[1].Op != watcher.OpDelete {
		t.Fatalf("unexpected delete events: %+v", events)
	}
}
