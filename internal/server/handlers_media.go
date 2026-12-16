package server

import (
	"cmp"
	"errors"
	"io"
	"net/http"
	"path/filepath"
	"strings"

	"github.com/RJuho/jokateko/internal/media"
)

const (
	maxETagLen     = 128
	maxFilenameLen = 128
)

func (s *Server) handleGetMedia(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	if err := media.ValidateID(id); err != nil {
		writeError(w, http.StatusBadRequest, "invalid media id")
		return
	}

	engine, lookup := s.getMedia()
	if engine == nil || lookup == nil {
		writeMediaMissing(w)
		return
	}

	desc, ok := lookup(r.Context(), id)
	if !ok {
		writeMediaMissing(w)
		return
	}
	if desc.ID == "" {
		desc.ID = id
	} else if desc.ID != id {
		writeMediaMissing(w)
		return
	}

	file, actualMeta, modTime, err := engine.Open(desc)
	if err != nil {
		switch {
		case errors.Is(err, media.ErrNotFound),
			errors.Is(err, media.ErrUnsupportedMedia),
			errors.Is(err, media.ErrOutsideAllowList),
			errors.Is(err, media.ErrTooLarge):
			writeMediaMissing(w)
		default:
			writeError(w, http.StatusInternalServerError, "failed to open media")
		}
		return
	}
	defer func() { _ = file.Close() }()

	etag := sanitizeETag(desc.SHA256, actualMeta.ID)
	safeFilename := sanitizeDispositionFilename(cmp.Or(actualMeta.Filename, actualMeta.ID), actualMeta.MIME, actualMeta.ID)

	w.Header().Set("Content-Type", actualMeta.MIME)
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Cache-Control", "private, max-age=31536000, immutable")
	w.Header().Set("ETag", `"`+etag+`"`)
	w.Header().Set("Content-Disposition", `inline; filename="`+safeFilename+`"`)
	if w.Header().Get("Access-Control-Allow-Origin") == "" {
		w.Header().Set("Cross-Origin-Resource-Policy", "same-origin")
	}

	// Bound reads to the verified file size to prevent serving bytes appended after Open.
	bounded := io.NewSectionReader(file, 0, actualMeta.Size)
	http.ServeContent(w, r, safeFilename, modTime, bounded)
}

func writeMediaMissing(w http.ResponseWriter) {
	writeJSON(w, http.StatusNotFound, map[string]string{
		"error": "media not found",
		"code":  "media_missing",
	})
}

func sanitizeETag(raw, fallback string) string {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" || len(trimmed) > maxETagLen {
		return fallback
	}
	for i := range len(trimmed) {
		c := trimmed[i]
		if !((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '-' || c == '_') {
			return fallback
		}
	}
	return trimmed
}

func sanitizeDispositionFilename(raw, mimeType, fallback string) string {
	wantExt := canonicalExtForMIME(mimeType)
	if wantExt == "" {
		return fallback
	}

	normalized := strings.ReplaceAll(strings.TrimSpace(raw), "\\", "/")
	base := filepath.Base(normalized)
	if base == "" || base == "." || base == ".." || base == "/" {
		return fallback
	}
	var b strings.Builder
	b.Grow(len(base))
	for i := range len(base) {
		c := base[i]
		if (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') ||
			c == '.' || c == '-' || c == '_' || c == ' ' {
			b.WriteByte(c)
		}
	}
	cleaned := strings.TrimSpace(b.String())
	if cleaned == "" || cleaned == "." || cleaned == ".." {
		return fallback
	}

	// Enforce the canonical extension matching the verified magic-byte MIME type.
	if !strings.HasSuffix(strings.ToLower(cleaned), wantExt) {
		stem := strings.TrimSuffix(cleaned, filepath.Ext(cleaned))
		stem = strings.TrimRight(strings.TrimSpace(stem), ".")
		if stem == "" {
			return fallback
		}
		cleaned = stem + wantExt
	}

	if len(cleaned) > maxFilenameLen {
		maxStem := maxFilenameLen - len(wantExt)
		stem := strings.TrimSuffix(cleaned, cleaned[len(cleaned)-len(wantExt):])
		if len(stem) > maxStem {
			stem = stem[:maxStem]
		}
		stem = strings.TrimRight(strings.TrimSpace(stem), ".")
		if stem == "" {
			return fallback
		}
		cleaned = stem + wantExt
	}

	return cleaned
}

func canonicalExtForMIME(mimeType string) string {
	switch strings.ToLower(strings.TrimSpace(mimeType)) {
	case "image/png":
		return ".png"
	case "image/jpeg":
		return ".jpg"
	case "image/gif":
		return ".gif"
	case "image/webp":
		return ".webp"
	case "video/mp4":
		return ".mp4"
	case "video/webm":
		return ".webm"
	default:
		return ""
	}
}
