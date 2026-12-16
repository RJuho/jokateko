package mcp

import (
	"context"
	"fmt"

	"github.com/RJuho/jokateko/internal/model"
	"github.com/RJuho/jokateko/internal/store"
	"github.com/modelcontextprotocol/go-sdk/mcp"
)

type GetBoardStateInput struct{}

type BoardColumnSummary struct {
	ID            string `json:"id"`
	Name          string `json:"name"`
	Color         string `json:"color"`
	Count         int    `json:"count"`
	HandledBy     string `json:"handled_by,omitempty"`
	Instructions  string `json:"instructions,omitempty"`
	SortBy        string `json:"sort_by,omitempty"`
	SortDirection string `json:"sort_direction,omitempty"`
}

type BoardSummaryOutput struct {
	ProjectName       string               `json:"project_name"`
	Columns           []BoardColumnSummary `json:"columns"`
	PendingDecisions  int                  `json:"pending_decisions"`
	AnsweredDecisions int                  `json:"answered_decisions"`
	UnreadChanges     int                  `json:"unread_changes"`
}

func (s *Server) registerBoardTools() {
	// 1. get_board_state
	mcp.AddTool(s.mcpServer, &mcp.Tool{
		Name:        "get_board_state",
		Description: "Returns Kanban workflow column hierarchy, aggregated task counts, and Decision/unread-change counts.",
	}, s.toolGetBoardState)
}

func (s *Server) toolGetBoardState(ctx context.Context, _ *mcp.CallToolRequest, _ GetBoardStateInput) (*mcp.CallToolResult, *BoardSummaryOutput, error) {
	cols := s.cfg.Columns()

	board, err := s.store.GetBoardState(ctx, s.cfg.Project.Name, cols, model.FilterCriteria{})
	if err != nil {
		return nil, nil, fmt.Errorf("failed to get board state: %w", err)
	}

	decisionCounts, err := s.store.CountDecisionsByStatus(ctx)
	if err != nil {
		return nil, nil, fmt.Errorf("failed to count decisions: %w", err)
	}

	unreadSummary, err := s.store.GetUnreadChangeSummary(ctx, store.DefaultChangeConsumer, 0)
	if err != nil {
		return nil, nil, fmt.Errorf("failed to count unread changes: %w", err)
	}

	colSummaries := make([]BoardColumnSummary, 0, len(board.Columns))
	for _, c := range board.Columns {
		colSummaries = append(colSummaries, BoardColumnSummary{
			ID:            c.ID,
			Name:          c.Name,
			Color:         c.Color,
			Count:         c.Count,
			HandledBy:     c.HandledBy,
			Instructions:  c.Instructions,
			SortBy:        c.SortBy,
			SortDirection: c.SortDirection,
		})
	}

	return nil, &BoardSummaryOutput{
		ProjectName:       board.ProjectName,
		Columns:           colSummaries,
		PendingDecisions:  decisionCounts[model.DecisionStatusPending],
		AnsweredDecisions: decisionCounts[model.DecisionStatusAnswered],
		UnreadChanges:     unreadSummary.Count,
	}, nil
}
