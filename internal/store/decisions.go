package store

import (
	"cmp"
	"context"
	"database/sql"
	"encoding/json/v2"
	"errors"
	"fmt"
	"slices"
	"strings"
	"time"

	"github.com/RJuho/jokateko/internal/model"
	"github.com/RJuho/jokateko/internal/parser"
)

// UpsertDecision inserts or updates a Decision along with its entity links,
// tags, and full-text search index inside a single transaction.
func (s *Store) UpsertDecision(ctx context.Context, d model.Decision) error {
	status := cmp.Or(d.Status, model.DecisionStatusPending)
	priority := cmp.Or(d.Priority, model.PriorityMedium)
	mode := d.SelectionMode
	if mode == "" {
		if len(d.Options) > 0 {
			mode = model.SelectionModeSingle
		} else {
			mode = model.SelectionModeNone
		}
	}

	var mtime int64
	if !d.ModTime.IsZero() {
		mtime = d.ModTime.Unix()
	} else {
		mtime = time.Now().Unix()
	}

	selectedJSON, err := json.Marshal(d.SelectedOptions)
	if err != nil {
		return fmt.Errorf("failed to marshal selected options for decision %q: %w", d.ID, err)
	}
	optionsJSON, err := json.Marshal(stripDecisionOptionHTML(d.Options))
	if err != nil {
		return fmt.Errorf("failed to marshal options for decision %q: %w", d.ID, err)
	}
	mediaJSON, err := json.Marshal(stripMediaAvailability(d.QuestionMedia))
	if err != nil {
		return fmt.Errorf("failed to marshal question media for decision %q: %w", d.ID, err)
	}

	ftsBody := buildDecisionFTSBody(d)

	return s.WithTx(ctx, func(q *Queries) error {
		if err := q.UpsertDecision(ctx, UpsertDecisionParams{
			ID:                  d.ID,
			Title:               d.Title,
			Status:              string(status),
			Priority:            string(priority),
			Summary:             d.Summary,
			SelectionMode:       string(mode),
			AskedBy:             d.AskedBy,
			AnsweredBy:          d.AnsweredBy,
			SelectedOptionsJson: string(selectedJSON),
			OptionsJson:         string(optionsJSON),
			QuestionMediaJson:   string(mediaJSON),
			Question:            d.Question,
			Answer:              d.Answer,
			Filepath:            d.FilePath,
			Mtime:               mtime,
			CreatedAt:           d.CreatedAt,
			ChangedAt:           d.ChangedAt,
			AnsweredAt:          d.AnsweredAt,
			ResolvedAt:          d.ResolvedAt,
		}); err != nil {
			return fmt.Errorf("failed to upsert decision %q: %w", d.ID, err)
		}

		// Sync entity links across all 5 target types.
		if err := q.ClearDecisionLinks(ctx, d.ID); err != nil {
			return fmt.Errorf("failed to clear links for decision %q: %w", d.ID, err)
		}
		linkGroups := []struct {
			targetType string
			ids        []string
		}{
			{"task", d.Tasks},
			{"milestone", d.Milestones},
			{"strategy", d.Strategies},
			{"glossary", d.Glossary},
			{"decision", d.Decisions},
		}
		for _, g := range linkGroups {
			for _, targetID := range g.ids {
				targetID = strings.TrimSpace(targetID)
				if targetID == "" {
					continue
				}
				if err := q.AddDecisionLink(ctx, AddDecisionLinkParams{
					DecisionID: d.ID,
					TargetType: g.targetType,
					TargetID:   targetID,
				}); err != nil {
					return fmt.Errorf("failed to add %s link %q for decision %q: %w", g.targetType, targetID, d.ID, err)
				}
			}
		}

		// Sync tags.
		if err := q.ClearEntityTags(ctx, ClearEntityTagsParams{
			EntityType: "decision",
			EntityID:   d.ID,
		}); err != nil {
			return fmt.Errorf("failed to clear tags for decision %q: %w", d.ID, err)
		}
		for _, tag := range d.Tags {
			if tag == "" {
				continue
			}
			if err := q.AddEntityTag(ctx, AddEntityTagParams{
				EntityType: "decision",
				EntityID:   d.ID,
				Tag:        tag,
			}); err != nil {
				return fmt.Errorf("failed to add tag %q to decision %q: %w", tag, d.ID, err)
			}
		}

		// Sync FTS5 index.
		if err := q.DeleteFTSEntity(ctx, DeleteFTSEntityParams{
			EntityType: "decision",
			EntityID:   d.ID,
		}); err != nil {
			return fmt.Errorf("failed to delete FTS entry for decision %q: %w", d.ID, err)
		}
		if err := q.InsertFTSEntity(ctx, InsertFTSEntityParams{
			EntityType: "decision",
			EntityID:   d.ID,
			Title:      d.Title,
			Summary:    d.Summary,
			Body:       ftsBody,
		}); err != nil {
			return fmt.Errorf("failed to insert FTS entry for decision %q: %w", d.ID, err)
		}

		return nil
	})
}

