package service

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"strings"

	"github.com/RJuho/jokateko/internal/config"
	"github.com/RJuho/jokateko/internal/media"
	"github.com/RJuho/jokateko/internal/model"
	"github.com/RJuho/jokateko/internal/parser"
	"github.com/RJuho/jokateko/internal/store"
)

// GetDecision returns the Decision with the given ID and populated runtime media availability.
func (s *Service) GetDecision(ctx context.Context, id string) (model.Decision, error) {
	d, err := s.store.GetDecision(ctx, id)
	if err != nil {
		return wrapGet(d, err, "decision", id)
	}
	s.PopulateDecisionMediaAvailability(&d)
	return d, nil
}

// ListDecisions returns Decisions matching filter with populated runtime media availability.
func (s *Service) ListDecisions(ctx context.Context, filter model.DecisionFilter) ([]model.Decision, error) {
	decisions, err := s.store.ListDecisions(ctx, filter)
	if err != nil {
		return nil, fmt.Errorf("failed to list decisions: %w", err)
	}
	s.PopulateDecisionsMediaAvailability(decisions)
	return decisions, nil
}

// NewDecision holds the fields for creating a Decision.
type NewDecision struct {
	// ID is optional; when empty a "YYMMDD-title-slug" ID is generated.
	ID              string
	Title           string
	Status          model.DecisionStatus
	Priority        model.Priority
	Summary         string
	SelectionMode   model.SelectionMode
	AskedBy         string
	AnsweredBy      string
	SelectedOptions []string
	Options         []model.DecisionOption
	Tasks           []string
	Milestones      []string
	Strategies      []string
	Glossary        []string
	Decisions       []string
	Tags            []string
	QuestionMedia   []model.MediaDescriptor
	Question        string
	Answer          string
}

// DecisionPatch is a partial Decision update; nil fields are left unchanged.
type DecisionPatch struct {
	Title           *string
	Status          *model.DecisionStatus
	Priority        *model.Priority
	Summary         *string
	SelectionMode   *model.SelectionMode
	AskedBy         *string
	AnsweredBy      *string
	SelectedOptions *[]string
	Options         *[]model.DecisionOption
	Tasks           *[]string
	Milestones      *[]string
	Strategies      *[]string
	Glossary        *[]string
	Decisions       *[]string
	Tags            *[]string
	QuestionMedia   *[]model.MediaDescriptor
	Question        *string
	Answer          *string
}

// AnswerDecisionInput holds the fields for answering a Decision.
type AnswerDecisionInput struct {
	SelectedOptions []string
	Answer          string
	AnsweredBy      string
}

func (s *Service) saveDecisionLocked(ctx context.Context, d *model.Decision, event, changeEvent, changeSummary string) error {
	d.FilePath = entityPath(s.dirs.Decisions, d.FilePath, d.ID)
	if d.CreatedAt == "" {
		d.CreatedAt = parser.DeriveFallbackCreatedAt(d.ID, d.ModTime)
	}
	d.ChangedAt = s.timestamp()
	d.Tags = nonNil(d.Tags)

	data, err := parser.FormatDecision(*d)
	if err != nil {
		return fmt.Errorf("failed to format decision markdown: %w", err)
	}
	if err := s.writer.WriteFile(d.FilePath, data, 0o644); err != nil {
		return fmt.Errorf("failed to save decision file: %w", err)
	}

	d.ModTime = s.now()
	d.QuestionHTML, _ = parser.RenderHTML([]byte(d.Question))
	d.AnswerHTML, _ = parser.RenderHTML([]byte(d.Answer))
	for i := range d.Options {
		d.Options[i].DescriptionHTML, _ = parser.RenderHTML([]byte(d.Options[i].Description))
	}

	if err := s.store.UpsertDecision(ctx, *d); err != nil {
		return fmt.Errorf("failed to index decision %q: %w", d.ID, err)
	}

	if linkedBy, err := s.store.ListDecisionsLinkingTo(ctx, "decision", d.ID); err == nil && len(linkedBy) > 0 {
		d.LinkedByDecisions = linkedBy
	} else {
		d.LinkedByDecisions = nil
	}
	s.PopulateDecisionMediaAvailability(d)
	s.notify(event, *d)
	if changeEvent != "" {
		if changeSummary == "" {
			changeSummary = d.Summary
		}
		s.recordHumanChange(ctx, changeEvent, "decision", d.ID, d.Title, changeSummary)
	}
	return nil
}

