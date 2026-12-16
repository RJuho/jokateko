package media

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"math"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"time"

	"github.com/RJuho/jokateko/internal/config"
	"github.com/RJuho/jokateko/internal/model"
)

const copyBufferSize = 32 * 1024

// Engine validates, attaches, and opens read-only binary media files for Decisions.
type Engine struct {
	workspaceDir    string
	mediaRel        string
	mediaDirInvalid bool
	cfg             config.MediaConfig

	mu       sync.RWMutex
	external map[string]string
	now      func() time.Time
}

// New creates a media Engine rooted at workspaceDir.
// mediaDir is empty when [paths].media is unset (zero-copy default mode).
// When mediaDir is non-empty, it must resolve strictly inside workspaceDir;
// paths outside workspaceDir fail closed on AttachLocalFile and Open.
func New(workspaceDir, mediaDir string, cfg config.MediaConfig) *Engine {
	ws := strings.TrimSpace(workspaceDir)
	if ws != "" {
		if abs, err := filepath.Abs(ws); err == nil {
			ws = filepath.Clean(abs)
			if resolved, err := filepath.EvalSymlinks(ws); err == nil {
				ws = filepath.Clean(resolved)
			}
		}
	}

	var (
		mediaRel        string
		mediaDirInvalid bool
	)
	if trimmed := strings.TrimSpace(mediaDir); trimmed != "" {
		rel, ok := resolveMediaRel(ws, trimmed)
		if !ok {
			mediaDirInvalid = true
		} else {
			mediaRel = rel
		}
	}

	return &Engine{
		workspaceDir:    ws,
		mediaRel:        mediaRel,
		mediaDirInvalid: mediaDirInvalid,
		cfg:             cfg,
		external:        make(map[string]string),
		now:             time.Now,
	}
}

func resolveMediaRel(resolvedWS, rawMediaDir string) (string, bool) {
	if resolvedWS == "" || strings.ContainsRune(rawMediaDir, 0) {
		return "", false
	}

	var candidate string
	if filepath.IsAbs(rawMediaDir) {
		candidate = resolveWithExistingAncestors(filepath.Clean(rawMediaDir))
	} else {
		candidate = filepath.Clean(filepath.Join(resolvedWS, rawMediaDir))
	}

	rel, err := filepath.Rel(resolvedWS, candidate)
	if err != nil || rel == "." || rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) || filepath.IsAbs(rel) {
		return "", false
	}
	slashed := filepath.ToSlash(rel)
	if err := ValidateSourcePath(slashed); err != nil {
		return "", false
	}
	return slashed, true
}

// resolveWithExistingAncestors resolves symlinks for the longest existing prefix
// of cleanPath and re-appends the remaining non-existent tail.
func resolveWithExistingAncestors(cleanPath string) string {
	cur := filepath.Clean(cleanPath)
	var tail []string
	for {
		if resolved, err := filepath.EvalSymlinks(cur); err == nil {
			out := filepath.Clean(resolved)
			for i := len(tail) - 1; i >= 0; i-- {
				out = filepath.Join(out, tail[i])
			}
			return filepath.Clean(out)
		}
		parent := filepath.Dir(cur)
		if parent == cur {
			return filepath.Clean(cleanPath)
		}
		tail = append(tail, filepath.Base(cur))
		cur = parent
	}
}

// SetNow overrides the clock function used for deterministic ID generation in tests.
// Passing nil restores time.Now.
func (e *Engine) SetNow(fn func() time.Time) {
	e.mu.Lock()
	defer e.mu.Unlock()
	if fn == nil {
		e.now = time.Now
		return
	}
	e.now = fn
}

func (e *Engine) currentTime() time.Time {
	e.mu.RLock()
	fn := e.now
	e.mu.RUnlock()
	if fn == nil {
		return time.Now()
	}
	return fn()
}

