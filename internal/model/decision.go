package model

import (
	"cmp"
	"slices"
	"time"
)

// DecisionStatus identifies the lifecycle state of a Decision.
type DecisionStatus string

const (
	DecisionStatusPending   DecisionStatus = "pending"
	DecisionStatusAnswered  DecisionStatus = "answered"
	DecisionStatusResolved  DecisionStatus = "resolved"
	DecisionStatusDismissed DecisionStatus = "dismissed"
)

// ValidDecisionStatuses lists all supported Decision lifecycle states.
var ValidDecisionStatuses = []DecisionStatus{
	DecisionStatusPending,
	DecisionStatusAnswered,
	DecisionStatusResolved,
	DecisionStatusDismissed,
}

// IsValid reports whether s is a supported DecisionStatus value.
func (s DecisionStatus) IsValid() bool {
	return slices.Contains(ValidDecisionStatuses, s)
}

// SelectionMode controls how many structured options can be selected for a Decision.
type SelectionMode string

const (
	SelectionModeNone   SelectionMode = "none"
	SelectionModeSingle SelectionMode = "single"
	SelectionModeMulti  SelectionMode = "multi"
)

// ValidSelectionModes lists all supported option selection modes.
var ValidSelectionModes = []SelectionMode{
	SelectionModeNone,
	SelectionModeSingle,
	SelectionModeMulti,
}

// IsValid reports whether m is a supported SelectionMode value.
func (m SelectionMode) IsValid() bool {
	return slices.Contains(ValidSelectionModes, m)
}

// DecisionOption defines one selectable option inside a Decision.
// Recommended and Current can both be true at the same time.
type DecisionOption struct {
	ID              string            `json:"id" toml:"id"`
	Label           string            `json:"label" toml:"label"`
	Recommended     bool              `json:"recommended,omitzero" toml:"recommended,omitempty"`
	Current         bool              `json:"current,omitzero" toml:"current,omitempty"`
	Description     string            `json:"description,omitempty" toml:"description,omitempty"`
	DescriptionHTML string            `json:"description_html,omitempty" toml:"-"`
	Media           []MediaDescriptor `json:"media,omitempty" toml:"media,omitempty"`
}

// DecisionFrontmatter represents the TOML frontmatter stored at the top of a Decision Markdown file.
type DecisionFrontmatter struct {
	Title           string            `json:"title" toml:"title"`
	Status          DecisionStatus    `json:"status" toml:"status"`
	Priority        Priority          `json:"priority,omitempty" toml:"priority,omitempty"`
	Summary         string            `json:"summary" toml:"summary"`
	SelectionMode   SelectionMode     `json:"selection_mode,omitempty" toml:"selection_mode,omitempty"`
	AskedBy         string            `json:"asked_by,omitempty" toml:"asked_by,omitempty"`
	AnsweredBy      string            `json:"answered_by,omitempty" toml:"answered_by,omitempty"`
	SelectedOptions []string          `json:"selected_options,omitempty" toml:"selected_options,omitempty"`
	Tasks           []string          `json:"tasks,omitempty" toml:"tasks,omitempty"`
	Milestones      []string          `json:"milestones,omitempty" toml:"milestones,omitempty"`
	Strategies      []string          `json:"strategies,omitempty" toml:"strategies,omitempty"`
	Glossary        []string          `json:"glossary,omitempty" toml:"glossary,omitempty"`
	Decisions       []string          `json:"decisions,omitempty" toml:"decisions,omitempty"`
	Tags            []string          `json:"tags,omitempty" toml:"tags,omitempty"`
	CreatedAt       string            `json:"created_at,omitempty" toml:"created_at,omitempty"`
	ChangedAt       string            `json:"changed_at,omitempty" toml:"changed_at,omitempty"`
	AnsweredAt      string            `json:"answered_at,omitempty" toml:"answered_at,omitempty"`
	ResolvedAt      string            `json:"resolved_at,omitempty" toml:"resolved_at,omitempty"`
	QuestionMedia   []MediaDescriptor `json:"question_media,omitempty" toml:"question_media,omitempty"`
	Options         []DecisionOption  `json:"options,omitempty" toml:"options,omitempty"`
}

