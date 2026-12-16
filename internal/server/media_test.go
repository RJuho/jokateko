package server_test

import (
	"bytes"
	"context"
	"encoding/json/v2"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/RJuho/jokateko/internal/config"
	"github.com/RJuho/jokateko/internal/media"
	"github.com/RJuho/jokateko/internal/model"
)

func sampleMediaPNG(payloadLen int) []byte {
	hdr := []byte{0x89, 'P', 'N', 'G', '\r', '\n', 0x1A, '\n', 0, 0, 0, 13, 'I', 'H', 'D', 'R'}
	payload := make([]byte, payloadLen)
	for i := range payload {
		payload[i] = byte(i % 251)
	}
	return append(hdr, payload...)
}

func setupMediaTestServer(t *testing.T) (srv *struct {
	httpHandler http.Handler
	apiHandler  http.Handler
}, dir string, eng *media.Engine, desc model.MediaDescriptor, rawBytes []byte, filePath string) {
	t.Helper()
	s, wsDir, _, _ := setupTestServer(t)

	rawBytes = sampleMediaPNG(128)
	filePath = filepath.Join(wsDir, "assets", "preview.png")
	if err := os.MkdirAll(filepath.Dir(filePath), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filePath, rawBytes, 0o644); err != nil {
		t.Fatal(err)
	}

	cfg := config.Default(wsDir).Media
	eng = media.New(wsDir, "", cfg)
	eng.SetNow(func() time.Time { return time.Date(2026, 12, 16, 12, 0, 0, 0, time.UTC) })

	var err error
	desc, err = eng.AttachLocalFile(t.Context(), "assets/preview.png", "Preview image", "")
	if err != nil {
		t.Fatalf("AttachLocalFile: %v", err)
	}

	s.SetMedia(eng, func(_ context.Context, id string) (model.MediaDescriptor, bool) {
		if id == desc.ID {
			return desc, true
		}
		return model.MediaDescriptor{}, false
	})

	return &struct {
		httpHandler http.Handler
		apiHandler  http.Handler
	}{
		httpHandler: s.Handler(),
		apiHandler:  s.APIHandler(),
	}, wsDir, eng, desc, rawBytes, filePath
}

