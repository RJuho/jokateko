package config

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"

	"github.com/RJuho/jokateko/internal/model"
	"github.com/pelletier/go-toml/v2"
)

const (
	// EnvConfigPath overrides the default configuration file location.
	EnvConfigPath = "JOKATEKO_CONFIG"

	// EnvHost overrides the server binding host.
	EnvHost = "JOKATEKO_HOST"

	// EnvPort overrides the server listening port.
	EnvPort = "JOKATEKO_PORT"

	// EnvP2PEnabled overrides [p2p] enabled ("true", "1", "false", "0").
	EnvP2PEnabled = "JOKATEKO_P2P_ENABLED"

	// EnvP2PSignalingURL overrides [p2p] signaling_url.
	EnvP2PSignalingURL = "JOKATEKO_P2P_SIGNALING_URL"
)

// Load reads and parses the Jokateko configuration from disk.
// If the configuration file does not exist, it returns the compiled-in default configuration.
// If a configuration file only specifies a subset of settings (e.g. only project name or port),
// all omitted fields automatically retain their standard compiled-in default values.
// Runtime environment variables (JOKATEKO_CONFIG, JOKATEKO_HOST, JOKATEKO_PORT) are applied last.
func Load(rootPath string) (*Config, error) {
	configPath := resolveConfigPath(rootPath)

	cfg := Default(rootPath)

	data, err := os.ReadFile(configPath)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			// Graceful fallback: return defaults with environment overrides applied
			applyEnvOverrides(cfg)
			if valErr := Validate(cfg, rootPath); valErr != nil {
				return nil, fmt.Errorf("default configuration failed validation: %w", valErr)
			}
			return cfg, nil
		}
		return nil, fmt.Errorf("failed to read configuration file %q: %w", configPath, err)
	}

	var raw rawConfig
	if err := toml.Unmarshal(data, &raw); err != nil {
		return nil, fmt.Errorf("CFG-001: failed to parse TOML configuration from %q: %w", configPath, err)
	}

	// Merge provided non-nil fields on top of defaults
	mergeConfig(cfg, &raw)

	// Apply runtime environment variable overrides
	applyEnvOverrides(cfg)

	if err := Validate(cfg, rootPath); err != nil {
		return nil, err
	}

	return cfg, nil
}

// resolveConfigPath determines the active configuration file path.
func resolveConfigPath(rootPath string) string {
	if envPath := strings.TrimSpace(os.Getenv(EnvConfigPath)); envPath != "" {
		return envPath
	}
	dotPath := filepath.Join(rootPath, ".jokateko", "config.toml")
	if _, err := os.Stat(dotPath); err == nil {
		return dotPath
	}
	rootConfig := filepath.Join(rootPath, "config.toml")
	if _, err := os.Stat(rootConfig); err == nil {
		return rootConfig
	}
	return dotPath
}

// applyEnvOverrides applies runtime environment variable overrides.
func applyEnvOverrides(cfg *Config) {
	if host := strings.TrimSpace(os.Getenv(EnvHost)); host != "" {
		cfg.Server.Host = host
	}

	if portStr := strings.TrimSpace(os.Getenv(EnvPort)); portStr != "" {
		if port, err := strconv.Atoi(portStr); err == nil {
			cfg.Server.Port = port
		}
	}

	if p2pEnabled := strings.ToLower(strings.TrimSpace(os.Getenv(EnvP2PEnabled))); p2pEnabled != "" {
		switch p2pEnabled {
		case "true", "1":
			cfg.P2P.Enabled = true
		case "false", "0":
			cfg.P2P.Enabled = false
		}
	}

	if sigURL, ok := os.LookupEnv(EnvP2PSignalingURL); ok {
		cfg.P2P.SignalingURL = strings.TrimSpace(sigURL)
	}
}

// rawConfig represents the optional unmarshaled TOML structure where fields
// are pointers or slices to distinguish between omitted fields vs explicit values.
type rawConfig struct {
	Version      *string                `toml:"version"`
	Name         *string                `toml:"name"`        // Optional top-level alias for project.name
	Description  *string                `toml:"description"` // Optional top-level alias for project.description
	Project      *rawProjectConfig      `toml:"project"`
	Paths        *rawPathsConfig        `toml:"paths"`
	Server       *rawServerConfig       `toml:"server"`
	Board        *rawBoardConfig        `toml:"board"`
	Priorities   []model.PriorityConfig `toml:"priorities"`
	Strategies   *rawStrategiesConfig   `toml:"strategies"`
	Tiers        []model.TierConfig     `toml:"tiers"`
	Tags         *rawTagsConfig         `toml:"tags"`
	Media        *rawMediaConfig        `toml:"media"`
	MCP          *rawMCPConfig          `toml:"mcp"`
	P2P          *rawP2PConfig          `toml:"p2p"`
	Translations map[string]string      `toml:"translations"`
}