// AttachLocalFile validates a local media file against the active allow list,
// magic-byte MIME rules, and per-kind byte caps.
//
// Storage behavior:
//   - If mediaDir is configured, copies the file atomically through os.OpenRoot to mediaDir/<id>.
//   - Else if the file is inside workspaceDir, records a project-relative SourcePath.
//   - Else (opt-in allowed_source_dirs or allow_git_worktrees), tracks the path
//     in memory only so private host paths are never written to Git.
func (e *Engine) AttachLocalFile(ctx context.Context, rawPath, alt string, playType model.VideoPlayType) (model.MediaDescriptor, error) {
	if err := ctx.Err(); err != nil {
		return model.MediaDescriptor{}, err
	}
	if e.mediaDirInvalid {
		return model.MediaDescriptor{}, fmt.Errorf("%w: configured media directory escapes workspace", ErrOutsideAllowList)
	}

	alt = strings.TrimSpace(alt)
	if alt == "" {
		return model.MediaDescriptor{}, fmt.Errorf("%w: alt text is required", ErrInvalidInput)
	}

	rawPath = strings.TrimSpace(rawPath)
	if rawPath == "" || strings.ContainsRune(rawPath, 0) {
		return model.MediaDescriptor{}, fmt.Errorf("%w: media file path is invalid", ErrInvalidInput)
	}

	roots, err := AllowedRoots(e.workspaceDir, e.cfg)
	if err != nil {
		return model.MediaDescriptor{}, err
	}
	workspaceRoot := roots[0]

	candidate := rawPath
	if !filepath.IsAbs(candidate) {
		candidate = filepath.Join(workspaceRoot, candidate)
	}
	candidate = filepath.Clean(candidate)

	resolvedPath, err := filepath.EvalSymlinks(candidate)
	if err != nil {
		// Close existence and file-type oracles outside the allow list:
		// any EvalSymlinks error (ENOENT, ENOTDIR, EACCES, etc.) for a path whose
		// longest resolvable ancestor lies outside roots returns ErrOutsideAllowList.
		if !isCandidateWithinRoots(roots, candidate) {
			return model.MediaDescriptor{}, fmt.Errorf("%w: %s", ErrOutsideAllowList, rawPath)
		}
		if errors.Is(err, fs.ErrNotExist) {
			return model.MediaDescriptor{}, fmt.Errorf("%w: %s", ErrNotFound, rawPath)
		}
		return model.MediaDescriptor{}, fmt.Errorf("resolve media path: %w", err)
	}
	resolvedPath = filepath.Clean(resolvedPath)

	matchedRoot, ok := matchAllowedRoot(roots, resolvedPath)
	if !ok {
		return model.MediaDescriptor{}, fmt.Errorf("%w: %s", ErrOutsideAllowList, rawPath)
	}

	relInRoot, err := filepath.Rel(matchedRoot, resolvedPath)
	if err != nil || relInRoot == "." || relInRoot == ".." || strings.HasPrefix(relInRoot, ".."+string(filepath.Separator)) {
		return model.MediaDescriptor{}, fmt.Errorf("%w: %s", ErrInvalidInput, rawPath)
	}

	f, err := openInRoot(matchedRoot, relInRoot)
	if err != nil {
		if errors.Is(err, ErrInvalidInput) {
			return model.MediaDescriptor{}, err
		}
		if errors.Is(err, fs.ErrNotExist) {
			return model.MediaDescriptor{}, fmt.Errorf("%w: %s", ErrNotFound, rawPath)
		}
		return model.MediaDescriptor{}, fmt.Errorf("%w: %w", ErrOutsideAllowList, err)
	}
	defer func() { _ = f.Close() }()

	info, err := f.Stat()
	if err != nil {
		return model.MediaDescriptor{}, fmt.Errorf("stat media file: %w", err)
	}
	if !info.Mode().IsRegular() {
		return model.MediaDescriptor{}, fmt.Errorf("%w: media path is not a regular file", ErrInvalidInput)
	}

	header, err := readHeader(f)
	if err != nil {
		return model.MediaDescriptor{}, fmt.Errorf("read media header: %w", err)
	}

	detectedMIME, kind, ext, ok := DetectMIME(header)
	if !ok || !IsAllowedMIME(detectedMIME, e.cfg) {
		return model.MediaDescriptor{}, fmt.Errorf("%w: content does not match an allowed media format", ErrUnsupportedMedia)
	}

	normalizedPlayType, err := validatePlayType(kind, playType)
	if err != nil {
		return model.MediaDescriptor{}, err
	}

	limit := e.limitForKind(kind)
	if limit <= 0 {
		return model.MediaDescriptor{}, fmt.Errorf("%w: configured size limit is not positive", ErrTooLarge)
	}
	if info.Size() > limit {
		return model.MediaDescriptor{}, fmt.Errorf("%w: file size %d exceeds %d bytes", ErrTooLarge, info.Size(), limit)
	}

	if _, err := f.Seek(0, io.SeekStart); err != nil {
		return model.MediaDescriptor{}, fmt.Errorf("rewind media file: %w", err)
	}

	var (
		size       int64
		sha256Hex  string
		id         string
		sourcePath string
	)

	if e.mediaRel != "" {
		size, sha256Hex, id, err = e.copyAtomically(ctx, f, limit, ext)
		if err != nil {
			return model.MediaDescriptor{}, err
		}
	} else {
		size, sha256Hex, err = hashStream(ctx, f, limit)
		if err != nil {
			return model.MediaDescriptor{}, err
		}
		id = GenerateID(e.currentTime(), sha256Hex, ext)

		if IsWithinRoot(workspaceRoot, resolvedPath) {
			relWorkspace, err := filepath.Rel(workspaceRoot, resolvedPath)
			if err != nil {
				return model.MediaDescriptor{}, fmt.Errorf("compute workspace relative path: %w", err)
			}
			slashed := filepath.ToSlash(relWorkspace)
			if err := ValidateSourcePath(slashed); err != nil {
				return model.MediaDescriptor{}, err
			}
			sourcePath = slashed
		} else {
			e.mu.Lock()
			e.external[id] = resolvedPath
			e.mu.Unlock()
		}
	}

	return model.MediaDescriptor{
		ID:         id,
		Kind:       kind,
		MIME:       detectedMIME,
		Filename:   filepath.Base(resolvedPath),
		Size:       size,
		SHA256:     sha256Hex,
		Alt:        alt,
		PlayType:   normalizedPlayType,
		SourcePath: sourcePath,
		Available:  true,
	}, nil
}

