package media_test

import (
	"bytes"
	"strings"
	"testing"

	"github.com/RJuho/jokateko/internal/config"
	"github.com/RJuho/jokateko/internal/media"
)

func FuzzValidateID(f *testing.F) {
	seeds := []string{
		"",
		"261216-0123456789abcdef.png",
		"../etc/passwd",
		"a.webp",
		"UPPER.PNG",
		"bad\x00.png",
		"sub/file.mp4",
		`sub\file.mp4`,
		"-bad.png",
		strings.Repeat("a", 85) + ".png",
	}
	for _, s := range seeds {
		f.Add(s)
	}

	f.Fuzz(func(t *testing.T, id string) {
		err := media.ValidateID(id)
		if err != nil {
			return
		}
		if strings.ContainsAny(id, "/\\\x00") || strings.Contains(id, "..") {
			t.Fatalf("ValidateID accepted unsafe path characters in %q", id)
		}
		if id != strings.ToLower(id) {
			t.Fatalf("ValidateID accepted uppercase characters in %q", id)
		}
	})
}

func FuzzDetectMIME(f *testing.F) {
	seeds := [][]byte{
		nil,
		samplePNG(0),
		sampleJPEG(),
		sampleGIF87a(),
		sampleGIF89a(),
		sampleWebP(),
		sampleMP4(0),
		sampleWebM(),
		[]byte(`<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>`),
		[]byte(`<!DOCTYPE html><html><body>hi</body></html>`),
		[]byte(`<!--ftypisom-->`),
		[]byte{0x1A, 0x45, 0xDF, 0xA3, 'm', 'a', 't', 'r', 'o', 's', 'k', 'a'},
	}
	for _, s := range seeds {
		f.Add(s)
	}

	f.Fuzz(func(t *testing.T, data []byte) {
		mime, kind, ext, ok := media.DetectMIME(data)
		if !ok {
			return
		}
		if !config.IsSafeMediaMIME(mime) {
			t.Fatalf("DetectMIME returned unsafe MIME %q for %x", mime, data)
		}
		if !kind.IsValid() {
			t.Fatalf("DetectMIME returned invalid MediaKind %q", kind)
		}
		if ext == "" || strings.ContainsAny(ext, "./\\") {
			t.Fatalf("DetectMIME returned invalid ext %q", ext)
		}
		trimmed := bytes.TrimSpace(data)
		if bytes.HasPrefix(bytes.ToLower(trimmed), []byte("<svg")) || bytes.HasPrefix(bytes.ToLower(trimmed), []byte("<html")) {
			t.Fatalf("DetectMIME matched active markup %q as %q", data, mime)
		}
	})
}
