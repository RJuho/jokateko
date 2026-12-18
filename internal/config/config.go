// Package config provides configuration data structures, defaults, TOML loading,
// environment overrides, and schema validation for Jokateko.
package config

import (
	"path/filepath"
	"slices"
	"strings"

	"github.com/RJuho/jokateko/internal/model"
)

// CurrentVersion is the currently supported configuration schema version.
const CurrentVersion = "0"

// Config is the root configuration structure loaded from .jokateko/config.toml.
type Config struct {
	Version      string                 `toml:"version"`
	Project      ProjectConfig          `toml:"project"`
	Paths        PathsConfig            `toml:"paths"`
	Server       ServerConfig           `toml:"server"`
	Board        BoardConfig            `toml:"board"`
	Priorities   []model.PriorityConfig `toml:"priorities"`
	Strategies   StrategiesConfig       `toml:"strategies"`
	Tags         TagsConfig             `toml:"tags"`
	Media        MediaConfig            `toml:"media"`
	MCP          MCPConfig              `toml:"mcp"`
	P2P          P2PConfig              `toml:"p2p"`
	Translations map[string]string      `toml:"translations"`
}

// IsTaskEditable reports whether a task in the given status is permitted
// to have its full specification/body edited.
func (c *Config) IsTaskEditable(status string) bool {
	status = strings.TrimSpace(status)
	if c == nil || len(c.Board.EditableStates) == 0 {
		return status == "backlog"
	}
	return slices.Contains(c.Board.EditableStates, status)
}

// IsTaskCreatable reports whether a task can be newly created in the given status.
func (c *Config) IsTaskCreatable(status string) bool {
	status = strings.TrimSpace(status)
	if c == nil || len(c.Board.CreatableStates) == 0 {
		return status == "backlog"
	}
	return slices.Contains(c.Board.CreatableStates, status)
}

// DefaultCreateState returns the configured default column status for newly created tasks.
func (c *Config) DefaultCreateState() string {
	if c == nil || strings.TrimSpace(c.Board.DefaultCreateState) == "" {
		return "backlog"
	}
	return strings.TrimSpace(c.Board.DefaultCreateState)
}

// StrategiesConfig specifies configuration for architectural guidelines and progressive disclosure tiers.
type StrategiesConfig struct {
	Tiers []model.TierConfig `toml:"tiers" json:"tiers"`
}

// ProjectConfig specifies project-level descriptive metadata.
type ProjectConfig struct {
	Name        string `toml:"name"`
	Description string `toml:"description"`
	// Locale is an optional BCP 47 language tag (e.g. "fi-FI") for dates,
	// weekday and month names in the Web UI. Empty uses the browser locale.
	Locale string `toml:"locale"`
}

// PathsConfig specifies directory paths for storage and static export.
type PathsConfig struct {
	Tasks      string `toml:"tasks"`
	Milestones string `toml:"milestones"`
	Strategies string `toml:"strategies"`
	Glossary   string `toml:"glossary"`
	Decisions  string `toml:"decisions"`
	Media      string `toml:"media"`
	Export     string `toml:"export"`
}

// ServerConfig specifies settings for the local HTTP daemon and Web UI.
type ServerConfig struct {
	Host        string               `toml:"host"`
	Port        int                  `toml:"port"`
	OpenBrowser bool                 `toml:"open_browser"`
	Security    ServerSecurityConfig `toml:"security"`
}

// ServerSecurityConfig configures CORS and Content-Security-Policy headers.
type ServerSecurityConfig struct {
	CORSEnabled        bool      `toml:"cors_enabled"`
	CORSAllowedOrigins []string  `toml:"cors_allowed_origins"`
	CSP                CSPConfig `toml:"csp"`
}

// CSPConfig specifies Content-Security-Policy header rules.
type CSPConfig struct {
	Enabled      bool     `toml:"enabled"`
	DefaultSrc   []string `toml:"default_src"`
	ScriptSrc    []string `toml:"script_src"`
	StyleSrc     []string `toml:"style_src"`
	StyleSrcElem []string `toml:"style_src_elem"`
	StyleSrcAttr []string `toml:"style_src_attr"`
	ImgSrc       []string `toml:"img_src"`
	MediaSrc     []string `toml:"media_src"`
	ConnectSrc   []string `toml:"connect_src"`
	FontSrc      []string `toml:"font_src"`
}

// BoardConfig defines the Kanban workflow columns and task editing permissions.
type BoardConfig struct {
	Columns            []ColumnConfig `toml:"columns" json:"columns"`
	EditableStates     []string       `toml:"editable_states" json:"editable_states"`
	CreatableStates    []string       `toml:"creatable_states" json:"creatable_states"`
	DefaultCreateState string         `toml:"default_create_state" json:"default_create_state"`
}

