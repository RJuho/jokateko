// Package main generates the MCP configuration files for Claude Code and
// Antigravity from one source file (.agents/mcp-src.json).
//
// The two tools expect different schemas:
//
//   - Claude Code (.mcp.json) expects an explicit transport "type" and "url"
//     for HTTP servers, and accepts "headersHelper".
//   - Antigravity (.agents/mcp_config.json) omits "type" and "headersHelper",
//     uses "serverUrl" for HTTP servers, and does not expand ${VAR}.
//
// With -check, the generator validates the source file and compares any
// existing output files on disk with the rendered output. With -check -strict,
// it also fails if an output file does not exist.
package main

import (
	"bytes"
	"cmp"
	"encoding/json/jsontext"
	json "encoding/json/v2"
	"errors"
	"flag"
	"fmt"
	"io"
	"maps"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"unicode"
)

const (
	targetClaude      = "claude"
	targetAntigravity = "antigravity"
)

var (
	validTargets     = []string{targetClaude, targetAntigravity}
	validTransports  = []string{"stdio", "http", "streamable-http"}
	varPlaceholderRE = regexp.MustCompile(`\$\{[^}]+\}`)
)

// config holds the source and output file paths.
type config struct {
	srcPath         string // .agents/mcp-src.json
	claudePath      string // .mcp.json
	antigravityPath string // .agents/mcp_config.json
}

// mcpSource is the schema of .agents/mcp-src.json.
type mcpSource struct {
	MCPServers map[string]serverSpec `json:"mcpServers"`
}

// serverSpec defines one MCP server in the source file.
type serverSpec struct {
	Type          string            `json:"type,omitempty"`
	Command       string            `json:"command,omitempty"`
	Args          []string          `json:"args,omitempty"`
	Env           map[string]string `json:"env,omitempty"`
	URL           string            `json:"url,omitempty"`
	Headers       map[string]string `json:"headers,omitempty"`
	HeadersHelper string            `json:"headersHelper,omitempty"`
	Targets       []string          `json:"targets,omitempty"`
}

type claudeConfig struct {
	MCPServers map[string]claudeServer `json:"mcpServers"`
}

type claudeServer struct {
	Type          string            `json:"type"`
	Command       string            `json:"command,omitempty"`
	Args          []string          `json:"args,omitempty"`
	Env           map[string]string `json:"env,omitempty"`
	URL           string            `json:"url,omitempty"`
	Headers       map[string]string `json:"headers,omitempty"`
	HeadersHelper string            `json:"headersHelper,omitempty"`
}

type antigravityConfig struct {
	MCPServers map[string]antigravityServer `json:"mcpServers"`
}

type antigravityServer struct {
	Command   string            `json:"command,omitempty"`
	Args      []string          `json:"args,omitempty"`
	Env       map[string]string `json:"env,omitempty"`
	ServerURL string            `json:"serverUrl,omitempty"`
	Headers   map[string]string `json:"headers,omitempty"`
}

func main() {
	var cfg config
	flag.StringVar(&cfg.srcPath, "src", ".agents/mcp-src.json", "Path to the MCP source file")
	flag.StringVar(&cfg.claudePath, "claude", ".mcp.json", "Output path for Claude Code MCP config")
	flag.StringVar(&cfg.antigravityPath, "antigravity", ".agents/mcp_config.json", "Output path for Antigravity MCP config")
	check := flag.Bool("check", false, "Do not write; exit 1 if the source is invalid or an existing generated file is out of date")
	strict := flag.Bool("strict", false, "With -check, fail if an output file does not exist")
	flag.Parse()

	if err := run(cfg, *check, *strict, os.Stdout); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}

// run loads, validates, and either checks or writes both MCP config files.
func run(cfg config, check, strict bool, out io.Writer) error {
	src, err := loadSource(cfg.srcPath)
	if err != nil {
		return err
	}

	claudeData, err := renderClaude(src)
	if err != nil {
		return fmt.Errorf("render Claude Code MCP config: %w", err)
	}
	antigravityData, err := renderAntigravity(src)
	if err != nil {
		return fmt.Errorf("render Antigravity MCP config: %w", err)
	}

	type outputTarget struct {
		path string
		data []byte
	}
	targets := []outputTarget{
		{path: cfg.claudePath, data: claudeData},
		{path: cfg.antigravityPath, data: antigravityData},
	}

	if check {
		var problems []string
		checkedFiles := 0
		for _, t := range targets {
			got, err := os.ReadFile(t.path)
			switch {
			case errors.Is(err, os.ErrNotExist):
				if strict {
					problems = append(problems, "missing: "+t.path)
				}
			case err != nil:
				return err
			default:
				checkedFiles++
				if !bytes.Equal(got, t.data) {
					problems = append(problems, "out of date: "+t.path)
				}
			}
		}
		if len(problems) > 0 {
			return fmt.Errorf("MCP config files are not up to date (run `just mcp-sync`):\n  %s", strings.Join(problems, "\n  "))
		}
		if checkedFiles == 0 {
			fmt.Fprintf(out, "%d MCP servers valid (no generated files on disk)\n", len(src.MCPServers))
		} else {
			fmt.Fprintf(out, "%d MCP servers up to date\n", len(src.MCPServers))
		}
		return nil
	}

	for _, t := range targets {
		if err := writeFileAtomic(t.path, t.data, 0o644); err != nil {
			return err
		}
	}
	fmt.Fprintf(out, "generated %d MCP servers for Claude Code (%s) and Antigravity (%s)\n", len(src.MCPServers), cfg.claudePath, cfg.antigravityPath)
	return nil
}