// Open resolves and opens a media item using os.OpenRoot containment.
// It checks: (1) opt-in mediaDir inside workspaceDir, (2) project-relative SourcePath,
// and (3) in-memory external allow-list mapping. It re-verifies regular file status,
// magic-byte MIME, and byte limits before rewinding the file to offset 0.
func (e *Engine) Open(desc model.MediaDescriptor) (*os.File, model.MediaDescriptor, time.Time, error) {
	if e.mediaDirInvalid {
		return nil, model.MediaDescriptor{}, time.Time{}, fmt.Errorf("%w: configured media directory escapes workspace", ErrOutsideAllowList)
	}
	if err := ValidateID(desc.ID); err != nil {
		return nil, model.MediaDescriptor{}, time.Time{}, err
	}

	f, err := e.openCandidate(desc)
	if err != nil {
		return nil, model.MediaDescriptor{}, time.Time{}, err
	}

	var keepOpen bool
	defer func() {
		if !keepOpen {
			_ = f.Close()
		}
	}()

	info, err := f.Stat()
	if err != nil {
		return nil, model.MediaDescriptor{}, time.Time{}, fmt.Errorf("stat media file: %w", err)
	}
	if !info.Mode().IsRegular() {
		return nil, model.MediaDescriptor{}, time.Time{}, fmt.Errorf("%w: media is not a regular file", ErrUnsupportedMedia)
	}

	header, err := readHeader(f)
	if err != nil {
		return nil, model.MediaDescriptor{}, time.Time{}, fmt.Errorf("read media header: %w", err)
	}

	detectedMIME, kind, _, ok := DetectMIME(header)
	if !ok || !IsAllowedMIME(detectedMIME, e.cfg) {
		return nil, model.MediaDescriptor{}, time.Time{}, fmt.Errorf("%w: detected media type is not allowed", ErrUnsupportedMedia)
	}

	limit := e.limitForKind(kind)
	if limit <= 0 || info.Size() > limit {
		return nil, model.MediaDescriptor{}, time.Time{}, fmt.Errorf("%w: file size %d exceeds %d bytes", ErrTooLarge, info.Size(), limit)
	}

	if _, err := f.Seek(0, io.SeekStart); err != nil {
		return nil, model.MediaDescriptor{}, time.Time{}, fmt.Errorf("rewind media file: %w", err)
	}

	actual := desc
	actual.Kind = kind
	actual.MIME = detectedMIME
	actual.Size = info.Size()
	if actual.Filename == "" {
		actual.Filename = filepath.Base(info.Name())
	}
	actual.Available = true

	keepOpen = true
	return f, actual, info.ModTime(), nil
}

