package store_test

import (
	"errors"
	"fmt"
	"strings"
	"testing"

	"github.com/RJuho/jokateko/internal/store"
)

func TestChangeFeed_RecordListAckAndConsumers(t *testing.T) {
	ctx := t.Context()
	st, err := store.OpenMemory()
	if err != nil {
		t.Fatalf("OpenMemory: %v", err)
	}
	defer func() { _ = st.Close() }()

	// Empty state
	entries, latest, err := st.ListUnreadChanges(ctx, "", nil, "")
	if err != nil {
		t.Fatalf("ListUnreadChanges empty: %v", err)
	}
	if len(entries) != 0 || latest != 0 {
		t.Fatalf("empty feed = (%d entries, latest=%d), want (0, 0)", len(entries), latest)
	}

	// Record three changes across different entity types.
	seq1, err := st.RecordHumanChange(ctx, store.ChangeEntry{
		Source:     "ui",
		Event:      "task.status_changed",
		EntityType: "task",
		EntityID:   "261216-task-1",
		Title:      "Task 1",
		Summary:    "Status changed to ready",
	})
	if err != nil {
		t.Fatalf("RecordHumanChange 1: %v", err)
	}
	seq2, err := st.RecordHumanChange(ctx, store.ChangeEntry{
		Source:     "ui",
		Event:      "decision.answered",
		EntityType: "decision",
		EntityID:   "261216-auth",
		Title:      "Auth mode",
		Summary:    "Selected: jwt",
	})
	if err != nil {
		t.Fatalf("RecordHumanChange 2: %v", err)
	}
	seq3, err := st.RecordHumanChange(ctx, store.ChangeEntry{
		Source:     "fs",
		Event:      "strategy.updated",
		EntityType: "strategy",
		EntityID:   "architecture",
		Title:      "Architecture",
		Summary:    "Updated directly on disk",
	})
	if err != nil {
		t.Fatalf("RecordHumanChange 3: %v", err)
	}
	if !(seq1 < seq2 && seq2 < seq3) {
		t.Fatalf("expected strictly increasing seqs, got %d, %d, %d", seq1, seq2, seq3)
	}

	// Blank consumer normalizes to "default" and sees all 3 entries.
	entries, latest, err = st.ListUnreadChanges(ctx, "   ", nil, "")
	if err != nil {
		t.Fatalf("ListUnreadChanges default: %v", err)
	}
	if len(entries) != 3 || latest != seq3 {
		t.Fatalf("got %d entries (latest=%d), want 3 (latest=%d)", len(entries), latest, seq3)
	}
	if entries[0].OccurredAt == "" {
		t.Error("expected default OccurredAt timestamp to be populated")
	}

	// Filter by entity_type.
	decEntries, latest, err := st.ListUnreadChanges(ctx, "", nil, "decision")
	if err != nil {
		t.Fatalf("ListUnreadChanges entityType=decision: %v", err)
	}
	if len(decEntries) != 1 || decEntries[0].EntityID != "261216-auth" || latest != seq3 {
		t.Fatalf("unexpected decision entries: %+v (latest=%d)", decEntries, latest)
	}

	// Explicit sinceSeq overrides cursor without mutating it.
	after1, _, err := st.ListUnreadChanges(ctx, "default", new(seq1), "")
	if err != nil {
		t.Fatalf("ListUnreadChanges sinceSeq: %v", err)
	}
	if len(after1) != 2 || after1[0].Seq != seq2 || after1[1].Seq != seq3 {
		t.Fatalf("unexpected entries after seq1: %+v", after1)
	}

	// GetUnreadChangeSummary returns total count and newest-first recent slice.
	summary, err := st.GetUnreadChangeSummary(ctx, "default", 2)
	if err != nil {
		t.Fatalf("GetUnreadChangeSummary: %v", err)
	}
	if summary.Count != 3 || summary.LatestSeq != seq3 || len(summary.Recent) != 2 {
		t.Fatalf("unexpected summary: %+v", summary)
	}
	if summary.Recent[0].Seq != seq3 || summary.Recent[1].Seq != seq2 {
		t.Fatalf("expected newest-first recent order, got %+v", summary.Recent)
	}

	// Acknowledge default consumer up to seq2.
	ackSeq, err := st.AcknowledgeChanges(ctx, "default", new(seq2))
	if err != nil {
		t.Fatalf("AcknowledgeChanges default seq2: %v", err)
	}
	if ackSeq != seq2 {
		t.Fatalf("ackSeq = %d, want %d", ackSeq, seq2)
	}

	// Default now sees only seq3, while an independent consumer "reviewer" still sees all 3.
	defaultUnread, _, err := st.ListUnreadChanges(ctx, "default", nil, "")
	if err != nil {
		t.Fatalf("ListUnreadChanges default after partial ack: %v", err)
	}
	if len(defaultUnread) != 1 || defaultUnread[0].Seq != seq3 {
		t.Fatalf("expected only seq3 for default, got %+v", defaultUnread)
	}

	reviewerUnread, _, err := st.ListUnreadChanges(ctx, "reviewer", nil, "")
	if err != nil {
		t.Fatalf("ListUnreadChanges reviewer: %v", err)
	}
	if len(reviewerUnread) != 3 {
		t.Fatalf("expected 3 unread changes for reviewer, got %d", len(reviewerUnread))
	}

	// Acknowledge default with nil upToSeq advances to latestSeq.
	ackSeq, err = st.AcknowledgeChanges(ctx, "default", nil)
	if err != nil {
		t.Fatalf("AcknowledgeChanges default nil: %v", err)
	}
	if ackSeq != seq3 {
		t.Fatalf("ackSeq = %d, want %d", ackSeq, seq3)
	}
	defaultUnread, _, err = st.ListUnreadChanges(ctx, "default", nil, "")
	if err != nil {
		t.Fatalf("ListUnreadChanges default after full ack: %v", err)
	}
	if len(defaultUnread) != 0 {
		t.Fatalf("expected 0 unread changes for default, got %+v", defaultUnread)
	}

	// Explicit cursor rewind is allowed, while nil upToSeq never regresses.
	ackSeq, err = st.AcknowledgeChanges(ctx, "default", new(int64(100)))
	if err != nil {
		t.Fatalf("AcknowledgeChanges explicit high watermark: %v", err)
	}
	if ackSeq != 100 {
		t.Fatalf("ackSeq = %d, want 100", ackSeq)
	}
	ackSeq, err = st.AcknowledgeChanges(ctx, "default", nil)
	if err != nil {
		t.Fatalf("AcknowledgeChanges nil clamp: %v", err)
	}
	if ackSeq != 100 {
		t.Fatalf("expected nil ack to clamp to existing cursor 100, got %d", ackSeq)
	}
}

