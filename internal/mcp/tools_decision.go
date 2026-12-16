package mcp

import (
	"context"
	"errors"
	"fmt"
	"strings"

	"github.com/RJuho/jokateko/internal/model"
	"github.com/RJuho/jokateko/internal/service"
	"github.com/modelcontextprotocol/go-sdk/mcp"
)

// --- Decision Tool Input / Output Models ---

// DecisionMediaInput describes one local media file to validate and attach to a Decision.
type DecisionMediaInput struct {
	Path     string `json:"path" jsonschema:"required,Local file path inside the workspace or configured media allow-list"`
	Alt      string `json:"alt" jsonschema:"required,Clear alternative text for the media (retained even if the local file is removed later)"`
	PlayType string `json:"play_type,omitempty" jsonschema:"Optional video playback mode: normal or autoplay-loop"`
}

// DecisionOptionInput defines one selectable option passed to ask_decision.
type DecisionOptionInput struct {
	ID          string               `json:"id,omitempty" jsonschema:"Optional stable option slug (auto-generated from label if omitted)"`
	Label       string               `json:"label" jsonschema:"required,Short option label"`
	Recommended bool                 `json:"recommended,omitempty" jsonschema:"Mark this option as recommended by the agent"`
	Current     bool                 `json:"current,omitempty" jsonschema:"Mark this option as the current state or implementation"`
	Description string               `json:"description,omitempty" jsonschema:"Markdown explanation of this option"`
	Mermaid     string               `json:"mermaid,omitempty" jsonschema:"Optional Mermaid diagram source appended to the option description"`
	Media       []DecisionMediaInput `json:"media,omitempty" jsonschema:"Optional local media attachments for this option"`
}

// AskDecisionInput holds arguments for the ask_decision MCP tool.
type AskDecisionInput struct {
	Title         string                `json:"title" jsonschema:"required,Short, descriptive title for the decision"`
	Summary       string                `json:"summary" jsonschema:"required,1-2 sentence summary of the decision"`
	Question      string                `json:"question" jsonschema:"required,Markdown question and context for the human"`
	Mermaid       string                `json:"mermaid,omitempty" jsonschema:"Optional Mermaid diagram source appended to the question"`
	Media         []DecisionMediaInput  `json:"media,omitempty" jsonschema:"Optional local media attachments for the question"`
	SelectionMode string                `json:"selection_mode,omitempty" jsonschema:"Option selection mode: single, multi, or none (defaults to single when options are given, else none)"`
	Options       []DecisionOptionInput `json:"options,omitempty" jsonschema:"Optional structured choices for the human"`
	Tasks         []string              `json:"tasks,omitempty" jsonschema:"Linked task IDs"`
	Milestones    []string              `json:"milestones,omitempty" jsonschema:"Linked milestone IDs"`
	Strategies    []string              `json:"strategies,omitempty" jsonschema:"Linked strategy IDs"`
	Glossary      []string              `json:"glossary,omitempty" jsonschema:"Linked glossary term IDs"`
	Decisions     []string              `json:"decisions,omitempty" jsonschema:"Linked decision IDs"`
	Priority      string                `json:"priority,omitempty" jsonschema:"A configured priority ID, e.g. low, medium, high, or critical (default: medium)"`
	Tags          []string              `json:"tags,omitempty" jsonschema:"Categorization tags"`
	AskedBy       string                `json:"asked_by,omitempty" jsonschema:"Identifier of the agent or persona asking the decision"`
}

// ListDecisionsInput holds filter criteria for list_decisions.
type ListDecisionsInput struct {
	Status    string `json:"status,omitempty" jsonschema:"Filter by status (pending, answered, resolved, dismissed)"`
	Task      string `json:"task,omitempty" jsonschema:"Filter by linked task ID"`
	Milestone string `json:"milestone,omitempty" jsonschema:"Filter by linked milestone ID"`
	Strategy  string `json:"strategy,omitempty" jsonschema:"Filter by linked strategy ID"`
	Glossary  string `json:"glossary,omitempty" jsonschema:"Filter by linked glossary term ID"`
	Decision  string `json:"decision,omitempty" jsonschema:"Filter by linked decision ID"`
	Tag       string `json:"tag,omitempty" jsonschema:"Filter by tag name"`
	Priority  string `json:"priority,omitempty" jsonschema:"Filter by priority (low, medium, high, critical)"`
}

