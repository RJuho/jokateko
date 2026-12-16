package validator

import (
	"fmt"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"time"

	"github.com/RJuho/jokateko/internal/config"
	"github.com/RJuho/jokateko/internal/media"
	"github.com/RJuho/jokateko/internal/model"
	"github.com/RJuho/jokateko/internal/parser"
)

var (
	dateFilenameRegex = regexp.MustCompile(`^[0-9]{6}-[a-z0-9-]+\.md$`)
)

// TaskContext provides surrounding project context for validating a task.
type TaskContext struct {
	Config         *config.Config
	ValidStatuses  map[string]bool
	AllTaskSlugs   map[string]bool
	MilestoneSlugs map[string]bool
	AllowedTags    map[string]bool
}

// ValidateTask checks all TSK-xxx rules for a given task file.
func ValidateTask(path string, content []byte, ctx TaskContext) (*model.Task, []Diagnostic) {
	var diags []Diagnostic
	baseName := filepath.Base(path)
	slug := strings.TrimSuffix(baseName, ".md")

	// TSK-001: filename-format (Warning)
	if !dateFilenameRegex.MatchString(baseName) {
		diags = append(diags, Diagnostic{
			RuleID:   "TSK-001",
			Severity: SeverityWarning,
			File:     path,
			Message:  "Filename does not follow standard date convention.",
			Fix:      fmt.Sprintf("Rename file to 'YYMMDD-%s' (e.g. '%s-%s').", baseName, time.Now().Format("060102"), baseName),
		})
	}

	// TSK-002: toml-frontmatter (Error)
	fmBytes, bodyBytes, delim, bodyLine, splitErr := parser.Split(content)
	if splitErr != nil {
		diags = append(diags, Diagnostic{
			RuleID:   "TSK-002",
			Severity: SeverityError,
			File:     path,
			Message:  fmt.Sprintf("Invalid frontmatter delimiter: %v", splitErr),
			Fix:      "Enclose frontmatter in '+++' delimiters.",
		})
		return nil, diags
	}

	if delim != "+++" {
		diags = append(diags, Diagnostic{
			RuleID:   "TSK-002",
			Severity: SeverityError,
			File:     path,
			Line:     1,
			Message:  "Frontmatter must use '+++' delimiters.",
			Fix:      "Replace frontmatter delimiters with '+++'.",
		})
		return nil, diags
	}

	task, parseErr := parser.ParseTaskWithCriteria(content, slug)
	if parseErr != nil {
		diags = append(diags, Diagnostic{
			RuleID:   "TSK-002",
			Severity: SeverityError,
			File:     path,
			Line:     bodyLine,
			Message:  fmt.Sprintf("Failed to parse TOML frontmatter: %v", parseErr),
			Fix:      "Ensure frontmatter conforms to valid TOML.",
		})
		return nil, diags
	}

	// TSK-003: required-fields (Error)
	if strings.TrimSpace(task.Title) == "" {
		diags = append(diags, Diagnostic{
			RuleID:   "TSK-003",
			Severity: SeverityError,
			File:     path,
			Message:  "Task frontmatter missing required field: title",
			Fix:      "Add 'title = \"...\"' to frontmatter.",
		})
	}
	if strings.TrimSpace(task.Summary) == "" {
		diags = append(diags, Diagnostic{
			RuleID:   "TSK-003",
			Severity: SeverityError,
			File:     path,
			Message:  "Task frontmatter missing required field: summary",
			Fix:      "Add 'summary = \"...\"' to frontmatter.",
		})
	}

	// TSK-004: valid-status (Error)
	if task.Status == "" || (ctx.ValidStatuses != nil && !ctx.ValidStatuses[task.Status]) {
		var allowed []string
		for s := range ctx.ValidStatuses {
			allowed = append(allowed, s)
		}
		slices.Sort(allowed)

		diags = append(diags, Diagnostic{
			RuleID:   "TSK-004",
			Severity: SeverityError,
			File:     path,
			Message:  fmt.Sprintf("Invalid status: %q", task.Status),
			Context: []string{
				fmt.Sprintf("Allowed column statuses: [%s]", strings.Join(allowed, ", ")),
			},
			Fix: fmt.Sprintf("Update 'status = %q' to one of the defined board columns.", task.Status),
		})
	}

	// TSK-005: valid-priority (Warning)
	if task.Priority != "" {
		validPriority := false
		if ctx.Config != nil && len(ctx.Config.Priorities) > 0 {
			validPriority = ctx.Config.HasPriority(string(task.Priority))
		} else {
			validPriority = task.Priority.IsValid()
		}
		if !validPriority {
			diags = append(diags, Diagnostic{
				RuleID:   "TSK-005",
				Severity: SeverityWarning,
				File:     path,
				Message:  fmt.Sprintf("Invalid priority: %q", task.Priority),
				Fix:      "Priority must match one of the configured priorities.",
			})
		}
	}

	// TSK-006: milestone-exists (Error)
	if task.Milestone != "" && ctx.MilestoneSlugs != nil && !ctx.MilestoneSlugs[task.Milestone] {
		diags = append(diags, Diagnostic{
			RuleID:   "TSK-006",
			Severity: SeverityError,
			File:     path,
			Message:  fmt.Sprintf("Referenced milestone does not exist: %q", task.Milestone),
			Fix:      "Create the milestone file or update the 'milestone' field to an existing milestone slug.",
		})
	}

	// TSK-007 & TSK-008: dependencies (Error)
	for _, dep := range task.Dependencies {
		if dep == slug {
			diags = append(diags, Diagnostic{
				RuleID:   "TSK-008",
				Severity: SeverityError,
				File:     path,
				Message:  fmt.Sprintf("Self-dependency detected: task %q lists itself in dependencies", slug),
				Fix:      "Remove the self-referencing slug from 'dependencies'.",
			})
		} else if ctx.AllTaskSlugs != nil && !ctx.AllTaskSlugs[dep] {
			diags = append(diags, Diagnostic{
				RuleID:   "TSK-007",
				Severity: SeverityError,
				File:     path,
				Message:  fmt.Sprintf("Referenced dependency does not exist: %q", dep),
				Fix:      "Ensure the referenced dependency task file exists in .jokateko/tasks/.",
			})
		}
	}

	// TSK-009: allowed-tags (Error)
	if ctx.Config != nil && ctx.Config.Tags.EnforceAllowed {
		for _, tag := range task.Tags {
			if !ctx.AllowedTags[tag] {
				diags = append(diags, Diagnostic{
					RuleID:   "TSK-009",
					Severity: SeverityError,
					File:     path,
					Message:  fmt.Sprintf("Tag %q is not in the allowed tags list", tag),
					Fix:      fmt.Sprintf("Add %q to [tags.allowed] in config.toml or remove it from the task.", tag),
				})
			}
		}
	}

	_ = fmBytes
	_ = bodyBytes
	return task, diags
}

