package store

import (
	"cmp"
	"context"
	"database/sql"
	"errors"
	"fmt"
	"regexp"
	"strings"
	"time"
)

const (
	// DefaultChangeConsumer is the default cursor name for unread human changes.
	DefaultChangeConsumer = "default"
	// maxChangeLogEntries caps in-memory change_log retention so RAM stays bounded.
	maxChangeLogEntries = 500
	// maxChangeCursors caps in-memory change_cursors rows so arbitrary consumer names cannot exhaust RAM.
	maxChangeCursors = 128
)

// ErrInvalidConsumer reports that a change-feed consumer name is invalid or too long.
var ErrInvalidConsumer = errors.New("invalid consumer")

var changeConsumerPattern = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$`)

// ChangeEntry represents one recorded external human change from the Web UI or filesystem.
type ChangeEntry struct {
	Seq        int64  `json:"seq"`
	OccurredAt string `json:"occurred_at"`
	Source     string `json:"source"`
	Event      string `json:"event"`
	EntityType string `json:"entity_type"`
	EntityID   string `json:"entity_id"`
	Title      string `json:"title,omitempty"`
	Summary    string `json:"summary,omitempty"`
}

// UnreadChangeSummary summarizes unread human changes for one consumer cursor.
type UnreadChangeSummary struct {
	Count     int           `json:"count"`
	LatestSeq int64         `json:"latest_seq"`
	Recent    []ChangeEntry `json:"recent"`
}

func normalizeChangeConsumer(consumer string) (string, error) {
	trimmed := cmp.Or(strings.TrimSpace(consumer), DefaultChangeConsumer)
	if len(trimmed) > 128 || !changeConsumerPattern.MatchString(trimmed) {
		return "", fmt.Errorf("%w: consumer %q must be 1-128 characters matching [A-Za-z0-9][A-Za-z0-9._:-]*", ErrInvalidConsumer, trimmed)
	}
	return trimmed, nil
}

// RecordHumanChange appends one change entry to the in-memory change log and
// prunes older rows so only the latest 500 entries stay in memory.
func (s *Store) RecordHumanChange(ctx context.Context, entry ChangeEntry) (int64, error) {
	occurredAt := strings.TrimSpace(entry.OccurredAt)
	if occurredAt == "" {
		occurredAt = time.Now().UTC().Format(time.RFC3339)
	}

	s.Lock()
	defer s.Unlock()

	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return 0, fmt.Errorf("failed to begin change log transaction: %w", err)
	}
	defer func() {
		_ = tx.Rollback()
	}()

	res, err := tx.ExecContext(ctx, `
		INSERT INTO change_log (occurred_at, source, event, entity_type, entity_id, title, summary)
		VALUES (?, ?, ?, ?, ?, ?, ?);`,
		occurredAt,
		strings.TrimSpace(entry.Source),
		strings.TrimSpace(entry.Event),
		strings.TrimSpace(entry.EntityType),
		strings.TrimSpace(entry.EntityID),
		entry.Title,
		entry.Summary,
	)
	if err != nil {
		return 0, fmt.Errorf("failed to insert change log entry: %w", err)
	}

	seq, err := res.LastInsertId()
	if err != nil {
		return 0, fmt.Errorf("failed to read inserted change seq: %w", err)
	}

	// Prune rows older than the latest maxChangeLogEntries records.
	if _, err := tx.ExecContext(ctx, `
		DELETE FROM change_log
		WHERE seq <= (
			SELECT seq FROM change_log
			ORDER BY seq DESC
			LIMIT 1 OFFSET ?
		);`, maxChangeLogEntries); err != nil {
		return 0, fmt.Errorf("failed to prune change log: %w", err)
	}

	if err := tx.Commit(); err != nil {
		return 0, fmt.Errorf("failed to commit change log transaction: %w", err)
	}
	return seq, nil
}

// ListUnreadChanges returns change entries with seq greater than the effective
// watermark, together with the latest sequence number in change_log.
// When sinceSeq is nil, the stored cursor for consumer (default "default") is used.
// When entityType is non-empty, only entries for that entity type are returned.
func (s *Store) ListUnreadChanges(ctx context.Context, consumer string, sinceSeq *int64, entityType string) ([]ChangeEntry, int64, error) {
	consumer, err := normalizeChangeConsumer(consumer)
	if err != nil {
		return nil, 0, err
	}
	entityType = strings.TrimSpace(entityType)

	s.RLock()
	defer s.RUnlock()

	latestSeq, err := s.latestChangeSeqLocked(ctx)
	if err != nil {
		return nil, 0, err
	}

	var effectiveSince int64
	if sinceSeq != nil {
		effectiveSince = max(*sinceSeq, 0)
	} else {
		effectiveSince, err = s.consumerCursorLocked(ctx, consumer)
		if err != nil {
			return nil, 0, err
		}
	}

	var (
		query string
		args  []any
	)
	if entityType != "" {
		query = `
			SELECT seq, occurred_at, source, event, entity_type, entity_id, title, summary
			FROM change_log
			WHERE seq > ? AND entity_type = ?
			ORDER BY seq ASC;`
		args = []any{effectiveSince, entityType}
	} else {
		query = `
			SELECT seq, occurred_at, source, event, entity_type, entity_id, title, summary
			FROM change_log
			WHERE seq > ?
			ORDER BY seq ASC;`
		args = []any{effectiveSince}
	}

	rows, err := s.db.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, 0, fmt.Errorf("failed to list unread changes: %w", err)
	}
	defer func() {
		_ = rows.Close()
	}()

	entries := []ChangeEntry{}
	for rows.Next() {
		var e ChangeEntry
		if err := rows.Scan(&e.Seq, &e.OccurredAt, &e.Source, &e.Event, &e.EntityType, &e.EntityID, &e.Title, &e.Summary); err != nil {
			return nil, 0, fmt.Errorf("failed to scan change log entry: %w", err)
		}
		entries = append(entries, e)
	}
	if err := rows.Err(); err != nil {
		return nil, 0, fmt.Errorf("failed to iterate change log entries: %w", err)
	}

	return entries, latestSeq, nil
}

// AcknowledgeChanges advances the in-memory cursor for consumer.
// When upToSeq is nil, the cursor moves to max(existingCursor, latestSeq).
// When upToSeq is provided, the cursor is set to max(*upToSeq, 0).
// At most maxChangeCursors rows are retained; the oldest non-default cursors are pruned.
func (s *Store) AcknowledgeChanges(ctx context.Context, consumer string, upToSeq *int64) (int64, error) {
	consumer, err := normalizeChangeConsumer(consumer)
	if err != nil {
		return 0, err
	}

	s.Lock()
	defer s.Unlock()

	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return 0, fmt.Errorf("failed to begin acknowledge transaction: %w", err)
	}
	defer func() {
		_ = tx.Rollback()
	}()

	var existing int64
	if err := tx.QueryRowContext(ctx, `SELECT last_seq FROM change_cursors WHERE consumer = ?;`, consumer).Scan(&existing); err != nil && !errors.Is(err, sql.ErrNoRows) {
		return 0, fmt.Errorf("failed to read change cursor for %q: %w", consumer, err)
	}

	var target int64
	if upToSeq != nil {
		target = max(*upToSeq, 0)
	} else {
		var latest int64
		if err := tx.QueryRowContext(ctx, `SELECT COALESCE(MAX(seq), 0) FROM change_log;`).Scan(&latest); err != nil {
			return 0, fmt.Errorf("failed to read latest change seq: %w", err)
		}
		target = max(existing, latest)
	}

	var updatedSeq int64
	if err := tx.QueryRowContext(ctx, `SELECT COALESCE(MAX(updated_seq), 0) + 1 FROM change_cursors;`).Scan(&updatedSeq); err != nil {
		return 0, fmt.Errorf("failed to compute change cursor updated_seq: %w", err)
	}

	if _, err := tx.ExecContext(ctx, `
		INSERT INTO change_cursors (consumer, last_seq, updated_seq)
		VALUES (?, ?, ?)
		ON CONFLICT(consumer) DO UPDATE SET
			last_seq = excluded.last_seq,
			updated_seq = excluded.updated_seq;`,
		consumer, target, updatedSeq,
	); err != nil {
		return 0, fmt.Errorf("failed to update change cursor for %q: %w", consumer, err)
	}

	// Keep at most maxChangeCursors rows, always preserving the default consumer.
	if _, err := tx.ExecContext(ctx, `
		DELETE FROM change_cursors
		WHERE consumer != ?
		  AND consumer NOT IN (
			SELECT consumer FROM change_cursors
			ORDER BY CASE WHEN consumer = ? THEN 1 ELSE 0 END DESC, updated_seq DESC
			LIMIT ?
		  );`,
		DefaultChangeConsumer, DefaultChangeConsumer, maxChangeCursors,
	); err != nil {
		return 0, fmt.Errorf("failed to prune change cursors: %w", err)
	}

	if err := tx.Commit(); err != nil {
		return 0, fmt.Errorf("failed to commit acknowledge transaction: %w", err)
	}
	return target, nil
}

// GetUnreadChangeSummary returns the unread count, latest sequence number, and
// up to maxRecent most recent unread entries for consumer.
func (s *Store) GetUnreadChangeSummary(ctx context.Context, consumer string, maxRecent int) (UnreadChangeSummary, error) {
	consumer, err := normalizeChangeConsumer(consumer)
	if err != nil {
		return UnreadChangeSummary{}, err
	}

	s.RLock()
	defer s.RUnlock()

	latestSeq, err := s.latestChangeSeqLocked(ctx)
	if err != nil {
		return UnreadChangeSummary{}, err
	}

	cursor, err := s.consumerCursorLocked(ctx, consumer)
	if err != nil {
		return UnreadChangeSummary{}, err
	}

	var count int
	if err := s.db.QueryRowContext(ctx, `SELECT COUNT(*) FROM change_log WHERE seq > ?;`, cursor).Scan(&count); err != nil {
		return UnreadChangeSummary{}, fmt.Errorf("failed to count unread changes: %w", err)
	}

	summary := UnreadChangeSummary{
		Count:     count,
		LatestSeq: latestSeq,
		Recent:    []ChangeEntry{},
	}
	if count == 0 || maxRecent <= 0 {
		return summary, nil
	}

	rows, err := s.db.QueryContext(ctx, `
		SELECT seq, occurred_at, source, event, entity_type, entity_id, title, summary
		FROM change_log
		WHERE seq > ?
		ORDER BY seq DESC
		LIMIT ?;`, cursor, maxRecent)
	if err != nil {
		return UnreadChangeSummary{}, fmt.Errorf("failed to query recent unread changes: %w", err)
	}
	defer func() {
		_ = rows.Close()
	}()

	for rows.Next() {
		var e ChangeEntry
		if err := rows.Scan(&e.Seq, &e.OccurredAt, &e.Source, &e.Event, &e.EntityType, &e.EntityID, &e.Title, &e.Summary); err != nil {
			return UnreadChangeSummary{}, fmt.Errorf("failed to scan recent change entry: %w", err)
		}
		summary.Recent = append(summary.Recent, e)
	}
	if err := rows.Err(); err != nil {
		return UnreadChangeSummary{}, fmt.Errorf("failed to iterate recent change entries: %w", err)
	}

	return summary, nil
}

func (s *Store) latestChangeSeqLocked(ctx context.Context) (int64, error) {
	var latest int64
	if err := s.db.QueryRowContext(ctx, `SELECT COALESCE(MAX(seq), 0) FROM change_log;`).Scan(&latest); err != nil {
		return 0, fmt.Errorf("failed to read latest change seq: %w", err)
	}
	return latest, nil
}

func (s *Store) consumerCursorLocked(ctx context.Context, consumer string) (int64, error) {
	var cursor int64
	err := s.db.QueryRowContext(ctx, `SELECT last_seq FROM change_cursors WHERE consumer = ?;`, consumer).Scan(&cursor)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return 0, nil
		}
		return 0, fmt.Errorf("failed to read change cursor for %q: %w", consumer, err)
	}
	return cursor, nil
}
