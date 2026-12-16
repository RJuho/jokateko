package main

import (
	"os"
	"path/filepath"
	"slices"
	"testing"
)

func TestCleanURL(t *testing.T) {
	tests := []struct {
		input    string
		expected string
	}{
		{"", ""},
		{"   ", ""},
		{"https://github.com/solidjs/solid", "https://github.com/solidjs/solid"},
		{"http://github.com/solidjs/solid", "https://github.com/solidjs/solid"},
		{"git+https://github.com/braintree/sanitize-url.git", "https://github.com/braintree/sanitize-url"},
		{"git://github.com/cure53/DOMPurify.git", "https://github.com/cure53/DOMPurify"},
		{"github:fabiospampinato/khroma", "https://github.com/fabiospampinato/khroma"},
		{"github.com/markedjs/marked", "https://github.com/markedjs/marked"},
		{"solidjs/solid", "https://github.com/solidjs/solid"},
		{"lodash/lodash", "https://github.com/lodash/lodash"},
		{"ssh://git@github.com/owner/repo.git", "https://github.com/owner/repo"},
		{"git@github.com:owner/repo.git", "https://github.com/owner/repo"},
		{"https://valibot.dev", "https://valibot.dev"},
		{"gitlab.com/group/sub/repo", "https://gitlab.com/group/sub/repo"},
		{"not-a-url", "not-a-url"},
	}

	for _, tt := range tests {
		actual := cleanURL(tt.input)
		if actual != tt.expected {
			t.Errorf("cleanURL(%q) = %q, want %q", tt.input, actual, tt.expected)
		}
	}
}

func TestIsExcludedNpmPackage(t *testing.T) {
	tests := []struct {
		pkg      string
		expected bool
	}{
		{"@types/d3", true},
		{"@types/geojson", true},
		{"@types/node", true},
		{"@jokateko/ui", true},
		{"@jokateko/transport", true},
		{"solid-js", false},
		{"@solidjs/web", false},
		{"valibot", false},
		{"mermaid", false},
		{"@lucide/solid", false},
	}

	for _, tt := range tests {
		actual := isExcludedNpmPackage(tt.pkg)
		if actual != tt.expected {
			t.Errorf("isExcludedNpmPackage(%q) = %v, want %v", tt.pkg, actual, tt.expected)
		}
	}
}

func TestExtractNpmURL(t *testing.T) {
	// String repository
	u1 := extractNpmURL("solidjs/solid", "")
	if u1 != "https://github.com/solidjs/solid" {
		t.Errorf("expected https://github.com/solidjs/solid, got %q", u1)
	}

	// Map repository
	repoMap := map[string]any{"type": "git", "url": "git+https://github.com/braintree/sanitize-url.git"}
	u2 := extractNpmURL(repoMap, "")
	if u2 != "https://github.com/braintree/sanitize-url" {
		t.Errorf("expected https://github.com/braintree/sanitize-url, got %q", u2)
	}

	// Fallback to homepage
	u3 := extractNpmURL(nil, "https://valibot.dev")
	if u3 != "https://valibot.dev" {
		t.Errorf("expected https://valibot.dev, got %q", u3)
	}
}

func TestMainNpmPackages(t *testing.T) {
	dir := t.TempDir()
	pkgJSON := `{
	"dependencies": { "solid-js": "2.0.5", "mermaid": "^12", "@lucide/solid": "^1" },
	"devDependencies": { "lighthouse": "^13" }
}`
	if err := os.WriteFile(filepath.Join(dir, "package.json"), []byte(pkgJSON), 0o644); err != nil {
		t.Fatal(err)
	}

	got, err := mainNpmPackages(dir)
	if err != nil {
		t.Fatalf("mainNpmPackages: %v", err)
	}
	want := []string{"@lucide/solid", "mermaid", "solid-js"}
	if !slices.Equal(got, want) {
		t.Errorf("mainNpmPackages = %v, want %v (dependencies only, sorted)", got, want)
	}
}

func TestMainNpmPackagesWorkspace(t *testing.T) {
	dir := t.TempDir()
	writeFiles(t, dir, map[string]string{
		"package.json": `{
			"name": "jokateko-web",
			"dependencies": { "root-pkg": "^1.0.0" },
			"devDependencies": { "esbuild": "^0.27.0" }
		}`,
		"packages/ui/package.json": `{
			"name": "@jokateko/ui",
			"dependencies": {
				"solid-js": "2.0.5",
				"@lucide/solid": "^1",
				"@jokateko/transport": "workspace:*",
				"internal-helper": "workspace:^1.0.0",
				"@types/node": "^22.0.0"
			}
		}`,
		"packages/transport/package.json": `{
			"name": "@jokateko/transport",
			"dependencies": {
				"valibot": "^1.0.0",
				"solid-js": "2.0.5"
			}
		}`,
		"apps/embedded/package.json": `{
			"name": "@jokateko/embedded",
			"dependencies": {
				"@jokateko/ui": "workspace:*",
				"mermaid": "^12"
			}
		}`,
		"apps/pwa/package.json": `{
			"name": "@jokateko/pwa",
			"dependencies": {
				"pwa-only-dep": "^1.0.0"
			}
		}`,
	})

	got, err := mainNpmPackages(dir)
	if err != nil {
		t.Fatalf("mainNpmPackages: %v", err)
	}
	want := []string{"@lucide/solid", "mermaid", "root-pkg", "solid-js", "valibot"}
	if !slices.Equal(got, want) {
		t.Errorf("mainNpmPackages = %v, want %v", got, want)
	}
}
