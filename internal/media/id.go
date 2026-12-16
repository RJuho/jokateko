package media

import (
	"fmt"
	"path/filepath"
	"regexp"
	"strings"
	"time"
)

var validIDRe = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{0,80}\.[a-z0-9]{2,5}$`)

// ValidateID checks that id matches the strict safe media ID grammar.
func ValidateID(id string) error {
	if !validIDRe.MatchString(id) {
		return fmt.Errorf("%w: %q", ErrInvalidID, id)
	}
	return nil
}

// GenerateID builds a deterministic media ID in the format
// <yymmdd>-<16-hex-sha256>.<ext> using the UTC date and lowercase extension.
func GenerateID(now time.Time, sha256Hex, ext string) string {
	datePrefix := now.UTC().Format("060102")
	hashPrefix := strings.ToLower(strings.TrimSpace(sha256Hex))
	if len(hashPrefix) > 16 {
		hashPrefix = hashPrefix[:16]
	}
	cleanExt := strings.ToLower(strings.TrimPrefix(strings.TrimSpace(ext), "."))
	return fmt.Sprintf("%s-%s.%s", datePrefix, hashPrefix, cleanExt)
}

// ValidateSourcePath checks that rel is a clean, slash-separated relative path
// with no traversal segments, null bytes, backslashes, or volume prefixes.
func ValidateSourcePath(rel string) error {
	if rel == "" {
		return fmt.Errorf("%w: source path is empty", ErrInvalidInput)
	}
	if strings.ContainsRune(rel, 0) {
		return fmt.Errorf("%w: source path contains null byte", ErrInvalidInput)
	}
	if strings.ContainsRune(rel, '\\') {
		return fmt.Errorf("%w: source path must use forward slashes", ErrInvalidInput)
	}
	if strings.HasPrefix(rel, "/") || filepath.IsAbs(rel) {
		return fmt.Errorf("%w: source path must be relative", ErrInvalidInput)
	}
	if hasVolumePrefix(rel) {
		return fmt.Errorf("%w: source path must not contain a volume prefix", ErrInvalidInput)
	}
	for seg := range strings.SplitSeq(rel, "/") {
		if seg == "" || seg == "." || seg == ".." {
			return fmt.Errorf("%w: source path contains invalid segment %q", ErrInvalidInput, seg)
		}
	}
	return nil
}

func hasVolumePrefix(p string) bool {
	if filepath.VolumeName(p) != "" {
		return true
	}
	// Reject Windows drive prefixes (such as "C:/foo" or "c:foo") on all platforms.
	if len(p) >= 2 && p[1] == ':' {
		c := p[0]
		if (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') {
			return true
		}
	}
	return false
}
