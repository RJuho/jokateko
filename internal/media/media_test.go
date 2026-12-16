package media_test

import (
	"bytes"
	"context"
	"errors"
	"io"
	"math"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/RJuho/jokateko/internal/config"
	"github.com/RJuho/jokateko/internal/media"
	"github.com/RJuho/jokateko/internal/model"
)

func samplePNG(extra int) []byte {
	base := []byte{0x89, 'P', 'N', 'G', '\r', '\n', 0x1A, '\n', 0, 0, 0, 13, 'I', 'H', 'D', 'R'}
	if extra <= 0 {
		return base
	}
	return append(base, bytes.Repeat([]byte{0x42}, extra)...)
}

func sampleJPEG() []byte {
	return []byte{0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, 'J', 'F', 'I', 'F', 0x00, 0x01}
}

func sampleGIF87a() []byte {
	return []byte("GIF87a\x01\x00\x01\x00\x00\x00\x00;")
}

func sampleGIF89a() []byte {
	return []byte("GIF89a\x01\x00\x01\x00\x00\x00\x00;")
}

func sampleWebP() []byte {
	return []byte{'R', 'I', 'F', 'F', 0x14, 0x00, 0x00, 0x00, 'W', 'E', 'B', 'P', 'V', 'P', '8', ' '}
}

func sampleMP4(extra int) []byte {
	base := []byte{0x00, 0x00, 0x00, 0x18, 'f', 't', 'y', 'p', 'i', 's', 'o', 'm', 0x00, 0x00, 0x02, 0x00, 'i', 's', 'o', 'm', 'm', 'p', '4', '1'}
	if extra <= 0 {
		return base
	}
	return append(base, bytes.Repeat([]byte{0x11}, extra)...)
}

func sampleWebM() []byte {
	return []byte{0x1A, 0x45, 0xDF, 0xA3, 0x9F, 0x42, 0x86, 0x81, 0x01, 0x42, 0x82, 0x84, 'w', 'e', 'b', 'm'}
}

func defaultMediaCfg(dir string) config.MediaConfig {
	return config.Default(dir).Media
}

func writeFile(t *testing.T, path string, data []byte) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatalf("mkdir %s: %v", filepath.Dir(path), err)
	}
	if err := os.WriteFile(path, data, 0o644); err != nil {
		t.Fatalf("write %s: %v", path, err)
	}
}

func TestValidateIDAndGenerateID(t *testing.T) {
	fixedTime := time.Date(2026, 12, 16, 23, 59, 0, 0, time.UTC)
	got := media.GenerateID(fixedTime, "ABCDEF0123456789ffffffffff", ".PNG")
	want := "261216-abcdef0123456789.png"
	if got != want {
		t.Fatalf("GenerateID = %q, want %q", got, want)
	}
	if err := media.ValidateID(got); err != nil {
		t.Fatalf("ValidateID(%q) unexpected error: %v", got, err)
	}

	valid := []string{
		"a.png",
		"261216-0123456789abcdef.webp",
		strings.Repeat("a", 81) + ".mp4",
		"0-1-2.webm",
	}
	for _, id := range valid {
		if err := media.ValidateID(id); err != nil {
			t.Errorf("ValidateID(%q) failed: %v", id, err)
		}
	}

	invalid := []string{
		"",
		"-leading-dash.png",
		".hidden.png",
		"../escape.png",
		"sub/dir.png",
		`sub\dir.png`,
		"UPPER.png",
		"bad.PNG",
		"noext",
		"short.a",
		"toolongext.abcdef",
		strings.Repeat("a", 82) + ".png",
		"bad\x00id.png",
		"two.dots.png",
	}
	for _, id := range invalid {
		err := media.ValidateID(id)
		if !errors.Is(err, media.ErrInvalidID) {
			t.Errorf("ValidateID(%q) = %v, want ErrInvalidID", id, err)
		}
	}
}

func TestValidateSourcePath(t *testing.T) {
	valid := []string{
		"image.png",
		"assets/ui/screen.webp",
		".jokateko/media/clip.mp4",
		"..cache/demo.png",
	}
	for _, p := range valid {
		if err := media.ValidateSourcePath(p); err != nil {
			t.Errorf("ValidateSourcePath(%q) unexpected error: %v", p, err)
		}
	}

	invalid := []string{
		"",
		"/",
		"/etc/passwd",
		"../secret.png",
		"assets/../../secret.png",
		"./image.png",
		"assets/./image.png",
		"assets//image.png",
		"assets/image.png/",
		`assets\image.png`,
		"assets/bad\x00.png",
		"C:/Users/demo.png",
		"c:demo.png",
	}
	for _, p := range invalid {
		if err := media.ValidateSourcePath(p); !errors.Is(err, media.ErrInvalidInput) {
			t.Errorf("ValidateSourcePath(%q) = %v, want ErrInvalidInput", p, err)
		}
	}
}