// loadSource reads, decodes, and validates the MCP source file.
func loadSource(path string) (mcpSource, error) {
	data, err := os.ReadFile(path)
	if err != nil {
		return mcpSource{}, fmt.Errorf("read %s: %w", path, err)
	}
	src, err := parseSource(data)
	if err != nil {
		return mcpSource{}, fmt.Errorf("%s: %w", path, err)
	}
	if err := validateSource(src); err != nil {
		return mcpSource{}, fmt.Errorf("%s: %w", path, err)
	}
	return src, nil
}

// parseSource decodes a single JSON object and rejects unknown fields,
// duplicate keys, invalid UTF-8, and trailing tokens.
func parseSource(data []byte) (mcpSource, error) {
	var src mcpSource
	if err := json.Unmarshal(data, &src, json.RejectUnknownMembers(true)); err != nil {
		return mcpSource{}, err
	}
	return src, nil
}

// validateSource checks all server entries and collects every error.
func validateSource(src mcpSource) error {
	if len(src.MCPServers) == 0 {
		return errors.New("mcpServers is empty")
	}

	var errs []error
	add := func(format string, args ...any) {
		errs = append(errs, fmt.Errorf(format, args...))
	}

	for _, name := range slices.Sorted(maps.Keys(src.MCPServers)) {
		spec := src.MCPServers[name]
		if strings.TrimSpace(name) == "" {
			add("server %q: name must not be empty", name)
		}

		seenTargets := make(map[string]bool, len(spec.Targets))
		for _, target := range spec.Targets {
			if !slices.Contains(validTargets, target) {
				add("server %q: unknown target %q (known: %v)", name, target, validTargets)
				continue
			}
			if seenTargets[target] {
				add("server %q: duplicate target %q", name, target)
				continue
			}
			seenTargets[target] = true
		}

		transport := cmp.Or(spec.Type, "stdio")
		switch transport {
		case "stdio":
			if strings.TrimSpace(spec.Command) == "" {
				add("server %q: command is required for stdio transport", name)
			}
			if spec.URL != "" {
				add("server %q: url is not allowed for stdio transport", name)
			}
			if len(spec.Headers) > 0 {
				add("server %q: headers are not allowed for stdio transport", name)
			}
			if spec.HeadersHelper != "" {
				add("server %q: headersHelper is not allowed for stdio transport", name)
			}
		case "http", "streamable-http":
			if err := validateURL(spec.URL, transport, !hasTarget(spec, targetAntigravity)); err != nil {
				add("server %q: %v", name, err)
			}
			if spec.Command != "" {
				add("server %q: command is not allowed for %s transport", name, transport)
			}
			if len(spec.Args) > 0 {
				add("server %q: args are not allowed for %s transport", name, transport)
			}
			if len(spec.Env) > 0 {
				add("server %q: env is not allowed for %s transport", name, transport)
			}
		default:
			add("server %q: unsupported transport %q (known: %v)", name, transport, validTransports)
		}

		if hasTarget(spec, targetAntigravity) {
			checkNoVar := func(field, val string) {
				if strings.Contains(val, "${") {
					add("server %q: %s uses ${VAR}, which Antigravity does not expand", name, field)
				}
			}
			checkNoVar("command", spec.Command)
			for i, arg := range spec.Args {
				checkNoVar(fmt.Sprintf("args[%d]", i), arg)
			}
			for _, k := range slices.Sorted(maps.Keys(spec.Env)) {
				checkNoVar(fmt.Sprintf("env key %q", k), k)
				checkNoVar(fmt.Sprintf("env[%q]", k), spec.Env[k])
			}
			checkNoVar("url", spec.URL)
			for _, k := range slices.Sorted(maps.Keys(spec.Headers)) {
				checkNoVar(fmt.Sprintf("headers key %q", k), k)
				checkNoVar(fmt.Sprintf("headers[%q]", k), spec.Headers[k])
			}
		}
	}

	return errors.Join(errs...)
}