// GetDecision retrieves a Decision by ID, hydrating tags, all 5 link slices,
// reverse LinkedByDecisions, and rendered HTML.
func (s *Store) GetDecision(ctx context.Context, id string) (model.Decision, error) {
	s.RLock()
	defer s.RUnlock()

	row, err := s.queries.GetDecision(ctx, id)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return model.Decision{}, fmt.Errorf("%w: decision %q", ErrNotFound, id)
		}
		return model.Decision{}, fmt.Errorf("failed to get decision %q: %w", id, err)
	}

	return s.hydrateDecision(ctx, row)
}

// ListDecisions returns all Decisions matching the optional filter, sorted
// deterministically (pending first, then priority, then changed_at desc, then ID asc).
func (s *Store) ListDecisions(ctx context.Context, filter ...model.DecisionFilter) ([]model.Decision, error) {
	s.RLock()
	defer s.RUnlock()

	rows, err := s.queries.ListDecisions(ctx)
	if err != nil {
		return nil, fmt.Errorf("failed to list decisions: %w", err)
	}

	hasFilter := len(filter) > 0
	decisions := make([]model.Decision, 0, len(rows))
	for _, row := range rows {
		d, err := s.hydrateDecision(ctx, row)
		if err != nil {
			return nil, err
		}
		if hasFilter && !filter[0].Matches(d) {
			continue
		}
		decisions = append(decisions, d)
	}

	slices.SortFunc(decisions, model.CompareDecisions)
	return decisions, nil
}

// DeleteDecision removes a Decision along with its outgoing links, tags, and FTS entry.
func (s *Store) DeleteDecision(ctx context.Context, id string) error {
	return s.WithTx(ctx, func(q *Queries) error {
		if err := q.DeleteDecision(ctx, id); err != nil {
			return fmt.Errorf("failed to delete decision %q: %w", id, err)
		}
		if err := q.ClearDecisionLinks(ctx, id); err != nil {
			return fmt.Errorf("failed to clear links for decision %q: %w", id, err)
		}
		if err := q.ClearEntityTags(ctx, ClearEntityTagsParams{
			EntityType: "decision",
			EntityID:   id,
		}); err != nil {
			return fmt.Errorf("failed to clear tags for decision %q: %w", id, err)
		}
		if err := q.DeleteFTSEntity(ctx, DeleteFTSEntityParams{
			EntityType: "decision",
			EntityID:   id,
		}); err != nil {
			return fmt.Errorf("failed to delete FTS entry for decision %q: %w", id, err)
		}
		return nil
	})
}

