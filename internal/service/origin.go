package service

import "context"

// Origin identifies the actor surface that initiated a mutation.
type Origin string

const (
	// OriginUI marks mutations initiated by a human through the Web UI or REST API.
	OriginUI Origin = "ui"
	// OriginMCP marks mutations initiated by an AI agent through the MCP server.
	OriginMCP Origin = "mcp"
	// OriginFS marks live external changes detected by the filesystem watcher.
	OriginFS Origin = "fs"
)

type originContextKey struct{}

// WithOrigin attaches origin to ctx so service mutations can attribute changes.
func WithOrigin(ctx context.Context, origin Origin) context.Context {
	if ctx == nil {
		ctx = context.Background()
	}
	return context.WithValue(ctx, originContextKey{}, origin)
}

// OriginFromContext extracts the mutation Origin from ctx, or "" when unset.
func OriginFromContext(ctx context.Context) Origin {
	if ctx == nil {
		return ""
	}
	origin, _ := ctx.Value(originContextKey{}).(Origin)
	return origin
}
