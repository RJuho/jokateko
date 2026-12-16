package mcp

import (
	"cmp"
	"context"
	"fmt"
	"strings"

	"github.com/RJuho/jokateko/internal/model"
	"github.com/RJuho/jokateko/internal/store"
	"github.com/modelcontextprotocol/go-sdk/mcp"
)

// --- Human Change Feed Tool Input / Output Models ---

// GetUnreadChangesInput holds arguments for get_unread_changes.
type GetUnreadChangesInput struct {
	SinceSeq   *int64 `json:"since_seq,omitempty" jsonschema:"Optional sequence watermark to read changes after (overrides consumer cursor when provided)"`
	Consumer   string `json:"consumer,omitempty" jsonschema:"Optional consumer cursor name (default: default)"`
	EntityType string `json:"entity_type,omitempty" jsonschema:"Optional entity type filter (decision, task, milestone, strategy, glossary)"`
	Ack        bool   `json:"ack,omitempty" jsonschema:"When true, advance the consumer cursor after reading"`
}

// AnsweredDecisionSummary is a compact view of an answered Decision waiting for agent action.
type AnsweredDecisionSummary struct {
	ID              string         `json:"id"`
	Title           string         `json:"title"`
	Priority        model.Priority `json:"priority"`
	Summary         string         `json:"summary"`
	SelectedOptions []string       `json:"selected_options,omitempty"`
	Answer          string         `json:"answer,omitempty"`
	AnsweredBy      string         `json:"answered_by,omitempty"`
	AnsweredAt      string         `json:"answered_at,omitempty"`
	Tasks           []string       `json:"tasks,omitempty"`
	Milestones      []string       `json:"milestones,omitempty"`
}

// UnreadChangesOutput is returned by get_unread_changes.
type UnreadChangesOutput struct {
	AnsweredDecisions      []AnsweredDecisionSummary `json:"answered_decisions"`
	AnsweredDecisionsCount int                       `json:"answered_decisions_count"`
	Changes                []store.ChangeEntry       `json:"changes"`
	UnreadCount            int                       `json:"unread_count"`
	LatestSeq              int64                     `json:"latest_seq"`
	Consumer               string                    `json:"consumer"`
}

// AcknowledgeChangesInput holds arguments for acknowledge_changes.
type AcknowledgeChangesInput struct {
	UpToSeq  *int64 `json:"up_to_seq,omitempty" jsonschema:"Sequence number to acknowledge up to (omit to acknowledge up to latest_seq)"`
	Consumer string `json:"consumer,omitempty" jsonschema:"Optional consumer cursor name (default: default)"`
}

// AcknowledgeChangesOutput is returned by acknowledge_changes.
type AcknowledgeChangesOutput struct {
	Consumer        string `json:"consumer"`
	AcknowledgedSeq int64  `json:"acknowledged_seq"`
}

func (s *Server) registerChangeTools() {
	// 1. get_unread_changes (read-only / in-memory cursor; allowed even when allow_mutations = false)
	mcp.AddTool(s.mcpServer, &mcp.Tool{
		Name:        "get_unread_changes",
		Description: "Returns all answered Decisions awaiting resolution and unread human changes from the Web UI or filesystem.",
	}, s.toolGetUnreadChanges)

	// 2. acknowledge_changes (in-memory cursor only; allowed even when allow_mutations = false)
	mcp.AddTool(s.mcpServer, &mcp.Tool{
		Name:        "acknowledge_changes",
		Description: "Advances the in-memory unread change watermark for a consumer without writing to disk.",
	}, s.toolAcknowledgeChanges)
}

func (s *Server) toolGetUnreadChanges(ctx context.Context, _ *mcp.CallToolRequest, in GetUnreadChangesInput) (*mcp.CallToolResult, *UnreadChangesOutput, error) {
	consumer := cmp.Or(strings.TrimSpace(in.Consumer), store.DefaultChangeConsumer)

	answered, err := s.store.ListDecisions(ctx, model.DecisionFilter{
		Status: model.DecisionStatusAnswered,
	})
	if err != nil {
		return nil, nil, fmt.Errorf("failed to list answered decisions: %w", err)
	}

	answeredSummaries := make([]AnsweredDecisionSummary, 0, len(answered))
	for _, d := range answered {
		answeredSummaries = append(answeredSummaries, AnsweredDecisionSummary{
			ID:              d.ID,
			Title:           d.Title,
			Priority:        d.Priority,
			Summary:         d.Summary,
			SelectedOptions: d.SelectedOptions,
			Answer:          d.Answer,
			AnsweredBy:      d.AnsweredBy,
			AnsweredAt:      d.AnsweredAt,
			Tasks:           d.Tasks,
			Milestones:      d.Milestones,
		})
	}

	changes, latestSeq, err := s.store.ListUnreadChanges(ctx, consumer, in.SinceSeq, in.EntityType)
	if err != nil {
		return nil, nil, fmt.Errorf("failed to list unread changes: %w", err)
	}

	if in.Ack {
		var ackTarget *int64
		if latestSeq > 0 {
			ackTarget = &latestSeq
		}
		if _, err := s.store.AcknowledgeChanges(ctx, consumer, ackTarget); err != nil {
			return nil, nil, fmt.Errorf("failed to acknowledge changes: %w", err)
		}
	}

	return nil, &UnreadChangesOutput{
		AnsweredDecisions:      answeredSummaries,
		AnsweredDecisionsCount: len(answeredSummaries),
		Changes:                changes,
		UnreadCount:            len(changes),
		LatestSeq:              latestSeq,
		Consumer:               consumer,
	}, nil
}

func (s *Server) toolAcknowledgeChanges(ctx context.Context, _ *mcp.CallToolRequest, in AcknowledgeChangesInput) (*mcp.CallToolResult, *AcknowledgeChangesOutput, error) {
	consumer := cmp.Or(strings.TrimSpace(in.Consumer), store.DefaultChangeConsumer)

	ackSeq, err := s.store.AcknowledgeChanges(ctx, consumer, in.UpToSeq)
	if err != nil {
		return nil, nil, fmt.Errorf("failed to acknowledge changes: %w", err)
	}

	return nil, &AcknowledgeChangesOutput{
		Consumer:        consumer,
		AcknowledgedSeq: ackSeq,
	}, nil
}
