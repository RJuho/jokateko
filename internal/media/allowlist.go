package media

import (
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"strings"

	"github.com/RJuho/jokateko/internal/config"
)

const maxGitMetaBytes = 8192

// AllowedRoots returns the deduplicated, symlink-resolved directory roots that
// the media engine may read from. The workspace directory is always first.
// Extra roots come from cfg.AllowedSourceDirs and, only when cfg.AllowGitWorktrees
// is true, from pure-Go Git worktree discovery.
func AllowedRoots(workspaceDir string, cfg config.MediaConfig) ([]string, error) {
	trimmedWS := strings.TrimSpace(workspaceDir)
	if trimmedWS == "" {
		return nil, fmt.Errorf("%w: workspace directory is empty", ErrInvalidInput)
	}

	absWS, err := filepath.Abs(trimmedWS)
	if err != nil {
		return nil, fmt.Errorf("resolve workspace directory: %w", err)
	}
	resolvedWS, err := filepath.EvalSymlinks(absWS)
	if err != nil {
		return nil, fmt.Errorf("evaluate workspace symlinks: %w", err)
	}
	resolvedWS = filepath.Clean(resolvedWS)

	roots := make([]string, 0, 1+len(cfg.AllowedSourceDirs))
	seen := make(map[string]bool)
	addRoot := func(dir string) {
		clean := filepath.Clean(dir)
		if !seen[clean] {
			seen[clean] = true
			roots = append(roots, clean)
		}
	}

	addRoot(resolvedWS)

	for _, rawDir := range cfg.AllowedSourceDirs {
		trimmed := strings.TrimSpace(rawDir)
		if trimmed == "" {
			continue
		}
		candidate := trimmed
		if !filepath.IsAbs(candidate) {
			candidate = filepath.Join(resolvedWS, candidate)
		}
		resolved, err := resolveExistingDir(candidate)
		if err != nil {
			if errors.Is(err, fs.ErrNotExist) {
				continue
			}
			return nil, fmt.Errorf("resolve allowed source dir %q: %w", rawDir, err)
		}
		if resolved != "" && !isFilesystemRoot(resolved) {
			addRoot(resolved)
		}
	}

	if cfg.AllowGitWorktrees {
		for _, wt := range discoverGitWorktrees(resolvedWS) {
			if !isFilesystemRoot(wt) {
				addRoot(wt)
			}
		}
	}

	return roots, nil
}

// IsWithinRoot reports whether target is equal to or inside root using cleaned paths.
func IsWithinRoot(root, target string) bool {
	if root == "" || target == "" {
		return false
	}
	cleanRoot := filepath.Clean(root)
	cleanTarget := filepath.Clean(target)
	rel, err := filepath.Rel(cleanRoot, cleanTarget)
	if err != nil {
		return false
	}
	if rel == "." {
		return true
	}
	return rel != ".." && !strings.HasPrefix(rel, ".."+string(filepath.Separator)) && !filepath.IsAbs(rel)
}

// matchAllowedRoot returns the deepest allowed root that contains target.
func matchAllowedRoot(roots []string, target string) (string, bool) {
	var best string
	for _, root := range roots {
		if IsWithinRoot(root, target) && len(root) > len(best) {
			best = root
		}
	}
	return best, best != ""
}

func isFilesystemRoot(dir string) bool {
	clean := filepath.Clean(dir)
	return filepath.Dir(clean) == clean
}

// resolveExistingDir resolves symlinks for candidate and returns the cleaned
// directory path. Missing paths return fs.ErrNotExist. Non-directories return
// an empty string and nil error so optional entries are skipped safely.
func resolveExistingDir(candidate string) (string, error) {
	resolved, err := filepath.EvalSymlinks(candidate)
	if err != nil {
		return "", err
	}
	info, err := os.Stat(resolved)
	if err != nil {
		return "", err
	}
	if !info.IsDir() {
		return "", nil
	}
	return filepath.Clean(resolved), nil
}

// isRealDir reports whether path exists as a directory and is not a symlink.
func isRealDir(path string) bool {
	info, err := os.Lstat(path)
	return err == nil && info.IsDir()
}