func TestDetectMIMEAllFormatsAndRejections(t *testing.T) {
	accepted := []struct {
		name     string
		data     []byte
		wantMIME string
		wantKind model.MediaKind
		wantExt  string
	}{
		{"png", samplePNG(0), "image/png", model.MediaKindImage, "png"},
		{"jpeg", sampleJPEG(), "image/jpeg", model.MediaKindImage, "jpg"},
		{"gif87a", sampleGIF87a(), "image/gif", model.MediaKindImage, "gif"},
		{"gif89a", sampleGIF89a(), "image/gif", model.MediaKindImage, "gif"},
		{"webp", sampleWebP(), "image/webp", model.MediaKindImage, "webp"},
		{"mp4", sampleMP4(0), "video/mp4", model.MediaKindVideo, "mp4"},
		{"webm", sampleWebM(), "video/webm", model.MediaKindVideo, "webm"},
	}

	for _, tc := range accepted {
		t.Run("accept_"+tc.name, func(t *testing.T) {
			mime, kind, ext, ok := media.DetectMIME(tc.data)
			if !ok {
				t.Fatalf("DetectMIME(%s) returned ok=false", tc.name)
			}
			if mime != tc.wantMIME || kind != tc.wantKind || ext != tc.wantExt {
				t.Fatalf("DetectMIME(%s) = (%q, %q, %q), want (%q, %q, %q)", tc.name, mime, kind, ext, tc.wantMIME, tc.wantKind, tc.wantExt)
			}
		})
	}

	rejected := []struct {
		name string
		data []byte
	}{
		{"empty", nil},
		{"svg", []byte(`<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>`)},
		{"html", []byte(`<!DOCTYPE html><html><body><script>alert(1)</script></body></html>`)},
		{"html_with_ftyp", []byte(`<!--ftypisom--><script>alert(1)</script>`)},
		{"xml", []byte(`<?xml version="1.0"?><root/>`)},
		{"plain_text", []byte("hello world")},
		{"elf_binary", []byte{0x7f, 'E', 'L', 'F', 0x02, 0x01, 0x01, 0x00}},
		{"mp4_zero_box_size", []byte{0x00, 0x00, 0x00, 0x00, 'f', 't', 'y', 'p', 'i', 's', 'o', 'm'}},
		{"mp4_tiny_box_size", []byte{0x00, 0x00, 0x00, 0x08, 'f', 't', 'y', 'p', 'i', 's', 'o', 'm'}},
		{"mkv_not_webm", []byte{0x1A, 0x45, 0xDF, 0xA3, 0x42, 0x82, 0x88, 'm', 'a', 't', 'r', 'o', 's', 'k', 'a'}},
		{"riff_avi_not_webp", []byte{'R', 'I', 'F', 'F', 0x10, 0x00, 0x00, 0x00, 'A', 'V', 'I', ' '}},
	}

	for _, tc := range rejected {
		t.Run("reject_"+tc.name, func(t *testing.T) {
			if mime, _, _, ok := media.DetectMIME(tc.data); ok {
				t.Fatalf("DetectMIME(%s) unexpectedly matched %q", tc.name, mime)
			}
		})
	}
}