// Decision represents a structured human-in-the-loop Decision entity in Jokateko.
type Decision struct {
	ID                string            `json:"id"`
	Title             string            `json:"title"`
	Status            DecisionStatus    `json:"status"`
	Priority          Priority          `json:"priority"`
	Summary           string            `json:"summary"`
	SelectionMode     SelectionMode     `json:"selection_mode"`
	AskedBy           string            `json:"asked_by,omitempty"`
	AnsweredBy        string            `json:"answered_by,omitempty"`
	SelectedOptions   []string          `json:"selected_options,omitempty"`
	Options           []DecisionOption  `json:"options,omitempty"`
	Tasks             []string          `json:"tasks,omitempty"`
	Milestones        []string          `json:"milestones,omitempty"`
	Strategies        []string          `json:"strategies,omitempty"`
	Glossary          []string          `json:"glossary,omitempty"`
	Decisions         []string          `json:"decisions,omitempty"`
	LinkedByDecisions []string          `json:"linked_by_decisions,omitempty" toml:"-"`
	Tags              []string          `json:"tags"`
	QuestionMedia     []MediaDescriptor `json:"question_media,omitempty"`
	Question          string            `json:"question,omitempty"`
	QuestionHTML      string            `json:"question_html,omitempty"`
	Answer            string            `json:"answer,omitempty"`
	AnswerHTML        string            `json:"answer_html,omitempty"`
	FilePath          string            `json:"file_path,omitempty"`
	ModTime           time.Time         `json:"mod_time,omitzero"`
	CreatedAt         string            `json:"created_at,omitempty"`
	ChangedAt         string            `json:"changed_at,omitempty"`
	AnsweredAt        string            `json:"answered_at,omitempty"`
	ResolvedAt        string            `json:"resolved_at,omitempty"`
}

// Frontmatter returns the TOML frontmatter representation of the Decision.
func (d Decision) Frontmatter() DecisionFrontmatter {
	status := cmp.Or(d.Status, DecisionStatusPending)
	priority := cmp.Or(d.Priority, PriorityMedium)
	mode := d.SelectionMode
	if mode == "" {
		if len(d.Options) > 0 {
			mode = SelectionModeSingle
		} else {
			mode = SelectionModeNone
		}
	}

	return DecisionFrontmatter{
		Title:           d.Title,
		Status:          status,
		Priority:        priority,
		Summary:         d.Summary,
		SelectionMode:   mode,
		AskedBy:         d.AskedBy,
		AnsweredBy:      d.AnsweredBy,
		SelectedOptions: d.SelectedOptions,
		Tasks:           d.Tasks,
		Milestones:      d.Milestones,
		Strategies:      d.Strategies,
		Glossary:        d.Glossary,
		Decisions:       d.Decisions,
		Tags:            d.Tags,
		CreatedAt:       d.CreatedAt,
		ChangedAt:       d.ChangedAt,
		AnsweredAt:      d.AnsweredAt,
		ResolvedAt:      d.ResolvedAt,
		QuestionMedia:   d.QuestionMedia,
		Options:         d.Options,
	}
}

// HasTag reports whether the Decision carries the given tag.
func (d Decision) HasTag(tag string) bool {
	return slices.Contains(d.Tags, tag)
}

// DecisionFilter defines filter criteria for listing Decisions.
type DecisionFilter struct {
	Status    DecisionStatus `json:"status,omitempty"`
	Task      string         `json:"task,omitempty"`
	Milestone string         `json:"milestone,omitempty"`
	Strategy  string         `json:"strategy,omitempty"`
	Glossary  string         `json:"glossary,omitempty"`
	Decision  string         `json:"decision,omitempty"`
	Tag       string         `json:"tag,omitempty"`
	Priority  Priority       `json:"priority,omitempty"`
}

// Matches reports whether d satisfies all non-empty criteria in f.
func (f DecisionFilter) Matches(d Decision) bool {
	if f.Status != "" && d.Status != f.Status {
		return false
	}
	if f.Priority != "" && d.Priority != f.Priority {
		return false
	}
	if f.Tag != "" && !d.HasTag(f.Tag) {
		return false
	}
	if f.Task != "" && !slices.Contains(d.Tasks, f.Task) {
		return false
	}
	if f.Milestone != "" && !slices.Contains(d.Milestones, f.Milestone) {
		return false
	}
	if f.Strategy != "" && !slices.Contains(d.Strategies, f.Strategy) {
		return false
	}
	if f.Glossary != "" && !slices.Contains(d.Glossary, f.Glossary) {
		return false
	}
	if f.Decision != "" && !slices.Contains(d.Decisions, f.Decision) {
		return false
	}
	return true
}

// DecisionStatusRank returns the deterministic sort rank for Decision statuses.
// Pending Decisions always sort first, followed by answered, resolved, and dismissed.
func DecisionStatusRank(s DecisionStatus) int {
	switch s {
	case DecisionStatusPending:
		return 0
	case DecisionStatusAnswered:
		return 1
	case DecisionStatusResolved:
		return 2
	case DecisionStatusDismissed:
		return 3
	default:
		return 4
	}
}

// CompareDecisions orders Decisions deterministically: pending first, then
// priority, then changed_at descending, then ID ascending.
func CompareDecisions(a, b Decision) int {
	if c := cmp.Compare(DecisionStatusRank(a.Status), DecisionStatusRank(b.Status)); c != 0 {
		return c
	}
	if c := cmp.Compare(PriorityRank(a.Priority), PriorityRank(b.Priority)); c != 0 {
		return c
	}
	if c := cmp.Compare(b.ChangedAt, a.ChangedAt); c != 0 {
		return c
	}
	return cmp.Compare(a.ID, b.ID)
}