// discoverGitWorktrees finds the main repository root and linked Git worktrees
// in pure Go by inspecting <workspaceDir>/.git and <gitCommonDir>/worktrees/*/gitdir.
// It enforces bidirectional linkage between worktree .git files and gitdir entries,
// rejects symlinks and FIFOs, skips bare repo parents, and rejects filesystem roots.
func discoverGitWorktrees(resolvedWorkspace string) []string {
	dotGit := filepath.Join(resolvedWorkspace, ".git")
	info, err := os.Lstat(dotGit)
	if err != nil {
		return nil
	}

	var (
		gitCommonDir string
		discovered   []string
	)

	switch {
	case info.IsDir():
		gitCommonDir = filepath.Clean(dotGit)

	case info.Mode().IsRegular():
		raw, err := readSmallFile(dotGit, maxGitMetaBytes)
		if err != nil {
			return nil
		}
		gitDir, ok := parseGitDirFile(raw, resolvedWorkspace)
		if !ok {
			return nil
		}
		resolvedGitDir, err := resolveExistingDir(gitDir)
		if err != nil || resolvedGitDir == "" {
			return nil
		}
		gitCommonDir = resolveGitCommonDir(resolvedGitDir)

		// Verify bidirectional linkage: resolvedGitDir must be a direct real-dir child
		// of <gitCommonDir>/worktrees and its gitdir file must resolve back to dotGit.
		worktreesDir := filepath.Join(gitCommonDir, "worktrees")
		if !isRealDir(worktreesDir) || filepath.Dir(resolvedGitDir) != worktreesDir || !isRealDir(resolvedGitDir) {
			return nil
		}
		if !verifyWorktreeBacklink(resolvedGitDir, dotGit) {
			return nil
		}

		// Include the main repository root only when <mainRoot>/.git is a real directory
		// matching gitCommonDir, not a bare repo, and not a filesystem root.
		if filepath.Base(gitCommonDir) == ".git" {
			mainRoot := filepath.Dir(gitCommonDir)
			if !isFilesystemRoot(mainRoot) {
				mainDotGit := filepath.Join(mainRoot, ".git")
				if isRealDir(mainDotGit) {
					if resolvedMainGit, err := filepath.EvalSymlinks(mainDotGit); err == nil &&
						filepath.Clean(resolvedMainGit) == gitCommonDir &&
						!isBareGitConfig(gitCommonDir) {
						if resolvedMain, err := resolveExistingDir(mainRoot); err == nil &&
							resolvedMain != "" && !isFilesystemRoot(resolvedMain) {
							discovered = append(discovered, resolvedMain)
						}
					}
				}
			}
		}

	default:
		return nil
	}

	worktreesDir := filepath.Join(gitCommonDir, "worktrees")
	if !isRealDir(worktreesDir) {
		return discovered
	}
	entries, err := os.ReadDir(worktreesDir)
	if err != nil {
		return discovered
	}

	for _, entry := range entries {
		entryDir := filepath.Join(worktreesDir, entry.Name())
		if !isRealDir(entryDir) {
			continue
		}
		wtGitPath, ok := readWorktreeGitdirPath(entryDir)
		if !ok {
			continue
		}
		wtRoot, err := resolveExistingDir(filepath.Dir(wtGitPath))
		if err != nil || wtRoot == "" || isFilesystemRoot(wtRoot) {
			continue
		}

		// Verify bidirectional linkage: <wtRoot>/.git must be a regular file
		// whose gitdir: target resolves back to entryDir.
		wtDotGit := filepath.Join(wtRoot, ".git")
		if !verifyDotGitPointsTo(wtDotGit, wtRoot, entryDir) {
			continue
		}
		discovered = append(discovered, wtRoot)
	}

	return discovered
}

func readWorktreeGitdirPath(entryDir string) (string, bool) {
	raw, err := readSmallFile(filepath.Join(entryDir, "gitdir"), maxGitMetaBytes)
	if err != nil {
		return "", false
	}
	line := strings.TrimSpace(raw)
	if first, _, ok := strings.Cut(line, "\n"); ok {
		line = strings.TrimSpace(first)
	}
	if line == "" {
		return "", false
	}
	wtGitPath := filepath.FromSlash(line)
	if !filepath.IsAbs(wtGitPath) {
		wtGitPath = filepath.Join(entryDir, wtGitPath)
	}
	wtGitPath = filepath.Clean(wtGitPath)
	if filepath.Base(wtGitPath) != ".git" {
		return "", false
	}
	return wtGitPath, true
}

func verifyWorktreeBacklink(entryDir, expectedDotGit string) bool {
	wtGitPath, ok := readWorktreeGitdirPath(entryDir)
	if !ok {
		return false
	}
	resolvedTarget, err := filepath.EvalSymlinks(wtGitPath)
	if err != nil {
		return false
	}
	resolvedExpected, err := filepath.EvalSymlinks(expectedDotGit)
	if err != nil {
		return false
	}
	return filepath.Clean(resolvedTarget) == filepath.Clean(resolvedExpected)
}

