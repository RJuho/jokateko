package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestGentypes(t *testing.T) {
	tempDir := t.TempDir()
	outFile := filepath.Join(tempDir, "types.ts")

	runMain(t, "-models", "../../internal/model", "-out", outFile)

	data, err := os.ReadFile(outFile)
	if err != nil {
		t.Fatalf("failed to read generated output: %v", err)
	}

	content := string(data)
	expectedLines := []string{
		`export type DecisionStatus = "pending" | "answered" | "resolved" | "dismissed";`,
		`export type MediaKind = "image" | "video";`,
		`export type MilestoneStatus = "open" | "closed";`,
		`export type Priority = string;`,
		`export type SelectionMode = "none" | "single" | "multi";`,
		`export type Tier = 1 | 2 | 3;`,
		`export type VideoPlayType = "normal" | "autoplay-loop";`,
		"BoardState",
		"Task",
		"Milestone",
		"Strategy",
		"GlossaryTerm",
		"SSEEvent",
	}
	for _, expected := range expectedLines {
		if !strings.Contains(content, expected) {
			t.Errorf("expected generated output to contain %q", expected)
		}
	}
}