func TestAttachDefaultWorkspaceOnlyAndSecurityBoundaries(t *testing.T) {
	base := t.TempDir()
	ws := filepath.Join(base, "project")
	outside := filepath.Join(base, "outside")
	if err := os.MkdirAll(ws, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(outside, 0o755); err != nil {
		t.Fatal(err)
	}

	inWS := filepath.Join(ws, "docs", "mock.png")
	outFile := filepath.Join(outside, "secret.png")
	writeFile(t, inWS, samplePNG(32))
	writeFile(t, outFile, samplePNG(32))

	// Symlink inside workspace pointing outside workspace.
	escapeLink := filepath.Join(ws, "docs", "escape.png")
	if err := os.Symlink(outFile, escapeLink); err != nil {
		t.Fatalf("create symlink: %v", err)
	}

	cfg := defaultMediaCfg(ws)
	eng := media.New(ws, "", cfg)
	eng.SetNow(func() time.Time { return time.Date(2026, 12, 16, 12, 0, 0, 0, time.UTC) })

	// 1. Allowed workspace file: zero-copy, project-relative SourcePath.
	desc, err := eng.AttachLocalFile(t.Context(), "docs/mock.png", "UI mockup", "")
	if err != nil {
		t.Fatalf("AttachLocalFile workspace file: %v", err)
	}
	if desc.SourcePath != "docs/mock.png" {
		t.Errorf("SourcePath = %q, want %q", desc.SourcePath, "docs/mock.png")
	}
	if desc.MIME != "image/png" || desc.Kind != model.MediaKindImage || !desc.Available {
		t.Errorf("unexpected descriptor: %+v", desc)
	}
	if !eng.ResolveAvailability(desc) {
		t.Error("expected ResolveAvailability to return true")
	}

	// 2. Reject absolute external path.
	if _, err := eng.AttachLocalFile(t.Context(), outFile, "External", ""); !errors.Is(err, media.ErrOutsideAllowList) {
		t.Errorf("external path error = %v, want ErrOutsideAllowList", err)
	}

	// 3. Reject relative traversal path.
	if _, err := eng.AttachLocalFile(t.Context(), "../outside/secret.png", "Traversal", ""); !errors.Is(err, media.ErrOutsideAllowList) {
		t.Errorf("traversal path error = %v, want ErrOutsideAllowList", err)
	}

	// 4. Reject symlink escaping workspace.
	if _, err := eng.AttachLocalFile(t.Context(), "docs/escape.png", "Symlink escape", ""); !errors.Is(err, media.ErrOutsideAllowList) {
		t.Errorf("symlink escape error = %v, want ErrOutsideAllowList", err)
	}

	// 5. Reject symlink escape on Open (even if descriptor was crafted or file swapped post-attach).
	crafted := desc
	crafted.SourcePath = "docs/escape.png"
	if f, _, _, err := eng.Open(crafted); !errors.Is(err, media.ErrOutsideAllowList) {
		if f != nil {
			_ = f.Close()
		}
		t.Errorf("Open symlink escape error = %v, want ErrOutsideAllowList", err)
	}

	// 6. Reject directory and blank alt.
	if _, err := eng.AttachLocalFile(t.Context(), "docs", "A dir", ""); !errors.Is(err, media.ErrInvalidInput) {
		t.Errorf("directory attach error = %v, want ErrInvalidInput", err)
	}
	if _, err := eng.AttachLocalFile(t.Context(), "docs/mock.png", "   ", ""); !errors.Is(err, media.ErrInvalidInput) {
		t.Errorf("blank alt error = %v, want ErrInvalidInput", err)
	}

	// 7. Disguised SVG with .png extension is rejected.
	fakePNG := filepath.Join(ws, "docs", "fake.png")
	writeFile(t, fakePNG, []byte(`<svg xmlns="http://www.w3.org/2000/svg"></svg>`))
	if _, err := eng.AttachLocalFile(t.Context(), fakePNG, "Fake PNG", ""); !errors.Is(err, media.ErrUnsupportedMedia) {
		t.Errorf("disguised SVG error = %v, want ErrUnsupportedMedia", err)
	}

	// 8. Tampering with file content on disk after attach is caught by Open re-sniffing.
	writeFile(t, inWS, []byte("<html>not a png</html>"))
	if f, _, _, err := eng.Open(desc); !errors.Is(err, media.ErrUnsupportedMedia) {
		if f != nil {
			_ = f.Close()
		}
		t.Errorf("Open tampered file error = %v, want ErrUnsupportedMedia", err)
	}
	if eng.ResolveAvailability(desc) {
		t.Error("expected ResolveAvailability to return false for tampered file")
	}

	// 9. Missing file returns ErrNotFound.
	if err := os.Remove(inWS); err != nil {
		t.Fatal(err)
	}
	if f, _, _, err := eng.Open(desc); !errors.Is(err, media.ErrNotFound) {
		if f != nil {
			_ = f.Close()
		}
		t.Errorf("Open deleted file error = %v, want ErrNotFound", err)
	}
	if eng.ResolveAvailability(desc) {
		t.Error("expected ResolveAvailability to return false for deleted file")
	}
}

func TestOptInAllowedSourceDirsAndNoGitLeak(t *testing.T) {
	base := t.TempDir()
	ws := filepath.Join(base, "project")
	sharedDir := filepath.Join(base, "shared-shots")
	writeFile(t, filepath.Join(sharedDir, "capture.webp"), sampleWebP())
	if err := os.MkdirAll(ws, 0o755); err != nil {
		t.Fatal(err)
	}

	cfg := defaultMediaCfg(ws)
	cfg.AllowedSourceDirs = []string{
		sharedDir,
		filepath.Join(base, "does-not-exist-optional"),
	}

	roots, err := media.AllowedRoots(ws, cfg)
	if err != nil {
		t.Fatalf("AllowedRoots: %v", err)
	}
	if len(roots) != 2 {
		t.Fatalf("expected 2 resolved roots (workspace + sharedDir), got %v", roots)
	}

	eng := media.New(ws, "", cfg)
	desc, err := eng.AttachLocalFile(t.Context(), filepath.Join(sharedDir, "capture.webp"), "External capture", "")
	if err != nil {
		t.Fatalf("AttachLocalFile external allow-listed dir: %v", err)
	}
	if desc.SourcePath != "" {
		t.Errorf("external file must not leak host path into SourcePath; got %q", desc.SourcePath)
	}

	f, actual, _, err := eng.Open(desc)
	if err != nil {
		t.Fatalf("Open external media: %v", err)
	}
	defer func() { _ = f.Close() }()
	gotBytes, err := io.ReadAll(f)
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(gotBytes, sampleWebP()) {
		t.Errorf("opened external bytes mismatch")
	}
	if actual.MIME != "image/webp" {
		t.Errorf("MIME = %q, want image/webp", actual.MIME)
	}
}

func TestOptInGitWorktreesMainAndLinkedLayouts(t *testing.T) {
	base := t.TempDir()
	mainRepo := filepath.Join(base, "main-repo")
	wt1 := filepath.Join(base, "wt-feature")
	wt2 := filepath.Join(base, "wt-review")

	// Construct realistic Git main repo + 2 linked worktrees + 1 stale pruned entry.
	mainGit := filepath.Join(mainRepo, ".git")
	wt1GitDir := filepath.Join(mainGit, "worktrees", "wt-feature")
	wt2GitDir := filepath.Join(mainGit, "worktrees", "wt-review")
	staleGitDir := filepath.Join(mainGit, "worktrees", "wt-deleted")

	writeFile(t, filepath.Join(wt1GitDir, "gitdir"), []byte(filepath.ToSlash(filepath.Join(wt1, ".git"))+"\n"))
	writeFile(t, filepath.Join(wt1GitDir, "commondir"), []byte("../..\n"))
	writeFile(t, filepath.Join(wt1, ".git"), []byte("gitdir: "+filepath.ToSlash(wt1GitDir)+"\n"))

	writeFile(t, filepath.Join(wt2GitDir, "gitdir"), []byte(filepath.ToSlash(filepath.Join(wt2, ".git"))+"\n"))
	writeFile(t, filepath.Join(wt2GitDir, "commondir"), []byte("../..\n"))
	writeFile(t, filepath.Join(wt2, ".git"), []byte("gitdir: "+filepath.ToSlash(wt2GitDir)+"\n"))

	writeFile(t, filepath.Join(staleGitDir, "gitdir"), []byte(filepath.ToSlash(filepath.Join(base, "gone-wt", ".git"))+"\n"))

	writeFile(t, filepath.Join(mainRepo, "main.png"), samplePNG(8))
	writeFile(t, filepath.Join(wt1, "feature.png"), samplePNG(12))
	writeFile(t, filepath.Join(wt2, "review.png"), samplePNG(16))

	resolvedMain, _ := filepath.EvalSymlinks(mainRepo)
	resolvedWT1, _ := filepath.EvalSymlinks(wt1)
	resolvedWT2, _ := filepath.EvalSymlinks(wt2)

	t.Run("disabled by default rejects sibling worktree", func(t *testing.T) {
		cfg := defaultMediaCfg(mainRepo)
		cfg.AllowGitWorktrees = false

		roots, err := media.AllowedRoots(mainRepo, cfg)
		if err != nil {
			t.Fatalf("AllowedRoots: %v", err)
		}
		if len(roots) != 1 || roots[0] != resolvedMain {
			t.Fatalf("default roots = %v, want [%s]", roots, resolvedMain)
		}

		eng := media.New(mainRepo, "", cfg)
		if _, err := eng.AttachLocalFile(t.Context(), filepath.Join(wt1, "feature.png"), "Feature shot", ""); !errors.Is(err, media.ErrOutsideAllowList) {
			t.Errorf("worktree attach with flag=false: got %v, want ErrOutsideAllowList", err)
		}
	})

	t.Run("enabled from main repo discovers linked worktrees", func(t *testing.T) {
		cfg := defaultMediaCfg(mainRepo)
		cfg.AllowGitWorktrees = true

		roots, err := media.AllowedRoots(mainRepo, cfg)
		if err != nil {
			t.Fatalf("AllowedRoots: %v", err)
		}
		for _, want := range []string{resolvedMain, resolvedWT1, resolvedWT2} {
			if !slices.Contains(roots, want) {
				t.Errorf("expected root %q in %v", want, roots)
			}
		}

		eng := media.New(mainRepo, "", cfg)
		desc, err := eng.AttachLocalFile(t.Context(), filepath.Join(wt1, "feature.png"), "Feature shot", "")
		if err != nil {
			t.Fatalf("attach from linked worktree: %v", err)
		}
		if desc.SourcePath != "" {
			t.Errorf("linked worktree media must not store host path in SourcePath; got %q", desc.SourcePath)
		}
		if !eng.ResolveAvailability(desc) {
			t.Error("expected linked worktree media to be available")
		}
	})

	t.Run("enabled from linked worktree discovers main repo and sibling worktrees", func(t *testing.T) {
		cfg := defaultMediaCfg(wt1)
		cfg.AllowGitWorktrees = true

		roots, err := media.AllowedRoots(wt1, cfg)
		if err != nil {
			t.Fatalf("AllowedRoots: %v", err)
		}
		for _, want := range []string{resolvedWT1, resolvedMain, resolvedWT2} {
			if !slices.Contains(roots, want) {
				t.Errorf("expected root %q in %v", want, roots)
			}
		}

		eng := media.New(wt1, "", cfg)
		for _, path := range []string{filepath.Join(mainRepo, "main.png"), filepath.Join(wt2, "review.png")} {
			desc, err := eng.AttachLocalFile(t.Context(), path, "Cross-worktree shot", "")
			if err != nil {
				t.Fatalf("attach %s from linked worktree: %v", path, err)
			}
			if desc.SourcePath != "" {
				t.Errorf("cross-worktree media must keep SourcePath empty; got %q", desc.SourcePath)
			}
			if !eng.ResolveAvailability(desc) {
				t.Errorf("expected %s to be available", path)
			}
		}
	})
}

func TestPerKindByteCapsPlayTypeAndAllowedMIMEConfig(t *testing.T) {
	ws := t.TempDir()
	imgPath := filepath.Join(ws, "img.png")
	vidPath := filepath.Join(ws, "clip.mp4")
	writeFile(t, imgPath, samplePNG(100)) // 116 bytes
	writeFile(t, vidPath, sampleMP4(200)) // 224 bytes

	cfg := defaultMediaCfg(ws)
	cfg.MaxImageBytes = 64
	cfg.MaxVideoBytes = 512

	eng := media.New(ws, "", cfg)

	// Image exceeds MaxImageBytes.
	if _, err := eng.AttachLocalFile(t.Context(), imgPath, "Too big image", ""); !errors.Is(err, media.ErrTooLarge) {
		t.Errorf("oversized image error = %v, want ErrTooLarge", err)
	}

	// Video within MaxVideoBytes succeeds and defaults play_type to normal.
	vidDesc, err := eng.AttachLocalFile(t.Context(), vidPath, "Demo video", "")
	if err != nil {
		t.Fatalf("attach video: %v", err)
	}
	if vidDesc.PlayType != model.VideoPlayNormal {
		t.Errorf("video default play_type = %q, want %q", vidDesc.PlayType, model.VideoPlayNormal)
	}

	// Video with autoplay-loop succeeds.
	loopDesc, err := eng.AttachLocalFile(t.Context(), vidPath, "Loop clip", model.VideoPlayAutoplayLoop)
	if err != nil {
		t.Fatalf("attach autoplay-loop video: %v", err)
	}
	if loopDesc.PlayType != model.VideoPlayAutoplayLoop {
		t.Errorf("video play_type = %q, want %q", loopDesc.PlayType, model.VideoPlayAutoplayLoop)
	}

	// Video with invalid play_type fails.
	if _, err := eng.AttachLocalFile(t.Context(), vidPath, "Bad mode", model.VideoPlayType("muted")); !errors.Is(err, media.ErrInvalidInput) {
		t.Errorf("invalid video play_type error = %v, want ErrInvalidInput", err)
	}

	// Image within cap rejects non-empty play_type.
	cfg.MaxImageBytes = 1024
	eng2 := media.New(ws, "", cfg)
	if _, err := eng2.AttachLocalFile(t.Context(), imgPath, "Image with play_type", model.VideoPlayNormal); !errors.Is(err, media.ErrInvalidInput) {
		t.Errorf("image with play_type error = %v, want ErrInvalidInput", err)
	}

	// Respect configured AllowedMIMETypes subset.
	cfg.AllowedMIMETypes = []string{"image/png"}
	engPNGOnly := media.New(ws, "", cfg)
	if _, err := engPNGOnly.AttachLocalFile(t.Context(), vidPath, "Disallowed video", ""); !errors.Is(err, media.ErrUnsupportedMedia) {
		t.Errorf("video with PNG-only config error = %v, want ErrUnsupportedMedia", err)
	}

	// Context cancellation is honored.
	canceledCtx, cancel := context.WithCancel(t.Context())
	cancel()
	if _, err := engPNGOnly.AttachLocalFile(canceledCtx, imgPath, "Canceled", ""); !errors.Is(err, context.Canceled) {
		t.Errorf("canceled attach error = %v, want context.Canceled", err)
	}
}

func TestOptInMediaDirAtomicCopy(t *testing.T) {
	ws := t.TempDir()
	srcPath := filepath.Join(ws, "captures", "demo.png")
	wantData := samplePNG(64)
	writeFile(t, srcPath, wantData)

	mediaDir := filepath.Join(ws, ".jokateko", "media")
	cfg := defaultMediaCfg(ws)
	eng := media.New(ws, mediaDir, cfg)
	eng.SetNow(func() time.Time { return time.Date(2026, 12, 16, 9, 30, 0, 0, time.UTC) })

	// mediaDir must not exist before first attachment.
	if _, err := os.Stat(mediaDir); !os.IsNotExist(err) {
		t.Fatalf("mediaDir should be created lazily, got err=%v", err)
	}

	desc, err := eng.AttachLocalFile(t.Context(), srcPath, "Copied screenshot", "")
	if err != nil {
		t.Fatalf("AttachLocalFile with mediaDir: %v", err)
	}
	if desc.SourcePath != "" {
		t.Errorf("copied media must have empty SourcePath, got %q", desc.SourcePath)
	}

	// Verify copied file exists and no temporary files remain.
	entries, err := os.ReadDir(mediaDir)
	if err != nil {
		t.Fatalf("read mediaDir: %v", err)
	}
	if len(entries) != 1 || entries[0].Name() != desc.ID {
		t.Fatalf("unexpected mediaDir entries: %v (want only %q)", entries, desc.ID)
	}

	// Deleting the original source file must not affect opening the repo copy.
	if err := os.Remove(srcPath); err != nil {
		t.Fatal(err)
	}

	f, actual, _, err := eng.Open(desc)
	if err != nil {
		t.Fatalf("Open copied media after source removal: %v", err)
	}
	defer func() { _ = f.Close() }()
	got, err := io.ReadAll(f)
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(got, wantData) {
		t.Errorf("copied file bytes differ from source")
	}
	if actual.Size != int64(len(wantData)) || !actual.Available {
		t.Errorf("unexpected actual descriptor: %+v", actual)
	}
}

func TestGitWorktreeSecurityHardening(t *testing.T) {
	t.Run("unidirectional forged worktree gitdir is rejected", func(t *testing.T) {
		base := t.TempDir()
		mainRepo := filepath.Join(base, "main")
		victim := filepath.Join(base, "victim")
		writeFile(t, filepath.Join(mainRepo, ".git", "worktrees", "forged", "gitdir"), []byte(filepath.ToSlash(filepath.Join(victim, ".git"))+"\n"))
		writeFile(t, filepath.Join(victim, "secret.png"), samplePNG(8))

		cfg := defaultMediaCfg(mainRepo)
		cfg.AllowGitWorktrees = true
		roots, err := media.AllowedRoots(mainRepo, cfg)
		if err != nil {
			t.Fatalf("AllowedRoots: %v", err)
		}
		resolvedVictim, _ := filepath.EvalSymlinks(victim)
		if slices.Contains(roots, resolvedVictim) {
			t.Fatalf("forged worktree victim dir %q must not be in roots %v", resolvedVictim, roots)
		}
	})

	t.Run("linked worktree with broken backlink is rejected", func(t *testing.T) {
		base := t.TempDir()
		mainRepo := filepath.Join(base, "main")
		wt := filepath.Join(base, "wt")
		other := filepath.Join(base, "other")
		wtGitDir := filepath.Join(mainRepo, ".git", "worktrees", "wt")

		// wt/.git points to main/.git/worktrees/wt, but worktrees/wt/gitdir points elsewhere.
		writeFile(t, filepath.Join(wtGitDir, "gitdir"), []byte(filepath.ToSlash(filepath.Join(other, ".git"))+"\n"))
		writeFile(t, filepath.Join(wtGitDir, "commondir"), []byte("../..\n"))
		writeFile(t, filepath.Join(wt, ".git"), []byte("gitdir: "+filepath.ToSlash(wtGitDir)+"\n"))
		writeFile(t, filepath.Join(other, ".git"), []byte("gitdir: "+filepath.ToSlash(wtGitDir)+"\n"))

		cfg := defaultMediaCfg(wt)
		cfg.AllowGitWorktrees = true
		roots, err := media.AllowedRoots(wt, cfg)
		if err != nil {
			t.Fatalf("AllowedRoots: %v", err)
		}
		resolvedMain, _ := filepath.EvalSymlinks(mainRepo)
		if slices.Contains(roots, resolvedMain) {
			t.Fatalf("main repo %q must not be exposed when backlink does not match workspace", resolvedMain)
		}
	})

	t.Run("symlinked worktrees dir and symlinked gitdir file are rejected", func(t *testing.T) {
		base := t.TempDir()
		mainRepo := filepath.Join(base, "main")
		fakeWTStore := filepath.Join(base, "fake-wt-store")
		wt := filepath.Join(base, "wt")

		writeFile(t, filepath.Join(fakeWTStore, "wt1", "gitdir"), []byte(filepath.ToSlash(filepath.Join(wt, ".git"))+"\n"))
		writeFile(t, filepath.Join(wt, ".git"), []byte("gitdir: "+filepath.ToSlash(filepath.Join(fakeWTStore, "wt1"))+"\n"))
		if err := os.MkdirAll(filepath.Join(mainRepo, ".git"), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.Symlink(fakeWTStore, filepath.Join(mainRepo, ".git", "worktrees")); err != nil {
			t.Fatal(err)
		}

		cfg := defaultMediaCfg(mainRepo)
		cfg.AllowGitWorktrees = true
		roots, err := media.AllowedRoots(mainRepo, cfg)
		if err != nil {
			t.Fatalf("AllowedRoots: %v", err)
		}
		resolvedWT, _ := filepath.EvalSymlinks(wt)
		if slices.Contains(roots, resolvedWT) {
			t.Fatalf("symlinked worktrees dir must not expose %q", resolvedWT)
		}

		// Also test a real worktrees dir containing a symlinked gitdir file.
		mainRepo2 := filepath.Join(base, "main2")
		wt2 := filepath.Join(base, "wt2")
		entryDir := filepath.Join(mainRepo2, ".git", "worktrees", "wt2")
		if err := os.MkdirAll(entryDir, 0o755); err != nil {
			t.Fatal(err)
		}
		realGitdirFile := filepath.Join(base, "external-gitdir")
		writeFile(t, realGitdirFile, []byte(filepath.ToSlash(filepath.Join(wt2, ".git"))+"\n"))
		if err := os.Symlink(realGitdirFile, filepath.Join(entryDir, "gitdir")); err != nil {
			t.Fatal(err)
		}
		writeFile(t, filepath.Join(wt2, ".git"), []byte("gitdir: "+filepath.ToSlash(entryDir)+"\n"))

		roots2, err := media.AllowedRoots(mainRepo2, cfg)
		if err != nil {
			t.Fatalf("AllowedRoots: %v", err)
		}
		resolvedWT2, _ := filepath.EvalSymlinks(wt2)
		if slices.Contains(roots2, resolvedWT2) {
			t.Fatalf("symlinked gitdir file must not expose %q", resolvedWT2)
		}
	})

	t.Run("bare repo named .git does not expose parent directory", func(t *testing.T) {
		base := t.TempDir()
		proj := filepath.Join(base, "proj")
		bareGit := filepath.Join(proj, ".git")
		wt := filepath.Join(base, "wt")
		wtGitDir := filepath.Join(bareGit, "worktrees", "wt")

		writeFile(t, filepath.Join(bareGit, "config"), []byte("[core]\n\trepositoryformatversion = 0\n\tbare = true\n"))
		writeFile(t, filepath.Join(wtGitDir, "gitdir"), []byte(filepath.ToSlash(filepath.Join(wt, ".git"))+"\n"))
		writeFile(t, filepath.Join(wtGitDir, "commondir"), []byte("../..\n"))
		writeFile(t, filepath.Join(wt, ".git"), []byte("gitdir: "+filepath.ToSlash(wtGitDir)+"\n"))

		cfg := defaultMediaCfg(wt)
		cfg.AllowGitWorktrees = true
		roots, err := media.AllowedRoots(wt, cfg)
		if err != nil {
			t.Fatalf("AllowedRoots: %v", err)
		}
		resolvedProj, _ := filepath.EvalSymlinks(proj)
		if slices.Contains(roots, resolvedProj) {
			t.Fatalf("bare repo parent %q must not be added to roots %v", resolvedProj, roots)
		}
	})

	t.Run("filesystem root is rejected from allowed roots", func(t *testing.T) {
		ws := t.TempDir()
		cfg := defaultMediaCfg(ws)
		cfg.AllowedSourceDirs = []string{string(filepath.Separator)}
		roots, err := media.AllowedRoots(ws, cfg)
		if err != nil {
			t.Fatalf("AllowedRoots: %v", err)
		}
		for _, r := range roots {
			if filepath.Dir(r) == r {
				t.Fatalf("filesystem root %q must not be included in AllowedRoots", r)
			}
		}
	})
}

func TestMediaDirSymlinkAndEscapeContainment(t *testing.T) {
	t.Run("mediaDir outside workspace fails closed", func(t *testing.T) {
		base := t.TempDir()
		ws := filepath.Join(base, "ws")
		outsideMedia := filepath.Join(base, "outside-media")
		src := filepath.Join(ws, "img.png")
		writeFile(t, src, samplePNG(16))

		cfg := defaultMediaCfg(ws)
		for _, badMediaDir := range []string{outsideMedia, "../outside-media"} {
			eng := media.New(ws, badMediaDir, cfg)
			if _, err := eng.AttachLocalFile(t.Context(), src, "Alt", ""); !errors.Is(err, media.ErrOutsideAllowList) {
				t.Errorf("AttachLocalFile with mediaDir=%q: got %v, want ErrOutsideAllowList", badMediaDir, err)
			}
			desc := model.MediaDescriptor{ID: "261216-0123456789abcdef.png", SourcePath: "img.png"}
			if f, _, _, err := eng.Open(desc); !errors.Is(err, media.ErrOutsideAllowList) {
				if f != nil {
					_ = f.Close()
				}
				t.Errorf("Open with mediaDir=%q: got %v, want ErrOutsideAllowList", badMediaDir, err)
			}
		}
	})

	t.Run("symlinked mediaDir escaping workspace fails closed on attach and open", func(t *testing.T) {
		base := t.TempDir()
		ws := filepath.Join(base, "ws")
		outsideDir := filepath.Join(base, "outside")
		if err := os.MkdirAll(filepath.Join(ws, ".jokateko"), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.MkdirAll(outsideDir, 0o755); err != nil {
			t.Fatal(err)
		}
		src := filepath.Join(ws, "img.png")
		writeFile(t, src, samplePNG(16))

		// Create engine BEFORE media symlink is planted (tests runtime os.OpenRoot enforcement).
		cfg := defaultMediaCfg(ws)
		mediaPath := filepath.Join(ws, ".jokateko", "media")
		eng := media.New(ws, mediaPath, cfg)

		if err := os.Symlink(outsideDir, mediaPath); err != nil {
			t.Fatal(err)
		}

		if _, err := eng.AttachLocalFile(t.Context(), src, "Symlinked mediaDir", ""); !errors.Is(err, media.ErrOutsideAllowList) {
			t.Fatalf("AttachLocalFile with symlinked mediaDir: got %v, want ErrOutsideAllowList", err)
		}
		entries, err := os.ReadDir(outsideDir)
		if err != nil {
			t.Fatal(err)
		}
		if len(entries) != 0 {
			t.Fatalf("nothing should have been written to outsideDir, found %v", entries)
		}

		// Also verify Open rejects reading through a symlinked mediaDir.
		writeFile(t, filepath.Join(outsideDir, "261216-0123456789abcdef.png"), samplePNG(16))
		desc := model.MediaDescriptor{ID: "261216-0123456789abcdef.png"}
		if f, _, _, err := eng.Open(desc); !errors.Is(err, media.ErrOutsideAllowList) {
			if f != nil {
				_ = f.Close()
			}
			t.Fatalf("Open with symlinked mediaDir: got %v, want ErrOutsideAllowList", err)
		}
	})

	t.Run("mediaDir works when workspace path traverses a symlink", func(t *testing.T) {
		base := t.TempDir()
		realWS := filepath.Join(base, "real-ws")
		linkWS := filepath.Join(base, "link-ws")
		writeFile(t, filepath.Join(realWS, "img.png"), samplePNG(16))
		if err := os.Symlink(realWS, linkWS); err != nil {
			t.Fatal(err)
		}

		// Pass symlinked workspace path and symlink-prefixed absolute mediaDir (like macOS /var vs /private/var).
		cfg := defaultMediaCfg(linkWS)
		eng := media.New(linkWS, filepath.Join(linkWS, ".jokateko", "media"), cfg)
		desc, err := eng.AttachLocalFile(t.Context(), "img.png", "Symlinked workspace", "")
		if err != nil {
			t.Fatalf("AttachLocalFile with symlinked workspace: %v", err)
		}
		if !eng.ResolveAvailability(desc) {
			t.Fatal("expected copied media inside symlinked workspace to be available")
		}
	})
}

func TestAttachClosesExistenceAndFileTypeOracleOutsideAllowList(t *testing.T) {
	base := t.TempDir()
	ws := filepath.Join(base, "ws")
	outside := filepath.Join(base, "outside")
	if err := os.MkdirAll(ws, 0o755); err != nil {
		t.Fatal(err)
	}
	outsideFile := filepath.Join(outside, "regular.txt")
	writeFile(t, outsideFile, []byte("secret"))

	// Escape symlink inside workspace pointing to outside dir.
	if err := os.Symlink(outside, filepath.Join(ws, "escape-dir")); err != nil {
		t.Fatal(err)
	}

	cfg := defaultMediaCfg(ws)
	eng := media.New(ws, "", cfg)

	// ENOTDIR probe on a file outside the allow list must return ErrOutsideAllowList, not ENOTDIR.
	enotdirProbe := filepath.Join(outsideFile, "child")
	_, err := eng.AttachLocalFile(t.Context(), enotdirProbe, "Probe", "")
	if !errors.Is(err, media.ErrOutsideAllowList) {
		t.Fatalf("ENOTDIR outside allow list: got %v, want ErrOutsideAllowList", err)
	}
	if strings.Contains(strings.ToLower(err.Error()), "not a directory") {
		t.Errorf("error leaked OS ENOTDIR detail: %v", err)
	}

	// ENOTDIR probe via an escaping symlink inside workspace must also return ErrOutsideAllowList.
	_, err = eng.AttachLocalFile(t.Context(), "escape-dir/regular.txt/child", "Probe via symlink", "")
	if !errors.Is(err, media.ErrOutsideAllowList) {
		t.Fatalf("ENOTDIR via escaping symlink: got %v, want ErrOutsideAllowList", err)
	}

	// EACCES probe outside allow list (skip on Windows or when running as root).
	if runtime.GOOS != "windows" && os.Geteuid() != 0 {
		noAccess := filepath.Join(outside, "no-access")
		if err := os.MkdirAll(noAccess, 0o700); err != nil {
			t.Fatal(err)
		}
		if err := os.Chmod(noAccess, 0o000); err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { _ = os.Chmod(noAccess, 0o700) })

		_, err = eng.AttachLocalFile(t.Context(), filepath.Join(noAccess, "probe.png"), "Probe EACCES", "")
		if !errors.Is(err, media.ErrOutsideAllowList) {
			t.Fatalf("EACCES outside allow list: got %v, want ErrOutsideAllowList", err)
		}
		if strings.Contains(strings.ToLower(err.Error()), "permission denied") {
			t.Errorf("error leaked OS EACCES detail: %v", err)
		}
	}
}

func TestAttachWithMaxInt64ByteCapDoesNotOverflow(t *testing.T) {
	ws := t.TempDir()
	imgPath := filepath.Join(ws, "img.png")
	writeFile(t, imgPath, samplePNG(32))

	cfg := defaultMediaCfg(ws)
	cfg.MaxImageBytes = math.MaxInt64
	eng := media.New(ws, "", cfg)

	desc, err := eng.AttachLocalFile(t.Context(), imgPath, "MaxInt64 cap", "")
	if err != nil {
		t.Fatalf("AttachLocalFile with MaxInt64 cap failed: %v", err)
	}
	if !eng.ResolveAvailability(desc) {
		t.Fatal("expected media with MaxInt64 cap to be available")
	}
}