// ValidateMilestone checks MLS-xxx rules for a given milestone file.
func ValidateMilestone(path string, content []byte, cfg *config.Config, allowedTags map[string]bool) (*model.Milestone, []Diagnostic) {
	var diags []Diagnostic
	baseName := filepath.Base(path)
	slug := strings.TrimSuffix(baseName, ".md")

	// MLS-001: filename-format (Warning)
	if !dateFilenameRegex.MatchString(baseName) {
		diags = append(diags, Diagnostic{
			RuleID:   "MLS-001",
			Severity: SeverityWarning,
			File:     path,
			Message:  "Filename does not follow standard date convention.",
			Fix:      fmt.Sprintf("Rename file to 'YYMMDD-%s'.", baseName),
		})
	}

	// MLS-002: toml-frontmatter (Error)
	ms, err := parser.ParseMilestone(content, slug)
	if err != nil {
		diags = append(diags, Diagnostic{
			RuleID:   "MLS-002",
			Severity: SeverityError,
			File:     path,
			Message:  fmt.Sprintf("Invalid milestone frontmatter: %v", err),
			Fix:      "Ensure milestone uses '+++' delimiters and valid TOML.",
		})
		return nil, diags
	}

	// MLS-003: required-fields (Error)
	if strings.TrimSpace(ms.Title) == "" {
		diags = append(diags, Diagnostic{
			RuleID:   "MLS-003",
			Severity: SeverityError,
			File:     path,
			Message:  "Milestone frontmatter missing required field: title",
			Fix:      "Add 'title = \"...\"' to frontmatter.",
		})
	}
	if strings.TrimSpace(ms.Summary) == "" {
		diags = append(diags, Diagnostic{
			RuleID:   "MLS-003",
			Severity: SeverityError,
			File:     path,
			Message:  "Milestone frontmatter missing required field: summary",
			Fix:      "Add 'summary = \"...\"' to frontmatter.",
		})
	}

	// MLS-004: date-format (Warning)
	if ms.TargetDate != "" {
		if _, err := time.Parse("2006-01-02", ms.TargetDate); err != nil {
			diags = append(diags, Diagnostic{
				RuleID:   "MLS-004",
				Severity: SeverityWarning,
				File:     path,
				Message:  fmt.Sprintf("Invalid target_date format: %q", ms.TargetDate),
				Fix:      "Format target_date as 'YYYY-MM-DD' (ISO-8601).",
			})
		}
	}

	// MLS-005: allowed-tags (Error)
	if cfg != nil && cfg.Tags.EnforceAllowed {
		for _, tag := range ms.Tags {
			if !allowedTags[tag] {
				diags = append(diags, Diagnostic{
					RuleID:   "MLS-005",
					Severity: SeverityError,
					File:     path,
					Message:  fmt.Sprintf("Tag %q is not in the allowed tags list", tag),
					Fix:      fmt.Sprintf("Add %q to [tags.allowed] in config.toml or remove it from the milestone.", tag),
				})
			}
		}
	}

	return ms, diags
}