// ResolveAvailability reports whether desc can be safely opened and passes
// regular-file, magic-byte MIME, and size checks.
func (e *Engine) ResolveAvailability(desc model.MediaDescriptor) bool {
	if e == nil {
		return false
	}
	f, _, _, err := e.Open(desc)
	if err != nil {
		return false
	}
	_ = f.Close()
	return true
}

// ForgetExternal removes id from the in-memory external media path map so
// deleted or rolled-back Decisions do not leave stale host path entries in RAM.
func (e *Engine) ForgetExternal(id string) {
	if e == nil || id == "" {
		return
	}
	e.mu.Lock()
	delete(e.external, id)
	e.mu.Unlock()
}

// RemoveManagedFile deletes id from the opt-in repository media directory
// strictly through os.OpenRoot. It is a no-op when [paths].media is unset.
func (e *Engine) RemoveManagedFile(id string) error {
	if e == nil || e.mediaRel == "" || e.mediaDirInvalid {
		return nil
	}
	if err := ValidateID(id); err != nil {
		return err
	}
	wsRoot, err := os.OpenRoot(e.workspaceDir)
	if err != nil {
		return err
	}
	defer func() { _ = wsRoot.Close() }()

	mRoot, err := wsRoot.OpenRoot(filepath.FromSlash(e.mediaRel))
	if err != nil {
		if errors.Is(err, fs.ErrNotExist) {
			return nil
		}
		return err
	}
	defer func() { _ = mRoot.Close() }()

	if err := mRoot.Remove(id); err != nil && !errors.Is(err, fs.ErrNotExist) {
		return err
	}
	return nil
}

func (e *Engine) openCandidate(desc model.MediaDescriptor) (*os.File, error) {
	// 1. Opt-in repository media directory strictly contained inside workspaceDir.
	if e.mediaRel != "" {
		f, err := e.openInMediaDir(desc.ID)
		if err == nil {
			return f, nil
		}
		if errors.Is(err, ErrInvalidInput) {
			return nil, fmt.Errorf("%w: media is not a regular file", ErrUnsupportedMedia)
		}
		if !errors.Is(err, fs.ErrNotExist) {
			return nil, fmt.Errorf("%w: %w", ErrOutsideAllowList, err)
		}
	}

	// 2. Project-relative SourcePath inside workspaceDir.
	if desc.SourcePath != "" {
		if err := ValidateSourcePath(desc.SourcePath); err != nil {
			return nil, fmt.Errorf("%w: %w", ErrOutsideAllowList, err)
		}
		f, err := openInRoot(e.workspaceDir, filepath.FromSlash(desc.SourcePath))
		if err == nil {
			return f, nil
		}
		if errors.Is(err, ErrInvalidInput) {
			return nil, fmt.Errorf("%w: media is not a regular file", ErrUnsupportedMedia)
		}
		if !errors.Is(err, fs.ErrNotExist) {
			return nil, fmt.Errorf("%w: %w", ErrOutsideAllowList, err)
		}
	}

	// 3. In-memory external/worktree allow-list mapping (re-verified against current roots).
	e.mu.RLock()
	extPath, ok := e.external[desc.ID]
	e.mu.RUnlock()
	if ok {
		roots, err := AllowedRoots(e.workspaceDir, e.cfg)
		if err != nil {
			return nil, err
		}
		resolvedExt, err := filepath.EvalSymlinks(extPath)
		if err != nil {
			if errors.Is(err, fs.ErrNotExist) {
				return nil, fmt.Errorf("%w: %s", ErrNotFound, desc.ID)
			}
			return nil, fmt.Errorf("resolve external media path: %w", err)
		}
		resolvedExt = filepath.Clean(resolvedExt)

		matchedRoot, allowed := matchAllowedRoot(roots, resolvedExt)
		if !allowed {
			return nil, fmt.Errorf("%w: media %q is outside allowed roots", ErrOutsideAllowList, desc.ID)
		}
		rel, err := filepath.Rel(matchedRoot, resolvedExt)
		if err != nil || rel == "." || rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) {
			return nil, fmt.Errorf("%w: media %q path escapes root", ErrOutsideAllowList, desc.ID)
		}
		f, err := openInRoot(matchedRoot, rel)
		if err == nil {
			return f, nil
		}
		if errors.Is(err, ErrInvalidInput) {
			return nil, fmt.Errorf("%w: media is not a regular file", ErrUnsupportedMedia)
		}
		if errors.Is(err, fs.ErrNotExist) {
			return nil, fmt.Errorf("%w: %s", ErrNotFound, desc.ID)
		}
		return nil, fmt.Errorf("%w: %w", ErrOutsideAllowList, err)
	}

	return nil, fmt.Errorf("%w: %s", ErrNotFound, desc.ID)
}

