package writer_test

import (
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/RJuho/jokateko/internal/writer"
)

func TestAtomicWriter(t *testing.T) {
	tempDir := t.TempDir()
	filePath := filepath.Join(tempDir, "sub", "test.md")

	cache := writer.NewSuppressionCache(100 * time.Millisecond)
	w := writer.New(cache)

	content1 := []byte("# Hello World\n")
	if err := w.WriteFile(filePath, content1, 0644); err != nil {
		t.Fatalf("WriteFile failed: %v", err)
	}

	// Verify file was written
	readBytes, err := os.ReadFile(filePath)
	if err != nil {
		t.Fatalf("ReadFile failed: %v", err)
	}
	if string(readBytes) != string(content1) {
		t.Errorf("expected %q, got %q", string(content1), string(readBytes))
	}

	// Verify suppression cache catches repeated write events for unchanged content within TTL
	if !cache.ShouldSuppressWrite(filePath, content1) {
		t.Error("expected write to be suppressed immediately after write")
	}
	if !cache.ShouldSuppressWrite(filePath, content1) {
		t.Error("expected second check with identical content within TTL to remain suppressed")
	}

	// Overwrite with new content
	content2 := []byte("# Updated Content\n")
	if err := w.WriteFile(filePath, content2, 0644); err != nil {
		t.Fatalf("second WriteFile failed: %v", err)
	}

	// Matching content suppresses repeatedly
	if !cache.ShouldSuppressWrite(filePath, content2) {
		t.Error("expected content2 to be suppressed")
	}
	if !cache.ShouldSuppressWrite(filePath, content2) {
		t.Error("expected repeated content2 check within TTL to be suppressed")
	}

	// Different content must not be suppressed and must invalidate the stale entry
	if cache.ShouldSuppressWrite(filePath, content1) {
		t.Error("different content should not be suppressed")
	}
	if cache.ShouldSuppressWrite(filePath, content2) {
		t.Error("stale entry should be invalidated after different content was observed")
	}

	// Delete file
	if err := w.RemoveFile(filePath); err != nil {
		t.Fatalf("RemoveFile failed: %v", err)
	}

	if _, err := os.Stat(filePath); !os.IsNotExist(err) {
		t.Errorf("expected file to be deleted, got err=%v", err)
	}

	if !cache.ShouldSuppressDelete(filePath) {
		t.Error("expected delete to be suppressed")
	}
	if !cache.ShouldSuppressDelete(filePath) {
		t.Error("expected duplicate delete event within TTL to remain suppressed")
	}
}

func TestSuppressionCacheExpiration(t *testing.T) {
	cache := writer.NewSuppressionCache(20 * time.Millisecond)
	path := "/path/to/test.md"
	content := []byte("content")

	cache.RecordWrite(path, content)

	// Wait for TTL to expire
	time.Sleep(35 * time.Millisecond)

	if cache.ShouldSuppressWrite(path, content) {
		t.Error("expected expired entry to not be suppressed")
	}
}

func TestSuppressionCacheMultiEventBurstAndExternalEdit(t *testing.T) {
	cache := writer.NewSuppressionCache(time.Minute)
	path := "/workspace/.jokateko/tasks/261217-burst.md"
	selfWritten := []byte("self-written content\n")
	externalEdit := []byte("external human edit\n")

	// Multi-event fsnotify burst for unchanged bytes must all be suppressed.
	cache.RecordWrite(path, selfWritten)
	for i := range 3 {
		if !cache.ShouldSuppressWrite(path, selfWritten) {
			t.Fatalf("event %d of identical-content burst was not suppressed", i+1)
		}
	}

	// A genuine external edit with different bytes within TTL must pass through
	// and invalidate the stale self-write entry.
	if cache.ShouldSuppressWrite(path, externalEdit) {
		t.Fatal("external edit with different content must not be suppressed")
	}
	if cache.ShouldSuppressWrite(path, selfWritten) {
		t.Fatal("subsequent revert to original bytes after external edit must not be falsely suppressed")
	}

	// Multi-event delete burst must all be suppressed until TTL or RecordWrite overwrites it.
	cache.RecordDelete(path)
	for i := range 3 {
		if !cache.ShouldSuppressDelete(path) {
			t.Fatalf("event %d of delete burst was not suppressed", i+1)
		}
	}
	cache.RecordWrite(path, selfWritten)
	if cache.ShouldSuppressDelete(path) {
		t.Fatal("RecordWrite must overwrite prior RecordDelete entry")
	}
	if !cache.ShouldSuppressWrite(path, selfWritten) {
		t.Fatal("expected new write entry to suppress matching write")
	}
}

func TestSuppressionCachePathNormalization(t *testing.T) {
	cache := writer.NewSuppressionCache(time.Minute)
	content := []byte("normalized\n")

	cache.RecordWrite("/dir//sub/../file.md", content)
	if !cache.ShouldSuppressWrite("/dir/file.md", content) {
		t.Fatal("expected clean path to match unclean recorded write path")
	}
	if !cache.ShouldSuppressWrite("/dir/./file.md", content) {
		t.Fatal("expected dot-segment path to match recorded write path")
	}

	cache.RecordDelete("/dir//sub/../gone.md")
	if !cache.ShouldSuppressDelete("/dir/gone.md") {
		t.Fatal("expected clean path to match unclean recorded delete path")
	}
	if !cache.ShouldSuppressDelete("/dir/./gone.md") {
		t.Fatal("expected dot-segment path to match recorded delete path")
	}
}
