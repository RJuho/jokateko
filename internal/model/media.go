package model

import "slices"

// MediaKind identifies the category of a binary media item.
type MediaKind string

const (
	MediaKindImage MediaKind = "image"
	MediaKindVideo MediaKind = "video"
)

// ValidMediaKinds lists all supported media categories.
var ValidMediaKinds = []MediaKind{
	MediaKindImage,
	MediaKindVideo,
}

// IsValid reports whether k is a supported MediaKind value.
func (k MediaKind) IsValid() bool {
	return slices.Contains(ValidMediaKinds, k)
}

// VideoPlayType controls how the UI plays an attached video.
type VideoPlayType string

const (
	VideoPlayNormal       VideoPlayType = "normal"
	VideoPlayAutoplayLoop VideoPlayType = "autoplay-loop"
)

// ValidVideoPlayTypes lists all supported video playback modes.
var ValidVideoPlayTypes = []VideoPlayType{
	VideoPlayNormal,
	VideoPlayAutoplayLoop,
}

// IsValid reports whether p is a supported VideoPlayType value.
func (p VideoPlayType) IsValid() bool {
	return slices.Contains(ValidVideoPlayTypes, p)
}

// MediaDescriptor holds metadata for a read-only media item referenced by a Decision.
// Available is computed at runtime and is never written to TOML frontmatter.
type MediaDescriptor struct {
	ID         string        `json:"id" toml:"id"`
	Kind       MediaKind     `json:"kind" toml:"kind"`
	MIME       string        `json:"mime" toml:"mime"`
	Filename   string        `json:"filename" toml:"filename"`
	Size       int64         `json:"size" toml:"size"`
	SHA256     string        `json:"sha256" toml:"sha256"`
	Alt        string        `json:"alt" toml:"alt"`
	PlayType   VideoPlayType `json:"play_type,omitempty" toml:"play_type,omitempty"`
	SourcePath string        `json:"source_path,omitempty" toml:"source_path,omitempty"`
	Available  bool          `json:"available" toml:"-"`
}
