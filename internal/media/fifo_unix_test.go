//go:build unix

package media_test

import (
	"errors"
	"os"
	"path/filepath"
	"syscall"
	"testing"

	"github.com/RJuho/jokateko/internal/media"
	"github.com/RJuho/jokateko/internal/model"
)

func TestFIFORejectedWithoutBlocking(t *testing.T) {
	ws := t.TempDir()
	fifoPath := filepath.Join(ws, "pipe.png")
	if err := syscall.Mkfifo(fifoPath, 0o600); err != nil {
		t.Fatalf("mkfifo: %v", err)
	}

	cfg := defaultMediaCfg(ws)
	eng := media.New(ws, "", cfg)

	// AttachLocalFile must reject FIFO before opening it (no blocking).
	if _, err := eng.AttachLocalFile(t.Context(), "pipe.png", "Named pipe", ""); !errors.Is(err, media.ErrInvalidInput) {
		t.Fatalf("AttachLocalFile FIFO: got %v, want ErrInvalidInput", err)
	}

	// Open must reject FIFO before opening it (no blocking).
	desc := model.MediaDescriptor{
		ID:         "261216-0123456789abcdef.png",
		SourcePath: "pipe.png",
	}
	if f, _, _, err := eng.Open(desc); !errors.Is(err, media.ErrUnsupportedMedia) {
		if f != nil {
			_ = f.Close()
		}
		t.Fatalf("Open FIFO: got %v, want ErrUnsupportedMedia", err)
	}

	// Git worktree discovery must skip a FIFO gitdir file without blocking.
	wtEntry := filepath.Join(ws, ".git", "worktrees", "fifo-wt")
	if err := os.MkdirAll(wtEntry, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := syscall.Mkfifo(filepath.Join(wtEntry, "gitdir"), 0o600); err != nil {
		t.Fatalf("mkfifo gitdir: %v", err)
	}
	cfg.AllowGitWorktrees = true
	if _, err := media.AllowedRoots(ws, cfg); err != nil {
		t.Fatalf("AllowedRoots with FIFO gitdir: %v", err)
	}
}