func (e *Engine) openInMediaDir(id string) (*os.File, error) {
	wsRoot, err := os.OpenRoot(e.workspaceDir)
	if err != nil {
		return nil, err
	}
	defer func() { _ = wsRoot.Close() }()

	mRoot, err := wsRoot.OpenRoot(filepath.FromSlash(e.mediaRel))
	if err != nil {
		return nil, err
	}
	defer func() { _ = mRoot.Close() }()

	return openRegularInRoot(mRoot, id)
}

func (e *Engine) limitForKind(kind model.MediaKind) int64 {
	switch kind {
	case model.MediaKindImage:
		return e.cfg.MaxImageBytes
	case model.MediaKindVideo:
		return e.cfg.MaxVideoBytes
	default:
		return 0
	}
}

func validatePlayType(kind model.MediaKind, playType model.VideoPlayType) (model.VideoPlayType, error) {
	trimmed := model.VideoPlayType(strings.TrimSpace(string(playType)))
	switch kind {
	case model.MediaKindImage:
		if trimmed != "" {
			return "", fmt.Errorf("%w: play_type must be empty for image media", ErrInvalidInput)
		}
		return "", nil
	case model.MediaKindVideo:
		if trimmed == "" {
			return model.VideoPlayNormal, nil
		}
		if !trimmed.IsValid() {
			return "", fmt.Errorf("%w: invalid video play_type %q", ErrInvalidInput, trimmed)
		}
		return trimmed, nil
	default:
		return "", fmt.Errorf("%w: unsupported media kind %q", ErrUnsupportedMedia, kind)
	}
}

// copyAtomically streams src into a temporary file inside workspaceDir/mediaRel
// strictly through os.OpenRoot, syncs it, and atomically renames it to the media ID.
func (e *Engine) copyAtomically(ctx context.Context, src io.Reader, limit int64, ext string) (int64, string, string, error) {
	wsRoot, err := os.OpenRoot(e.workspaceDir)
	if err != nil {
		return 0, "", "", fmt.Errorf("open workspace root: %w", err)
	}
	defer func() { _ = wsRoot.Close() }()

	mediaRelOS := filepath.FromSlash(e.mediaRel)
	if err := wsRoot.MkdirAll(mediaRelOS, 0o755); err != nil {
		return 0, "", "", fmt.Errorf("%w: create media directory %q: %w", ErrOutsideAllowList, e.mediaRel, err)
	}

	mRoot, err := wsRoot.OpenRoot(mediaRelOS)
	if err != nil {
		return 0, "", "", fmt.Errorf("%w: open media directory %q: %w", ErrOutsideAllowList, e.mediaRel, err)
	}
	defer func() { _ = mRoot.Close() }()

	tmpFile, tmpName, err := createTempInRoot(mRoot)
	if err != nil {
		return 0, "", "", fmt.Errorf("create temp media file: %w", err)
	}
	var committed bool
	defer func() {
		if !committed {
			_ = tmpFile.Close()
			_ = mRoot.Remove(tmpName)
		}
	}()

	hasher := sha256.New()
	written, err := copyWithLimit(ctx, io.MultiWriter(tmpFile, hasher), src, limit)
	if err != nil {
		return 0, "", "", err
	}

	if err := tmpFile.Sync(); err != nil {
		return 0, "", "", fmt.Errorf("sync temp media file: %w", err)
	}
	if err := tmpFile.Chmod(0o644); err != nil {
		return 0, "", "", fmt.Errorf("chmod temp media file: %w", err)
	}
	if err := tmpFile.Close(); err != nil {
		return 0, "", "", fmt.Errorf("close temp media file: %w", err)
	}

	sha256Hex := hex.EncodeToString(hasher.Sum(nil))
	id := GenerateID(e.currentTime(), sha256Hex, ext)
	if err := mRoot.Rename(tmpName, id); err != nil {
		return 0, "", "", fmt.Errorf("rename temp media file: %w", err)
	}
	committed = true
	syncRootDir(mRoot)
	return written, sha256Hex, id, nil
}