func TestChangeFeed_BoundedPruning500(t *testing.T) {
	ctx := t.Context()
	st, err := store.OpenMemory()
	if err != nil {
		t.Fatalf("OpenMemory: %v", err)
	}
	defer func() { _ = st.Close() }()

	const total = 525
	var lastSeq int64
	for i := range total {
		seq, err := st.RecordHumanChange(ctx, store.ChangeEntry{
			Source:     "ui",
			Event:      "task.updated",
			EntityType: "task",
			EntityID:   fmt.Sprintf("task-%03d", i+1),
		})
		if err != nil {
			t.Fatalf("RecordHumanChange %d: %v", i+1, err)
		}
		lastSeq = seq
	}

	entries, latest, err := st.ListUnreadChanges(ctx, "default", nil, "")
	if err != nil {
		t.Fatalf("ListUnreadChanges: %v", err)
	}
	if len(entries) != 500 {
		t.Fatalf("len(entries) = %d, want 500", len(entries))
	}
	if latest != lastSeq || latest != total {
		t.Fatalf("latest = %d (lastSeq=%d), want %d", latest, lastSeq, total)
	}
	if entries[0].Seq != 26 || entries[len(entries)-1].Seq != 525 {
		t.Fatalf("kept seq range = [%d..%d], want [26..525]", entries[0].Seq, entries[len(entries)-1].Seq)
	}
}