// DecisionSummary is the compact list view returned by list_decisions.
type DecisionSummary struct {
	ID              string               `json:"id"`
	Title           string               `json:"title"`
	Status          model.DecisionStatus `json:"status"`
	Priority        model.Priority       `json:"priority"`
	Summary         string               `json:"summary"`
	SelectionMode   model.SelectionMode  `json:"selection_mode"`
	OptionCount     int                  `json:"option_count"`
	SelectedOptions []string             `json:"selected_options,omitempty"`
	AskedBy         string               `json:"asked_by,omitempty"`
	AnsweredBy      string               `json:"answered_by,omitempty"`
	Tasks           []string             `json:"tasks,omitempty"`
	Milestones      []string             `json:"milestones,omitempty"`
	Strategies      []string             `json:"strategies,omitempty"`
	Glossary        []string             `json:"glossary,omitempty"`
	Decisions       []string             `json:"decisions,omitempty"`
	Tags            []string             `json:"tags"`
	CreatedAt       string               `json:"created_at,omitempty"`
	ChangedAt       string               `json:"changed_at,omitempty"`
	AnsweredAt      string               `json:"answered_at,omitempty"`
	ResolvedAt      string               `json:"resolved_at,omitempty"`
}

// GetDecisionInput holds arguments for get_decision.
type GetDecisionInput struct {
	ID string `json:"id" jsonschema:"required,Decision ID or slug (e.g. 261216-auth-strategy)"`
}

// DecisionOptionDetail represents a structured Decision option returned over MCP.
type DecisionOptionDetail struct {
	ID          string                  `json:"id"`
	Label       string                  `json:"label"`
	Recommended bool                    `json:"recommended,omitzero"`
	Current     bool                    `json:"current,omitzero"`
	Description string                  `json:"description,omitempty"`
	Media       []model.MediaDescriptor `json:"media,omitempty"`
}

// DecisionDetail is the complete Decision representation returned by get_decision and mutations.
type DecisionDetail struct {
	ID                string                  `json:"id"`
	Title             string                  `json:"title"`
	Status            model.DecisionStatus    `json:"status"`
	Priority          model.Priority          `json:"priority"`
	Summary           string                  `json:"summary"`
	SelectionMode     model.SelectionMode     `json:"selection_mode"`
	AskedBy           string                  `json:"asked_by,omitempty"`
	AnsweredBy        string                  `json:"answered_by,omitempty"`
	SelectedOptions   []string                `json:"selected_options,omitempty"`
	Options           []DecisionOptionDetail  `json:"options,omitempty"`
	Tasks             []string                `json:"tasks,omitempty"`
	Milestones        []string                `json:"milestones,omitempty"`
	Strategies        []string                `json:"strategies,omitempty"`
	Glossary          []string                `json:"glossary,omitempty"`
	Decisions         []string                `json:"decisions,omitempty"`
	LinkedByDecisions []string                `json:"linked_by_decisions,omitempty"`
	Tags              []string                `json:"tags"`
	QuestionMedia     []model.MediaDescriptor `json:"question_media,omitempty"`
	Question          string                  `json:"question"`
	Answer            string                  `json:"answer,omitempty"`
	FilePath          string                  `json:"file_path,omitempty"`
	CreatedAt         string                  `json:"created_at,omitempty"`
	ChangedAt         string                  `json:"changed_at,omitempty"`
	AnsweredAt        string                  `json:"answered_at,omitempty"`
	ResolvedAt        string                  `json:"resolved_at,omitempty"`
}

// UpdateDecisionStatusInput holds arguments for update_decision_status.
type UpdateDecisionStatusInput struct {
	ID     string `json:"id" jsonschema:"required,Decision ID or slug"`
	Status string `json:"status" jsonschema:"required,Target lifecycle status: resolved or dismissed (agents cannot set answered)"`
	Note   string `json:"note,omitempty" jsonschema:"Optional note appended to the Answer section"`
}