func createTempInRoot(root *os.Root) (*os.File, string, error) {
	var raw [8]byte
	for range 16 {
		if _, err := rand.Read(raw[:]); err != nil {
			return nil, "", err
		}
		name := ".media-" + hex.EncodeToString(raw[:]) + ".tmp"
		f, err := root.OpenFile(name, os.O_RDWR|os.O_CREATE|os.O_EXCL, 0o600)
		if err == nil {
			return f, name, nil
		}
		if !errors.Is(err, fs.ErrExist) {
			return nil, "", err
		}
	}
	return nil, "", errors.New("could not allocate unique temp filename")
}

func hashStream(ctx context.Context, src io.Reader, limit int64) (int64, string, error) {
	hasher := sha256.New()
	written, err := copyWithLimit(ctx, hasher, src, limit)
	if err != nil {
		return 0, "", err
	}
	return written, hex.EncodeToString(hasher.Sum(nil)), nil
}

func copyWithLimit(ctx context.Context, dst io.Writer, src io.Reader, limit int64) (int64, error) {
	reader := src
	if limit < math.MaxInt64 {
		reader = io.LimitReader(src, limit+1)
	}
	buf := make([]byte, copyBufferSize)
	var total int64
	for {
		if err := ctx.Err(); err != nil {
			return total, err
		}
		n, readErr := reader.Read(buf)
		if n > 0 {
			if int64(n) > limit-total {
				return total, fmt.Errorf("%w: stream exceeds %d bytes", ErrTooLarge, limit)
			}
			total += int64(n)
			if _, writeErr := dst.Write(buf[:n]); writeErr != nil {
				return total, fmt.Errorf("write media stream: %w", writeErr)
			}
		}
		if readErr != nil {
			if errors.Is(readErr, io.EOF) {
				return total, nil
			}
			return total, fmt.Errorf("read media stream: %w", readErr)
		}
	}
}

func readHeader(r io.Reader) ([]byte, error) {
	buf := make([]byte, sniffBytes)
	n, err := io.ReadFull(r, buf)
	if err != nil && !errors.Is(err, io.EOF) && !errors.Is(err, io.ErrUnexpectedEOF) {
		return nil, err
	}
	return buf[:n], nil
}

func isCandidateWithinRoots(roots []string, cleanCandidate string) bool {
	resolved := resolveWithExistingAncestors(cleanCandidate)
	_, ok := matchAllowedRoot(roots, resolved)
	return ok
}

func openInRoot(rootDir, relPath string) (*os.File, error) {
	root, err := os.OpenRoot(rootDir)
	if err != nil {
		return nil, err
	}
	defer func() { _ = root.Close() }()
	return openRegularInRoot(root, relPath)
}

// openRegularInRoot verifies regular-file status with root.Stat before calling
// root.Open so FIFOs and device files cannot block or execute side effects.
func openRegularInRoot(root *os.Root, relPath string) (*os.File, error) {
	info, err := root.Stat(relPath)
	if err != nil {
		return nil, err
	}
	if !info.Mode().IsRegular() {
		return nil, fmt.Errorf("%w: path is not a regular file", ErrInvalidInput)
	}
	return root.Open(relPath)
}

func syncRootDir(root *os.Root) {
	if runtime.GOOS == "windows" {
		return
	}
	d, err := root.Open(".")
	if err != nil {
		return
	}
	_ = d.Sync()
	_ = d.Close()
}