func TestChangeFeed_ConsumerValidation(t *testing.T) {
	ctx := t.Context()
	st, err := store.OpenMemory()
	if err != nil {
		t.Fatalf("OpenMemory: %v", err)
	}
	defer func() { _ = st.Close() }()

	invalid := []string{
		strings.Repeat("a", 129),
		"-leading-dash",
		".leading-dot",
		"has space",
		"path/traversal",
		"bad;sql",
		"bad\nline",
	}
	for _, consumer := range invalid {
		if _, _, err := st.ListUnreadChanges(ctx, consumer, nil, ""); !errors.Is(err, store.ErrInvalidConsumer) {
			t.Errorf("ListUnreadChanges(%q): got %v, want ErrInvalidConsumer", consumer, err)
		}
		if _, err := st.AcknowledgeChanges(ctx, consumer, nil); !errors.Is(err, store.ErrInvalidConsumer) {
			t.Errorf("AcknowledgeChanges(%q): got %v, want ErrInvalidConsumer", consumer, err)
		}
		if _, err := st.GetUnreadChangeSummary(ctx, consumer, 3); !errors.Is(err, store.ErrInvalidConsumer) {
			t.Errorf("GetUnreadChangeSummary(%q): got %v, want ErrInvalidConsumer", consumer, err)
		}
	}

	valid := []string{
		"",
		"   ",
		"default",
		"agent:coder-1.2_a",
		strings.Repeat("z", 128),
	}
	for _, consumer := range valid {
		if _, _, err := st.ListUnreadChanges(ctx, consumer, nil, ""); err != nil {
			t.Errorf("ListUnreadChanges(%q) unexpected error: %v", consumer, err)
		}
		if _, err := st.AcknowledgeChanges(ctx, consumer, nil); err != nil {
			t.Errorf("AcknowledgeChanges(%q) unexpected error: %v", consumer, err)
		}
		if _, err := st.GetUnreadChangeSummary(ctx, consumer, 3); err != nil {
			t.Errorf("GetUnreadChangeSummary(%q) unexpected error: %v", consumer, err)
		}
	}
}

func TestChangeFeed_BoundedCursors128(t *testing.T) {
	ctx := t.Context()
	st, err := store.OpenMemory()
	if err != nil {
		t.Fatalf("OpenMemory: %v", err)
	}
	defer func() { _ = st.Close() }()

	seq, err := st.RecordHumanChange(ctx, store.ChangeEntry{
		Source:     "ui",
		Event:      "task.updated",
		EntityType: "task",
		EntityID:   "261216-cursor-cap",
	})
	if err != nil {
		t.Fatal(err)
	}

	// Acknowledge "default" first so it is the oldest cursor by updated_seq.
	if _, err := st.AcknowledgeChanges(ctx, store.DefaultChangeConsumer, new(seq)); err != nil {
		t.Fatal(err)
	}

	// Acknowledge 150 distinct non-default consumers.
	for i := range 150 {
		name := fmt.Sprintf("consumer-%03d", i+1)
		if _, err := st.AcknowledgeChanges(ctx, name, new(seq)); err != nil {
			t.Fatalf("AcknowledgeChanges(%s): %v", name, err)
		}
	}

	var count int
	if err := st.DB().QueryRowContext(ctx, `SELECT COUNT(*) FROM change_cursors;`).Scan(&count); err != nil {
		t.Fatalf("count change_cursors: %v", err)
	}
	if count != 128 {
		t.Fatalf("change_cursors row count = %d, want 128", count)
	}

	// "default" MUST still be preserved (sees 0 unread).
	defUnread, _, err := st.ListUnreadChanges(ctx, store.DefaultChangeConsumer, nil, "")
	if err != nil {
		t.Fatal(err)
	}
	if len(defUnread) != 0 {
		t.Fatalf("expected default cursor to be preserved (0 unread), got %d unread", len(defUnread))
	}

	// Oldest non-default consumer ("consumer-001") was pruned (reverts to cursor 0 -> sees 1 unread).
	evictedUnread, _, err := st.ListUnreadChanges(ctx, "consumer-001", nil, "")
	if err != nil {
		t.Fatal(err)
	}
	if len(evictedUnread) != 1 {
		t.Fatalf("expected oldest consumer-001 to be pruned (1 unread), got %d", len(evictedUnread))
	}

	// Newest non-default consumer ("consumer-150") is retained (sees 0 unread).
	newestUnread, _, err := st.ListUnreadChanges(ctx, "consumer-150", nil, "")
	if err != nil {
		t.Fatal(err)
	}
	if len(newestUnread) != 0 {
		t.Fatalf("expected newest consumer-150 to be retained (0 unread), got %d", len(newestUnread))
	}
}
