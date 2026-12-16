package media

import (
	"bytes"
	"encoding/binary"
	"strings"

	"github.com/RJuho/jokateko/internal/config"
	"github.com/RJuho/jokateko/internal/model"
)

const (
	sniffBytes     = 512
	minMP4FtypSize = 12
	maxMP4FtypSize = 4096
)

var (
	pngMagic  = []byte{0x89, 'P', 'N', 'G', '\r', '\n', 0x1A, '\n'}
	jpegMagic = []byte{0xFF, 0xD8, 0xFF}
	gif87a    = []byte("GIF87a")
	gif89a    = []byte("GIF89a")
	riffMagic = []byte("RIFF")
	webpMagic = []byte("WEBP")
	ftypMagic = []byte("ftyp")
	ebmlMagic = []byte{0x1A, 0x45, 0xDF, 0xA3}
	webmDoc   = []byte("webm")
)

// DetectMIME inspects magic header bytes and returns the canonical MIME type,
// media kind, and canonical lowercase file extension. File extensions are ignored.
// Active content such as SVG, HTML, XML, scripts, and plain text is rejected.
func DetectMIME(header []byte) (mime string, kind model.MediaKind, ext string, ok bool) {
	switch {
	case bytes.HasPrefix(header, pngMagic):
		return "image/png", model.MediaKindImage, "png", true
	case bytes.HasPrefix(header, jpegMagic):
		return "image/jpeg", model.MediaKindImage, "jpg", true
	case bytes.HasPrefix(header, gif87a) || bytes.HasPrefix(header, gif89a):
		return "image/gif", model.MediaKindImage, "gif", true
	case len(header) >= 12 && bytes.Equal(header[0:4], riffMagic) && bytes.Equal(header[8:12], webpMagic):
		return "image/webp", model.MediaKindImage, "webp", true
	case isMP4Header(header):
		return "video/mp4", model.MediaKindVideo, "mp4", true
	case isWebMHeader(header):
		return "video/webm", model.MediaKindVideo, "webm", true
	default:
		return "", "", "", false
	}
}

// isMP4Header validates an ISO Base Media File Format ftyp box header.
// Bounding the ftyp box size to [12, 4096] rejects zero-size headers and prevents
// ASCII/HTML/XML prefixes (whose big-endian uint32 values exceed 4096) from matching.
func isMP4Header(header []byte) bool {
	if len(header) < 12 || !bytes.Equal(header[4:8], ftypMagic) {
		return false
	}
	boxSize := binary.BigEndian.Uint32(header[0:4])
	return boxSize >= minMP4FtypSize && boxSize <= maxMP4FtypSize
}

// isWebMHeader checks for an EBML header containing the "webm" DocType.
func isWebMHeader(header []byte) bool {
	if len(header) < 8 || !bytes.HasPrefix(header, ebmlMagic) {
		return false
	}
	window := header[4:min(len(header), sniffBytes)]
	return bytes.Contains(window, webmDoc)
}

// IsAllowedMIME reports whether mimeType passes both the hardcoded safe media
// allow list and the configured [media].allowed_mime_types list.
func IsAllowedMIME(mimeType string, cfg config.MediaConfig) bool {
	normalized := strings.ToLower(strings.TrimSpace(mimeType))
	if !config.IsSafeMediaMIME(normalized) {
		return false
	}
	for _, allowed := range cfg.AllowedMIMETypes {
		if strings.ToLower(strings.TrimSpace(allowed)) == normalized {
			return true
		}
	}
	return false
}
