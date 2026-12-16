package mcp

import (
	"context"
	"fmt"
	"strings"

	"github.com/RJuho/jokateko/internal/model"
	"github.com/RJuho/jokateko/internal/service"
	"github.com/RJuho/jokateko/internal/store"
	"github.com/modelcontextprotocol/go-sdk/mcp"
)

// originAndUnreadMiddleware tags every MCP request context with service.OriginMCP
// so agent writes never enter the human change feed, and appends a compact one-line
// TextContent notice to successful tool results when answered decisions or unread
// human changes exist. StructuredContent is never modified.
func (s *Server) originAndUnreadMiddleware(next mcp.MethodHandler) mcp.MethodHandler {
	return func(ctx context.Context, method string, req mcp.Request) (mcp.Result, error) {
		ctx = service.WithOrigin(ctx, service.OriginMCP)

		res, err := next(ctx, method, req)
		if err != nil || method != "tools/call" {
			return res, err
		}

		toolName := calledToolName(req)
		if toolName == "get_unread_changes" || toolName == "acknowledge_changes" {
			return res, nil
		}

		ctr, ok := res.(*mcp.CallToolResult)
		if !ok || ctr == nil || ctr.IsError {
			return res, nil
		}

		if notice := s.buildUnreadNotice(ctx); notice != "" {
			ctr.Content = append(ctr.Content, &mcp.TextContent{Text: notice})
		}
		return ctr, nil
	}
}

func calledToolName(req mcp.Request) string {
	if req == nil || !mcp.HasParams(req) {
		return ""
	}
	switch p := req.GetParams().(type) {
	case *mcp.CallToolParamsRaw:
		return p.Name
	case *mcp.CallToolParams:
		return p.Name
	default:
		return ""
	}
}

func (s *Server) buildUnreadNotice(ctx context.Context) string {
	if s.store == nil {
		return ""
	}

	answered, _ := s.store.ListDecisions(ctx, model.DecisionFilter{
		Status: model.DecisionStatusAnswered,
	})
	summary, _ := s.store.GetUnreadChangeSummary(ctx, store.DefaultChangeConsumer, 3)

	if len(answered) == 0 && summary.Count == 0 {
		return ""
	}

	var parts []string
	if n := len(answered); n > 0 {
		samples := make([]string, 0, min(n, 3))
		for i := range min(n, 3) {
			samples = append(samples, answered[i].ID)
		}
		label := "answered decision"
		if n != 1 {
			label = "answered decisions"
		}
		detail := strings.Join(samples, ", ")
		if n > len(samples) {
			detail += fmt.Sprintf(", +%d more", n-len(samples))
		}
		parts = append(parts, fmt.Sprintf("%d %s (%s)", n, label, detail))
	}

	if n := summary.Count; n > 0 {
		samples := make([]string, 0, len(summary.Recent))
		for _, ch := range summary.Recent {
			samples = append(samples, fmt.Sprintf("%s: %s", ch.Event, ch.EntityID))
		}
		label := "unread human change"
		if n != 1 {
			label = "unread human changes"
		}
		if len(samples) > 0 {
			detail := strings.Join(samples, ", ")
			if n > len(samples) {
				detail += fmt.Sprintf(", +%d more", n-len(samples))
			}
			parts = append(parts, fmt.Sprintf("%d %s (%s)", n, label, detail))
		} else {
			parts = append(parts, fmt.Sprintf("%d %s", n, label))
		}
	}

	return fmt.Sprintf("[Jokateko Notice] %s. Call get_unread_changes to inspect.", strings.Join(parts, " and "))
}