// validateURL checks that rawURL is a valid https:// or loopback http:// URL
// without control characters or whitespace. For Claude-only servers, ${...}
// placeholders are replaced with a safe token before structural URL parsing.
func validateURL(rawURL, transport string, allowVars bool) error {
	if strings.TrimSpace(rawURL) == "" {
		return fmt.Errorf("url is required for %s transport", transport)
	}
	for _, r := range rawURL {
		if r < 0x20 || r == 0x7f || unicode.IsSpace(r) {
			return fmt.Errorf("url %q must not contain whitespace or control characters", rawURL)
		}
	}

	toParse := rawURL
	if allowVars {
		toParse = varPlaceholderRE.ReplaceAllString(toParse, "placeholder")
	}

	u, err := url.Parse(toParse)
	if err != nil {
		return fmt.Errorf("url %q is invalid: %w", rawURL, err)
	}
	if u.Scheme != "http" && u.Scheme != "https" {
		return fmt.Errorf("url %q must start with http:// or https://", rawURL)
	}
	host := u.Hostname()
	if host == "" {
		return fmt.Errorf("url %q must include a host", rawURL)
	}
	if u.Scheme == "http" && !isLoopbackHost(host) {
		return fmt.Errorf("url %q uses cleartext http:// for non-loopback host %q (use https:// or localhost/127.0.0.1/::1)", rawURL, host)
	}
	return nil
}

// isLoopbackHost reports whether host is a local loopback address or localhost.
func isLoopbackHost(host string) bool {
	return strings.EqualFold(host, "localhost") || host == "127.0.0.1" || host == "::1"
}

// hasTarget reports whether spec applies to target. Empty targets apply to all tools.
func hasTarget(spec serverSpec, target string) bool {
	if len(spec.Targets) == 0 {
		return true
	}
	return slices.Contains(spec.Targets, target)
}

// renderClaude renders the Claude Code MCP config (.mcp.json).
func renderClaude(src mcpSource) ([]byte, error) {
	cfg := claudeConfig{
		MCPServers: make(map[string]claudeServer),
	}
	for _, name := range slices.Sorted(maps.Keys(src.MCPServers)) {
		spec := src.MCPServers[name]
		if !hasTarget(spec, targetClaude) {
			continue
		}
		transport := cmp.Or(spec.Type, "stdio")
		srv := claudeServer{Type: transport}
		if transport == "stdio" {
			srv.Command = spec.Command
			srv.Args = spec.Args
			srv.Env = spec.Env
		} else {
			srv.URL = spec.URL
			srv.Headers = spec.Headers
			srv.HeadersHelper = spec.HeadersHelper
		}
		cfg.MCPServers[name] = srv
	}
	return marshalJSON(cfg)
}

// renderAntigravity renders the Antigravity MCP config (.agents/mcp_config.json).
func renderAntigravity(src mcpSource) ([]byte, error) {
	cfg := antigravityConfig{
		MCPServers: make(map[string]antigravityServer),
	}
	for _, name := range slices.Sorted(maps.Keys(src.MCPServers)) {
		spec := src.MCPServers[name]
		if !hasTarget(spec, targetAntigravity) {
			continue
		}
		transport := cmp.Or(spec.Type, "stdio")
		var srv antigravityServer
		if transport == "stdio" {
			srv.Command = spec.Command
			srv.Args = spec.Args
			srv.Env = spec.Env
		} else {
			srv.ServerURL = spec.URL
			srv.Headers = spec.Headers
		}
		cfg.MCPServers[name] = srv
	}
	return marshalJSON(cfg)
}

// marshalJSON formats v as deterministic, 2-space indented JSON with a trailing newline.
func marshalJSON(v any) ([]byte, error) {
	data, err := json.Marshal(v, json.Deterministic(true), jsontext.WithIndent("  "))
	if err != nil {
		return nil, err
	}
	return append(data, '\n'), nil
}

// writeFileAtomic writes data to path via a temp file in the same directory and renames it.
func writeFileAtomic(path string, data []byte, perm os.FileMode) error {
	dir := filepath.Dir(path)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return err
	}

	tmp, err := os.CreateTemp(dir, "."+filepath.Base(path)+".*.tmp")
	if err != nil {
		return err
	}
	tmpPath := tmp.Name()
	success := false
	defer func() {
		if !success {
			_ = tmp.Close()
			_ = os.Remove(tmpPath)
		}
	}()

	if _, err := tmp.Write(data); err != nil {
		return err
	}
	if err := tmp.Sync(); err != nil {
		return err
	}
	if err := tmp.Chmod(perm); err != nil {
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}
	if err := os.Rename(tmpPath, path); err != nil {
		return err
	}
	success = true
	return nil
}
