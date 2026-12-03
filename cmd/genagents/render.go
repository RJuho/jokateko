package main

import (
	"strconv"
	"strings"
)

// yamlWriter writes the small YAML subset that agent frontmatter needs:
// plain scalars for known-safe values, double-quoted strings for free text,
// and block sequences for lists. A YAML library is not needed for this.
type yamlWriter struct{ b strings.Builder }

// quoted writes key: "value". strconv.Quote gives escapes (\n, \", \\, \t,
// \uXXXX) that YAML double-quoted strings also accept.
func (w *yamlWriter) quoted(key, value string) {
	w.b.WriteString(key + ": " + strconv.Quote(value) + "\n")
}

// plain writes key: value for values that need no quotes (validated names).
func (w *yamlWriter) plain(key, value string) {
	w.b.WriteString(key + ": " + value + "\n")
}

// list writes a block sequence. Items are validated names, so they need no quotes.
func (w *yamlWriter) list(key string, items []string) {
	w.b.WriteString(key + ":\n")
	for _, it := range items {
		w.b.WriteString("  - " + it + "\n")
	}
}

func (w *yamlWriter) document(a agent, frontmatter func(*yamlWriter)) []byte {
	w.b.WriteString("---\n")
	w.b.WriteString(generatedMarker + " from " + a.src + ". Do not edit.\n")
	w.plain("name", a.Name)
	w.quoted("description", a.Description)
	frontmatter(w)
	w.b.WriteString("---\n\n")
	w.b.WriteString(a.body)
	return []byte(w.b.String())
}

// renderClaude returns .claude/agents/<name>.md. Claude Code reads tools and
// disallowedTools as comma-separated strings.
func renderClaude(a agent) []byte {
	var w yamlWriter
	return w.document(a, func(w *yamlWriter) {
		w.plain("model", a.Claude.Model)
		if len(a.Claude.Tools) > 0 {
			w.quoted("tools", strings.Join(a.Claude.Tools, ", "))
		}
		if len(a.Claude.DisallowedTools) > 0 {
			w.quoted("disallowedTools", strings.Join(a.Claude.DisallowedTools, ", "))
		}
		if len(a.Claude.Skills) > 0 {
			w.list("skills", a.Claude.Skills)
		}
	})
}

// renderAntigravity returns .agents/agents/<name>.md. Antigravity needs tools
// as a YAML list; a string drops the whole file. Without tools, Antigravity
// gives a read-only base set of tools.
func renderAntigravity(a agent) []byte {
	var w yamlWriter
	return w.document(a, func(w *yamlWriter) {
		w.plain("model", a.Antigravity.Model)
		if len(a.Antigravity.Tools) > 0 {
			w.list("tools", a.Antigravity.Tools)
		}
		if p := a.Antigravity.CommandExecutionPolicy; p != "" {
			w.plain("commandExecutionPolicy", p)
		}
	})
}