// DeleteDecisionInput holds arguments for delete_decision.
type DeleteDecisionInput struct {
	ID    string `json:"id" jsonschema:"required,Decision ID or slug"`
	Force bool   `json:"force,omitempty" jsonschema:"Force deletion even if other Decisions link to this decision (removes dangling links)"`
}

func (s *Server) registerDecisionTools() {
	askDescription := "Creates a pending Decision in .jokateko/decisions/ to ask a human a structured question with optional options, Mermaid diagrams, and verified local media."
	if guidance := strings.TrimSpace(s.cfg.Media.AgentGuidance); guidance != "" {
		askDescription += "\n\n" + guidance
	}

	// 1. ask_decision
	mcp.AddTool(s.mcpServer, &mcp.Tool{
		Name:        "ask_decision",
		Description: askDescription,
	}, s.toolAskDecision)

	// 2. list_decisions
	mcp.AddTool(s.mcpServer, &mcp.Tool{
		Name:        "list_decisions",
		Description: "Lists Decisions with compact summaries and optional filters (status, linked entities, tag, priority).",
	}, s.toolListDecisions)

	// 3. get_decision
	mcp.AddTool(s.mcpServer, &mcp.Tool{
		Name:        "get_decision",
		Description: "Fetches a complete Decision including question, options, selection, answer, entity links, and media descriptors.",
	}, s.toolGetDecision)

	// 4. update_decision_status
	mcp.AddTool(s.mcpServer, &mcp.Tool{
		Name:        "update_decision_status",
		Description: "Transitions a Decision to resolved or dismissed and optionally appends a note. Agents cannot set status to answered.",
	}, s.toolUpdateDecisionStatus)

	// 5. delete_decision
	mcp.AddTool(s.mcpServer, &mcp.Tool{
		Name:        "delete_decision",
		Description: "Deletes a Decision file and removes it from the store. Rejects if other Decisions link to it unless force=true.",
	}, s.toolDeleteDecision)
}

func maxBacktickRun(s string) int {
	maxRun, cur := 0, 0
	for i := range len(s) {
		if s[i] == '`' {
			cur++
			maxRun = max(maxRun, cur)
		} else {
			cur = 0
		}
	}
	return maxRun
}

func appendMermaidBlock(markdown, mermaid string) string {
	md := strings.TrimSpace(markdown)
	diagram := strings.TrimSpace(mermaid)
	if diagram == "" {
		return md
	}
	fence := strings.Repeat("`", max(3, maxBacktickRun(diagram)+1))
	block := fence + "mermaid\n" + diagram + "\n" + fence
	if md == "" {
		return block
	}
	return md + "\n\n" + block
}

func (s *Server) attachDecisionMedia(ctx context.Context, location string, items []DecisionMediaInput, attached *[]model.MediaDescriptor) ([]model.MediaDescriptor, error) {
	if len(items) == 0 {
		return nil, nil
	}
	engine := s.svc.Media()
	if engine == nil {
		return nil, errors.New("media engine is not configured")
	}
	out := make([]model.MediaDescriptor, 0, len(items))
	for i, item := range items {
		desc, err := engine.AttachLocalFile(ctx, item.Path, item.Alt, model.VideoPlayType(strings.TrimSpace(item.PlayType)))
		if err != nil {
			return nil, fmt.Errorf("%s[%d]: %w", location, i, err)
		}
		out = append(out, desc)
		if attached != nil {
			*attached = append(*attached, desc)
		}
	}
	return out, nil
}