// ListDecisionsLinkingTo returns the sorted IDs of all Decisions linking to (targetType, targetID).
func (s *Store) ListDecisionsLinkingTo(ctx context.Context, targetType, targetID string) ([]string, error) {
	s.RLock()
	defer s.RUnlock()

	ids, err := s.queries.ListDecisionsLinkingTo(ctx, ListDecisionsLinkingToParams{
		TargetType: targetType,
		TargetID:   targetID,
	})
	if err != nil {
		return nil, fmt.Errorf("failed to list decisions linking to %s %q: %w", targetType, targetID, err)
	}
	return ids, nil
}

// FindDecisionMedia searches question_media and options[*].media across all indexed
// Decisions for a descriptor matching mediaID.
func (s *Store) FindDecisionMedia(ctx context.Context, mediaID string) (model.MediaDescriptor, bool) {
	s.RLock()
	defer s.RUnlock()

	rows, err := s.queries.ListDecisionMediaJSON(ctx)
	if err != nil {
		return model.MediaDescriptor{}, false
	}

	for _, row := range rows {
		if row.QuestionMediaJson != "" && row.QuestionMediaJson != "[]" && row.QuestionMediaJson != "null" {
			var qMedia []model.MediaDescriptor
			if err := json.Unmarshal([]byte(row.QuestionMediaJson), &qMedia); err == nil {
				for _, m := range qMedia {
					if m.ID == mediaID {
						return m, true
					}
				}
			}
		}
		if row.OptionsJson != "" && row.OptionsJson != "[]" && row.OptionsJson != "null" {
			var opts []model.DecisionOption
			if err := json.Unmarshal([]byte(row.OptionsJson), &opts); err == nil {
				for _, opt := range opts {
					for _, m := range opt.Media {
						if m.ID == mediaID {
							return m, true
						}
					}
				}
			}
		}
	}

	return model.MediaDescriptor{}, false
}

// CountDecisionsByStatus returns the count of indexed Decisions grouped by status.
func (s *Store) CountDecisionsByStatus(ctx context.Context) (map[model.DecisionStatus]int, error) {
	s.RLock()
	defer s.RUnlock()

	rows, err := s.queries.CountDecisionsByStatus(ctx)
	if err != nil {
		return nil, fmt.Errorf("failed to count decisions by status: %w", err)
	}
	counts := make(map[model.DecisionStatus]int, len(rows))
	for _, row := range rows {
		counts[model.DecisionStatus(row.Status)] = int(row.Count)
	}
	return counts, nil
}