// ValidateStrategy checks STR-xxx rules for a given strategy file.
func ValidateStrategy(path string, content []byte, cfg *config.Config, allowedTags map[string]bool) (*model.Strategy, []Diagnostic) {
	var diags []Diagnostic
	baseName := filepath.Base(path)
	slug := strings.TrimSuffix(baseName, ".md")

	var fm model.StrategyFrontmatter
	body, _, _, err := parser.ParseFrontmatter(content, &fm)
	if err != nil {
		diags = append(diags, Diagnostic{
			RuleID:   "STR-001",
			Severity: SeverityError,
			File:     path,
			Message:  fmt.Sprintf("Invalid strategy frontmatter: %v", err),
			Fix:      "Ensure strategy uses '+++' delimiters and valid TOML.",
		})
		return nil, diags
	}

	// STR-002: required-fields (Error)
	if strings.TrimSpace(fm.Title) == "" {
		diags = append(diags, Diagnostic{
			RuleID:   "STR-002",
			Severity: SeverityError,
			File:     path,
			Message:  "Strategy frontmatter missing required field: title",
			Fix:      "Add 'title = \"...\"' to frontmatter.",
		})
	}
	if strings.TrimSpace(fm.Summary) == "" {
		diags = append(diags, Diagnostic{
			RuleID:   "STR-002",
			Severity: SeverityError,
			File:     path,
			Message:  "Strategy frontmatter missing required field: summary",
			Fix:      "Add 'summary = \"...\"' to frontmatter.",
		})
	}

	// STR-003: valid-tier (Error)
	validTier := false
	if cfg != nil && len(cfg.Strategies.Tiers) > 0 {
		tierStr := fmt.Sprintf("%d", fm.Tier)
		validTier = cfg.HasTier(tierStr)
	} else {
		validTier = fm.Tier.IsValid()
	}
	if !validTier {
		diags = append(diags, Diagnostic{
			RuleID:   "STR-003",
			Severity: SeverityError,
			File:     path,
			Message:  fmt.Sprintf("Invalid strategy tier: %d", fm.Tier),
			Fix:      "Set 'tier' to match one of the defined strategy tiers in config.toml.",
		})
	}

	// STR-004: allowed-tags (Error)
	if cfg != nil && cfg.Tags.EnforceAllowed {
		for _, tag := range fm.Tags {
			if !allowedTags[tag] {
				diags = append(diags, Diagnostic{
					RuleID:   "STR-004",
					Severity: SeverityError,
					File:     path,
					Message:  fmt.Sprintf("Tag %q is not in the allowed tags list", tag),
					Fix:      fmt.Sprintf("Add %q to [tags.allowed] in config.toml or remove it from the strategy.", tag),
				})
			}
		}
	}

	strat := &model.Strategy{
		ID:       slug,
		Title:    strings.TrimSpace(fm.Title),
		Tier:     fm.Tier,
		Tags:     fm.Tags,
		Summary:  strings.TrimSpace(fm.Summary),
		Body:     strings.TrimSpace(string(body)),
		FilePath: path,
	}

	return strat, diags
}