func TestGetMediaRangeAndCachingBothHandlers(t *testing.T) {
	handlers, _, _, desc, wantBytes, _ := setupMediaTestServer(t)

	targets := []struct {
		name string
		h    http.Handler
	}{
		{"Handler", handlers.httpHandler},
		{"APIHandler", handlers.apiHandler},
	}

	for _, target := range targets {
		t.Run(target.name, func(t *testing.T) {
			// Full GET
			req := httptest.NewRequest(http.MethodGet, "/api/media/"+desc.ID, nil)
			rec := httptest.NewRecorder()
			target.h.ServeHTTP(rec, req)

			if rec.Code != http.StatusOK {
				t.Fatalf("GET /api/media/%s: got %d, want 200 (%s)", desc.ID, rec.Code, rec.Body.String())
			}
			if !bytes.Equal(rec.Body.Bytes(), wantBytes) {
				t.Fatalf("body mismatch: got %d bytes, want %d bytes", rec.Body.Len(), len(wantBytes))
			}
			if got := rec.Header().Get("Content-Type"); got != "image/png" {
				t.Errorf("Content-Type = %q, want image/png", got)
			}
			if got := rec.Header().Get("X-Content-Type-Options"); got != "nosniff" {
				t.Errorf("X-Content-Type-Options = %q, want nosniff", got)
			}
			if got := rec.Header().Get("Cache-Control"); got != "private, max-age=31536000, immutable" {
				t.Errorf("Cache-Control = %q, want private immutable policy", got)
			}
			if got := rec.Header().Get("Cross-Origin-Resource-Policy"); got != "same-origin" {
				t.Errorf("Cross-Origin-Resource-Policy = %q, want same-origin", got)
			}
			wantETag := `"` + desc.SHA256 + `"`
			if got := rec.Header().Get("ETag"); got != wantETag {
				t.Errorf("ETag = %q, want %q", got, wantETag)
			}
			if got := rec.Header().Get("Content-Disposition"); got != `inline; filename="preview.png"` {
				t.Errorf("Content-Disposition = %q, want inline preview.png", got)
			}

			// Byte Range request -> 206 Partial Content
			rangeReq := httptest.NewRequest(http.MethodGet, "/api/media/"+desc.ID, nil)
			rangeReq.Header.Set("Range", "bytes=0-15")
			rangeRec := httptest.NewRecorder()
			target.h.ServeHTTP(rangeRec, rangeReq)

			if rangeRec.Code != http.StatusPartialContent {
				t.Fatalf("Range GET: got %d, want 206 (%s)", rangeRec.Code, rangeRec.Body.String())
			}
			wantRange := fmt.Sprintf("bytes 0-15/%d", len(wantBytes))
			if got := rangeRec.Header().Get("Content-Range"); got != wantRange {
				t.Errorf("Content-Range = %q, want %q", got, wantRange)
			}
			if !bytes.Equal(rangeRec.Body.Bytes(), wantBytes[:16]) {
				t.Errorf("Range body mismatch: got %x, want %x", rangeRec.Body.Bytes(), wantBytes[:16])
			}

			// Conditional If-None-Match -> 304 Not Modified
			condReq := httptest.NewRequest(http.MethodGet, "/api/media/"+desc.ID, nil)
			condReq.Header.Set("If-None-Match", wantETag)
			condRec := httptest.NewRecorder()
			target.h.ServeHTTP(condRec, condReq)

			if condRec.Code != http.StatusNotModified {
				t.Fatalf("If-None-Match GET: got %d, want 304", condRec.Code)
			}
			if condRec.Body.Len() != 0 {
				t.Errorf("304 response must have empty body, got %d bytes", condRec.Body.Len())
			}
		})
	}
}