func formatDecisionAnswerSummary(d model.Decision) string {
	var parts []string
	if len(d.SelectedOptions) > 0 {
		parts = append(parts, "Selected: "+strings.Join(d.SelectedOptions, ", "))
	}
	if ans := strings.TrimSpace(d.Answer); ans != "" {
		parts = append(parts, ans)
	}
	if len(parts) == 0 {
		return d.Summary
	}
	return strings.Join(parts, " — ")
}

// ValidateNewDecision checks all fields and entity references of in without
// writing files or mutating the store. Callers that attach media before
// CreateDecision can invoke this first to avoid unnecessary media work.
func (s *Service) ValidateNewDecision(ctx context.Context, in NewDecision) error {
	d, err := s.prepareNewDecision(in)
	if err != nil {
		return err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if explicit := strings.TrimSpace(in.ID); explicit != "" {
		if err := ValidateID(explicit); err != nil {
			return err
		}
		d.ID = explicit
	}
	return s.checkDecisionLocked(ctx, model.Decision{}, &d)
}

func (s *Service) prepareNewDecision(in NewDecision) (model.Decision, error) {
	title := strings.TrimSpace(in.Title)
	if title == "" {
		return model.Decision{}, invalidf("title is required")
	}
	summary := strings.TrimSpace(in.Summary)
	if summary == "" {
		return model.Decision{}, invalidf("summary is required")
	}

	status := model.DecisionStatus(strings.TrimSpace(string(in.Status)))
	if status == "" {
		status = model.DecisionStatusPending
	}
	if !status.IsValid() {
		return model.Decision{}, invalidf("invalid decision status %q; expected pending, answered, resolved, or dismissed", status)
	}

	priority := model.Priority(strings.TrimSpace(string(in.Priority)))
	if priority == "" {
		priority = s.defaultPriority()
	}

	options, err := normalizeDecisionOptions(in.Options)
	if err != nil {
		return model.Decision{}, err
	}

	mode := model.SelectionMode(strings.TrimSpace(string(in.SelectionMode)))
	if mode == "" {
		if len(options) > 0 {
			mode = model.SelectionModeSingle
		} else {
			mode = model.SelectionModeNone
		}
	}

	selected, err := normalizeSelectedOptions(in.SelectedOptions)
	if err != nil {
		return model.Decision{}, err
	}

	return model.Decision{
		Title:           title,
		Status:          status,
		Priority:        priority,
		Summary:         summary,
		SelectionMode:   mode,
		AskedBy:         strings.TrimSpace(in.AskedBy),
		AnsweredBy:      strings.TrimSpace(in.AnsweredBy),
		SelectedOptions: selected,
		Options:         options,
		Tasks:           dedupTrimIDs(in.Tasks),
		Milestones:      dedupTrimIDs(in.Milestones),
		Strategies:      dedupTrimIDs(in.Strategies),
		Glossary:        dedupTrimIDs(in.Glossary),
		Decisions:       dedupTrimIDs(in.Decisions),
		Tags:            in.Tags,
		QuestionMedia:   trimMediaDescriptors(in.QuestionMedia),
		Question:        strings.TrimSpace(in.Question),
		Answer:          strings.TrimSpace(in.Answer),
	}, nil
}

// CreateDecision validates in, allocates a unique ID, and writes the new Decision.
func (s *Service) CreateDecision(ctx context.Context, in NewDecision) (model.Decision, error) {
	d, err := s.prepareNewDecision(in)
	if err != nil {
		return model.Decision{}, err
	}

	s.mu.Lock()
	defer s.mu.Unlock()

	id, err := allocateID(s.dirs.Decisions, strings.TrimSpace(in.ID), s.datedSlug(d.Title, "decision"), func(id string) bool {
		_, err := s.store.GetDecision(ctx, id)
		return err == nil
	})
	if err != nil {
		return model.Decision{}, err
	}

	now := s.timestamp()
	d.ID = id
	d.CreatedAt = now
	if d.Status == model.DecisionStatusAnswered {
		d.AnsweredAt = now
	}
	if d.Status == model.DecisionStatusResolved {
		d.ResolvedAt = now
	}

	if err := s.checkDecisionLocked(ctx, model.Decision{}, &d); err != nil {
		return model.Decision{}, err
	}
	if err := s.saveDecisionLocked(ctx, &d, "decision.created", "decision.created", d.Summary); err != nil {
		return model.Decision{}, err
	}
	return d, nil
}

// UpdateDecision applies a partial patch to an existing Decision.
func (s *Service) UpdateDecision(ctx context.Context, id string, p DecisionPatch) (model.Decision, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	d, err := s.GetDecision(ctx, id)
	if err != nil {
		return model.Decision{}, err
	}
	prev := cloneDecisionForCheck(d)

	if p.Title != nil {
		v := strings.TrimSpace(*p.Title)
		if v == "" {
			return model.Decision{}, invalidf("title must not be empty")
		}
		d.Title = v
	}
	if p.Summary != nil {
		v := strings.TrimSpace(*p.Summary)
		if v == "" {
			return model.Decision{}, invalidf("summary must not be empty")
		}
		d.Summary = v
	}
	if p.Status != nil {
		st := model.DecisionStatus(strings.TrimSpace(string(*p.Status)))
		if !st.IsValid() {
			return model.Decision{}, invalidf("invalid decision status %q; expected pending, answered, resolved, or dismissed", st)
		}
		d.Status = st
		if st == model.DecisionStatusAnswered && d.AnsweredAt == "" {
			d.AnsweredAt = s.timestamp()
		}
		if st == model.DecisionStatusResolved && d.ResolvedAt == "" {
			d.ResolvedAt = s.timestamp()
		}
	}
	if p.Priority != nil {
		d.Priority = model.Priority(strings.TrimSpace(string(*p.Priority)))
	}
	if p.SelectionMode != nil {
		d.SelectionMode = model.SelectionMode(strings.TrimSpace(string(*p.SelectionMode)))
	}
	if p.AskedBy != nil {
		d.AskedBy = strings.TrimSpace(*p.AskedBy)
	}
	if p.AnsweredBy != nil {
		d.AnsweredBy = strings.TrimSpace(*p.AnsweredBy)
	}
	if p.Options != nil {
		opts, err := normalizeDecisionOptions(*p.Options)
		if err != nil {
			return model.Decision{}, err
		}
		d.Options = opts
	}
	if p.SelectedOptions != nil {
		sel, err := normalizeSelectedOptions(*p.SelectedOptions)
		if err != nil {
			return model.Decision{}, err
		}
		d.SelectedOptions = sel
	}
	if p.Tasks != nil {
		d.Tasks = dedupTrimIDs(*p.Tasks)
	}
	if p.Milestones != nil {
		d.Milestones = dedupTrimIDs(*p.Milestones)
	}
	if p.Strategies != nil {
		d.Strategies = dedupTrimIDs(*p.Strategies)
	}
	if p.Glossary != nil {
		d.Glossary = dedupTrimIDs(*p.Glossary)
	}
	if p.Decisions != nil {
		d.Decisions = dedupTrimIDs(*p.Decisions)
	}
	if p.Tags != nil {
		d.Tags = *p.Tags
	}
	if p.QuestionMedia != nil {
		d.QuestionMedia = trimMediaDescriptors(*p.QuestionMedia)
	}
	if p.Question != nil {
		d.Question = strings.TrimSpace(*p.Question)
	}
	if p.Answer != nil {
		d.Answer = strings.TrimSpace(*p.Answer)
	}

	if err := s.checkDecisionLocked(ctx, prev, &d); err != nil {
		return model.Decision{}, err
	}
	if err := s.saveDecisionLocked(ctx, &d, "decision.updated", "decision.updated", d.Summary); err != nil {
		return model.Decision{}, err
	}
	return d, nil
}

// AnswerDecision records a human answer (selected options and/or comment) on a Decision,
// transitions its status to answered, stamps answered_at, and broadcasts decision.updated.
func (s *Service) AnswerDecision(ctx context.Context, id string, in AnswerDecisionInput) (model.Decision, error) {
	selected, err := normalizeSelectedOptions(in.SelectedOptions)
	if err != nil {
		return model.Decision{}, err
	}
	answer := strings.TrimSpace(in.Answer)
	if len(selected) == 0 && answer == "" {
		return model.Decision{}, invalidf("at least one selected option or a non-empty answer comment is required")
	}
	if err := validateDecisionSectionText("answer", answer); err != nil {
		return model.Decision{}, err
	}

	s.mu.Lock()
	defer s.mu.Unlock()

	d, err := s.GetDecision(ctx, id)
	if err != nil {
		return model.Decision{}, err
	}

	if err := validateSelection(d.SelectionMode, d.Options, selected); err != nil {
		return model.Decision{}, err
	}

	d.SelectedOptions = selected
	d.Answer = answer
	if answeredBy := strings.TrimSpace(in.AnsweredBy); answeredBy != "" {
		d.AnsweredBy = answeredBy
	}
	d.Status = model.DecisionStatusAnswered
	d.AnsweredAt = s.timestamp()

	if err := s.saveDecisionLocked(ctx, &d, "decision.updated", "decision.answered", formatDecisionAnswerSummary(d)); err != nil {
		return model.Decision{}, err
	}
	return d, nil
}

// UpdateDecisionStatus updates the lifecycle status of a Decision and optionally
// appends a note to its Answer section. Setting status to answered requires allowAnswered.
func (s *Service) UpdateDecisionStatus(ctx context.Context, id string, status model.DecisionStatus, note string, allowAnswered bool) (model.Decision, error) {
	status = model.DecisionStatus(strings.TrimSpace(string(status)))
	if !status.IsValid() {
		return model.Decision{}, invalidf("invalid decision status %q; expected pending, answered, resolved, or dismissed", status)
	}
	if status == model.DecisionStatusAnswered && !allowAnswered {
		return model.Decision{}, invalidf("status %q cannot be set through this operation; submit an answer instead", status)
	}
	trimmedNote := strings.TrimSpace(note)
	if err := validateDecisionSectionText("note", trimmedNote); err != nil {
		return model.Decision{}, err
	}

	s.mu.Lock()
	defer s.mu.Unlock()

	d, err := s.GetDecision(ctx, id)
	if err != nil {
		return model.Decision{}, err
	}

	d.Status = status
	if status == model.DecisionStatusResolved {
		d.ResolvedAt = s.timestamp()
	}
	if status == model.DecisionStatusAnswered && d.AnsweredAt == "" {
		d.AnsweredAt = s.timestamp()
	}
	if trimmedNote != "" {
		if strings.TrimSpace(d.Answer) == "" {
			d.Answer = trimmedNote
		} else {
			d.Answer = strings.TrimSpace(d.Answer) + "\n\n" + trimmedNote
		}
	}

	if err := s.saveDecisionLocked(ctx, &d, "decision.updated", "decision.status_changed", fmt.Sprintf("Status changed to %s", d.Status)); err != nil {
		return model.Decision{}, err
	}
	return d, nil
}

// DeleteDecision removes a Decision file and its index entry. Unless force is set,
// it refuses to delete a Decision that other Decisions link to; with force, the link
// is removed from those Decisions atomically before deletion.
func (s *Service) DeleteDecision(ctx context.Context, id string, force bool) error {
	s.mu.Lock()
	defer s.mu.Unlock()

	d, err := s.GetDecision(ctx, id)
	if err != nil {
		return err
	}
	if err := s.checkAndDetachDecisionLinksLocked(ctx, "decision", id, force); err != nil {
		return err
	}
	if err := s.removeEntityFile("decision", d.FilePath); err != nil {
		return err
	}
	if err := s.store.DeleteDecision(ctx, id); err != nil {
		return fmt.Errorf("failed to delete decision from store: %w", err)
	}
	if s.media != nil {
		for _, mediaID := range collectDecisionMediaIDs(d) {
			if _, referenced := s.store.FindDecisionMedia(ctx, mediaID); !referenced {
				s.media.ForgetExternal(mediaID)
			}
		}
	}
	s.notify("decision.deleted", map[string]string{"id": id})
	s.recordHumanChange(ctx, "decision.deleted", "decision", d.ID, d.Title, d.Summary)
	return nil
}

func collectDecisionMediaIDs(d model.Decision) []string {
	var ids []string
	seen := make(map[string]bool)
	add := func(m model.MediaDescriptor) {
		if m.ID != "" && !seen[m.ID] {
			seen[m.ID] = true
			ids = append(ids, m.ID)
		}
	}
	for _, m := range d.QuestionMedia {
		add(m)
	}
	for _, opt := range d.Options {
		for _, m := range opt.Media {
			add(m)
		}
	}
	return ids
}

// checkDecisionLinksConflictLocked returns ErrConflict when Decisions link to
// (targetType, targetID) and force is false. Callers hold s.mu.
func (s *Service) checkDecisionLinksConflictLocked(ctx context.Context, targetType, targetID string, force bool) ([]string, error) {
	refs, err := s.store.ListDecisionsLinkingTo(ctx, targetType, targetID)
	if err != nil {
		return nil, fmt.Errorf("failed to check referencing decisions: %w", err)
	}
	if len(refs) > 0 && !force {
		return nil, conflictf("cannot delete %s %q: %d decision(s) link to it (%s). Set force=true to delete anyway",
			targetType, targetID, len(refs), strings.Join(refs, ", "))
	}
	return refs, nil
}

// detachDecisionLinksLocked strips (targetType, targetID) from each Decision in refs
// atomically and broadcasts "decision.updated". Callers hold s.mu.
func (s *Service) detachDecisionLinksLocked(ctx context.Context, targetType, targetID string, refs []string) error {
	for _, decID := range refs {
		dec, err := s.GetDecision(ctx, decID)
		if err != nil {
			return fmt.Errorf("failed to load referencing decision %q: %w", decID, err)
		}
		strip := func(ids []string) []string {
			out := slices.DeleteFunc(slices.Clone(ids), func(v string) bool { return v == targetID })
			if len(out) == 0 {
				return nil
			}
			return out
		}
		switch targetType {
		case "task":
			dec.Tasks = strip(dec.Tasks)
		case "milestone":
			dec.Milestones = strip(dec.Milestones)
		case "strategy":
			dec.Strategies = strip(dec.Strategies)
		case "glossary":
			dec.Glossary = strip(dec.Glossary)
		case "decision":
			dec.Decisions = strip(dec.Decisions)
		}
		if err := s.saveDecisionLocked(ctx, &dec, "decision.updated", "", ""); err != nil {
			return fmt.Errorf("failed to remove %s link %q from decision %q: %w", targetType, targetID, decID, err)
		}
	}
	return nil
}

// checkAndDetachDecisionLinksLocked enforces referential integrity from Decisions
// to (targetType, targetID). Callers hold s.mu.
func (s *Service) checkAndDetachDecisionLinksLocked(ctx context.Context, targetType, targetID string, force bool) error {
	refs, err := s.checkDecisionLinksConflictLocked(ctx, targetType, targetID, force)
	if err != nil {
		return err
	}
	if len(refs) == 0 {
		return nil
	}
	return s.detachDecisionLinksLocked(ctx, targetType, targetID, refs)
}

func (s *Service) checkDecisionLocked(ctx context.Context, prev model.Decision, d *model.Decision) error {
	if err := s.checkAddedTags(prev.Tags, d.Tags); err != nil {
		return err
	}
	if d.Priority != prev.Priority {
		if err := s.CheckPriority(d.Priority); err != nil {
			return err
		}
	}
	if !d.Status.IsValid() {
		return invalidf("invalid decision status %q; expected pending, answered, resolved, or dismissed", d.Status)
	}
	if err := validateSelection(d.SelectionMode, d.Options, d.SelectedOptions); err != nil {
		return err
	}
	if err := validateDecisionSectionText("question", d.Question); err != nil {
		return err
	}
	if err := validateDecisionSectionText("answer", d.Answer); err != nil {
		return err
	}
	if err := validateMediaList("question_media", d.QuestionMedia); err != nil {
		return err
	}
	for i, opt := range d.Options {
		if err := validateMediaList(fmt.Sprintf("options[%d].media", i), opt.Media); err != nil {
			return err
		}
	}

	// Verify entity links.
	for _, taskID := range added(prev.Tasks, d.Tasks) {
		if _, err := s.store.GetTask(ctx, taskID); err != nil {
			if errors.Is(err, store.ErrNotFound) {
				return notFoundf("linked task %q not found", taskID)
			}
			return fmt.Errorf("failed to verify linked task %q: %w", taskID, err)
		}
	}
	for _, msID := range added(prev.Milestones, d.Milestones) {
		if _, err := s.store.GetMilestone(ctx, msID); err != nil {
			if errors.Is(err, store.ErrNotFound) {
				return notFoundf("linked milestone %q not found", msID)
			}
			return fmt.Errorf("failed to verify linked milestone %q: %w", msID, err)
		}
	}
	for _, stratID := range added(prev.Strategies, d.Strategies) {
		if _, err := s.store.GetStrategy(ctx, stratID); err != nil {
			if errors.Is(err, store.ErrNotFound) {
				return notFoundf("linked strategy %q not found", stratID)
			}
			return fmt.Errorf("failed to verify linked strategy %q: %w", stratID, err)
		}
	}
	for _, termID := range added(prev.Glossary, d.Glossary) {
		if _, err := s.store.GetGlossaryTerm(ctx, termID); err != nil {
			if errors.Is(err, store.ErrNotFound) {
				return notFoundf("linked glossary term %q not found", termID)
			}
			return fmt.Errorf("failed to verify linked glossary term %q: %w", termID, err)
		}
	}
	for _, decID := range d.Decisions {
		if decID == d.ID {
			return invalidf("decision %q cannot link to itself", d.ID)
		}
	}
	for _, decID := range added(prev.Decisions, d.Decisions) {
		if _, err := s.store.GetDecision(ctx, decID); err != nil {
			if errors.Is(err, store.ErrNotFound) {
				return notFoundf("linked decision %q not found", decID)
			}
			return fmt.Errorf("failed to verify linked decision %q: %w", decID, err)
		}
	}
	return nil
}

func normalizeDecisionOptions(in []model.DecisionOption) ([]model.DecisionOption, error) {
	if len(in) == 0 {
		return nil, nil
	}
	seen := make(map[string]bool, len(in))
	out := make([]model.DecisionOption, len(in))
	for i, opt := range in {
		label := strings.TrimSpace(opt.Label)
		if label == "" {
			return nil, invalidf("option at index %d requires a non-empty label", i)
		}
		optID := strings.TrimSpace(opt.ID)
		if optID == "" {
			optID = Slugify(label, fmt.Sprintf("option-%d", i+1))
		}
		if seen[optID] {
			return nil, invalidf("duplicate option id %q", optID)
		}
		seen[optID] = true

		out[i] = model.DecisionOption{
			ID:          optID,
			Label:       label,
			Recommended: opt.Recommended,
			Current:     opt.Current,
			Description: strings.TrimSpace(opt.Description),
			Media:       trimMediaDescriptors(opt.Media),
		}
	}
	return out, nil
}

func normalizeSelectedOptions(in []string) ([]string, error) {
	if len(in) == 0 {
		return nil, nil
	}
	seen := make(map[string]bool, len(in))
	out := make([]string, 0, len(in))
	for _, raw := range in {
		id := strings.TrimSpace(raw)
		if id == "" {
			return nil, invalidf("selected_options must not contain empty values")
		}
		if seen[id] {
			return nil, invalidf("duplicate option id %q in selected_options", id)
		}
		seen[id] = true
		out = append(out, id)
	}
	return out, nil
}

func validateSelection(mode model.SelectionMode, options []model.DecisionOption, selected []string) error {
	if !mode.IsValid() {
		return invalidf("invalid selection_mode %q; expected none, single, or multi", mode)
	}

	optIDs := make(map[string]bool, len(options))
	for i, opt := range options {
		if strings.TrimSpace(opt.ID) == "" {
			return invalidf("option at index %d has an empty id", i)
		}
		if strings.TrimSpace(opt.Label) == "" {
			return invalidf("option %q has an empty label", opt.ID)
		}
		if optIDs[opt.ID] {
			return invalidf("duplicate option id %q", opt.ID)
		}
		optIDs[opt.ID] = true
	}

	seen := make(map[string]bool, len(selected))
	for _, sel := range selected {
		if seen[sel] {
			return invalidf("duplicate option id %q in selected_options", sel)
		}
		seen[sel] = true
		if !optIDs[sel] {
			return invalidf("selected option %q is not defined in options", sel)
		}
	}
	if mode == model.SelectionModeNone && len(selected) > 0 {
		return invalidf("selected_options must be empty when selection_mode is %q", mode)
	}
	if mode == model.SelectionModeSingle && len(selected) > 1 {
		return invalidf("selection_mode %q allows at most 1 selected option, got %d", mode, len(selected))
	}
	return nil
}

func validateDecisionSectionText(field, text string) error {
	if parser.HasDecisionSectionHeading(text) {
		return invalidf("%s must not contain an un-fenced '## Question' or '## Answer' heading", field)
	}
	return nil
}

func validateMediaList(location string, items []model.MediaDescriptor) error {
	for i, m := range items {
		if err := media.ValidateID(m.ID); err != nil {
			return invalidf("%s[%d]: invalid media id %q", location, i, m.ID)
		}
		if !m.Kind.IsValid() {
			return invalidf("%s[%d]: invalid media kind %q", location, i, m.Kind)
		}
		if strings.TrimSpace(m.Alt) == "" {
			return invalidf("%s[%d]: alt text is required", location, i)
		}
		if m.Size < 0 {
			return invalidf("%s[%d]: media size %d must not be negative", location, i, m.Size)
		}
		if m.MIME != "" && !config.IsSafeMediaMIME(m.MIME) {
			return invalidf("%s[%d]: unsupported media mime type %q", location, i, m.MIME)
		}
		if m.SourcePath != "" {
			if err := media.ValidateSourcePath(m.SourcePath); err != nil {
				return invalidf("%s[%d]: invalid source_path %q: %v", location, i, m.SourcePath, err)
			}
		}
		switch m.Kind {
		case model.MediaKindImage:
			if m.PlayType != "" {
				return invalidf("%s[%d]: play_type must be empty for image media", location, i)
			}
		case model.MediaKindVideo:
			if m.PlayType != "" && !m.PlayType.IsValid() {
				return invalidf("%s[%d]: invalid video play_type %q", location, i, m.PlayType)
			}
		}
	}
	return nil
}

func trimMediaDescriptors(in []model.MediaDescriptor) []model.MediaDescriptor {
	if len(in) == 0 {
		return nil
	}
	out := make([]model.MediaDescriptor, len(in))
	for i, m := range in {
		out[i] = model.MediaDescriptor{
			ID:         strings.TrimSpace(m.ID),
			Kind:       model.MediaKind(strings.TrimSpace(string(m.Kind))),
			MIME:       strings.TrimSpace(m.MIME),
			Filename:   strings.TrimSpace(m.Filename),
			Size:       m.Size,
			SHA256:     strings.TrimSpace(m.SHA256),
			Alt:        strings.TrimSpace(m.Alt),
			PlayType:   model.VideoPlayType(strings.TrimSpace(string(m.PlayType))),
			SourcePath: strings.TrimSpace(m.SourcePath),
		}
	}
	return out
}

func dedupTrimIDs(ids []string) []string {
	if len(ids) == 0 {
		return nil
	}
	seen := make(map[string]bool, len(ids))
	out := make([]string, 0, len(ids))
	for _, raw := range ids {
		if id := strings.TrimSpace(raw); id != "" && !seen[id] {
			seen[id] = true
			out = append(out, id)
		}
	}
	if len(out) == 0 {
		return nil
	}
	return out
}

func cloneDecisionForCheck(d model.Decision) model.Decision {
	prev := d
	prev.Tags = slices.Clone(d.Tags)
	prev.Tasks = slices.Clone(d.Tasks)
	prev.Milestones = slices.Clone(d.Milestones)
	prev.Strategies = slices.Clone(d.Strategies)
	prev.Glossary = slices.Clone(d.Glossary)
	prev.Decisions = slices.Clone(d.Decisions)
	prev.SelectedOptions = slices.Clone(d.SelectedOptions)
	return prev
}