// ValidateGlossaryTerm checks GLS-xxx rules for a given glossary term file.
func ValidateGlossaryTerm(path string, content []byte, cfg *config.Config, allowedTags map[string]bool) (*model.GlossaryTerm, []Diagnostic) {
	var diags []Diagnostic
	baseName := filepath.Base(path)
	slug := strings.TrimSuffix(baseName, ".md")

	term, err := parser.ParseGlossaryTerm(content, slug)
	if err != nil {
		diags = append(diags, Diagnostic{
			RuleID:   "GLS-001",
			Severity: SeverityError,
			File:     path,
			Message:  fmt.Sprintf("Invalid glossary term frontmatter: %v", err),
			Fix:      "Ensure glossary term uses '+++' delimiters and valid TOML.",
		})
		return nil, diags
	}

	// GLS-002: required-fields (Error)
	if strings.TrimSpace(term.Title) == "" {
		diags = append(diags, Diagnostic{
			RuleID:   "GLS-002",
			Severity: SeverityError,
			File:     path,
			Message:  "Glossary frontmatter missing required field: title",
			Fix:      "Add 'title = \"...\"' to frontmatter.",
		})
	}
	if strings.TrimSpace(term.Summary) == "" {
		diags = append(diags, Diagnostic{
			RuleID:   "GLS-002",
			Severity: SeverityError,
			File:     path,
			Message:  "Glossary frontmatter missing required field: summary",
			Fix:      "Add 'summary = \"...\"' to frontmatter.",
		})
	}

	// GLS-004: allowed-tags (Error)
	if cfg != nil && cfg.Tags.EnforceAllowed {
		for _, tag := range term.Tags {
			if !allowedTags[tag] {
				diags = append(diags, Diagnostic{
					RuleID:   "GLS-004",
					Severity: SeverityError,
					File:     path,
					Message:  fmt.Sprintf("Tag %q is not in the allowed tags list", tag),
					Fix:      fmt.Sprintf("Add %q to [tags.allowed] in config.toml or remove it from the glossary term.", tag),
				})
			}
		}
	}

	return term, diags
}

// DecisionContext provides surrounding project context for validating a Decision.
type DecisionContext struct {
	Config           *config.Config
	AllTaskSlugs     map[string]bool
	MilestoneSlugs   map[string]bool
	StrategySlugs    map[string]bool
	GlossarySlugs    map[string]bool
	AllDecisionSlugs map[string]bool
	AllowedTags      map[string]bool
	MediaEngine      *media.Engine
}