func TestGetMediaErrorsAndReadOnlyEnforcement(t *testing.T) {
	handlers, wsDir, _, desc, _, filePath := setupMediaTestServer(t)

	// Unreferenced file exists on disk, but lookup returns false -> 404 media_missing.
	unreferenced := filepath.Join(wsDir, "assets", "unreferenced.png")
	if err := os.WriteFile(unreferenced, sampleMediaPNG(16), 0o644); err != nil {
		t.Fatal(err)
	}

	assertMissingJSON := func(t *testing.T, rec *httptest.ResponseRecorder) {
		t.Helper()
		if rec.Code != http.StatusNotFound {
			t.Fatalf("got status %d, want 404 (%s)", rec.Code, rec.Body.String())
		}
		var body map[string]string
		if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
			t.Fatalf("decode 404 JSON: %v (%s)", err, rec.Body.String())
		}
		if body["code"] != "media_missing" {
			t.Errorf("error code = %q, want media_missing", body["code"])
		}
	}

	for _, target := range []struct {
		name string
		h    http.Handler
	}{
		{"Handler", handlers.httpHandler},
		{"APIHandler", handlers.apiHandler},
	} {
		t.Run(target.name, func(t *testing.T) {
			// Invalid media ID -> 400
			req := httptest.NewRequest(http.MethodGet, "/api/media/INVALID_ID.PNG", nil)
			rec := httptest.NewRecorder()
			target.h.ServeHTTP(rec, req)
			if rec.Code != http.StatusBadRequest {
				t.Fatalf("invalid ID: got %d, want 400 (%s)", rec.Code, rec.Body.String())
			}

			// Valid ID format but unreferenced -> 404 media_missing
			req = httptest.NewRequest(http.MethodGet, "/api/media/261216-ffffffffffffffff.png", nil)
			rec = httptest.NewRecorder()
			target.h.ServeHTTP(rec, req)
			assertMissingJSON(t, rec)

			// POST /api/media must not exist (404 or 405)
			postReq := httptest.NewRequest(http.MethodPost, "/api/media", strings.NewReader(`{}`))
			postReq.Header.Set("Content-Type", "application/json")
			postRec := httptest.NewRecorder()
			target.h.ServeHTTP(postRec, postReq)
			if postRec.Code != http.StatusNotFound && postRec.Code != http.StatusMethodNotAllowed {
				t.Fatalf("POST /api/media: got %d, want 404 or 405 (%s)", postRec.Code, postRec.Body.String())
			}

			// POST /api/media with non-JSON Content-Type is still blocked by enforceJSONBody (415)
			multipartReq := httptest.NewRequest(http.MethodPost, "/api/media", strings.NewReader("binary"))
			multipartReq.Header.Set("Content-Type", "multipart/form-data; boundary=abc")
			multipartRec := httptest.NewRecorder()
			target.h.ServeHTTP(multipartRec, multipartReq)
			if multipartRec.Code != http.StatusUnsupportedMediaType {
				t.Fatalf("multipart POST /api/media: got %d, want 415 (%s)", multipartRec.Code, multipartRec.Body.String())
			}
		})
	}

	// Tampering with referenced file on disk -> 404 media_missing (never served as HTML/SVG).
	if err := os.WriteFile(filePath, []byte(`<svg onload="alert(1)"/>`), 0o644); err != nil {
		t.Fatal(err)
	}
	tamperedRec := httptest.NewRecorder()
	handlers.httpHandler.ServeHTTP(tamperedRec, httptest.NewRequest(http.MethodGet, "/api/media/"+desc.ID, nil))
	assertMissingJSON(t, tamperedRec)

	// Missing file on disk -> 404 media_missing.
	if err := os.Remove(filePath); err != nil {
		t.Fatal(err)
	}
	missingRec := httptest.NewRecorder()
	handlers.httpHandler.ServeHTTP(missingRec, httptest.NewRequest(http.MethodGet, "/api/media/"+desc.ID, nil))
	assertMissingJSON(t, missingRec)
}

func TestGetMediaWithoutConfiguredEngineReturns404(t *testing.T) {
	srv, _, _, _ := setupTestServer(t)

	rec := httptest.NewRecorder()
	srv.Handler().ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/media/261216-0123456789abcdef.png", nil))
	if rec.Code != http.StatusNotFound {
		t.Fatalf("unconfigured media engine: got %d, want 404 (%s)", rec.Code, rec.Body.String())
	}
	var body map[string]string
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatalf("decode JSON: %v", err)
	}
	if body["code"] != "media_missing" {
		t.Errorf("code = %q, want media_missing", body["code"])
	}
}