func toDecisionDetail(d model.Decision) *DecisionDetail {
	var opts []DecisionOptionDetail
	if len(d.Options) > 0 {
		opts = make([]DecisionOptionDetail, len(d.Options))
		for i, o := range d.Options {
			opts[i] = DecisionOptionDetail{
				ID:          o.ID,
				Label:       o.Label,
				Recommended: o.Recommended,
				Current:     o.Current,
				Description: o.Description,
				Media:       o.Media,
			}
		}
	}
	tags := d.Tags
	if tags == nil {
		tags = []string{}
	}
	return &DecisionDetail{
		ID:                d.ID,
		Title:             d.Title,
		Status:            d.Status,
		Priority:          d.Priority,
		Summary:           d.Summary,
		SelectionMode:     d.SelectionMode,
		AskedBy:           d.AskedBy,
		AnsweredBy:        d.AnsweredBy,
		SelectedOptions:   d.SelectedOptions,
		Options:           opts,
		Tasks:             d.Tasks,
		Milestones:        d.Milestones,
		Strategies:        d.Strategies,
		Glossary:          d.Glossary,
		Decisions:         d.Decisions,
		LinkedByDecisions: d.LinkedByDecisions,
		Tags:              tags,
		QuestionMedia:     d.QuestionMedia,
		Question:          d.Question,
		Answer:            d.Answer,
		FilePath:          d.FilePath,
		CreatedAt:         d.CreatedAt,
		ChangedAt:         d.ChangedAt,
		AnsweredAt:        d.AnsweredAt,
		ResolvedAt:        d.ResolvedAt,
	}
}

func toDecisionSummary(d model.Decision) DecisionSummary {
	tags := d.Tags
	if tags == nil {
		tags = []string{}
	}
	return DecisionSummary{
		ID:              d.ID,
		Title:           d.Title,
		Status:          d.Status,
		Priority:        d.Priority,
		Summary:         d.Summary,
		SelectionMode:   d.SelectionMode,
		OptionCount:     len(d.Options),
		SelectedOptions: d.SelectedOptions,
		AskedBy:         d.AskedBy,
		AnsweredBy:      d.AnsweredBy,
		Tasks:           d.Tasks,
		Milestones:      d.Milestones,
		Strategies:      d.Strategies,
		Glossary:        d.Glossary,
		Decisions:       d.Decisions,
		Tags:            tags,
		CreatedAt:       d.CreatedAt,
		ChangedAt:       d.ChangedAt,
		AnsweredAt:      d.AnsweredAt,
		ResolvedAt:      d.ResolvedAt,
	}
}

func (s *Server) toolAskDecision(ctx context.Context, _ *mcp.CallToolRequest, in AskDecisionInput) (*mcp.CallToolResult, *DecisionDetail, error) {
	if err := s.checkMutations(); err != nil {
		return nil, nil, err
	}
	if strings.TrimSpace(in.Question) == "" {
		return nil, nil, errors.New("question is required")
	}

	// Build options without media first so core Decision metadata and entity links
	// are validated before attaching or copying any local media files.
	options := make([]model.DecisionOption, len(in.Options))
	for i, opt := range in.Options {
		options[i] = model.DecisionOption{
			ID:          opt.ID,
			Label:       opt.Label,
			Recommended: opt.Recommended,
			Current:     opt.Current,
			Description: appendMermaidBlock(opt.Description, opt.Mermaid),
		}
	}

	newDec := service.NewDecision{
		Title:         in.Title,
		Status:        model.DecisionStatusPending,
		Priority:      model.Priority(in.Priority),
		Summary:       in.Summary,
		SelectionMode: model.SelectionMode(in.SelectionMode),
		AskedBy:       in.AskedBy,
		Options:       options,
		Tasks:         in.Tasks,
		Milestones:    in.Milestones,
		Strategies:    in.Strategies,
		Glossary:      in.Glossary,
		Decisions:     in.Decisions,
		Tags:          in.Tags,
		Question:      appendMermaidBlock(in.Question, in.Mermaid),
	}

	if err := s.svc.ValidateNewDecision(ctx, newDec); err != nil {
		return nil, nil, err
	}

	// Roll back any newly attached media (managed copies or external RAM entries)
	// if a subsequent attachment or CreateDecision fails.
	var (
		attached  []model.MediaDescriptor
		committed bool
	)
	defer func() {
		if committed || len(attached) == 0 || s.svc.Media() == nil {
			return
		}
		for _, desc := range attached {
			if _, referenced := s.store.FindDecisionMedia(ctx, desc.ID); !referenced {
				s.svc.Media().ForgetExternal(desc.ID)
				_ = s.svc.Media().RemoveManagedFile(desc.ID)
			}
		}
	}()

	questionMedia, err := s.attachDecisionMedia(ctx, "media", in.Media, &attached)
	if err != nil {
		return nil, nil, err
	}
	newDec.QuestionMedia = questionMedia

	for i, opt := range in.Options {
		optMedia, err := s.attachDecisionMedia(ctx, fmt.Sprintf("options[%d].media", i), opt.Media, &attached)
		if err != nil {
			return nil, nil, err
		}
		newDec.Options[i].Media = optMedia
	}

	dec, err := s.svc.CreateDecision(ctx, newDec)
	if err != nil {
		return nil, nil, err
	}
	committed = true
	return nil, toDecisionDetail(dec), nil
}