// ValidateDecision checks DEC-001 through DEC-011 for a given Decision file.
func ValidateDecision(path string, content []byte, ctx DecisionContext) (*model.Decision, []Diagnostic) {
	var diags []Diagnostic
	baseName := filepath.Base(path)
	slug := strings.TrimSuffix(baseName, ".md")

	// DEC-001: filename-format (Warning)
	if !dateFilenameRegex.MatchString(baseName) {
		diags = append(diags, Diagnostic{
			RuleID:   "DEC-001",
			Severity: SeverityWarning,
			File:     path,
			Message:  "Filename does not follow standard date convention.",
			Fix:      fmt.Sprintf("Rename file to 'YYMMDD-%s' (e.g. '%s-%s').", baseName, time.Now().Format("060102"), baseName),
		})
	}

	// DEC-002: toml-frontmatter (Error)
	_, bodyBytes, delim, bodyLine, splitErr := parser.Split(content)
	if splitErr != nil {
		diags = append(diags, Diagnostic{
			RuleID:   "DEC-002",
			Severity: SeverityError,
			File:     path,
			Message:  fmt.Sprintf("Invalid frontmatter delimiter: %v", splitErr),
			Fix:      "Enclose frontmatter in '+++' delimiters.",
		})
		return nil, diags
	}
	if delim != parser.DelimTOML {
		diags = append(diags, Diagnostic{
			RuleID:   "DEC-002",
			Severity: SeverityError,
			File:     path,
			Line:     1,
			Message:  "Frontmatter must use '+++' delimiters.",
			Fix:      "Replace frontmatter delimiters with '+++'.",
		})
		return nil, diags
	}

	var fm model.DecisionFrontmatter
	if _, _, _, err := parser.ParseFrontmatter(content, &fm); err != nil {
		diags = append(diags, Diagnostic{
			RuleID:   "DEC-002",
			Severity: SeverityError,
			File:     path,
			Line:     bodyLine,
			Message:  fmt.Sprintf("Failed to parse TOML frontmatter: %v", err),
			Fix:      "Ensure frontmatter conforms to valid TOML.",
		})
		return nil, diags
	}

	// DEC-003: required-fields (Error)
	title := strings.TrimSpace(fm.Title)
	summary := strings.TrimSpace(fm.Summary)
	if title == "" {
		diags = append(diags, Diagnostic{
			RuleID:   "DEC-003",
			Severity: SeverityError,
			File:     path,
			Message:  "Decision frontmatter missing required field: title",
			Fix:      "Add 'title = \"...\"' to frontmatter.",
		})
	}
	if summary == "" {
		diags = append(diags, Diagnostic{
			RuleID:   "DEC-003",
			Severity: SeverityError,
			File:     path,
			Message:  "Decision frontmatter missing required field: summary",
			Fix:      "Add 'summary = \"...\"' to frontmatter.",
		})
	}

	// DEC-004: valid-status (Error)
	status := model.DecisionStatus(strings.TrimSpace(string(fm.Status)))
	if status == "" {
		status = model.DecisionStatusPending
	}
	if !status.IsValid() {
		diags = append(diags, Diagnostic{
			RuleID:   "DEC-004",
			Severity: SeverityError,
			File:     path,
			Message:  fmt.Sprintf("Invalid decision status: %q", status),
			Context:  []string{"Allowed statuses: [pending, answered, resolved, dismissed]"},
			Fix:      "Update 'status' to one of: pending, answered, resolved, dismissed.",
		})
	}

	// DEC-005: valid-priority (Warning)
	priority := model.Priority(strings.TrimSpace(string(fm.Priority)))
	if priority != "" {
		validPriority := false
		if ctx.Config != nil && len(ctx.Config.Priorities) > 0 {
			validPriority = ctx.Config.HasPriority(string(priority))
		} else {
			validPriority = priority.IsValid()
		}
		if !validPriority {
			diags = append(diags, Diagnostic{
				RuleID:   "DEC-005",
				Severity: SeverityWarning,
				File:     path,
				Message:  fmt.Sprintf("Invalid priority: %q", priority),
				Fix:      "Priority must match one of the configured priorities.",
			})
		}
	}

	// DEC-006: entity-links-exist and no self-link (Error)
	checkLinks := func(field, entityLabel string, ids []string, known map[string]bool, forbidSelf bool) {
		for _, rawID := range ids {
			id := strings.TrimSpace(rawID)
			if id == "" {
				diags = append(diags, Diagnostic{
					RuleID:   "DEC-006",
					Severity: SeverityError,
					File:     path,
					Message:  fmt.Sprintf("Empty %s reference in %q", entityLabel, field),
					Fix:      fmt.Sprintf("Remove empty entries from %q.", field),
				})
				continue
			}
			if forbidSelf && id == slug {
				diags = append(diags, Diagnostic{
					RuleID:   "DEC-006",
					Severity: SeverityError,
					File:     path,
					Message:  fmt.Sprintf("Self-reference detected: decision %q lists itself in decisions", slug),
					Fix:      "Remove the self-referencing slug from 'decisions'.",
				})
				continue
			}
			if known != nil && !known[id] {
				diags = append(diags, Diagnostic{
					RuleID:   "DEC-006",
					Severity: SeverityError,
					File:     path,
					Message:  fmt.Sprintf("Referenced %s does not exist: %q", entityLabel, id),
					Fix:      fmt.Sprintf("Ensure the referenced %s exists or remove %q from %q.", entityLabel, id, field),
				})
			}
		}
	}
	checkLinks("tasks", "task", fm.Tasks, ctx.AllTaskSlugs, false)
	checkLinks("milestones", "milestone", fm.Milestones, ctx.MilestoneSlugs, false)
	checkLinks("strategies", "strategy", fm.Strategies, ctx.StrategySlugs, false)
	checkLinks("glossary", "glossary term", fm.Glossary, ctx.GlossarySlugs, false)
	checkLinks("decisions", "decision", fm.Decisions, ctx.AllDecisionSlugs, true)

	// DEC-007: allowed-tags (Error)
	if ctx.Config != nil && ctx.Config.Tags.EnforceAllowed {
		for _, tag := range fm.Tags {
			if !ctx.AllowedTags[tag] {
				diags = append(diags, Diagnostic{
					RuleID:   "DEC-007",
					Severity: SeverityError,
					File:     path,
					Message:  fmt.Sprintf("Tag %q is not in the allowed tags list", tag),
					Fix:      fmt.Sprintf("Add %q to [tags.allowed] in config.toml or remove it from the decision.", tag),
				})
			}
		}
	}

	// DEC-008: selection_mode, options, and selected_options (Error)
	mode := model.SelectionMode(strings.TrimSpace(string(fm.SelectionMode)))
	if mode == "" {
		if len(fm.Options) > 0 {
			mode = model.SelectionModeSingle
		} else {
			mode = model.SelectionModeNone
		}
	}
	if !mode.IsValid() {
		diags = append(diags, Diagnostic{
			RuleID:   "DEC-008",
			Severity: SeverityError,
			File:     path,
			Message:  fmt.Sprintf("Invalid selection_mode: %q", mode),
			Context:  []string{"Allowed selection modes: [none, single, multi]"},
			Fix:      "Set 'selection_mode' to one of: none, single, multi.",
		})
	}

	optionIDs := make(map[string]bool, len(fm.Options))
	for i, opt := range fm.Options {
		optID := strings.TrimSpace(opt.ID)
		if optID == "" {
			diags = append(diags, Diagnostic{
				RuleID:   "DEC-008",
				Severity: SeverityError,
				File:     path,
				Message:  fmt.Sprintf("Option at index %d has an empty id", i),
				Fix:      "Give every option a unique non-empty 'id'.",
			})
		} else if optionIDs[optID] {
			diags = append(diags, Diagnostic{
				RuleID:   "DEC-008",
				Severity: SeverityError,
				File:     path,
				Message:  fmt.Sprintf("Duplicate option id: %q", optID),
				Fix:      "Ensure every option in [[options]] has a unique 'id'.",
			})
		} else {
			optionIDs[optID] = true
		}
		if strings.TrimSpace(opt.Label) == "" {
			diags = append(diags, Diagnostic{
				RuleID:   "DEC-008",
				Severity: SeverityError,
				File:     path,
				Message:  fmt.Sprintf("Option %q at index %d has an empty label", optID, i),
				Fix:      "Give every option a non-empty 'label'.",
			})
		}
	}

	seenSelected := make(map[string]bool, len(fm.SelectedOptions))
	for _, rawSel := range fm.SelectedOptions {
		sel := strings.TrimSpace(rawSel)
		if seenSelected[sel] {
			diags = append(diags, Diagnostic{
				RuleID:   "DEC-008",
				Severity: SeverityError,
				File:     path,
				Message:  fmt.Sprintf("Duplicate option id %q in selected_options", sel),
				Fix:      "Remove duplicate values from 'selected_options'.",
			})
			continue
		}
		seenSelected[sel] = true
		if !optionIDs[sel] {
			diags = append(diags, Diagnostic{
				RuleID:   "DEC-008",
				Severity: SeverityError,
				File:     path,
				Message:  fmt.Sprintf("Selected option %q is not defined in [[options]]", sel),
				Fix:      "Reference only defined option IDs in 'selected_options'.",
			})
		}
	}
	if mode == model.SelectionModeNone && len(fm.SelectedOptions) > 0 {
		diags = append(diags, Diagnostic{
			RuleID:   "DEC-008",
			Severity: SeverityError,
			File:     path,
			Message:  "selected_options must be empty when selection_mode is 'none'",
			Fix:      "Clear 'selected_options' or change 'selection_mode' to 'single' or 'multi'.",
		})
	}
	if mode == model.SelectionModeSingle && len(fm.SelectedOptions) > 1 {
		diags = append(diags, Diagnostic{
			RuleID:   "DEC-008",
			Severity: SeverityError,
			File:     path,
			Message:  fmt.Sprintf("selection_mode 'single' allows at most 1 selected option, got %d", len(fm.SelectedOptions)),
			Fix:      "Keep at most one ID in 'selected_options' or set 'selection_mode = \"multi\"'.",
		})
	}

	// DEC-009 (media validity & availability) and DEC-011 (media alt text)
	missingSeverity := "warning"
	if ctx.Config != nil && strings.TrimSpace(ctx.Config.Media.MissingMediaSeverity) != "" {
		missingSeverity = strings.ToLower(strings.TrimSpace(ctx.Config.Media.MissingMediaSeverity))
	}

	validateMedia := func(location string, m model.MediaDescriptor) {
		malformed := false
		if err := media.ValidateID(m.ID); err != nil {
			malformed = true
			diags = append(diags, Diagnostic{
				RuleID:   "DEC-009",
				Severity: SeverityError,
				File:     path,
				Message:  fmt.Sprintf("%s has invalid media id %q: %v", location, m.ID, err),
				Fix:      "Use a lowercase media ID matching '<slug>.<ext>'.",
			})
		}
		if !m.Kind.IsValid() {
			malformed = true
			diags = append(diags, Diagnostic{
				RuleID:   "DEC-009",
				Severity: SeverityError,
				File:     path,
				Message:  fmt.Sprintf("%s has invalid media kind %q", location, m.Kind),
				Fix:      "Set media 'kind' to 'image' or 'video'.",
			})
		}
		if mimeType := strings.TrimSpace(m.MIME); mimeType != "" && !config.IsSafeMediaMIME(mimeType) {
			malformed = true
			diags = append(diags, Diagnostic{
				RuleID:   "DEC-009",
				Severity: SeverityError,
				File:     path,
				Message:  fmt.Sprintf("%s has unsupported media mime type %q", location, mimeType),
				Fix:      "Use an allowed safe image or video MIME type.",
			})
		}
		if m.Size < 0 {
			malformed = true
			diags = append(diags, Diagnostic{
				RuleID:   "DEC-009",
				Severity: SeverityError,
				File:     path,
				Message:  fmt.Sprintf("%s has negative media size %d", location, m.Size),
				Fix:      "Set media 'size' to a non-negative byte count.",
			})
		}
		if m.SourcePath != "" {
			if err := media.ValidateSourcePath(m.SourcePath); err != nil {
				malformed = true
				diags = append(diags, Diagnostic{
					RuleID:   "DEC-009",
					Severity: SeverityError,
					File:     path,
					Message:  fmt.Sprintf("%s has invalid source_path %q: %v", location, m.SourcePath, err),
					Fix:      "Use a clean relative forward-slash path inside the workspace.",
				})
			}
		}
		playType := model.VideoPlayType(strings.TrimSpace(string(m.PlayType)))
		switch m.Kind {
		case model.MediaKindImage:
			if playType != "" {
				malformed = true
				diags = append(diags, Diagnostic{
					RuleID:   "DEC-009",
					Severity: SeverityError,
					File:     path,
					Message:  fmt.Sprintf("%s sets play_type %q on image media", location, playType),
					Fix:      "Remove 'play_type' from image media entries.",
				})
			}
		case model.MediaKindVideo:
			if playType != "" && !playType.IsValid() {
				malformed = true
				diags = append(diags, Diagnostic{
					RuleID:   "DEC-009",
					Severity: SeverityError,
					File:     path,
					Message:  fmt.Sprintf("%s has invalid video play_type %q", location, playType),
					Fix:      "Set video 'play_type' to 'normal' or 'autoplay-loop'.",
				})
			}
		}

		// DEC-011: media alt text (Warning)
		if strings.TrimSpace(m.Alt) == "" {
			diags = append(diags, Diagnostic{
				RuleID:   "DEC-011",
				Severity: SeverityWarning,
				File:     path,
				Message:  fmt.Sprintf("%s media %q is missing alt text", location, m.ID),
				Fix:      "Add descriptive 'alt = \"...\"' text for accessibility.",
			})
		}

		if !malformed && ctx.MediaEngine != nil && missingSeverity != "ignore" {
			if !ctx.MediaEngine.ResolveAvailability(m) {
				sev := SeverityWarning
				if missingSeverity == "error" {
					sev = SeverityError
				}
				diags = append(diags, Diagnostic{
					RuleID:   "DEC-009",
					Severity: sev,
					File:     path,
					Message:  fmt.Sprintf("%s references unavailable media %q", location, m.ID),
					Fix:      "Ensure the media file exists at source_path or in [paths].media, or set [media].missing_media_severity = \"ignore\".",
				})
			}
		}
	}

	for i, m := range fm.QuestionMedia {
		validateMedia(fmt.Sprintf("question_media[%d]", i), m)
	}
	for i, opt := range fm.Options {
		for j, m := range opt.Media {
			validateMedia(fmt.Sprintf("options[%d].media[%d]", i, j), m)
		}
	}

	// DEC-010: answered/resolved decisions should have selected_options or answer comment (Warning)
	question, answer := parser.SplitDecisionSections(string(bodyBytes))
	if (status == model.DecisionStatusAnswered || status == model.DecisionStatusResolved) &&
		len(fm.SelectedOptions) == 0 && strings.TrimSpace(answer) == "" {
		diags = append(diags, Diagnostic{
			RuleID:   "DEC-010",
			Severity: SeverityWarning,
			File:     path,
			Message:  fmt.Sprintf("Decision with status %q has neither selected_options nor an Answer section", status),
			Fix:      "Select at least one option or add a response under '## Answer'.",
		})
	}

	dec := &model.Decision{
		ID:              slug,
		Title:           title,
		Status:          status,
		Priority:        priority,
		Summary:         summary,
		SelectionMode:   mode,
		AskedBy:         strings.TrimSpace(fm.AskedBy),
		AnsweredBy:      strings.TrimSpace(fm.AnsweredBy),
		SelectedOptions: fm.SelectedOptions,
		Options:         fm.Options,
		Tasks:           fm.Tasks,
		Milestones:      fm.Milestones,
		Strategies:      fm.Strategies,
		Glossary:        fm.Glossary,
		Decisions:       fm.Decisions,
		Tags:            fm.Tags,
		QuestionMedia:   fm.QuestionMedia,
		Question:        question,
		Answer:          answer,
		FilePath:        path,
		CreatedAt:       fm.CreatedAt,
		ChangedAt:       fm.ChangedAt,
		AnsweredAt:      fm.AnsweredAt,
		ResolvedAt:      fm.ResolvedAt,
	}

	return dec, diags
}