func TestGetMediaHardeningOversizedFilenameETagAndCORP(t *testing.T) {
	srv, wsDir, _, _ := setupTestServer(t)

	rawBytes := sampleMediaPNG(32) // 48 bytes total
	filePath := filepath.Join(wsDir, "assets", "preview.png")
	if err := os.MkdirAll(filepath.Dir(filePath), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filePath, rawBytes, 0o644); err != nil {
		t.Fatal(err)
	}

	cfg := config.Default(wsDir).Media
	cfg.MaxImageBytes = 64
	eng := media.New(wsDir, "", cfg)
	eng.SetNow(func() time.Time { return time.Date(2026, 12, 16, 12, 0, 0, 0, time.UTC) })

	desc, err := eng.AttachLocalFile(t.Context(), "assets/preview.png", "Preview", "")
	if err != nil {
		t.Fatalf("AttachLocalFile: %v", err)
	}

	activeDesc := desc
	srv.SetMedia(eng, func(_ context.Context, id string) (model.MediaDescriptor, bool) {
		if id == activeDesc.ID {
			return activeDesc, true
		}
		return model.MediaDescriptor{}, false
	})

	t.Run("Content-Disposition enforces canonical MIME extension and 128-byte cap", func(t *testing.T) {
		cases := []struct {
			name     string
			filename string
			wantEnd  string
		}{
			{"html_ext_replaced", "evil.html", ".png"},
			{"svg_ext_replaced", "vector.svg", ".png"},
			{"bat_ext_replaced", "script.bat", ".png"},
			{"overlong_capped", strings.Repeat("a", 250) + ".png", ".png"},
			{"injection_stripped", "../../bad\"\r\nX-Injected: 1.html", ".png"},
		}
		for _, tc := range cases {
			t.Run(tc.name, func(t *testing.T) {
				activeDesc = desc
				activeDesc.Filename = tc.filename

				rec := httptest.NewRecorder()
				srv.Handler().ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/media/"+desc.ID, nil))
				if rec.Code != http.StatusOK {
					t.Fatalf("got %d, want 200 (%s)", rec.Code, rec.Body.String())
				}
				disp := rec.Header().Get("Content-Disposition")
				prefix := `inline; filename="`
				if !strings.HasPrefix(disp, prefix) || !strings.HasSuffix(disp, `"`) {
					t.Fatalf("unexpected Content-Disposition: %q", disp)
				}
				fname := disp[len(prefix) : len(disp)-1]
				if len(fname) > 128 {
					t.Errorf("sanitized filename length %d exceeds 128: %q", len(fname), fname)
				}
				if !strings.HasSuffix(strings.ToLower(fname), tc.wantEnd) {
					t.Errorf("sanitized filename %q does not end with canonical ext %q", fname, tc.wantEnd)
				}
				if strings.ContainsAny(fname, "\"\r\n/\\;") {
					t.Errorf("sanitized filename contains unsafe characters: %q", fname)
				}
			})
		}
	})

	t.Run("oversized ETag falls back to media ID", func(t *testing.T) {
		activeDesc = desc
		activeDesc.SHA256 = strings.Repeat("a", 200)

		rec := httptest.NewRecorder()
		srv.Handler().ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/media/"+desc.ID, nil))
		if rec.Code != http.StatusOK {
			t.Fatalf("got %d, want 200", rec.Code)
		}
		wantETag := `"` + desc.ID + `"`
		if got := rec.Header().Get("ETag"); got != wantETag {
			t.Errorf("ETag = %q, want fallback %q", got, wantETag)
		}
	})

	t.Run("CORP omitted when CORS Allow-Origin is set", func(t *testing.T) {
		activeDesc = desc
		req := httptest.NewRequest(http.MethodGet, "/api/media/"+desc.ID, nil)
		req.Header.Set("Origin", "http://localhost:8080")
		rec := httptest.NewRecorder()
		srv.Handler().ServeHTTP(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("got %d, want 200", rec.Code)
		}
		if rec.Header().Get("Access-Control-Allow-Origin") != "http://localhost:8080" {
			t.Fatalf("expected CORS Allow-Origin header to be set")
		}
		if got := rec.Header().Get("Cross-Origin-Resource-Policy"); got != "" {
			t.Errorf("Cross-Origin-Resource-Policy = %q, want empty when CORS Allow-Origin is set", got)
		}
	})

	t.Run("file exceeding byte cap after attach returns 404 media_missing", func(t *testing.T) {
		activeDesc = desc
		if err := os.WriteFile(filePath, sampleMediaPNG(128), 0o644); err != nil {
			t.Fatal(err)
		}
		rec := httptest.NewRecorder()
		srv.Handler().ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/media/"+desc.ID, nil))
		if rec.Code != http.StatusNotFound {
			t.Fatalf("oversized file on disk: got %d, want 404 (%s)", rec.Code, rec.Body.String())
		}
		var body map[string]string
		if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
			t.Fatalf("decode JSON: %v", err)
		}
		if body["code"] != "media_missing" {
			t.Errorf("code = %q, want media_missing", body["code"])
		}
	})
}