func (s *Server) toolListDecisions(ctx context.Context, _ *mcp.CallToolRequest, in ListDecisionsInput) (*mcp.CallToolResult, []DecisionSummary, error) {
	filter := model.DecisionFilter{
		Status:    model.DecisionStatus(strings.TrimSpace(in.Status)),
		Task:      strings.TrimSpace(in.Task),
		Milestone: strings.TrimSpace(in.Milestone),
		Strategy:  strings.TrimSpace(in.Strategy),
		Glossary:  strings.TrimSpace(in.Glossary),
		Decision:  strings.TrimSpace(in.Decision),
		Tag:       strings.TrimSpace(in.Tag),
		Priority:  model.Priority(strings.TrimSpace(in.Priority)),
	}
	decisions, err := s.store.ListDecisions(ctx, filter)
	if err != nil {
		return nil, nil, fmt.Errorf("failed to list decisions: %w", err)
	}

	summaries := make([]DecisionSummary, 0, len(decisions))
	for _, d := range decisions {
		summaries = append(summaries, toDecisionSummary(d))
	}
	return nil, summaries, nil
}

func (s *Server) toolGetDecision(ctx context.Context, _ *mcp.CallToolRequest, in GetDecisionInput) (*mcp.CallToolResult, *DecisionDetail, error) {
	id, err := requireID(in.ID, "decision")
	if err != nil {
		return nil, nil, err
	}
	dec, err := s.svc.GetDecision(ctx, id)
	if err != nil {
		return nil, nil, err
	}
	return nil, toDecisionDetail(dec), nil
}

func (s *Server) toolUpdateDecisionStatus(ctx context.Context, _ *mcp.CallToolRequest, in UpdateDecisionStatusInput) (*mcp.CallToolResult, *DecisionDetail, error) {
	if err := s.checkMutations(); err != nil {
		return nil, nil, err
	}
	id, err := requireID(in.ID, "decision")
	if err != nil {
		return nil, nil, err
	}
	status := model.DecisionStatus(strings.TrimSpace(in.Status))
	if status == model.DecisionStatusPending {
		return nil, nil, fmt.Errorf("invalid decision status %q; expected resolved or dismissed", status)
	}

	dec, err := s.svc.UpdateDecisionStatus(ctx, id, status, in.Note, false)
	if err != nil {
		return nil, nil, err
	}
	return nil, toDecisionDetail(dec), nil
}

func (s *Server) toolDeleteDecision(ctx context.Context, _ *mcp.CallToolRequest, in DeleteDecisionInput) (*mcp.CallToolResult, *DeleteEntityOutput, error) {
	if err := s.checkMutations(); err != nil {
		return nil, nil, err
	}
	id, err := requireID(in.ID, "decision")
	if err != nil {
		return nil, nil, err
	}
	if err := s.svc.DeleteDecision(ctx, id, in.Force); err != nil {
		return nil, nil, err
	}
	return nil, &DeleteEntityOutput{
		Success: true,
		ID:      id,
		Message: fmt.Sprintf("Decision %q deleted successfully", id),
	}, nil
}
