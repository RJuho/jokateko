// Package exporter provides functionality to serialize in-memory project data
// into self-contained, offline-first HTML snapshots.
package exporter

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/RJuho/jokateko/internal/config"
	"github.com/RJuho/jokateko/internal/model"
	"github.com/RJuho/jokateko/internal/store"
	"github.com/RJuho/jokateko/internal/version"
)

// BuildSnapshot extracts all entities from the store and configuration to form an offline snapshot.
func BuildSnapshot(ctx context.Context, cfg *config.Config, st *store.Store) (*model.Snapshot, error) {
	if cfg == nil {
		cfg = config.Default("")
	}

	cols := cfg.Columns()

	tasks, err := st.ListTasks(ctx, model.FilterCriteria{})
	if err != nil {
		return nil, fmt.Errorf("failed to list tasks for snapshot: %w", err)
	}
	if tasks == nil {
		tasks = []model.Task{}
	}

	milestones, err := st.ListMilestones(ctx)
	if err != nil {
		return nil, fmt.Errorf("failed to list milestones for snapshot: %w", err)
	}
	if milestones == nil {
		milestones = []model.Milestone{}
	}

	strategies, err := st.ListStrategies(ctx)
	if err != nil {
		return nil, fmt.Errorf("failed to list strategies for snapshot: %w", err)
	}
	if strategies == nil {
		strategies = []model.Strategy{}
	}

	glossary, err := st.ListGlossaryTerms(ctx)
	if err != nil {
		return nil, fmt.Errorf("failed to list glossary terms for snapshot: %w", err)
	}
	if glossary == nil {
		glossary = []model.GlossaryTerm{}
	}

	decisions, err := st.ListDecisions(ctx, model.DecisionFilter{})
	if err != nil {
		return nil, fmt.Errorf("failed to list decisions for snapshot: %w", err)
	}
	if decisions == nil {
		decisions = []model.Decision{}
	}
	// Static exports do not embed binary media or serve media routes.
	// Clear Available on each media descriptor so the UI shows offline fallback cards.
	for i := range decisions {
		for j := range decisions[i].QuestionMedia {
			decisions[i].QuestionMedia[j].Available = false
		}
		for j := range decisions[i].Options {
			for k := range decisions[i].Options[j].Media {
				decisions[i].Options[j].Media[k].Available = false
			}
		}
	}

	vInfo := version.Get()
	branch, commit := resolveGitInfo(".")
	if commit == "" && vInfo.Commit != "none" {
		commit = vInfo.Commit
	}

	snap := &model.Snapshot{
		Config: model.SnapshotConfig{
			Project: model.ProjectConfig{
				Name:        cfg.Project.Name,
				Description: cfg.Project.Description,
				Locale:      cfg.Project.Locale,
			},
			Board: model.BoardConfig{
				Columns:            cols,
				EditableStates:     cfg.Board.EditableStates,
				CreatableStates:    cfg.Board.CreatableStates,
				DefaultCreateState: cfg.Board.DefaultCreateState,
			},
			Priorities: cfg.Priorities,
			Tiers:      cfg.Strategies.Tiers,
			Tags: model.TagsConfig{
				Allowed:        cfg.Tags.Allowed,
				EnforceAllowed: cfg.Tags.EnforceAllowed,
			},
			Build: model.BuildConfig{
				Time:      time.Now().UTC().Format(time.RFC3339),
				Branch:    branch,
				Commit:    commit,
				Version:   vInfo.Version,
				GoVersion: vInfo.GoVersion,
				Platform:  vInfo.Platform,
			},
			Translations: cfg.Translations,
			MCP: model.MCPConfig{
				Instructions: cfg.MCP.Instructions,
			},
		},
		Tasks:      tasks,
		Milestones: milestones,
		Strategies: strategies,
		Glossary:   glossary,
		Decisions:  decisions,
	}

	return snap, nil
}

func resolveGitInfo(dir string) (branch, commit string) {
	headPath := filepath.Join(dir, ".git", "HEAD")
	data, err := os.ReadFile(headPath)
	if err != nil {
		return "", ""
	}
	s := strings.TrimSpace(string(data))
	if ref, ok := strings.CutPrefix(s, "ref: refs/heads/"); ok {
		branch = ref
		refPath := filepath.Join(dir, ".git", "refs", "heads", branch)
		if refData, err := os.ReadFile(refPath); err == nil {
			commit = strings.TrimSpace(string(refData))
		}
	} else if len(s) == 40 {
		commit = s
	}
	return branch, commit
}

// SerializeSnapshot serializes a Snapshot into minified, HTML-safe JSON bytes.
// Go's standard json.Marshal automatically escapes '<', '>', and '&' to prevent
// script breakout vulnerabilities when embedded inside HTML <script> tags.
func SerializeSnapshot(snap *model.Snapshot) ([]byte, error) {
	if snap == nil {
		return nil, fmt.Errorf("snapshot cannot be nil")
	}

	data, err := json.Marshal(snap)
	if err != nil {
		return nil, fmt.Errorf("failed to serialize snapshot to JSON: %w", err)
	}

	return data, nil
}