type rawProjectConfig struct {
	Name        *string `toml:"name"`
	Description *string `toml:"description"`
	Locale      *string `toml:"locale"`
}

type rawPathsConfig struct {
	Tasks      *string `toml:"tasks"`
	Milestones *string `toml:"milestones"`
	Strategies *string `toml:"strategies"`
	Glossary   *string `toml:"glossary"`
	Decisions  *string `toml:"decisions"`
	Media      *string `toml:"media"`
	Export     *string `toml:"export"`
}

type rawServerConfig struct {
	Host        *string                  `toml:"host"`
	Port        *int                     `toml:"port"`
	OpenBrowser *bool                    `toml:"open_browser"`
	Security    *rawServerSecurityConfig `toml:"security"`
}

type rawServerSecurityConfig struct {
	CORSEnabled        *bool         `toml:"cors_enabled"`
	CORSAllowedOrigins []string      `toml:"cors_allowed_origins"`
	CSP                *rawCSPConfig `toml:"csp"`
}

type rawCSPConfig struct {
	Enabled      *bool    `toml:"enabled"`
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

type rawBoardConfig struct {
	Columns            []ColumnConfig         `toml:"columns"`
	EditableStates     []string               `toml:"editable_states"`
	CreatableStates    []string               `toml:"creatable_states"`
	DefaultCreateState *string                `toml:"default_create_state"`
	Priorities         []model.PriorityConfig `toml:"priorities"`
}

type rawStrategiesConfig struct {
	Tiers []model.TierConfig `toml:"tiers"`
}

type rawTagsConfig struct {
	Allowed        []string `toml:"allowed"`
	EnforceAllowed *bool    `toml:"enforce_allowed"`
}

type rawMediaConfig struct {
	MaxImageBytes        *int64    `toml:"max_image_bytes"`
	MaxVideoBytes        *int64    `toml:"max_video_bytes"`
	AllowedMIMETypes     *[]string `toml:"allowed_mime_types"`
	AllowedSourceDirs    *[]string `toml:"allowed_source_dirs"`
	AllowGitWorktrees    *bool     `toml:"allow_git_worktrees"`
	MissingMediaSeverity *string   `toml:"missing_media_severity"`
	AgentGuidance        *string   `toml:"agent_guidance"`
}

type rawMCPConfig struct {
	Enabled        *bool   `toml:"enabled"`
	AllowMutations *bool   `toml:"allow_mutations"`
	Instructions   *string `toml:"instructions"`
}

type rawP2PConfig struct {
	Enabled      *bool               `toml:"enabled"`
	STUNServers  *[]string           `toml:"stun_servers"`
	TURNServers  *[]TURNServerConfig `toml:"turn_servers"`
	SignalingURL *string             `toml:"signaling_url"`
	PushEnabled  *bool               `toml:"push_enabled"`
	PushSubject  *string             `toml:"push_subject"`
}

// mergeConfig overlays explicit values from rawConfig onto target,
// ensuring any omitted fields preserve their default values.
func mergeConfig(target *Config, raw *rawConfig) {
	if raw == nil {
		return
	}

	if raw.Version != nil && *raw.Version != "" {
		target.Version = *raw.Version
	}

	// Project section & top-level name/description aliases
	if raw.Project != nil {
		if raw.Project.Name != nil && *raw.Project.Name != "" {
			target.Project.Name = *raw.Project.Name
		}
		if raw.Project.Description != nil && *raw.Project.Description != "" {
			target.Project.Description = *raw.Project.Description
		}
		if raw.Project.Locale != nil {
			target.Project.Locale = strings.TrimSpace(*raw.Project.Locale)
		}
	}
	if raw.Name != nil && *raw.Name != "" && (raw.Project == nil || raw.Project.Name == nil) {
		target.Project.Name = *raw.Name
	}
	if raw.Description != nil && *raw.Description != "" && (raw.Project == nil || raw.Project.Description == nil) {
		target.Project.Description = *raw.Description
	}

	// Paths section
	if raw.Paths != nil {
		if raw.Paths.Tasks != nil && *raw.Paths.Tasks != "" {
			target.Paths.Tasks = *raw.Paths.Tasks
		}
		if raw.Paths.Milestones != nil && *raw.Paths.Milestones != "" {
			target.Paths.Milestones = *raw.Paths.Milestones
		}
		if raw.Paths.Strategies != nil && *raw.Paths.Strategies != "" {
			target.Paths.Strategies = *raw.Paths.Strategies
		}
		if raw.Paths.Glossary != nil && *raw.Paths.Glossary != "" {
			target.Paths.Glossary = *raw.Paths.Glossary
		}
		if raw.Paths.Decisions != nil && *raw.Paths.Decisions != "" {
			target.Paths.Decisions = *raw.Paths.Decisions
		}
		if raw.Paths.Media != nil {
			target.Paths.Media = strings.TrimSpace(*raw.Paths.Media)
		}
		if raw.Paths.Export != nil && *raw.Paths.Export != "" {
			target.Paths.Export = *raw.Paths.Export
		}
	}

	// Server section
	if raw.Server != nil {
		if raw.Server.Host != nil && *raw.Server.Host != "" {
			target.Server.Host = *raw.Server.Host
		}
		if raw.Server.Port != nil {
			target.Server.Port = *raw.Server.Port
		}
		if raw.Server.OpenBrowser != nil {
			target.Server.OpenBrowser = *raw.Server.OpenBrowser
		}
		if raw.Server.Security != nil {
			if raw.Server.Security.CORSEnabled != nil {
				target.Server.Security.CORSEnabled = *raw.Server.Security.CORSEnabled
			}
			if len(raw.Server.Security.CORSAllowedOrigins) > 0 {
				target.Server.Security.CORSAllowedOrigins = raw.Server.Security.CORSAllowedOrigins
			}
			if raw.Server.Security.CSP != nil {
				if raw.Server.Security.CSP.Enabled != nil {
					target.Server.Security.CSP.Enabled = *raw.Server.Security.CSP.Enabled
				}
				if len(raw.Server.Security.CSP.DefaultSrc) > 0 {
					target.Server.Security.CSP.DefaultSrc = raw.Server.Security.CSP.DefaultSrc
				}
				if len(raw.Server.Security.CSP.ScriptSrc) > 0 {
					target.Server.Security.CSP.ScriptSrc = raw.Server.Security.CSP.ScriptSrc
				}
				if len(raw.Server.Security.CSP.StyleSrc) > 0 {
					target.Server.Security.CSP.StyleSrc = raw.Server.Security.CSP.StyleSrc
				}
				if len(raw.Server.Security.CSP.StyleSrcElem) > 0 {
					target.Server.Security.CSP.StyleSrcElem = raw.Server.Security.CSP.StyleSrcElem
				}
				if len(raw.Server.Security.CSP.StyleSrcAttr) > 0 {
					target.Server.Security.CSP.StyleSrcAttr = raw.Server.Security.CSP.StyleSrcAttr
				}
				if len(raw.Server.Security.CSP.ImgSrc) > 0 {
					target.Server.Security.CSP.ImgSrc = raw.Server.Security.CSP.ImgSrc
				}
				if len(raw.Server.Security.CSP.MediaSrc) > 0 {
					target.Server.Security.CSP.MediaSrc = raw.Server.Security.CSP.MediaSrc
				}
				if len(raw.Server.Security.CSP.ConnectSrc) > 0 {
					target.Server.Security.CSP.ConnectSrc = raw.Server.Security.CSP.ConnectSrc
				}
				if len(raw.Server.Security.CSP.FontSrc) > 0 {
					target.Server.Security.CSP.FontSrc = raw.Server.Security.CSP.FontSrc
				}
			}
		}
	}

	// Board columns & editable/creatable states: if custom values provided, replace defaults
	if raw.Board != nil {
		if len(raw.Board.Columns) > 0 {
			target.Board.Columns = raw.Board.Columns
			if len(raw.Board.EditableStates) == 0 && !target.HasColumn("backlog") {
				target.Board.EditableStates = []string{raw.Board.Columns[0].ID}
			}
			if len(raw.Board.CreatableStates) == 0 && !target.HasColumn("backlog") {
				target.Board.CreatableStates = []string{raw.Board.Columns[0].ID}
			}
			if (raw.Board.DefaultCreateState == nil || *raw.Board.DefaultCreateState == "") && !target.HasColumn("backlog") {
				target.Board.DefaultCreateState = raw.Board.Columns[0].ID
			}
		}
		if len(raw.Board.EditableStates) > 0 {
			target.Board.EditableStates = raw.Board.EditableStates
		}
		if len(raw.Board.CreatableStates) > 0 {
			target.Board.CreatableStates = raw.Board.CreatableStates
		}
		if raw.Board.DefaultCreateState != nil && *raw.Board.DefaultCreateState != "" {
			target.Board.DefaultCreateState = *raw.Board.DefaultCreateState
		}
	}

	// Priorities: if custom priorities provided (top-level or under board), replace defaults
	if len(raw.Priorities) > 0 {
		target.Priorities = raw.Priorities
	} else if raw.Board != nil && len(raw.Board.Priorities) > 0 {
		target.Priorities = raw.Board.Priorities
	}

	// Strategies tiers: if custom tiers provided (under strategies or top-level), replace defaults
	if raw.Strategies != nil && len(raw.Strategies.Tiers) > 0 {
		target.Strategies.Tiers = raw.Strategies.Tiers
	} else if len(raw.Tiers) > 0 {
		target.Strategies.Tiers = raw.Tiers
	}

	// Tags section
	if raw.Tags != nil {
		if len(raw.Tags.Allowed) > 0 {
			target.Tags.Allowed = raw.Tags.Allowed
		}
		if raw.Tags.EnforceAllowed != nil {
			target.Tags.EnforceAllowed = *raw.Tags.EnforceAllowed
		}
	}

	// Media section
	if raw.Media != nil {
		if raw.Media.MaxImageBytes != nil {
			target.Media.MaxImageBytes = *raw.Media.MaxImageBytes
		}
		if raw.Media.MaxVideoBytes != nil {
			target.Media.MaxVideoBytes = *raw.Media.MaxVideoBytes
		}
		if raw.Media.AllowedMIMETypes != nil {
			target.Media.AllowedMIMETypes = slices.Clone(*raw.Media.AllowedMIMETypes)
		}
		if raw.Media.AllowedSourceDirs != nil {
			target.Media.AllowedSourceDirs = slices.Clone(*raw.Media.AllowedSourceDirs)
		}
		if raw.Media.AllowGitWorktrees != nil {
			target.Media.AllowGitWorktrees = *raw.Media.AllowGitWorktrees
		}
		if raw.Media.MissingMediaSeverity != nil {
			target.Media.MissingMediaSeverity = strings.ToLower(strings.TrimSpace(*raw.Media.MissingMediaSeverity))
		}
		if raw.Media.AgentGuidance != nil {
			target.Media.AgentGuidance = *raw.Media.AgentGuidance
		}
	}

	// MCP section
	if raw.MCP != nil {
		if raw.MCP.Enabled != nil {
			target.MCP.Enabled = *raw.MCP.Enabled
		}
		if raw.MCP.AllowMutations != nil {
			target.MCP.AllowMutations = *raw.MCP.AllowMutations
		}
		if raw.MCP.Instructions != nil {
			target.MCP.Instructions = *raw.MCP.Instructions
		}
	}

	// P2P section
	if raw.P2P != nil {
		if raw.P2P.Enabled != nil {
			target.P2P.Enabled = *raw.P2P.Enabled
		}
		if raw.P2P.STUNServers != nil {
			target.P2P.STUNServers = slices.Clone(*raw.P2P.STUNServers)
		}
		if raw.P2P.TURNServers != nil {
			cloned := make([]TURNServerConfig, len(*raw.P2P.TURNServers))
			for i, ts := range *raw.P2P.TURNServers {
				cloned[i] = TURNServerConfig{
					URLs:          slices.Clone(ts.URLs),
					Username:      strings.TrimSpace(ts.Username),
					CredentialEnv: strings.TrimSpace(ts.CredentialEnv),
				}
			}
			target.P2P.TURNServers = cloned
		}
		if raw.P2P.SignalingURL != nil {
			target.P2P.SignalingURL = strings.TrimSpace(*raw.P2P.SignalingURL)
		}
		if raw.P2P.PushEnabled != nil {
			target.P2P.PushEnabled = *raw.P2P.PushEnabled
		}
		if raw.P2P.PushSubject != nil {
			target.P2P.PushSubject = strings.TrimSpace(*raw.P2P.PushSubject)
		}
	}

	// Translations section
	mergeTranslations(&target.Translations, raw.Translations)
}

// mergeTranslations copies every non-blank raw translation over the target.
// Blank values keep the default label.
func mergeTranslations(target *map[string]string, raw map[string]string) {
	for key, value := range raw {
		if strings.TrimSpace(value) == "" {
			continue
		}
		if *target == nil {
			*target = make(map[string]string, len(raw))
		}
		(*target)[key] = value
	}
}