func (s *Store) hydrateDecision(ctx context.Context, row Decision) (model.Decision, error) {
	tags, err := s.queries.GetEntityTags(ctx, GetEntityTagsParams{
		EntityType: "decision",
		EntityID:   row.ID,
	})
	if err != nil {
		return model.Decision{}, fmt.Errorf("failed to get tags for decision %q: %w", row.ID, err)
	}
	if tags == nil {
		tags = []string{}
	}

	links, err := s.queries.GetDecisionLinks(ctx, row.ID)
	if err != nil {
		return model.Decision{}, fmt.Errorf("failed to get links for decision %q: %w", row.ID, err)
	}

	var tasks, milestones, strategies, glossary, decisions []string
	for _, link := range links {
		switch link.TargetType {
		case "task":
			tasks = append(tasks, link.TargetID)
		case "milestone":
			milestones = append(milestones, link.TargetID)
		case "strategy":
			strategies = append(strategies, link.TargetID)
		case "glossary":
			glossary = append(glossary, link.TargetID)
		case "decision":
			decisions = append(decisions, link.TargetID)
		}
	}

	linkedBy, err := s.queries.ListDecisionsLinkingTo(ctx, ListDecisionsLinkingToParams{
		TargetType: "decision",
		TargetID:   row.ID,
	})
	if err != nil {
		return model.Decision{}, fmt.Errorf("failed to get reverse links for decision %q: %w", row.ID, err)
	}
	if len(linkedBy) == 0 {
		linkedBy = nil
	}

	var selectedOptions []string
	if row.SelectedOptionsJson != "" && row.SelectedOptionsJson != "[]" && row.SelectedOptionsJson != "null" {
		if err := json.Unmarshal([]byte(row.SelectedOptionsJson), &selectedOptions); err != nil {
			return model.Decision{}, fmt.Errorf("failed to decode selected options for decision %q: %w", row.ID, err)
		}
	}

	var options []model.DecisionOption
	if row.OptionsJson != "" && row.OptionsJson != "[]" && row.OptionsJson != "null" {
		if err := json.Unmarshal([]byte(row.OptionsJson), &options); err != nil {
			return model.Decision{}, fmt.Errorf("failed to decode options for decision %q: %w", row.ID, err)
		}
	}
	for i := range options {
		if options[i].Description != "" {
			options[i].DescriptionHTML, _ = parser.RenderHTML([]byte(options[i].Description))
		}
	}

	var questionMedia []model.MediaDescriptor
	if row.QuestionMediaJson != "" && row.QuestionMediaJson != "[]" && row.QuestionMediaJson != "null" {
		if err := json.Unmarshal([]byte(row.QuestionMediaJson), &questionMedia); err != nil {
			return model.Decision{}, fmt.Errorf("failed to decode question media for decision %q: %w", row.ID, err)
		}
	}

	var modTime time.Time
	if row.Mtime > 0 {
		modTime = time.Unix(row.Mtime, 0)
	}

	var questionHTML, answerHTML string
	if row.Question != "" {
		questionHTML, _ = parser.RenderHTML([]byte(row.Question))
	}
	if row.Answer != "" {
		answerHTML, _ = parser.RenderHTML([]byte(row.Answer))
	}

	return model.Decision{
		ID:                row.ID,
		Title:             row.Title,
		Status:            model.DecisionStatus(row.Status),
		Priority:          model.Priority(row.Priority),
		Summary:           row.Summary,
		SelectionMode:     model.SelectionMode(row.SelectionMode),
		AskedBy:           row.AskedBy,
		AnsweredBy:        row.AnsweredBy,
		SelectedOptions:   selectedOptions,
		Options:           options,
		Tasks:             tasks,
		Milestones:        milestones,
		Strategies:        strategies,
		Glossary:          glossary,
		Decisions:         decisions,
		LinkedByDecisions: linkedBy,
		Tags:              tags,
		QuestionMedia:     questionMedia,
		Question:          row.Question,
		QuestionHTML:      questionHTML,
		Answer:            row.Answer,
		AnswerHTML:        answerHTML,
		FilePath:          row.Filepath,
		ModTime:           modTime,
		CreatedAt:         row.CreatedAt,
		ChangedAt:         row.ChangedAt,
		AnsweredAt:        row.AnsweredAt,
		ResolvedAt:        row.ResolvedAt,
	}, nil
}

func buildDecisionFTSBody(d model.Decision) string {
	var parts []string
	if q := strings.TrimSpace(d.Question); q != "" {
		parts = append(parts, q)
	}
	if a := strings.TrimSpace(d.Answer); a != "" {
		parts = append(parts, a)
	}
	for _, opt := range d.Options {
		if l := strings.TrimSpace(opt.Label); l != "" {
			parts = append(parts, l)
		}
		if desc := strings.TrimSpace(opt.Description); desc != "" {
			parts = append(parts, desc)
		}
	}
	return strings.Join(parts, "\n")
}

func stripDecisionOptionHTML(in []model.DecisionOption) []model.DecisionOption {
	if len(in) == 0 {
		return nil
	}
	out := make([]model.DecisionOption, len(in))
	for i, opt := range in {
		opt.DescriptionHTML = ""
		opt.Media = stripMediaAvailability(opt.Media)
		out[i] = opt
	}
	return out
}

func stripMediaAvailability(in []model.MediaDescriptor) []model.MediaDescriptor {
	if len(in) == 0 {
		return nil
	}
	out := make([]model.MediaDescriptor, len(in))
	for i, m := range in {
		m.Available = false
		out[i] = m
	}
	return out
}