func verifyDotGitPointsTo(wtDotGit, wtRoot, expectedEntryDir string) bool {
	raw, err := readSmallFile(wtDotGit, maxGitMetaBytes)
	if err != nil {
		return false
	}
	target, ok := parseGitDirFile(raw, wtRoot)
	if !ok {
		return false
	}
	resolvedTarget, err := filepath.EvalSymlinks(target)
	if err != nil {
		return false
	}
	resolvedExpected, err := filepath.EvalSymlinks(expectedEntryDir)
	if err != nil {
		return false
	}
	return filepath.Clean(resolvedTarget) == filepath.Clean(resolvedExpected)
}

// isBareGitConfig reports whether <gitCommonDir>/config declares bare = true
// under [core]. Missing config files return false; unreadable or non-regular
// config files fail closed (true).
func isBareGitConfig(gitCommonDir string) bool {
	raw, err := readSmallFile(filepath.Join(gitCommonDir, "config"), maxGitMetaBytes)
	if err != nil {
		return !errors.Is(err, fs.ErrNotExist)
	}

	inCore := false
	for line := range strings.Lines(raw) {
		trimmed := strings.TrimSpace(line)
		if trimmed == "" || strings.HasPrefix(trimmed, "#") || strings.HasPrefix(trimmed, ";") {
			continue
		}
		if strings.HasPrefix(trimmed, "[") {
			if end := strings.IndexByte(trimmed, ']'); end > 0 {
				section := strings.ToLower(strings.TrimSpace(trimmed[1:end]))
				inCore = section == "core"
			}
			continue
		}
		if !inCore {
			continue
		}
		key, val, ok := strings.Cut(trimmed, "=")
		if !ok {
			continue
		}
		if strings.ToLower(strings.TrimSpace(key)) != "bare" {
			continue
		}
		// Strip trailing inline comments.
		if cut, _, found := strings.Cut(val, "#"); found {
			val = cut
		}
		if cut, _, found := strings.Cut(val, ";"); found {
			val = cut
		}
		if strings.EqualFold(strings.TrimSpace(val), "true") {
			return true
		}
	}
	return false
}

func parseGitDirFile(content, baseDir string) (string, bool) {
	line := strings.TrimSpace(content)
	if first, _, ok := strings.Cut(line, "\n"); ok {
		line = strings.TrimSpace(first)
	}
	target, ok := strings.CutPrefix(line, "gitdir:")
	if !ok {
		return "", false
	}
	target = strings.TrimSpace(target)
	if target == "" {
		return "", false
	}
	target = filepath.FromSlash(target)
	if !filepath.IsAbs(target) {
		target = filepath.Join(baseDir, target)
	}
	return filepath.Clean(target), true
}

func resolveGitCommonDir(gitDir string) string {
	raw, err := readSmallFile(filepath.Join(gitDir, "commondir"), maxGitMetaBytes)
	if err != nil {
		return gitDir
	}
	target := strings.TrimSpace(raw)
	if target == "" {
		return gitDir
	}
	target = filepath.FromSlash(target)
	if !filepath.IsAbs(target) {
		target = filepath.Join(gitDir, target)
	}
	if resolved, err := resolveExistingDir(target); err == nil && resolved != "" {
		return resolved
	}
	return gitDir
}

// readSmallFile reads at most maxBytes from a regular file.
// It uses os.Lstat before os.Open and re-checks f.Stat after opening so symlinks
// and FIFOs are rejected without blocking.
func readSmallFile(path string, maxBytes int64) (string, error) {
	linfo, err := os.Lstat(path)
	if err != nil {
		return "", err
	}
	if !linfo.Mode().IsRegular() {
		return "", fmt.Errorf("%w: %s is not a regular file", ErrInvalidInput, path)
	}

	f, err := os.Open(path)
	if err != nil {
		return "", err
	}
	defer func() { _ = f.Close() }()

	finfo, err := f.Stat()
	if err != nil {
		return "", err
	}
	if !finfo.Mode().IsRegular() {
		return "", fmt.Errorf("%w: %s is not a regular file", ErrInvalidInput, path)
	}

	data, err := io.ReadAll(io.LimitReader(f, maxBytes))
	if err != nil {
		return "", err
	}
	return string(data), nil
}
