package writer

import (
	"crypto/sha256"
	"maps"
	"path/filepath"
	"sync"
	"time"
)

type cacheEntry struct {
	hash      [32]byte
	isDeleted bool
	expiresAt time.Time
}

// SuppressionCache records recent self-originated file mutations to prevent
// circular watcher echo events when Jokateko writes files to disk.
type SuppressionCache struct {
	mu      sync.Mutex
	entries map[string]cacheEntry
	ttl     time.Duration
}

// NewSuppressionCache creates a thread-safe suppression cache with the specified TTL.
// If ttl <= 0, a default of 3 seconds is used.
func NewSuppressionCache(ttl time.Duration) *SuppressionCache {
	if ttl <= 0 {
		ttl = 3 * time.Second
	}
	return &SuppressionCache{
		entries: make(map[string]cacheEntry),
		ttl:     ttl,
	}
}

// RecordWrite registers a recently written file path and its content hash.
func (c *SuppressionCache) RecordWrite(path string, content []byte) {
	if c == nil {
		return
	}
	c.mu.Lock()
	defer c.mu.Unlock()

	c.cleanupExpiredLocked()

	path = filepath.Clean(path)
	hash := sha256.Sum256(content)
	c.entries[path] = cacheEntry{
		hash:      hash,
		isDeleted: false,
		expiresAt: time.Now().Add(c.ttl),
	}
}

// RecordDelete registers a recently deleted file path.
func (c *SuppressionCache) RecordDelete(path string) {
	if c == nil {
		return
	}
	c.mu.Lock()
	defer c.mu.Unlock()

	c.cleanupExpiredLocked()

	path = filepath.Clean(path)
	c.entries[path] = cacheEntry{
		isDeleted: true,
		expiresAt: time.Now().Add(c.ttl),
	}
}

// ShouldSuppressWrite checks whether a write event on path matches the recorded
// hash and is still within TTL. Matching entries remain active until the TTL
// expires so multi-event filesystem bursts for unchanged bytes are all
// suppressed. A hash mismatch invalidates the stale entry so external edits
// (and any subsequent revert) are not falsely suppressed.
func (c *SuppressionCache) ShouldSuppressWrite(path string, currentContent []byte) bool {
	if c == nil {
		return false
	}
	c.mu.Lock()
	defer c.mu.Unlock()

	path = filepath.Clean(path)
	entry, ok := c.entries[path]
	if !ok {
		return false
	}
	if time.Now().After(entry.expiresAt) {
		delete(c.entries, path)
		return false
	}
	if entry.isDeleted {
		return false
	}

	currentHash := sha256.Sum256(currentContent)
	if entry.hash == currentHash {
		return true
	}

	delete(c.entries, path)
	return false
}

// ShouldSuppressDelete checks whether a delete event on path was self-originated
// and is still within TTL. Matching entries remain active until the TTL expires
// (or until overwritten by RecordWrite) so duplicate remove/rename events are
// suppressed.
func (c *SuppressionCache) ShouldSuppressDelete(path string) bool {
	if c == nil {
		return false
	}
	c.mu.Lock()
	defer c.mu.Unlock()

	path = filepath.Clean(path)
	entry, ok := c.entries[path]
	if !ok {
		return false
	}
	if time.Now().After(entry.expiresAt) {
		delete(c.entries, path)
		return false
	}
	if !entry.isDeleted {
		return false
	}

	return true
}

func (c *SuppressionCache) cleanupExpiredLocked() {
	now := time.Now()
	maps.DeleteFunc(c.entries, func(_ string, entry cacheEntry) bool {
		return now.After(entry.expiresAt)
	})
}
