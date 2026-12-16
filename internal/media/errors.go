// Package media implements the read-only binary media engine for Decisions.
// It validates media IDs, checks magic-byte MIME headers, enforces strict
// workspace and opt-in allow lists, and opens media files safely with os.OpenRoot.
package media

import "errors"

var (
	// ErrNotFound reports that a media file does not exist in any allowed source.
	ErrNotFound = errors.New("media not found")
	// ErrOutsideAllowList reports that a path escapes the active read allow list.
	ErrOutsideAllowList = errors.New("media path is outside the allowed directories")
	// ErrUnsupportedMedia reports that file content does not match an allowed media format.
	ErrUnsupportedMedia = errors.New("unsupported media type")
	// ErrTooLarge reports that a media file exceeds the configured byte cap.
	ErrTooLarge = errors.New("media file exceeds size limit")
	// ErrInvalidID reports that a media ID violates the safe filename grammar.
	ErrInvalidID = errors.New("invalid media ID")
	// ErrInvalidInput reports invalid caller parameters such as empty alt text or bad play type.
	ErrInvalidInput = errors.New("invalid media input")
)