// ColumnConfig specifies a single workflow column.
type ColumnConfig struct {
	ID            string `toml:"id" json:"id"`
	Name          string `toml:"name" json:"name"`
	Color         string `toml:"color" json:"color"`
	HandledBy     string `toml:"handled_by,omitempty" json:"handled_by,omitempty"`
	Instructions  string `toml:"instructions,omitempty" json:"instructions,omitempty"`
	SortBy        string `toml:"sort_by,omitempty" json:"sort_by,omitempty"`
	SortDirection string `toml:"sort_direction,omitempty" json:"sort_direction,omitempty"`
}

// TagsConfig specifies controlled tag vocabulary rules.
type TagsConfig struct {
	Allowed        []string `toml:"allowed"`
	EnforceAllowed bool     `toml:"enforce_allowed"`
}

// MediaConfig configures limits, safe MIME types, source directory rules, and
// agent guidance for read-only media serving in Decisions.
type MediaConfig struct {
	MaxImageBytes        int64    `toml:"max_image_bytes"`
	MaxVideoBytes        int64    `toml:"max_video_bytes"`
	AllowedMIMETypes     []string `toml:"allowed_mime_types"`
	AllowedSourceDirs    []string `toml:"allowed_source_dirs"`
	AllowGitWorktrees    bool     `toml:"allow_git_worktrees"`
	MissingMediaSeverity string   `toml:"missing_media_severity"`
	AgentGuidance        string   `toml:"agent_guidance"`
}

var safeMediaMIMETypes = []string{
	"image/png",
	"image/jpeg",
	"image/webp",
	"image/gif",
	"video/mp4",
	"video/webm",
}

// SafeMediaMIMETypes returns a copy of the hardcoded safe MIME allowlist for
// Decisions media serving.
func SafeMediaMIMETypes() []string {
	return slices.Clone(safeMediaMIMETypes)
}

// IsSafeMediaMIME reports whether mimeType is in the hardcoded safe media
// allowlist. Input is trimmed and compared case-insensitively.
func IsSafeMediaMIME(mimeType string) bool {
	return slices.Contains(safeMediaMIMETypes, strings.ToLower(strings.TrimSpace(mimeType)))
}

// MCPConfig defines Model Context Protocol settings for AI agents.
type MCPConfig struct {
	// Enabled serves /api/mcp and allows `jokateko mcp`; false turns both off.
	Enabled        bool   `toml:"enabled"`
	AllowMutations bool   `toml:"allow_mutations"`
	Instructions   string `toml:"instructions"`
}

// P2PConfig defines WebRTC P2P remote access, signaling, and Web Push settings.
type P2PConfig struct {
	Enabled      bool               `toml:"enabled"`
	STUNServers  []string           `toml:"stun_servers"`
	TURNServers  []TURNServerConfig `toml:"turn_servers"`
	SignalingURL string             `toml:"signaling_url"`
	PushEnabled  bool               `toml:"push_enabled"`
	PushSubject  string             `toml:"push_subject"`
}

// TURNServerConfig configures an optional TURN relay server.
// Secrets are never stored in config.toml; CredentialEnv names the environment variable holding the credential.
type TURNServerConfig struct {
	URLs          []string `toml:"urls"`
	Username      string   `toml:"username"`
	CredentialEnv string   `toml:"credential_env"`
}

// Dirs holds the absolute entity directory paths of a workspace.
// Media stays empty when no repository media path is configured.
type Dirs struct {
	Tasks      string
	Milestones string
	Strategies string
	Glossary   string
	Decisions  string
	Media      string
}

// All returns the Markdown entity directories in a stable order.
// Optional binary Media is excluded because it is not watched as Markdown.
func (d Dirs) All() []string {
	return []string{d.Tasks, d.Milestones, d.Strategies, d.Glossary, d.Decisions}
}

// ResolveDirs returns the configured entity directories resolved against workspaceDir.
// Absolute paths are kept as-is. Media stays empty when Paths.Media is blank.
func (c *Config) ResolveDirs(workspaceDir string) Dirs {
	resolve := func(p string) string {
		if filepath.IsAbs(p) {
			return filepath.Clean(p)
		}
		return filepath.Join(workspaceDir, p)
	}
	var mediaDir string
	if trimmed := strings.TrimSpace(c.Paths.Media); trimmed != "" {
		mediaDir = resolve(trimmed)
	}
	return Dirs{
		Tasks:      resolve(c.Paths.Tasks),
		Milestones: resolve(c.Paths.Milestones),
		Strategies: resolve(c.Paths.Strategies),
		Glossary:   resolve(c.Paths.Glossary),
		Decisions:  resolve(c.Paths.Decisions),
		Media:      mediaDir,
	}
}

// Columns returns the board columns as model columns, in configured order.
func (c *Config) Columns() []model.Column {
	cols := make([]model.Column, 0, len(c.Board.Columns))
	for _, col := range c.Board.Columns {
		cols = append(cols, model.Column{
			ID:            col.ID,
			Name:          col.Name,
			Color:         col.Color,
			HandledBy:     col.HandledBy,
			Instructions:  col.Instructions,
			SortBy:        col.SortBy,
			SortDirection: col.SortDirection,
		})
	}
	return cols
}
